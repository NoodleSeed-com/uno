import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import type { PoolClient } from "pg";
import { transaction, serving, limit, type Workspace } from "./db.ts";
import { mac, check, text, id, hash, type Snapshot } from "./contracts.ts";
import { permitted, reply } from "./runtime.ts";
import {
	phoneConfig,
	phoneList,
	sendText,
	type MetaBatch,
} from "./connectors/whatsapp.ts";
import { reveal, sealPrivate } from "./insights.ts";
import { authorize, type WorkspaceAccount } from "./team.ts";

type Message = MetaBatch["messages"][number];
// Keep the durable delivery queue compatible with previous installations.
const key = () => Buffer.from(mac("uno/queue/v1"), "hex");
function seal(ref: string, m: Message) {
	const nonce = randomBytes(12),
		cipher = createCipheriv("aes-256-gcm", key(), nonce);
	cipher.setAAD(Buffer.from(ref));
	const body = Buffer.concat([
		cipher.update(JSON.stringify(m), "utf8"),
		cipher.final(),
	]);
	return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
}
function unseal(s: string, ref: string): Message {
	const v = Buffer.from(s, "base64"),
		cipher = createDecipheriv("aes-256-gcm", key(), v.subarray(0, 12));
	cipher.setAuthTag(v.subarray(12, 28));
	cipher.setAAD(Buffer.from(ref));
	return JSON.parse(
		Buffer.concat([cipher.update(v.subarray(28)), cipher.final()]).toString(
			"utf8",
		),
	);
}
type Job = {
	event_id: string;
	sender: string;
	activation: string;
	payload: string;
	kind: string;
	embed_id: string;
	phone_key: string;
	thread_id?: string;
	author?: string;
};
const day = 24 * 3600000;
const validTime = (at: number) =>
	Number.isFinite(at) && at <= Date.now() + 30000 && Date.now() < at + day;
const senderRef = (key: string, sender: string) =>
	mac(key === "default" ? "wa:" + sender : "wa-number:" + key + ":" + sender);
const eventRef = (key: string, event: string) =>
	mac(key === "default" ? "in:" + event : "in-number:" + key + ":" + event);
const providerRef = (key: string, provider: string) =>
	mac(key === "default" ? provider : "delivery:" + key + ":" + provider);
const currentLabel = (d: Snapshot) => d.whatsappNumber ?? "default";
const stale =
	"This conversation changed. Refresh and review the latest messages.";
const consent =
	"To talk with our team, reply AGREE. Your number and new messages will be saved for up to 30 days so the team can reply. Only attachment types are shown. Reply CANCEL to return to automated answers or STOP to opt out and erase this chat.";
const askTeam =
	/^(?:human|team|agent|(?:talk|speak) to (?:a |an )?(?:human|agent|person))[.!?]?$/i;
const rank = ["accepted", "sent", "failed", "delivered", "read"];
const guard = async (c: PoolClient, ref: string) => {
	await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [ref]);
};
const suppress = async (c: PoolClient, sender: string) => {
	await c.query(
		"update uno.inbox set state='suppressed',payload=null where sender=$1 and state in ('queued','running')",
		[sender],
	);
};
export function checkPhone(d: Snapshot, space: string) {
	if (!d.whatsapp) return;
	const cfg = phoneConfig(d.whatsappNumber);
	check(
		cfg && (!cfg.workspaceId || cfg.workspaceId === space),
		"Choose a WhatsApp number configured for this workspace.",
		409,
	);
	check(
		d.whatsappMedia !== "handoff" || cfg.team,
		"Enable team replies before routing attachments to your team.",
		409,
	);
}
export async function approvePhone(
	c: PoolClient,
	w: Workspace,
	raw: string,
	d: Snapshot,
) {
	const prior = w.draft;
	if (
		d.whatsapp === prior.whatsapp &&
		currentLabel(d) === currentLabel(prior) &&
		(d.whatsappMedia ?? "ignore") === (prior.whatsappMedia ?? "ignore")
	)
		return;
	await authorize(c, w, raw, "manage");
	checkPhone(d, w.workspaceId);
}

async function routed(c: PoolClient, key: string) {
	const cfg = phoneConfig(key);
	if (!cfg) return;
	const { rows } = await c.query(
		"select data->>'embedId' as embed,space_id from uno.assistants where data#>>'{live,snapshot,whatsapp}'='true' and coalesce(data#>>'{live,snapshot,whatsappNumber}','default')=$1 for share",
		[key],
	);
	if (!rows.length || (cfg.workspaceId && rows[0].space_id !== cfg.workspaceId))
		return;
	const w = await serving(c, false, rows[0].embed);
	if (!w.live?.snapshot.whatsapp || currentLabel(w.live.snapshot) !== key)
		return;
	try {
		permitted(w.live);
	} catch {
		return;
	}
	return w;
}
async function history(
	c: PoolClient,
	thread: string,
	event: string,
	who: string,
	s: string,
) {
	const encrypted = sealPrivate("wa:" + who + ":" + event, { text: s });
	if (who === "customer")
		await c.query(
			"insert into uno.wa_exchanges(event_id,thread_id,customer) values($1,$2,$3)",
			[event, thread, encrypted],
		);
	else
		await c.query(
			"insert into uno.wa_exchanges(event_id,thread_id,answer) values($1,$2,$3) on conflict(event_id) do update set answer=excluded.answer",
			[event, thread, encrypted],
		);
}
async function acceptMessage(c: PoolClient, m: Message) {
	if (!validTime(m.at)) return;
	const key = m.number ?? "default",
		cfg = phoneConfig(key);
	if (!cfg) return;
	const w = await routed(c, key);
	const sender = senderRef(key, m.from),
		event = eventRef(key, m.id);
	await guard(c, sender);
	const cmd = m.text.trim().toLowerCase(),
		stop = ["stop", "unsubscribe", "delete"].includes(cmd);
	const marked = await c.query(
		"insert into uno.inbox(event_id,sender,activation,state,embed_id,phone_key) values($1,$2,coalesce($3::uuid,gen_random_uuid()),'ignored',$4,$5) on conflict do nothing",
		[event, sender, w?.activation, w?.embedId, key],
	);
	if (!marked.rowCount) return;
	if (stop || cmd === "start") {
		// Out-of-order consent commands cannot opt someone back in. Provider clocks have one-second resolution, so ties follow callback order.
		const latest = await c.query(
			"insert into uno.wa_preferences(sender,at,stop) values($1,$2,$3) on conflict(sender) do update set at=excluded.at,stop=excluded.stop where uno.wa_preferences.at<=excluded.at",
			[sender, new Date(m.at), stop],
		);
		await c.query("update uno.inbox set state='preference' where event_id=$1", [
			event,
		]);
		if (!latest.rowCount) return;
		if (!stop)
			await c.query("delete from uno.optout where sender=$1", [sender]);
		else {
			await c.query(
				"insert into uno.optout values($1) on conflict do nothing",
				[sender],
			);
			await suppress(c, sender);
			await c.query("delete from uno.wa_threads where sender=$1", [sender]);
		}
		return;
	}
	if (!w?.live || m.text.length > 2000) return;
	if (
		(await c.query("select 1 from uno.optout where sender=$1", [sender]))
			.rowCount
	) {
		await c.query("update uno.inbox set state='suppressed' where event_id=$1", [
			event,
		]);
		return;
	}
	let state = "queued",
		kind = "bot",
		payload = m;
	let t = cfg.team
		? (
				await c.query(
					"select * from uno.wa_threads where sender=$1 and embed_id=$2 and activation=$3 for update",
					[sender, w.embedId, w.activation],
				)
			).rows[0]
		: undefined;
	if (
		t &&
		((!t.consented_at && !validTime(t.received_at.getTime())) ||
			(t.consented_at && t.consented_at.getTime() + 30 * day <= Date.now()))
	) {
		await c.query("delete from uno.wa_threads where id=$1", [t.id]);
		t = undefined;
	}
	if (cfg.team) {
		const request = askTeam.test(cmd),
			when = new Date(m.at);
		// Delayed callbacks from before the consent boundary must stay outside history.
		if (
			t?.consented_at &&
			when.getTime() < Math.floor(t.consented_at.getTime() / 1000) * 1000
		)
			return;
		if (!t && (cmd === "agree" || cmd === "cancel")) return;
		if (request && !t) {
			t = (
				await c.query(
					"insert into uno.wa_threads(sender,embed_id,activation,binding,mode,received_at) values($1,$2,$3,$4,'consent',$5) returning *",
					[sender, w.embedId, w.activation, key, when],
				)
			).rows[0];
		}
		if (t && !t.consented_at) {
			if (request) {
				await suppress(c, sender);
				kind = "notice";
				payload = { ...m, text: consent };
			} else if (
				cmd === "agree" &&
				when >= t.received_at &&
				(
					await c.query(
						"select 1 from uno.inbox where thread_id=$1 and kind='notice' and state in ('accepted','sent','delivered','read')",
						[t.id],
					)
				).rowCount
			) {
				await suppress(c, sender);
				await c.query(
					"update uno.wa_threads set address=$1,consented_at=$2,mode='requested',received_at=$2,updated_at=now(),revision=revision+1 where id=$3",
					[sealPrivate("wa-address:" + t.id, { from: m.from }), when, t.id],
				);
				state = "requested";
				await history(
					c,
					t.id,
					event,
					"customer",
					"Agreed to team review and requested a person.",
				);
			} else if (cmd === "cancel") {
				await suppress(c, sender);
				await c.query("delete from uno.wa_threads where id=$1", [t.id]);
				t = undefined;
				state = "preference";
			} else state = "waiting";
		} else if (t) {
			const escalate =
				request || (m.media && w.live.snapshot.whatsappMedia === "handoff");
			const mode = escalate && t.mode === "assistant" ? "requested" : t.mode;
			if (escalate && t.mode === "assistant") await suppress(c, sender);
			if (m.media && !escalate) state = "media";
			else {
				await c.query(
					"update uno.wa_threads set mode=$2,received_at=greatest(received_at,$3),updated_at=now(),revision=revision+1 where id=$1",
					[t.id, mode, when],
				);
				await history(
					c,
					t.id,
					event,
					"customer",
					m.media
						? "Attachment received (" + m.media + "). File not stored."
						: m.text,
				);
				if (mode !== "assistant")
					state = mode === "requested" ? "requested" : "waiting";
			}
		} else if (m.media) state = "media";
	}
	await c.query(
		"update uno.inbox set state=$1,kind=$2,payload=$3,thread_id=$4 where event_id=$5",
		[
			state,
			kind,
			state === "queued" ? seal(event, payload) : null,
			t?.id,
			event,
		],
	);
}
export async function receive(batch: MetaBatch) {
	await transaction(async (c) => {
		for (const item of batch.statuses) {
			const ix = rank.indexOf(item.status);
			if (ix < 1) continue;
			const provider = providerRef(item.number ?? "default", item.id);
			await guard(c, provider);
			await c.query(
				"insert into uno.delivery(provider_id,state,rank) values($1,$2,$3) on conflict(provider_id) do update set state=excluded.state,rank=excluded.rank where uno.delivery.rank<excluded.rank",
				[provider, item.status, ix],
			);
			await c.query(
				"update uno.inbox set state=$2 where provider_id=$1 and state=any($3)",
				[provider, item.status, rank.slice(0, ix)],
			);
		}
		for (const m of batch.messages) await acceptMessage(c, m);
	});
}

// Recheck the active grant immediately before the one-way transition to sending.
// A worker never retries a delivery with unknown provider acceptance.
async function authorizeJob(job: Job, m: Message, claim = false) {
	return transaction(async (c) => {
		const w = await serving(c, claim, job.embed_id);
		check(
			w.live?.snapshot.whatsapp &&
				w.activation === job.activation &&
				currentLabel(w.live.snapshot) === job.phone_key &&
				validTime(m.at),
			"Channel is inactive.",
			403,
		);
		permitted(w.live);
		await guard(c, job.sender);
		const row = (
			await c.query(
				"select * from uno.inbox where event_id=$1 and state='running' and lease_until>now() and not exists (select 1 from uno.optout where sender=$2) for update",
				[job.event_id, job.sender],
			)
		).rows[0];
		check(row, "Message unavailable.", 403);
		const t = (
			await c.query(
				"select * from uno.wa_threads where sender=$1 and activation=$2 and embed_id=$3 for update",
				[job.sender, job.activation, job.embed_id],
			)
		).rows[0];
		check(
			job.kind === "notice"
				? t && t.id === job.thread_id && t.mode === "consent"
				: job.kind === "human"
					? t && t.id === job.thread_id && t.consented_at && t.mode === "team"
					: (!t || t.mode === "assistant") &&
						(!job.thread_id || t?.id === job.thread_id),
			"This conversation changed.",
			409,
		);
		if (job.kind === "human") {
			const active = await c.query(
				"select 1 from uno.assistants a join uno.spaces s on s.id=a.space_id left join uno.access g on g.space_id=a.space_id and g.member_id=$2 where a.data->>'embedId'=$1 and ($2::uuid is null or s.owner_id=$2 or g.role in ('member','reviewer')) for share of s",
				[job.embed_id, job.author],
			);
			check(
				active.rowCount && validTime(t.received_at.getTime()),
				"Reply access expired.",
				403,
			);
		}
		if (claim)
			await c.query(
				"update uno.inbox set state='sending',payload=null where event_id=$1",
				[job.event_id],
			);
		return w.live;
	});
}
export async function processOne() {
	const job = await transaction(async (c) => {
		await c.query(
			"update uno.inbox set state='unknown',payload=null where state in ('running','sending') and lease_until<now()",
		);
		const { rows } = await c.query(
			"update uno.inbox set state='running',lease_until=now()+interval '2 minutes' where event_id=(select event_id from uno.inbox where state='queued' order by created_at for update skip locked limit 1) returning *",
		);
		return rows[0] as Job | undefined;
	});
	if (!job) return false;
	let sending = false;
	try {
		const m = unseal(job.payload, job.event_id);
		check(m.from && senderRef(job.phone_key, m.from) === job.sender);
		const rel = await authorizeJob(job, m);
		await limit("wa:" + job.kind + ":" + job.sender, 20, 3600);
		let body = m.text;
		if (job.kind === "bot") {
			const answer = await reply(
				rel,
				m.text,
				async () => {
					await authorizeJob(job, m);
				},
				undefined,
				[],
				false,
			);
			body = answer.text.slice(0, 3800).toWellFormed();
			if (phoneConfig(job.phone_key)?.team && !job.thread_id)
				body += "\n\nReply TEAM for a person or STOP to opt out.";
		}
		await authorizeJob(job, m, true);
		sending = true;
		const providerId = await sendText(
			m.from,
			body,
			AbortSignal.timeout(15000),
			job.phone_key,
		);
		await transaction(async (c) => {
			const receipt = providerRef(job.phone_key, providerId);
			await guard(c, receipt);
			const item = await c.query(
				"update uno.inbox set state=coalesce((select state from uno.delivery where provider_id=$2),'accepted'),provider_id=$2 where event_id=$1 returning thread_id",
				[job.event_id, receipt],
			);
			const thread = item.rows[0]?.thread_id;
			if (
				thread &&
				job.kind === "bot" &&
				(
					await c.query(
						"select 1 from uno.wa_threads where id=$1 and consented_at is not null for share",
						[thread],
					)
				).rowCount
			)
				await history(c, thread, job.event_id, "answer", body);
		});
	} catch {
		await transaction(async (c) => {
			await c.query(
				"update uno.inbox set state=$2,payload=null where event_id=$1 and state in ('running','sending')",
				[job.event_id, sending ? "unknown" : "suppressed"],
			);
		});
	}
	return true;
}

export async function whatsappState(
	c: PoolClient,
	w: Workspace,
	account: WorkspaceAccount,
) {
	const cfg = phoneConfig(w.live?.snapshot.whatsappNumber);
	const numbers = phoneList()
		.filter((p) => !p.workspaceId || p.workspaceId === w.workspaceId)
		.map((p) => ({ key: p.key, label: p.label }));
	const team = phoneList().some((p) => p.team);
	const result = { team, numbers, threads: [] as Record<string, unknown>[] };
	if (!account.permissions.review) return result;
	const threads = (
		await c.query(
			"select id,mode,revision,activation,updated_at,received_at,binding from uno.wa_threads where embed_id=$1 and consented_at is not null and consented_at>now()-interval '30 days' order by updated_at desc,id limit 100",
			[w.embedId],
		)
	).rows;
	if (!threads.length) return result;
	const timeline = (
		await c.query(
			`select x.*,i.kind,i.state from unnest($1::uuid[]) t(id)
 cross join lateral (select * from uno.wa_exchanges x where x.thread_id=t.id and x.created_at>now()-interval '30 days' order by created_at desc limit 50) x
 join uno.inbox i on i.event_id=x.event_id order by x.created_at asc`,
			[threads.map((t) => t.id)],
		)
	).rows;
	for (const t of threads) {
		const active = !!(
			cfg?.team &&
			w.live?.snapshot.whatsapp &&
			t.activation === w.activation &&
			t.binding === cfg.key
		);
		const messages = timeline
			.filter((x) => x.thread_id === t.id)
			.map((x) => ({
				at: x.created_at.toISOString(),
				status: x.state,
				...(x.customer
					? { customer: reveal("wa:customer:" + x.event_id, x.customer).text }
					: {}),
				...(x.answer
					? {
							reply: reveal("wa:answer:" + x.event_id, x.answer).text,
							team: x.kind === "human",
						}
					: {}),
			}));
		result.threads.push({
			id: t.id,
			mode: t.mode,
			revision: t.revision,
			at: t.updated_at.toISOString(),
			active,
			sendable: active && validTime(t.received_at.getTime()),
			expiresAt: new Date(t.received_at.getTime() + day).toISOString(),
			messages,
		});
	}
	return result;
}

export async function whatsappAction(
	c: PoolClient,
	w: Workspace,
	raw: string,
	input: Record<string, unknown>,
) {
	const actor = await authorize(c, w, raw, "review");
	const ref = id(input.thread),
		kind = text(input.kind, 12);
	check(
		input.confirm === true &&
			["delete", "takeover", "resume", "reply"].includes(kind),
		"Confirm this WhatsApp action.",
		403,
	);
	const prior = (
		await c.query(
			"select sender from uno.wa_threads where id=$1 and embed_id=$2",
			[ref, w.embedId],
		)
	).rows[0];
	check(prior, "This chat is no longer available.", 404);
	await guard(c, prior.sender);
	const t = (
		await c.query(
			"select * from uno.wa_threads where id=$1 and embed_id=$2 and consented_at is not null and consented_at>clock_timestamp()-interval '30 days' for update",
			[ref, w.embedId],
		)
	).rows[0];
	check(t, "This chat is no longer available.", 404);
	if (kind === "delete") {
		check(t.revision === input.revision, stale, 409);
		await c.query(
			"update uno.inbox set state='suppressed',payload=null where thread_id=$1 and state in ('queued','running')",
			[ref],
		);
		await c.query("delete from uno.wa_threads where id=$1", [ref]);
		return;
	}
	const key = t.binding;
	check(
		w.activation === t.activation &&
			w.live?.snapshot.whatsapp &&
			currentLabel(w.live.snapshot) === key &&
			phoneConfig(key)?.team,
		"Past releases are closed to replies.",
		409,
	);
	permitted(w.live);
	check(
		!(await c.query("select 1 from uno.optout where sender=$1", [t.sender]))
			.rowCount,
		"The customer opted out.",
		409,
	);
	if (kind === "reply") {
		const body = text(input.text, 2000);
		const event = mac(
			"team:" + ref + ":" + (actor.id ?? "owner") + ":" + id(input.operation),
		);
		const fingerprint = mac(
			"reply:" + hash({ body, revision: input.revision }),
		);
		const receipt = (
			await c.query("select fingerprint from uno.inbox where event_id=$1", [
				event,
			])
		).rows[0];
		if (receipt) {
			check(
				fingerprint === receipt.fingerprint,
				"This operation already has a different reply.",
				409,
			);
			return;
		}
		check(t.revision === input.revision && t.mode === "team", stale, 409);
		check(
			validTime(t.received_at.getTime()),
			"The 24-hour reply window has closed.",
			409,
		);
		const from = reveal("wa-address:" + ref, t.address).from;
		const payload = seal(event, {
			id: event,
			from,
			text: body,
			at: t.received_at.getTime(),
		});
		await c.query(
			"insert into uno.inbox(event_id,sender,activation,payload,state,embed_id,phone_key,thread_id,kind,author,fingerprint) values($1,$2,$3,$4,'queued',$5,$6,$7,'human',$8,$9)",
			[
				event,
				t.sender,
				w.activation,
				payload,
				w.embedId,
				key,
				ref,
				actor.id,
				fingerprint,
			],
		);
		await history(c, ref, event, "answer", body);
		await c.query(
			"update uno.wa_threads set revision=revision+1,updated_at=now() where id=$1",
			[ref],
		);
		return;
	}
	check(t.revision === input.revision, stale, 409);
	check(
		kind === "takeover" ? t.mode !== "team" : t.mode !== "assistant",
		stale,
		409,
	);
	const pending = await c.query(
		"select 1 from uno.inbox where thread_id=$1 and (state='sending' or (kind='human' and state in ('queued','running')))",
		[ref],
	);
	check(
		!pending.rowCount,
		"A reply is in progress. Refresh before changing who replies.",
		409,
	);
	await suppress(c, t.sender);
	await c.query(
		"update uno.wa_threads set mode=$1,revision=revision+1,updated_at=now() where id=$2",
		[kind === "takeover" ? "team" : "assistant", ref],
	);
}
