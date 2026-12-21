import type { PoolClient } from "pg";
import { array, check, id, text, hash, type Snapshot } from "../contracts.ts";
import type { Workspace } from "../db.ts";
import { target, type Page } from "../import-site.ts";
import { validateCrawlUrl, inScope, type CrawlScope } from "../crawl.ts";

export type RefreshPlan = CrawlScope & {
	url: string;
	refreshMinutes: number;
	automaticRefresh: boolean;
	limit: number;
};

function paths(input: unknown, origin: string) {
	const result = array(input, 100).map((v) => {
		const path = text(v, 1024);
		check(
			path.startsWith("/") && !path.startsWith("//") && !/[?#*\\]/.test(path),
			"Use paths such as /help or /blog. Omit query strings and wildcards.",
		);
		const parsed = validateCrawlUrl(origin + path);
		check(
			parsed.origin === origin && parsed.pathname === path,
			"Use an exact canonical website path.",
		);
		return path;
	});
	return [...new Set(result)];
}
export function parsePlan(input: Record<string, unknown>): RefreshPlan {
	const start = validateCrawlUrl(text(input.url, 2048));
	const include = paths(input.include, start.origin),
		exclude = paths(input.exclude ?? [], start.origin);
	const { refreshMinutes, automaticRefresh, limit } = input;
	check(
		typeof refreshMinutes === "number" &&
			Number.isInteger(refreshMinutes) &&
			refreshMinutes >= 15 &&
			refreshMinutes <= 10080,
		"Choose a refresh interval between 15 minutes and 7 days.",
	);
	check(
		typeof limit === "number" &&
			Number.isInteger(limit) &&
			limit >= 1 &&
			limit <= 100,
		"Choose 1 to 100 pages.",
	);
	check(
		typeof automaticRefresh === "boolean",
		"Choose whether to enable scheduled checks.",
	);
	const config = {
		url: start.href,
		origin: start.origin,
		include,
		exclude,
		refreshMinutes,
		automaticRefresh,
		limit,
	};
	check(
		include.length && inScope(start, config),
		"Include the starting page and check your exclusions.",
	);
	return config;
}

type PlanRow = {
	generation: number;
	config: RefreshPlan;
	next_at: Date | null;
	last_job?: string;
};
async function enqueue(
	c: PoolClient,
	assistant: string,
	generation: number,
	plan: RefreshPlan,
) {
	const result = await c.query(
		"insert into uno.crawls(assistant_id,url,page_limit,refresh_generation,scope) values($1,$2,$3,$4,$5) on conflict do nothing returning id,state",
		[assistant, plan.url, plan.limit, generation, plan],
	);
	if (!result.rowCount) return null;
	const job = result.rows[0];
	await c.query(
		"update uno.refresh_plans set last_job=$2,next_at=case when $3 then now()+$4*interval '1 minute' else null end where assistant_id=$1",
		[assistant, job.id, plan.automaticRefresh, plan.refreshMinutes],
	);
	return job;
}

export async function enqueueDue(c: PoolClient) {
	// One job per assistant. Never overwrite a pending import or publish a result.
	const { rows } =
		await c.query(`select assistant_id,generation,config from uno.refresh_plans p
 where next_at<=now() and not exists(select 1 from uno.crawls j where j.assistant_id=p.assistant_id and j.state in ('queued','running'))
 order by next_at for update skip locked limit 1`);
	const due = rows[0];
	if (!due) return;
	const plan = parsePlan(due.config);
	if (plan.automaticRefresh)
		await enqueue(c, due.assistant_id, due.generation, plan);
}

export async function scheduleState(c: PoolClient, w: Workspace) {
	const plan = (
		await c.query<PlanRow>(
			"select generation,config,next_at,last_job from uno.refresh_plans where assistant_id=$1",
			[w.assistantId],
		)
	).rows[0];
	return plan
		? {
				generation: plan.generation,
				...plan.config,
				nextAt: plan.next_at,
				lastJob: plan.last_job,
			}
		: null;
}
export async function scheduleAction(
	c: PoolClient,
	w: Workspace,
	input: Record<string, unknown>,
	owner: boolean,
) {
	check(owner, "Only the installation owner can schedule website checks.", 403);
	const existing = (
		await c.query<PlanRow>(
			"select generation,config,next_at,last_job from uno.refresh_plans where assistant_id=$1 for update",
			[w.assistantId],
		)
	).rows[0];
	check(
		(existing?.generation ?? null) === input.expectedGeneration,
		"This schedule has changed. Refresh and try again.",
		409,
	);
	if (input.operation === "now") {
		check(existing, "Save a schedule first.", 409);
		check(
			await enqueue(c, w.assistantId, existing.generation, existing.config),
			"Another website check is in progress.",
			409,
		);
		return;
	}
	check(input.operation === "save", "Choose a schedule action.");
	const config = parsePlan(input);
	const generation = (existing?.generation ?? 0) + 1;
	await c.query(
		`insert into uno.refresh_plans(assistant_id,generation,config,next_at)
 values($1,$2,$3,case when $4 then now()+$5*interval '1 minute' else null end)
 on conflict(assistant_id) do update set generation=excluded.generation,config=excluded.config,next_at=excluded.next_at,last_job=null`,
		[
			w.assistantId,
			generation,
			config,
			config.automaticRefresh,
			config.refreshMinutes,
		],
	);
	await c.query(
		"update uno.crawls set state='cancelled',report=null where assistant_id=$1 and refresh_generation is not null and state in ('queued','running','ready')",
		[w.assistantId],
	);
}

export function comparePages(
	snapshot: Snapshot,
	pages: Page[],
	scope: RefreshPlan,
) {
	const saved = snapshot.sources.filter(
		(s) => s.url && inScope(target(s.url), scope),
	);
	const map = new Map(saved.map((item) => [item.url, item]));
	const urls = new Set(pages.map((item) => item.url));
	return {
		changes: pages.map((item) => {
			const source = map.get(item.url);
			return !source
				? "Added"
				: source.title === item.title && source.text === item.text
					? "Unchanged"
					: "Changed";
		}),
		missing: saved
			.filter((item) => !urls.has(item.url!))
			.map((item) => item.url),
		baseline: hash(snapshot.sources),
	};
}
export async function currentRefresh(
	c: PoolClient,
	w: Workspace,
	job: unknown,
) {
	const { rows } = await c.query(
		"select j.id,j.report,j.scope from uno.crawls j join uno.refresh_plans p on j.assistant_id=p.assistant_id and j.id=p.last_job and j.refresh_generation=p.generation where j.assistant_id=$1 and j.id=$2 and j.state='ready' and j.created_at>now()-interval '1 day'",
		[w.assistantId, id(job)],
	);
	check(
		rows[0],
		"These pages have expired or a newer check is available. Refresh and review the latest results.",
		409,
	);
	return comparePages(w.draft, rows[0].report.pages, rows[0].scope);
}
