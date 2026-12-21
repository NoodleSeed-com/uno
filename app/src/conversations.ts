import type { PoolClient } from "pg";
import { check, hash, id, mac, parseDraft, text } from "./contracts.ts";
import { save, type Workspace } from "./db.ts";
import type { Account } from "./team.ts";
import { sealPrivate, reveal } from "./insights.ts";

function identity(account: Account) {
	return mac("reviewer:" + (account.id ?? "owner"));
}
function noteRef(sid: string, actor: string) {
	return "private-note:" + actor + ":" + sid;
}
const expired = "This conversation is no longer available. Refresh the inbox.";
const changed =
	"This conversation changed. Refresh and review the latest messages.";
const paused =
	"The team took over. Refresh the conversation before continuing.";

export async function threadViews(
	c: PoolClient,
	embed: string,
	account: Account,
	sids: string[],
	activation: string,
) {
	const views = new Map<
		string,
		{
			mode: string;
			revision: number;
			personalRevision: number;
			resolved: boolean;
			note: string;
			active: boolean;
			replies: { text: string; at: string }[];
		}
	>();
	if (!sids.length) return views;
	const actor = identity(account);
	const threads = await c.query(
		`select t.sid,t.mode,t.revision,t.activation,t.archived,n.revision as personal,n.note,n.resolved
 from uno.review_threads t join uno.turns a on a.request_key=t.anchor
 join uno.visitors v on v.sid=t.sid and not v.withdrawn and v.activation=t.activation
 left join uno.review_notes n on n.sid=t.sid and n.actor=$2
 where t.embed_id=$1 and t.sid=any($3::text[]) and a.transcript is not null
 and a.created_at>now()-interval '30 days'`,
		[embed, actor, sids],
	);
	for (const row of threads.rows)
		views.set(row.sid, {
			mode: row.mode,
			revision: row.revision,
			active: !row.archived && row.activation === activation,
			personalRevision: row.personal ?? 0,
			resolved: !!row.resolved,
			note: row.note ? reveal(noteRef(row.sid, actor), row.note).text : "",
			replies: [],
		});
	const replies = await c.query(
		`select sid,request_id,created_at,payload from uno.review_events where sid=any($1::text[]) and kind='reply' order by seq desc limit 500`,
		[[...views.keys()]],
	);
	for (const r of replies.rows)
		views.get(r.sid)?.replies.unshift({
			text: reveal(r.sid + ":" + r.request_id, r.payload).text,
			at: r.created_at.toISOString(),
		});
	return views;
}
export async function attachReview(
	c: PoolClient,
	embed: string,
	sid: string,
	activation: string,
	key: string,
) {
	await c.query(
		"insert into uno.review_threads(sid,embed_id,activation,anchor) values($1,$2,$3,$4) on conflict(sid) do nothing",
		[sid, embed, activation, key],
	);
}
// Only the session that accepted the current notice can read human replies.
// Visitor polling never returns private notes, account identities or operator receipts.
export async function handoff(
	c: PoolClient,
	embed: string,
	sid: string,
	target: string,
	origin: string,
	notice: string,
	input: Record<string, unknown>,
) {
	const found = await c.query(
		`select t.mode,t.revision from uno.review_threads t join uno.visitors v on v.sid=t.sid
 join uno.turns a on a.request_key=t.anchor
 where t.sid=$1 and t.embed_id=$2 and t.activation=$3 and v.origin=$4 and v.activation=$3
 and v.notice=$5 and not t.archived and not v.withdrawn and a.transcript is not null and a.created_at>now()-interval '30 days'
 for update of t`,
		[sid, embed, target, origin, notice],
	);
	const row = found.rows[0];
	check(row, expired, 403);
	if (input.requestTeam === true && row.mode === "assistant") {
		check(input.revision === row.revision, changed, 409);
		await c.query(
			"update uno.review_threads set mode='requested',revision=revision+1 where sid=$1",
			[sid],
		);
		row.mode = "requested";
		row.revision++;
	}
	if (input.resume === true) {
		check(input.requestTeam !== true);
		const data = await c.query(
			`select * from (
   select request_key as ref,created_at,transcript as payload,false as human from uno.turns where sid=$1 and activation=$2 and embed_id=$3 and state in ('completed','waiting') and transcript is not null
   union all select request_id::text,created_at,payload,true from uno.review_events where sid=$1 and kind='reply'
   ) transcript where created_at>now()-interval '30 days' order by created_at desc limit 50`,
			[sid, target, embed],
		);
		const history: { role: string; text: string }[] = [];
		for (const r of data.rows.reverse()) {
			if (r.human)
				history.push({
					role: "team",
					text: reveal(sid + ":" + r.ref, r.payload).text,
				});
			else {
				const turn = reveal(r.ref, r.payload);
				history.push({ role: "visitor", text: turn.question });
				if (turn.answer) history.push({ role: "assistant", text: turn.answer });
			}
		}
		const cursor = (
			await c.query(
				"select coalesce(max(seq),0)::text as last from uno.review_events where sid=$1 and kind='reply'",
				[sid],
			)
		).rows[0].last;
		return { mode: row.mode, revision: row.revision, cursor, history };
	}
	const after = input.after ?? "0";
	check(typeof after === "string" && /^\d{1,18}$/.test(after));
	const replies = await c.query(
		"select request_id,payload,seq::text as cursor from uno.review_events where sid=$1 and kind='reply' and seq>$2 order by seq limit 30",
		[sid, after],
	);
	return {
		mode: row.mode,
		revision: row.revision,
		replies: replies.rows.map((r) => ({
			cursor: r.cursor,
			text: reveal(sid + ":" + r.request_id, r.payload).text,
		})),
	};
}
export async function mode(c: PoolClient, sid: string, lock = false) {
	const r = await c.query(
		`select t.mode from uno.review_threads t join uno.turns a on t.anchor=a.request_key
 where t.sid=$1 and a.created_at>now()-interval '30 days'` +
			(lock ? " for update of t" : ""),
		[sid],
	);
	return r.rows[0]?.mode ?? "assistant";
}
export async function requireBot(c: PoolClient, sid: string) {
	check((await mode(c, sid, true)) === "assistant", paused, 409);
}
// Both paths require a completed exchange. Only the operator-authored FAQ is copied.
export async function saveCorrection(
	c: PoolClient,
	w: Workspace,
	input: Record<string, unknown>,
	source: "conversation" | "Test",
) {
	check(input.approved === true, "Approve this exact correction first.", 403);
	check(
		input.revision === w.revision,
		"The knowledge draft changed. Review it before saving again.",
		409,
	);
	const question = text(input.question, 120),
		answer = text(input.answer, 1000);
	const normalize = (s: string) =>
		s.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
	const faqs = [...w.draft.faqs];
	const index = faqs.findIndex(
		(f) => normalize(f.question) === normalize(question),
	);
	if (index >= 0) {
		check(
			input.replace === true,
			"That question already exists. Review and explicitly approve replacing it.",
			409,
		);
		faqs[index] = { question, answer };
	} else {
		check(
			faqs.length < 60,
			"Your draft has 60 FAQs. Remove one before saving this correction.",
			409,
		);
		faqs.push({ question, answer });
	}
	w.draft = parseDraft({ ...w.draft, faqs });
	w.revision++;
	w.test = null;
	await save(
		c,
		w,
		"Knowledge",
		"Saved a reviewed " +
			source +
			" correction to draft revision " +
			w.revision,
	);
}

export async function reviewAction(
	c: PoolClient,
	w: Workspace,
	account: Account,
	input: Record<string, unknown>,
) {
	const ref = text(input.turn, 128),
		actor = identity(account),
		operation = id(input.operation);
	const kind = text(input.kind, 20);
	check(
		[
			"note",
			"resolve",
			"reopen",
			"takeover",
			"resume",
			"reply",
			"correction",
		].includes(kind),
	);
	const q = await c.query(
		`select r.request_key,r.sid,r.transcript,r.state,t.activation,t.archived,t.mode,t.revision from uno.turns r
 join uno.review_threads t on t.sid=r.sid and t.embed_id=r.embed_id and t.activation=r.activation
 join uno.turns a on a.request_key=t.anchor
 join uno.visitors v on v.sid=t.sid and not v.withdrawn and v.activation=t.activation
 where r.request_key=$1 and r.embed_id=$2 and r.transcript is not null and a.transcript is not null
 and least(a.created_at,r.created_at)>clock_timestamp()-interval '30 days' for update of t`,
		[ref, w.embedId],
	);
	const row = q.rows[0];
	check(row, expired, 404);
	const sid = row.sid,
		fingerprint = mac("operation:" + hash(input));
	const prior = await c.query(
		"select fingerprint from uno.review_events where sid=$1 and actor=$2 and request_id=$3",
		[sid, actor, operation],
	);
	if (prior.rowCount) {
		check(
			prior.rows[0].fingerprint === fingerprint,
			"Use a new action for different content.",
			409,
		);
		return;
	}
	let payload = null;
	if (kind === "note" || kind === "resolve" || kind === "reopen") {
		await c.query(
			"insert into uno.review_notes(sid,actor) values($1,$2) on conflict do nothing",
			[sid, actor],
		);
		const note = kind === "note" ? text(input.text, 2000, 0) : "";
		check(Number.isSafeInteger(input.revision));
		const change = await c.query(
			`update uno.review_notes set
   note=case when $3='note' then $4 else note end,
   resolved=case when $3='note' then resolved else $3='resolve' end,
   revision=revision+1 where sid=$1 and actor=$2 and revision=$5`,
			[
				sid,
				actor,
				kind,
				note ? sealPrivate(noteRef(sid, actor), { text: note }) : null,
				input.revision,
			],
		);
		check(change.rowCount, changed, 409);
	} else if (kind === "correction") {
		const turn = reveal(ref, row.transcript);
		check(
			"workspaceOwner" in account ? account.workspaceOwner : account.owner,
			"Only the workspace owner can approve knowledge corrections.",
			403,
		);
		check(
			row.state === "completed" && turn.question && turn.answer && !turn.human,
			"Choose a complete retained answer.",
			409,
		);
		await saveCorrection(c, w, input, "conversation");
	} else {
		check(
			!row.archived &&
				w.live?.snapshot.retainConversations &&
				row.activation === w.activation,
			"This is a past version. Live replies are closed.",
			409,
		);
		check(input.revision === row.revision, changed, 409);
		if (kind === "reply") {
			check(
				row.mode === "team" && input.approved === true,
				"Take over and confirm the reply first.",
				409,
			);
			payload = sealPrivate(sid + ":" + operation, {
				text: text(input.text, 2000),
			});
		} else if (kind === "takeover") check(row.mode !== "team", changed, 409);
		else check(row.mode !== "assistant", changed, 409);
		await c.query(
			"update uno.review_threads set mode=$2,revision=revision+1 where sid=$1",
			[sid, kind === "resume" ? "assistant" : "team"],
		);
	}
	await c.query(
		"insert into uno.review_events(sid,actor,request_id,kind,fingerprint,payload) values($1,$2,$3,$4,$5,$6)",
		[sid, actor, operation, kind, fingerprint, payload],
	);
}
