import type { PoolClient } from "pg";
import { check, id, text } from "./contracts.ts";
import type { Workspace } from "./db.ts";
import { authorize } from "./team.ts";
import { reveal } from "./insights.ts";
const day = 86400000;
function ymd(value: unknown) {
	const s = text(value, 10);
	const t = Date.parse(s + "T00:00:00.000Z");
	check(
		/^\d{4}-\d{2}-\d{2}$/.test(s) &&
			Number.isFinite(t) &&
			new Date(t).toISOString().slice(0, 10) === s,
		"Choose a valid date.",
	);
	return t;
}
function range(input: Record<string, unknown>) {
	const today = Math.floor(Date.now() / day) * day;
	const end = input.end ? ymd(input.end) : today,
		start = input.start ? ymd(input.start) : today - 29 * day;
	const page = input.page ?? 0;
	check(
		start >= today - 29 * day && start <= end && end <= today,
		"Select dates within the last 30 days.",
	);
	check(
		typeof page === "number" &&
			Number.isSafeInteger(page) &&
			page >= 0 &&
			page <= 10000,
		"Invalid page.",
	);
	return { start: new Date(start), end: new Date(end + day), page };
}
const pageSize = 20;
const condition = `space_id=$1 and ($2::uuid is null or assistant=$2) and at>=$3 and at<$4 and at>now()-interval '30 days'
 and ($5='all' or channel=$5) and environment=$6`;
export async function reporting(
	c: PoolClient,
	w: Workspace,
	raw: string,
	path: string,
	input: Record<string, unknown>,
) {
	const records = path === "/api/insights/records",
		requests = path === "/api/insights/requests";
	check(
		records || requests || path === "/api/insights/summary",
		"Unknown report.",
		404,
	);
	await authorize(c, w, raw, records || requests ? "review" : "view");
	const { start, end, page } = range(input);
	if (requests) {
		const status = input.status ?? "all";
		check(
			["all", "new", "handled"].includes(String(status)) &&
				typeof status === "string",
		);
		const result = await c.query(
			`select id,created_at as at,state as status,request_key,payload from uno.contacts
  where embed_id=$1 and payload is not null and created_at >= $2 and created_at < $3 and created_at>=now()-interval '30 days'
  and ($4='all' or state=$4) order by created_at desc,id desc limit 21 offset $5`,
			[w.embedId, start, end, status, page * pageSize],
		);
		return {
			page,
			more: result.rows.length > pageSize,
			contacts: result.rows.slice(0, pageSize).map((r) => ({
				id: r.id,
				at: r.at,
				status: r.status,
				...reveal("contact:" + r.request_key, r.payload),
			})),
		};
	}
	const channel = text(input.channel ?? "all", 12),
		environment = text(input.environment ?? "live", 8);
	check(
		["all", "website", "whatsapp", "shopify"].includes(channel) &&
			["test", "live"].includes(environment),
	);
	check(
		environment === "live" || channel === "all" || channel === "website",
		"Test covers private questions only.",
	);
	const assistant =
		input.assistant === "all" ? null : id(input.assistant ?? w.assistantId);
	if (assistant)
		check(
			(
				await c.query(
					"select 1 from uno.assistants where id=$1 and space_id=$2",
					[assistant, w.workspaceId],
				)
			).rowCount,
			"Select an assistant in this workspace.",
			403,
		);
	const params = [w.workspaceId, assistant, start, end, channel, environment];
	if (records) {
		const data = await c.query(
			`select assistant,at,channel,kind,status from uno.report_activity where ${condition} order by at desc,kind,assistant,ref limit 21 offset $7`,
			[...params, page * pageSize],
		);
		return {
			page,
			more: data.rows.length > pageSize,
			records: data.rows.slice(0, pageSize),
		};
	}
	const result = await c.query(
		`select to_char(at at time zone 'UTC','YYYY-MM-DD') as date,kind,status,channel,count(*)::int as count from uno.report_activity where ${condition} group by 1,2,3,4 order by 1`,
		params,
	);
	const totals = await c.query(
		`select count(distinct (assistant,channel,sid)) filter(where sid is not null and kind in ('question','message'))::int as sessions from uno.report_activity where ${condition}`,
		params,
	);
	const started = (await c.query("select started_at from uno.report_start"))
		.rows[0].started_at;
	const daily: Array<{
		date: string;
		messages: number;
		requests: number;
		checkouts: number;
		gaps: number;
	}> = [];
	for (let t = start.getTime(); t < end.getTime(); t += day)
		daily.push({
			date: new Date(t).toISOString().slice(0, 10),
			messages: 0,
			requests: 0,
			checkouts: 0,
			gaps: 0,
		});
	const counts = {
		sessions: environment === "test" ? null : totals.rows[0].sessions,
		messages: 0,
		completed: 0,
		unknown: 0,
		gaps: 0,
		requests: 0,
		handled: 0,
		team: 0,
		carts: 0,
		checkouts: 0,
		verifications: 0,
		unconfirmed: 0,
	};
	for (const { date, kind, status, count } of result.rows) {
		const d = daily.find((v) => v.date === date)!;
		if (kind === "question" || kind === "message") {
			counts.messages += count;
			d.messages += count;
			if (
				kind === "question" &&
				[
					"answered",
					"missing",
					"conflict",
					"partial",
					"completed",
					"action",
					"unknown_evidence",
				].includes(status)
			)
				counts.completed += count;
			if (
				["missing", "conflict", "partial", "unknown_evidence"].includes(status)
			) {
				counts.gaps += count;
				d.gaps += count;
			}
			if (kind === "question" && status === "completed")
				counts.unknown += count;
		} else if (kind === "request") {
			counts.requests += count;
			d.requests += count;
			if (status === "handled") counts.handled += count;
		} else if (kind === "team") {
			counts.team += count;
		} else if (status !== "completed") {
			counts.unconfirmed += count;
		} else if (kind === "checkout") {
			counts.checkouts += count;
			d.checkouts += count;
		} else if (kind === "verify") counts.verifications += count;
		else if (["add", "change", "remove"].includes(kind)) counts.carts += count;
	}
	return {
		environment,
		channel,
		counts,
		daily,
		started,
		breakdown: result.rows,
	};
}
