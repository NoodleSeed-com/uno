import { hasPowers } from "./powers.ts";
import type { PoolClient } from "pg";
import {
	check,
	digest,
	id,
	text,
	object,
	parseDraft,
	origin,
} from "./contracts.ts";
import { empty, save, type Workspace } from "./db.ts";

import { identify, type Account } from "./team.ts";
function profile(input: Record<string, unknown>) {
	const name = text(input.name, 80);
	const website = text(input.website ?? "", 2048, 0);
	const goal = text(input.goal ?? "", 1000, 0);
	const task = text(input.task ?? "knowledge", 10);
	check(
		["knowledge", "lookup", "action"].includes(task),
		"Choose a valid purpose.",
	);
	if (website) {
		check(URL.canParse(website), "Use a valid HTTPS website.");
		const u = new URL(website);
		check(
			u.protocol === "https:" && !u.username && !u.password && !u.hash,
			"Use a public HTTPS website without credentials or a fragment.",
		);
		origin(u.origin);
	}
	return { name, website, goal, task };
}

export async function directory(c: PoolClient, w: Workspace, account: Account) {
	const current = (
		await c.query("select profile,onboarded from uno.spaces where id=$1", [
			w.workspaceId,
		])
	).rows[0];
	const { rows } = await c.query(
		`select s.id,case when s.owner_id is not distinct from $1::uuid then 'owner' when $1::uuid is null then 'member' else (select role from uno.access where member_id=$1 and space_id=s.id) end as role,s.profile->>'name' as name,s.profile->>'website' as website,
 json_agg(json_build_object('id',a.id,'name',a.data#>>'{draft,name}','live',a.data->'live' != 'null'::jsonb) order by a.created_at, a.id) as assistants
 from uno.spaces s join uno.assistants a on a.space_id=s.id where $1::uuid is null or s.id in(select space_id from uno.access where member_id=$1) group by s.id order by s.created_at,s.id`,
		[account.id],
	);
	const progress = await c.query(
		"select progress from uno.setup_progress where assistant_id=$1",
		[w.assistantId],
	);
	const d = w.draft;
	const knowledge =
		d.faqs.some((x) => x.answer && x.question) ||
		d.sources.some((x) => x.title && x.text);
	const setupSteps = {
		experience: current.onboarded && !!d.name.trim() && !!d.instructions.trim(),
		knowledge,
		capabilities: !!(
			knowledge ||
			d.contact ||
			d.shopify ||
			d.whatsapp ||
			hasPowers(d)
		),
		test: !!w.test && w.test.revision === w.revision,
		share: !!w.live,
	};
	return {
		workspace: { id: w.workspaceId, ...current.profile },
		onboarding: !current.onboarded,
		workspaces: rows,
		setupProgress: progress.rows[0]?.progress ?? null,
		setupSteps,
	};
}
export const profileActions = [
	"/api/switch",
	"/api/workspace/update",
	"/api/workspace/create",
	"/api/assistant/create",
	"/api/onboarding",
	"/api/setup-progress",
];
export async function manage(
	c: PoolClient,
	w: Workspace,
	path: string,
	input: Record<string, unknown>,
	raw: string,
) {
	const account = await identify(c, raw);
	if (!account.owner)
		check(
			!["/api/workspace/create", "/api/onboarding"].includes(path),
			"Only the installation owner can create workspaces.",
			403,
		);
	const select = async (target: string) => {
		await c.query("update uno.sessions set assistant_id=$1 where token=$2", [
			target,
			digest(raw),
		]);
	};
	if (path === "/api/switch") {
		const target = id(input.assistantId);
		check(
			(
				await c.query(
					"select id from uno.assistants where id=$1 and space_id=$2 and ($3::uuid is null or space_id in(select space_id from uno.access where member_id=$3))",
					[target, id(input.workspaceId), account.id],
				)
			).rowCount,
			"Workspace and assistant do not match.",
			404,
		);
		await select(target);
		return;
	}
	if (path === "/api/setup-progress") {
		if (input.progress === null)
			await c.query("delete from uno.setup_progress where assistant_id=$1", [
				w.assistantId,
			]);
		else {
			const p = object(input.progress);
			check(
				Buffer.byteLength(JSON.stringify(p)) <= 262144,
				"Setup draft is too large.",
				413,
			);
			await c.query(
				"insert into uno.setup_progress(assistant_id,progress) values($1,$2) on conflict(assistant_id) do update set progress=excluded.progress,updated_at=now()",
				[w.assistantId, p],
			);
		}
		return;
	}
	if (path === "/api/workspace/update") {
		await c.query("update uno.spaces set profile=$1 where id=$2", [
			profile(input),
			w.workspaceId,
		]);
		return;
	}
	const draft = parseDraft(input.draft);
	check(
		!draft.appearance || draft.appearance.welcomeProvider === "local",
		"Approve a model welcome from the assistant editor after setup.",
		403,
	);
	await c.query("delete from uno.setup_progress where assistant_id=$1", [
		w.assistantId,
	]);
	if (path === "/api/onboarding") {
		const q = await c.query(
			"update uno.spaces set profile=$1,onboarded=true where id=$2 and not onboarded",
			[profile(input), w.workspaceId],
		);
		check(
			q.rowCount && !w.live && w.revision === 0,
			"This workspace has already been set up.",
			409,
		);
		w.draft = draft;
		w.revision = 1;
		await save(c, w, "Created", "Completed assistant setup");
		return;
	}
	let space = w.workspaceId;
	if (path === "/api/workspace/create")
		space = (
			await c.query(
				"insert into uno.spaces(profile,onboarded) values($1,true) returning id",
				[profile(input)],
			)
		).rows[0].id;
	const initial = empty(draft);
	initial.revision = 1;
	const result = await c.query(
		"insert into uno.assistants(space_id,data) values($1,$2) returning id",
		[space, initial],
	);
	await select(result.rows[0].id);
}
