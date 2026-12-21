import { phoneConfig } from "./connectors/whatsapp.ts";
import { pack, unpack } from "./knowledge/storage.ts";
import { Pool, type PoolClient } from "pg";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
	blank,
	check,
	digest,
	hash,
	type Snapshot,
	type Release,
} from "./contracts.ts";

export type Workspace = {
	assistantId: string;
	workspaceId: string;
	draft: Snapshot;
	revision: number;
	test: Release | null;
	live: Release | null;
	versions: Release[];
	activation: string;
	embedId: string;
	activity: { at: string; kind: string; detail: string }[];
};
const pool = new Pool({
	connectionString: process.env.DATABASE_URL,
	max: 12,
	connectionTimeoutMillis: 5000,
	statement_timeout: 12000,
});
pool.on("error", () => console.error("Database connection interrupted."));
export const stop = () => pool.end();
export async function transaction<T>(
	work: (c: PoolClient) => Promise<T>,
): Promise<T> {
	const c = await pool.connect();
	try {
		await c.query("BEGIN");
		const result = await work(c);
		await c.query("COMMIT");
		return result;
	} catch (e) {
		await c.query("ROLLBACK").catch(() => {});
		throw e;
	} finally {
		c.release();
	}
}
export function empty(draft: Snapshot) {
	return {
		draft,
		test: null,
		live: null,
		versions: [],
		revision: 0,
		activation: randomUUID(),
		embedId: randomUUID(),
		activity: [],
	};
}
export async function init(site: string) {
	check(process.env.DATABASE_URL, "DATABASE_URL is required");
	const sql = await Promise.all(
		["schema", "team", "shop", "whatsapp", "reporting", "mcp"].map((name) =>
			readFile(new URL("../" + name + ".sql", import.meta.url), "utf8"),
		),
	);
	await transaction(async (c) => {
		await c.query("select pg_advisory_xact_lock(914217)");
		for (const script of sql) if (script.trim()) await c.query(script);
		await c.query(
			"insert into uno.migrations(version) values(7) on conflict do nothing",
		);
		await c.query(
			"insert into uno.workspace (singleton,data) values(true,'{}') on conflict do nothing",
		);
		const schema = await c.query(
			"select max(version) as version from uno.migrations",
		);
		check(schema.rows[0].version === 7, "Unknown database migration.", 503);
		if (!(await c.query("select id from uno.spaces limit 1")).rowCount) {
			const prior = (
				await c.query("select data from uno.workspace where singleton")
			).rows[0].data;
			const initial = prior.draft ? prior : empty(blank(site));
			const profile = {
				name: "My workspace",
				website: "",
				goal: "",
				task: "knowledge",
			};
			const space = await c.query(
				"insert into uno.spaces(profile,onboarded) values($1,$2) returning id",
				[profile, initial.revision > 0 || !!initial.live],
			);
			await c.query("insert into uno.assistants(space_id,data) values($1,$2)", [
				space.rows[0].id,
				initial,
			]);
			await c.query("update uno.workspace set data='{}'");
			if (prior.draft)
				await c.query(
					"update uno.inbox set embed_id=$1 where embed_id is null",
					[prior.embedId],
				);
		}
		await c.query(
			"update uno.sessions set assistant_id=(select id from uno.assistants order by created_at,id limit 1) where assistant_id is null",
		);
	});
}
export async function workspace(
	c: PoolClient,
	lock = false,
	raw?: string,
): Promise<Workspace> {
	const filter = raw
		? "where id=(select s.assistant_id from uno.sessions s where s.token=$1 and s.expires_at>now() and (s.member_id is null or exists (select 1 from uno.access a where a.member_id=s.member_id and a.space_id=uno.assistants.space_id)))"
		: "";
	const { rows } = await c.query(
		"select data,id,space_id from uno.assistants " +
			filter +
			" order by created_at,id limit 1" +
			(lock ? " for update" : ""),
		raw ? [digest(raw)] : [],
	);
	check(rows[0], "Please sign in again.", 401);
	return {
		...rows[0].data,
		assistantId: rows[0].id,
		workspaceId: rows[0].space_id,
	};
}
export async function serving(
	c: PoolClient,
	lock = false,
	embed?: string,
): Promise<Pick<Workspace, "live" | "embedId" | "activation">> {
	const where = embed
		? "where data->>'embedId'=$1"
		: "order by (data#>>'{live,snapshot,whatsapp}'='true') desc nulls last,created_at";
	const { rows } = await c.query(
		`select id,data->'live' as live,data->>'embedId' as "embedId",data->>'activation' as activation from uno.assistants ` +
			where +
			" limit 1" +
			(lock ? " for update" : ""),
		embed ? [embed] : [],
	);
	check(rows[0], "Assistant not found.", 404);
	if (rows[0].live) rows[0].live = await unpack(c, rows[0].id, rows[0].live);
	return rows[0];
}
export async function save(
	c: PoolClient,
	w: Workspace,
	kind: string,
	detail: string,
) {
	w.activity = [
		{ at: new Date().toISOString(), kind, detail },
		...w.activity,
	].slice(0, 80);
	const { assistantId, workspaceId, ...data } = w;
	// Retire trials on every activation or source change. Reverting a later
	// draft edit must never resurrect an old approval.
	const trial = (
		await c.query(
			"select activation,mode,knowledge_digest from uno.knowledge_trials where assistant_id=$1",
			[assistantId],
		)
	).rows[0];
	if (
		trial &&
		(trial.activation !== w.activation ||
			(trial.mode === "draft" &&
				trial.knowledge_digest !==
					hash({ sources: w.draft.sources, faqs: w.draft.faqs })))
	) {
		await c.query("delete from uno.knowledge_trials where assistant_id=$1", [
			assistantId,
		]);
	}
	if (w.live?.snapshot.whatsapp) {
		await c.query("select pg_advisory_xact_lock(914219)");
		const key = w.live.snapshot.whatsappNumber ?? "default";
		const cfg = phoneConfig(key);
		check(
			!cfg?.workspaceId || cfg.workspaceId === workspaceId,
			"This number belongs to a different workspace.",
			403,
		);
		const other = await c.query(
			"select id from uno.assistants where id<>$1 and data#>>'{live,snapshot,whatsapp}'='true' and coalesce(data#>>'{live,snapshot,whatsappNumber}','default')=$2",
			[assistantId, key],
		);
		check(
			!other.rowCount,
			"Another assistant is using this phone number. Disable its WhatsApp connection first.",
			409,
		);
	}
	const result = await c.query(
		"update uno.assistants set data=$1 where id=$2 and space_id=$3",
		[await pack(c, assistantId, data), assistantId, workspaceId],
	);
	check(result.rowCount, "Assistant is no longer available.", 409);
}
export async function limit(bucket: string, max: number, seconds: number) {
	const { rows } = await pool.query(
		`insert into uno.limits (bucket,until_at,hits) values($1,now()+$2 * interval '1 second',1)
 on conflict (bucket) do update set hits=case when uno.limits.until_at<now() then 1 else uno.limits.hits+1 end,
 until_at=case when uno.limits.until_at<now() then excluded.until_at else uno.limits.until_at end returning hits`,
		[bucket, seconds],
	);
	check(rows[0].hits <= max, "Please wait before trying again.", 429);
}
export async function cleanup() {
	await pool.query(`update uno.alerts set delivery='failed' where delivery='queued' and (created_at<now()-interval '24 hours' or (attempts>=4 and next_at<now()));
 delete from uno.alerts where created_at<now()-interval '30 days';
 delete from uno.mcp_keys where expires_at<now() or revoked_at is not null;
 delete from uno.shop_sessions where expires_at<now();
 delete from uno.shop_operations where expires_at<now();
 delete from uno.crawls where created_at<now()-interval '1 day';
 delete from uno.sessions where expires_at<now();
 delete from uno.invites where expires_at<now()-interval '7 days';
 delete from uno.signin_attempts where expires_at<now();
 delete from uno.limits where until_at<now();
 delete from uno.contacts where created_at<now()-interval '30 days';
 delete from uno.turns where created_at<now()-interval '30 days';
 delete from uno.visitors where changed_at<now()-interval '30 days';
 delete from uno.wa_preferences where at<now()-interval '24 hours';
 delete from uno.wa_threads where consented_at<now()-interval '30 days' or (consented_at is null and updated_at<now()-interval '24 hours');
 delete from uno.delivery where created_at<now()-interval '30 days';
 delete from uno.inbox where created_at<now()-interval '30 days';
 update uno.inbox set payload=null,state='expired' where payload is not null and created_at<now()-interval '24 hours'`);
}
