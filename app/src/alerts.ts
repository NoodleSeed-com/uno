import type { PoolClient } from "pg";
import { createHmac } from "node:crypto";
import { check, id, mac, text } from "./contracts.ts";
import { transaction, type Workspace } from "./db.ts";
import { authorize, type WorkspaceAccount } from "./team.ts";
const attention = ["request", "handoff", "phone"],
	releases = ["release", "disabled"];
function allowed(a: WorkspaceAccount) {
	return [
		...(a.permissions.review ? attention : []),
		...(a.permissions.edit ? ["knowledge"] : []),
		...releases,
	];
}
function actor(a: WorkspaceAccount) {
	return mac("alert:" + (a.id ?? "installation"));
}
function destination(space: string) {
	if (process.env.UNO_ALERT_WORKSPACE !== space) return null;
	const secret = process.env.UNO_ALERT_SECRET ?? "",
		url = process.env.UNO_ALERT_URL ?? "";
	if (!URL.canParse(url) || secret.length < 32) return null;
	const dst = new URL(url);
	if (dst.protocol !== "https:" || dst.username || dst.password || dst.hash)
		return null;
	return {
		url,
		secret,
		binding: mac("delivery:" + space + ":" + url + ":" + secret),
		host: dst.host,
	};
}
async function preferences(c: PoolClient, w: Workspace, a: WorkspaceAccount) {
	const available = allowed(a),
		who = actor(a);
	const stored = (
		await c.query(
			"select kinds from uno.alert_preferences where assistant_id=$1 and actor=$2",
			[w.assistantId, who],
		)
	).rows[0];
	const kinds = available.filter((k) => !stored || stored.kinds.includes(k));
	return { who, kinds, available };
}
async function counts(
	c: PoolClient,
	assistant: string,
	who: string,
	kinds: string[],
) {
	const { rows } = await c.query(
		`select count(*) filter(where not coalesce(m.archived,false) and not coalesce(m.seen,false))::int as unseen,
 count(*) filter(where not coalesce(m.archived,false) and not coalesce(m.is_read,false))::int as unread
 from uno.alerts e left join uno.alert_marks m on m.event_id=e.id and m.actor=$2 where e.assistant_id=$1 and e.kind=any($3::text[]) and e.created_at>=now()-interval '30 days'`,
		[assistant, who, kinds],
	);
	return rows[0];
}
export async function badge(c: PoolClient, w: Workspace, a: WorkspaceAccount) {
	const { kinds, who } = await preferences(c, w, a);
	return counts(c, w.assistantId, who, kinds);
}
export async function alerts(
	c: PoolClient,
	w: Workspace,
	raw: string,
	path: string,
	input: Record<string, unknown>,
) {
	const a = await authorize(
		c,
		w,
		raw,
		path === "/api/alerts/delivery" ? "manage" : "view",
	);
	const { who, available, kinds } = await preferences(c, w, a);
	const target = a.permissions.manage ? destination(w.workspaceId) : null;
	const action = path.slice("/api/alerts/".length);
	if (action === "preferences" || action === "delivery") {
		const selected = input.kinds;
		check(
			Array.isArray(selected) &&
				selected.length <= available.length &&
				selected.every((k) => available.includes(k)) &&
				new Set(selected).size === selected.length,
		);
		if (action === "preferences") {
			await c.query(
				"insert into uno.alert_preferences(assistant_id,actor,kinds) values($1,$2,$3) on conflict(assistant_id,actor) do update set kinds=excluded.kinds",
				[w.assistantId, who, selected],
			);
			kinds.splice(0, kinds.length, ...selected);
		} else {
			check(
				a.permissions.manage && input.confirm === true,
				"Review the destination before saving.",
				403,
			);
			if (!selected.length)
				await c.query("delete from uno.alert_delivery where assistant_id=$1", [
					w.assistantId,
				]);
			else {
				check(
					target && target.binding === input.binding,
					"Destination changed. Refresh before enabling.",
					409,
				);
				await c.query(
					"insert into uno.alert_delivery(assistant_id,kinds,binding) values($1,$2,$3) on conflict(assistant_id) do update set kinds=excluded.kinds,binding=excluded.binding",
					[w.assistantId, selected, target.binding],
				);
			}
			await c.query(
				"update uno.alerts set delivery='cancelled' where assistant_id=$1 and delivery='queued'",
				[w.assistantId],
			);
		}
	} else if (action === "mark") {
		const change = text(input.change, 12);
		check(["read", "unread", "archive", "restore", "seen"].includes(change));
		const ids = input.ids;
		check(Array.isArray(ids) && ids.length > 0 && ids.length <= 20);
		const result = await c.query(
			`insert into uno.alert_marks as m(event_id,actor,seen,is_read,archived)
   select e.id,$2,true,$5='read',$5='archive' from uno.alerts e where e.assistant_id=$1 and e.kind=any($3::text[])
   and e.id=any($4::uuid[]) and e.created_at>=now()-interval '30 days'
   on conflict(event_id,actor) do update set seen=true,
   is_read=case when $5='read' then true when $5='unread' then false else m.is_read end,
   archived=case when $5='archive' then true when $5='restore' then false else m.archived end`,
			[w.assistantId, who, kinds, ids.map(id), change],
		);
		check(
			result.rowCount === ids.length,
			"One or more notifications expired. Refresh and try again.",
			409,
		);
	} else
		check(
			action === "list" || action === "count",
			"Unknown notification action.",
			404,
		);
	const totals = await counts(c, w.assistantId, who, kinds);
	if (action === "count") return totals;
	const filter = text(input.filter ?? "all", 12),
		page = input.page ?? 0;
	check(
		["all", "unread", "archived"].includes(filter) &&
			typeof page === "number" &&
			Number.isSafeInteger(page) &&
			page >= 0 &&
			page < 10000,
	);
	const events = (
		await c.query(
			`select e.id,e.kind,e.created_at as at,coalesce(m.is_read,false) as read,coalesce(m.archived,false) as archived,
 case when $6::boolean then e.delivery else null end as delivery
 from uno.alerts e left join uno.alert_marks m on m.event_id=e.id and m.actor=$2
 where e.assistant_id=$1 and e.kind=any($3::text[]) and e.created_at>=now()-interval '30 days'
 and coalesce(m.archived,false)=($4='archived') and ($4<>'unread' or not coalesce(m.is_read,false))
 order by e.created_at desc,e.id desc limit 11 offset $5`,
			[w.assistantId, who, kinds, filter, page * 10, a.permissions.manage],
		)
	).rows;
	const dest = a.permissions.manage
		? (
				await c.query(
					"select kinds,binding from uno.alert_delivery where assistant_id=$1",
					[w.assistantId],
				)
			).rows[0]
		: null;
	return {
		...totals,
		events: events.slice(0, 10),
		more: events.length > 10,
		available,
		kinds,
		...(a.permissions.manage
			? {
					destination: {
						host: target?.host,
						binding: target?.binding,
						selected:
							dest && dest.binding === target?.binding ? dest.kinds : [],
						stale: !!dest && dest.binding !== target?.binding,
					},
				}
			: {}),
	};
}
// An administrator must provision a single destination outside the app, then opt in
// per assistant. Keys, URLs and customer content are never included in event bodies.
export async function deliverAlert() {
	const space = process.env.UNO_ALERT_WORKSPACE;
	if (!space || !/^[\da-f-]{36}$/.test(space)) return;
	const target = destination(space);
	if (!target) return;
	const row = await transaction(async (c) => {
		const item = (
			await c.query(
				`select e.id,e.kind,e.created_at as at,e.assistant_id as assistant,e.attempts from uno.alerts e
 join uno.assistants a on e.assistant_id=a.id join uno.alert_delivery d on d.assistant_id=e.assistant_id
 where a.space_id=$1 and e.delivery='queued' and e.attempts<4 and e.next_at<=now() and e.kind=any(d.kinds)
 and d.binding=$2 and e.created_at>now()-interval '24 hours' order by e.next_at limit 1 for update of e skip locked`,
				[space, target.binding],
			)
		).rows[0];
		if (item)
			await c.query(
				"update uno.alerts set attempts=attempts+1,next_at=now()+interval '60 seconds' where id=$1",
				[item.id],
			);
		return item;
	});
	if (!row) return;
	const { attempts, ...event } = row;
	const payload = JSON.stringify({ version: 1, ...event });
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature = createHmac("sha256", target.secret)
		.update(timestamp + "." + payload)
		.digest("hex");
	let state = "failed";
	try {
		const result = await fetch(target.url, {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(6000),
			body: payload,
			headers: {
				"content-type": "application/json",
				"x-uno-signature": signature,
				"x-uno-timestamp": timestamp,
				"idempotency-key": event.id,
			},
		});
		state = result.ok
			? "accepted"
			: result.status === 429 || result.status >= 500
				? "queued"
				: "failed";
		await result.body?.cancel().catch(() => {});
	} catch {
		state = "queued";
	}
	if (state === "queued" && attempts >= 3) state = "failed";
	await transaction(async (c) => {
		await c.query(
			`update uno.alerts set delivery=$2,next_at=now()+$3*interval '1 second'
 where id=$1 and delivery='queued' and attempts=$4`,
			[event.id, state, Math.pow(4, attempts + 1), attempts + 1],
		);
	});
}
