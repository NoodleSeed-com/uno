import type { PoolClient } from "pg";
import {
	check,
	id,
	text,
	digest,
	password,
	random,
	equal,
} from "./contracts.ts";
import type { Workspace } from "./db.ts";

export function email(input: unknown) {
	const address = text(input, 254).toLowerCase();
	check(
		/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address),
		"Enter a valid email address.",
	);
	return address;
}
export async function identify(c: PoolClient, raw: string) {
	const session = (
		await c.query(
			`select s.member_id as id,m.email from uno.sessions s left join uno.members m on m.id=s.member_id
 where s.token=$1 and s.expires_at>now()`,
			[digest(raw)],
		)
	).rows[0];
	check(session, "Please sign in again.", 401);
	return {
		id: session.id as string | null,
		email: session.email as string | null,
		owner: session.id === null,
	};
}
export type Account = Awaited<ReturnType<typeof identify>>;
export async function people(
	c: PoolClient,
	w: Workspace,
	user: WorkspaceAccount,
) {
	const members = (
		await c.query(
			`select m.id,m.email,a.revision,a.can_invite as "canInvite",case when s.owner_id=m.id then 'owner' else a.role end as role
 from uno.members m join uno.access a on a.member_id=m.id join uno.spaces s on a.space_id=s.id
 where a.space_id=$1 and ($2::boolean or m.id=$3) order by m.email`,
			[
				w.workspaceId,
				user.permissions.manage || user.permissions.invite,
				user.id,
			],
		)
	).rows;
	const pending = user.permissions.invite
		? (
				await c.query(
					`select id,email,expires_at as "expiresAt",role,can_invite as "canInvite",expires_at<=now() as expired
 from uno.invites where space_id=$1 and ($2::boolean or (inviter is not distinct from $3 and role='member' and not can_invite)) order by email`,
					[w.workspaceId, user.permissions.manage, user.id],
				)
			).rows
		: [];
	const space = (
		await c.query(
			"select owner_id is null as initial from uno.spaces where id=$1",
			[w.workspaceId],
		)
	).rows[0];
	return { members, pending, installationOwnsWorkspace: space.initial };
}
export async function newSession(
	c: PoolClient,
	token: string,
	memberId: string | null,
	spaceId: string | null = null,
) {
	const r = await c.query(
		`insert into uno.sessions(token,expires_at,assistant_id,member_id)
 select $1,now()+interval '12 hours',id,$2 from uno.assistants
 where ($3::uuid is null or space_id=$3) and ($2::uuid is null or space_id in (select space_id from uno.access where member_id=$2))
 order by created_at,id limit 1`,
		[digest(token), memberId, spaceId],
	);
	check(r.rowCount, "No accessible workspace. Request a new invitation.", 403);
}
export async function consumeInvitation(
	c: PoolClient,
	key: string,
	address: string,
) {
	await c.query(
		"select id from uno.spaces where id=(select space_id from uno.invites where secret=$1 and email=$2) for update",
		[key, address],
	);
	const invitation = (
		await c.query(
			"delete from uno.invites where secret=$1 and email=$2 and expires_at>now() returning space_id,role,can_invite",
			[key, address],
		)
	).rows[0];
	check(invitation, "Check the invitation, email and expiry.", 403);
	return invitation;
}
export async function grantAccess(
	c: PoolClient,
	member: string,
	invitation: { space_id: string; role: string; can_invite: boolean },
) {
	await c.query(
		"insert into uno.access(member_id,space_id,role,can_invite) values($1,$2,$3,$4) on conflict do nothing",
		[member, invitation.space_id, invitation.role, invitation.can_invite],
	);
}
export async function memberLogin(
	c: PoolClient,
	input: Record<string, unknown>,
	token: string,
	accept: boolean,
) {
	const address = email(input.email);
	const invitation = accept
		? await consumeInvitation(c, digest(text(input.invitation, 128)), address)
		: null;
	await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
		address,
	]);
	const existing = (
		await c.query(
			"select id,password_hash from uno.members where email=$1 for update",
			[address],
		)
	).rows[0];
	const value = await password(
		input.password,
		existing?.password_hash.split(":")[0],
	);
	check(
		existing ? equal(value, existing.password_hash) : accept,
		"Check your email and password.",
		401,
	);
	const member =
		existing?.id ??
		(
			await c.query(
				"insert into uno.members(email,password_hash) values($1,$2) returning id",
				[address, value],
			)
		).rows[0].id;
	if (invitation) await grantAccess(c, member, invitation);
	await newSession(c, token, member, invitation?.space_id);
}
export const roles = ["member", "editor", "reviewer", "viewer"] as const;
type Role = (typeof roles)[number] | "owner";
export function permissions(role: Role, invite = false) {
	const manage = role === "owner",
		member = role === "member";
	return {
		view: true,
		manage,
		invite: manage || (member && invite),
		edit: manage || member || role === "editor",
		publish: manage || member,
		review: manage || member || role === "reviewer",
	};
}
export type Permission = keyof ReturnType<typeof permissions>;
export async function accessFor(c: PoolClient, w: Workspace, raw: string) {
	const account = await identify(c, raw);
	const row = (
		await c.query(
			`select s.owner_id, s.access_revision, a.role, a.can_invite
  from uno.spaces s left join uno.access a on a.space_id=s.id and a.member_id=$2
  where s.id=$1`,
			[w.workspaceId, account.id],
		)
	).rows[0];
	check(
		row && (account.owner || row.role),
		"You no longer have access to this workspace.",
		403,
	);
	const workspaceOwner = account.id === row.owner_id;
	const role: Role = workspaceOwner
		? "owner"
		: account.owner
			? "member"
			: row.role;
	return {
		...account,
		workspaceOwner,
		role,
		accessRevision: row.access_revision as number,
		permissions: permissions(role, account.owner || row.can_invite),
	};
}
export async function authorize(
	c: PoolClient,
	w: Workspace,
	raw: string,
	action: Permission,
) {
	await c.query("select id from uno.spaces where id=$1 for share", [
		w.workspaceId,
	]);
	const user = await accessFor(c, w, raw);
	check(
		user.permissions[action],
		"Your workspace role does not allow this action.",
		403,
	);
	return user;
}
export type WorkspaceAccount = Awaited<ReturnType<typeof accessFor>>;

function assignment(input: Record<string, unknown>) {
	const role = input.role ?? "member";
	check(
		typeof role === "string" && roles.some((r) => r === role),
		"Choose a workspace role.",
	);
	const delegate = input.canInvite === true;
	check(
		!delegate || role === "member",
		"Only a member can receive invitation permission.",
	);
	return { role, delegate };
}
const stale = "Workspace access changed. Refresh People before trying again.";
export async function changeAccess(
	c: PoolClient,
	w: Workspace,
	raw: string,
	path: string,
	input: Record<string, unknown>,
) {
	const space = w.workspaceId;
	await c.query("select id from uno.spaces where id=$1 for update", [space]);
	const user = await accessFor(c, w, raw);
	const manage = user.permissions.manage;
	if (path === "/api/team/transfer") {
		const operation = id(input.operation);
		const target = input.id === null ? null : id(input.id);
		const fingerprint = digest(
			JSON.stringify([
				user.id,
				target,
				input.revision,
				input.memberRevision ?? null,
			]),
		);
		const prior = (
			await c.query(
				"select fingerprint from uno.ownership_changes where space_id=$1 and operation=$2",
				[space, operation],
			)
		).rows[0];
		if (prior) {
			check(prior.fingerprint === fingerprint, stale, 409);
			return {};
		}
		check(
			manage,
			"Only the current workspace owner can transfer ownership.",
			403,
		);
		check(
			input.approved === true &&
				user.id !== target &&
				input.revision === user.accessRevision,
			stale,
			409,
		);
		if (target) {
			const current = await c.query(
				"select 1 from uno.access where member_id=$1 and space_id=$2 and revision=$3 for update",
				[target, space, id(input.memberRevision)],
			);
			check(current.rowCount, stale, 409);
		}
		await c.query(
			"update uno.spaces set owner_id=$1,access_revision=access_revision+1 where id=$2",
			[target, space],
		);
		await c.query(
			"update uno.access set role='member',can_invite=false,revision=gen_random_uuid() where space_id=$1 and member_id in ($2::uuid,$3::uuid)",
			[space, target, user.id],
		);
		await c.query(
			"insert into uno.ownership_changes(space_id,operation,actor,target,fingerprint) values($1,$2,$3,$4,$5)",
			[space, operation, user.id, target, fingerprint],
		);
		// A new owner must explicitly reissue any outstanding invitations.
		await c.query("delete from uno.invites where space_id=$1", [space]);
		return {};
	}
	if (
		["/api/team/invite", "/api/team/resend", "/api/team/revoke"].includes(path)
	) {
		check(
			user.permissions.invite,
			"Ask the workspace owner to manage invitations.",
			403,
		);
		let address: string, role: string, delegate: boolean;
		if (path === "/api/team/invite") {
			address = email(input.email);
			({ role, delegate } = assignment(input));
			check(
				manage || (!delegate && role === "member"),
				"Only the owner can assign special roles.",
				403,
			);
		} else {
			const pending = (
				await c.query(
					"select email,role,can_invite,inviter from uno.invites where id=$1 and space_id=$2 for update",
					[id(input.id), space],
				)
			).rows[0];
			check(pending, stale, 409);
			check(
				manage ||
					(user.id === pending.inviter &&
						!pending.can_invite &&
						pending.role === "member"),
				"Only the owner or original sender can manage this invitation.",
				403,
			);
			if (path === "/api/team/revoke") {
				await c.query("delete from uno.invites where id=$1 and space_id=$2", [
					input.id,
					space,
				]);
				return {};
			}
			address = pending.email;
			role = pending.role;
			delegate = pending.can_invite;
		}
		const available = await c.query(
			"select 1 from uno.access a join uno.members m on a.member_id=m.id where a.space_id=$1 and m.email=$2",
			[space, address],
		);
		check(!available.rowCount, "That person already has access.", 409);
		const invitation = random();
		const changed = await c.query(
			`insert into uno.invites(space_id,email,secret,role,can_invite,inviter)
     values($1,$2,$3,$4,$5,$6)
     on conflict(space_id,email) do update set secret=excluded.secret,expires_at=excluded.expires_at,id=gen_random_uuid(),role=excluded.role,can_invite=excluded.can_invite,inviter=excluded.inviter,delivery_attempted_at=null
     where $7::boolean or (uno.invites.inviter is not distinct from excluded.inviter and uno.invites.role='member' and not uno.invites.can_invite)
     returning id`,
			[space, address, digest(invitation), role, delegate, user.id, manage],
		);
		check(
			changed.rowCount,
			"Ask the owner to manage the existing invitation.",
			403,
		);
		return { invitation, recipient: address };
	}
	const leaving = path === "/api/team/leave";
	check(
		manage || leaving,
		"Only the workspace owner can manage membership.",
		403,
	);
	const target = leaving ? user.id : id(input.id);
	check(
		target && (!leaving || !manage),
		"Transfer ownership before leaving this workspace.",
		409,
	);
	const member = (
		await c.query(
			"select a.revision,s.owner_id from uno.access a join uno.spaces s on s.id=a.space_id where a.member_id=$1 and a.space_id=$2 for update of a",
			[target, space],
		)
	).rows[0];
	check(member && member.owner_id !== target, stale, 409);
	if (input.memberRevision !== undefined)
		check(member.revision === input.memberRevision, stale, 409);
	if (path === "/api/team/role") {
		check(
			input.memberRevision === member.revision && input.approved === true,
			stale,
			409,
		);
		const { role, delegate } = assignment(input);
		await c.query(
			"update uno.access set role=$3,can_invite=$4,revision=gen_random_uuid() where member_id=$1 and space_id=$2",
			[target, space, role, delegate],
		);
	} else if (path === "/api/team/remove" || leaving) {
		await c.query("delete from uno.access where member_id=$1 and space_id=$2", [
			target,
			space,
		]);
		await c.query(
			"delete from uno.sessions where member_id=$1 and assistant_id in (select id from uno.assistants where space_id=$2)",
			[target, space],
		);
	} else check(false, "Unknown team action.", 404);
	await c.query("delete from uno.invites where space_id=$1 and inviter=$2", [
		space,
		target,
	]);
	return {};
}
