// Administrative process only. There is no network route to these commands.
import { randomUUID } from "node:crypto";
import { password, id, check, Problem } from "./contracts.ts";
import { email } from "./team.ts";
import { transaction, stop } from "./db.ts";

async function replacement() {
	check(
		!process.stdin.isTTY,
		"Pipe a new password into this command from a secure prompt.",
	);
	let data = "";
	for await (const chunk of process.stdin.setEncoding("utf8")) {
		data += chunk;
		check(data.length <= 258, "Use a password of 12 to 256 characters.");
	}
	const value = data.replace(/\r?\n$/, "");
	check(!/[\r\n]/.test(value), "Supply exactly one password.");
	return password(value);
}
async function run() {
	check(
		process.env.DATABASE_URL,
		"Run this inside the configured app service.",
	);
	const [mode, target, flag] = process.argv.slice(2);
	if (mode === "list") {
		await transaction(async (c) => {
			const { rows } = await c.query(
				"select id, profile->>'name' as name from uno.spaces order by created_at,id",
			);
			for (const item of rows) console.log(item.id, JSON.stringify(item.name));
		});
		return;
	}
	check(
		flag === "--confirm" && target,
		"Specify password or ownership, the target and --confirm.",
	);
	if (mode === "password") {
		const value = await replacement();
		await transaction(async (c) => {
			if (target === "administrator") {
				const x = await c.query(
					"update uno.workspace set password_hash=$1 where singleton and password_hash is not null",
					[value],
				);
				check(x.rowCount, "Set up the installation first.");
				await c.query("delete from uno.sessions where member_id is null");
			} else {
				const address = email(target);
				const x = await c.query(
					"update uno.members set password_hash=$1 where email=$2 returning id",
					[value, address],
				);
				check(x.rowCount, "The member is unavailable.");
				await c.query("delete from uno.sessions where member_id=$1", [
					x.rows[0].id,
				]);
				await c.query("delete from uno.invites where email=$1", [address]);
				await c.query("delete from uno.member_identities where member_id=$1", [
					x.rows[0].id,
				]);
			}
		});
		console.log(
			"Password updated. All sessions for this account were signed out.",
		);
	} else if (mode === "ownership") {
		const space = id(target);
		await transaction(async (c) => {
			const record = (
				await c.query(
					"select owner_id from uno.spaces where id=$1 for update",
					[space],
				)
			).rows[0];
			check(
				record?.owner_id,
				"This workspace is unavailable or already belongs to the administrator.",
			);
			await c.query(
				"update uno.spaces set owner_id=null,access_revision=access_revision+1 where id=$1",
				[space],
			);
			await c.query("delete from uno.invites where space_id=$1", [space]);
			await c.query(
				"delete from uno.sessions where assistant_id in (select id from uno.assistants where space_id=$1)",
				[space],
			);
			await c.query(
				"update uno.access set revision=gen_random_uuid(),role='member',can_invite=false where space_id=$1 and member_id=$2",
				[space, record.owner_id],
			);
			await c.query(
				"insert into uno.ownership_changes(space_id,operation,actor,target,fingerprint) values ($1,$2,null,null,'operator-recovery')",
				[space, randomUUID()],
			);
		});
		console.log(
			"Ownership returned to the administrator. Pending invitations and sessions for this workspace have been revoked.",
		);
	} else check(false, "Choose list, password or ownership.");
}
try {
	await run();
} catch (error) {
	console.error(
		error instanceof Problem
			? error.message
			: "Recovery failed. Check the database and service configuration.",
	);
	process.exitCode = 1;
} finally {
	await stop();
}
