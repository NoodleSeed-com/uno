import { shopAction } from "./shop.ts";
import { shopFeatures } from "./connectors/shopify.ts";
import { welcomeFor } from "./welcomes.ts";
import type { PoolClient } from "pg";
import { questions, check, id, mac, digest, text } from "./contracts.ts";
import { transaction, serving, limit } from "./db.ts";
import { reply, permitted, providerMode } from "./runtime.ts";
import { reserve, finishTurn } from "./owner.ts";

import { publishedPowers, submitContact, submitFields } from "./contacts.ts";
import { handoff, attachReview, mode, requireBot } from "./conversations.ts";
import { archive } from "./insights.ts";
import type { Snapshot } from "./contracts.ts";
function disclosed(s: Snapshot) {
	return (
		s.notice +
		(providerMode(s) === "ollama"
			? " A model configured by this site may process your question and recent questions."
			: "") +
		(providerMode(s) === "openai"
			? " Up to three earlier questions may be included for context."
			: "") +
		(s.shopify
			? " Product search terms and cart changes go to Shopify. For optional delivery checks, order details go to the store and a code may be sent through its email provider."
			: "") +
		(["openai", "rank", "compose"].includes(providerMode(s))
			? " Your question, assistant guidance and relevant excerpts may be sent to OpenAI to help answer you."
			: "") +
		(s.retainConversations
			? " The site team can review and reply to this chat. This site saves your conversation for 30 days. Withdraw consent to delete the saved messages."
			: "")
	);
}
async function resolve(
	c: PoolClient,
	embed: string,
	origin: string,
	lock = false,
) {
	const w = await serving(c, lock, embed);
	check(w.live && w.embedId === embed, "Assistant unavailable.", 404);
	const rel = w.live;
	check(rel.snapshot.origins.includes(origin), "Website origin denied.", 403);
	return { rel, activation: w.activation };
}
export async function config(embed: string, origin: string) {
	const { rel, activation } = await transaction((c) =>
		resolve(c, embed, origin),
	);
	const {
		welcomeScope: _,
		welcomeProvider: __,
		...appearance
	} = rel.snapshot.appearance ?? {};
	return {
		name: rel.snapshot.name,
		notice: disclosed(rel.snapshot),
		handoff: !!rel.snapshot.retainConversations,
		versionId: activation,
		greeting: rel.snapshot.greeting,
		...(rel.snapshot.appearance ? { appearance } : {}),
		idleColor: rel.snapshot.idleColor,
		suggestions: rel.snapshot.suggestions,
		contact: !!rel.snapshot.contact,
		powers: publishedPowers(rel.snapshot),
		...(rel.snapshot.shopify ? { shop: shopFeatures(rel.shopWorkspace) } : {}),
	};
}
export async function canWithdraw(embed: string, origin: string) {
	return transaction(async (c) => {
		const w = await serving(c, false, embed);
		check(w.embedId === embed, "Assistant unavailable.", 404);
		if (w.live?.snapshot.origins.includes(origin)) return;
		const match = await c.query(
			"select 1 from uno.visitors where origin=$1 limit 1",
			[origin],
		);
		check(match.rowCount, "Unknown site.", 403);
	});
}
export async function visit(
	embed: string,
	origin: string,
	action: string,
	body: Record<string, unknown>,
	buyerIp?: string,
) {
	if (action === "welcome") {
		const renderId = id(body.renderId);
		const { rel, activation } = await transaction((c) =>
			resolve(c, embed, origin),
		);
		check(
			activation === body.versionId && rel.snapshot.appearance?.invitations,
			"Welcome unavailable.",
			409,
		);
		const pair = await welcomeFor(rel.snapshot, embed, activation, renderId);
		const latest = await transaction((c) => resolve(c, embed, origin));
		check(latest.activation === activation, "Welcome changed.", 409);
		return { versionId: activation, renderId, ...pair };
	}
	const sid = mac("visitor:" + origin + ":" + embed + ":" + id(body.sessionId));
	if (action === "handoff") {
		check(body.consent === true, "Consent required.", 403);
		return transaction(async (c) => {
			await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
				sid,
			]);
			const { rel, activation } = await resolve(c, embed, origin);
			check(
				activation === body.versionId && rel.snapshot.retainConversations,
				"This conversation has changed.",
				409,
			);
			return handoff(
				c,
				embed,
				sid,
				activation,
				origin,
				digest(disclosed(rel.snapshot)),
				body,
			);
		});
	}
	if (action === "withdraw") {
		await transaction(async (c) => {
			// Serialize withdrawal against initial consent even if the POST requests arrive out of order.
			await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
				sid,
			]);
			const w = await serving(c, false, embed);
			await c.query("delete from uno.shop_sessions where sid=$1", [sid]);
			await c.query("delete from uno.review_threads where sid=$1", [sid]);
			await c.query(
				"update uno.turns set transcript=null where sid=$1 and transcript is not null",
				[sid],
			);
			await c.query(
				"update uno.contacts set payload=null,fingerprint=null where sid=$1",
				[sid],
			);
			const prior = await c.query(
				"select 1 from uno.visitors where sid=$1 and origin=$2",
				[sid, origin],
			);
			check(
				w.embedId === embed &&
					(prior.rowCount || w.live?.snapshot.origins.includes(origin)),
				"Unknown consent.",
				403,
			);
			await c.query(
				`insert into uno.visitors (sid,origin,activation,notice,withdrawn,accepted_at)
    values($1,$2,'00000000-0000-0000-0000-000000000000','',true,null)
    on conflict (sid) do update set withdrawn=true,changed_at=now()`,
				[sid, origin],
			);
		});
		return { ok: true };
	}
	check(
		(action === "turn" || action === "contact" || action === "shop") &&
			body.consent === true,
		"Please agree to the privacy notice first.",
		403,
	);
	const target = id(body.versionId),
		message = action === "turn" ? text(body.message, 2000) : "";
	const key = mac(sid + ":" + id(body.requestId));
	await limit(
		"live:" + embed,
		Number(process.env.UNO_HOURLY_LIMIT || 120),
		3600,
	);
	if (action === "shop") {
		return shopAction(
			embed,
			sid,
			target,
			body,
			async (c, lock) => {
				const { rel, activation } = await resolve(c, embed, origin, lock);
				check(activation === target, "Reopen the updated assistant.", 409);
				check(rel.snapshot.shopify, "Store unavailable.", 403);
				permitted(rel);
				const notice = digest(disclosed(rel.snapshot));
				await c.query(
					"insert into uno.visitors(sid,origin,activation,notice) values($1,$2,$3,$4) on conflict do nothing",
					[sid, origin, target, notice],
				);
				check(
					(
						await c.query(
							"select 1 from uno.visitors where sid=$1 and origin=$2 and activation=$3 and notice=$4 and not withdrawn",
							[sid, origin, target, notice],
						)
					).rowCount,
					"Consent expired or withdrawn.",
					403,
				);
				if (rel.snapshot.retainConversations) await requireBot(c, sid);
				return rel;
			},
			buyerIp,
		);
	}
	if (action === "contact") {
		await limit("contact:" + embed, 60, 3600);
		return transaction(async (c) => {
			await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
				sid,
			]);
			const { rel, activation } = await resolve(c, embed, origin, true);
			check(
				activation === target,
				"The assistant has changed. Please reopen it.",
				409,
			);
			check(
				body.operation !== undefined || rel.snapshot.contact,
				"Contact form unavailable.",
				403,
			);
			permitted(rel);
			const notice = digest(disclosed(rel.snapshot));
			await c.query(
				"insert into uno.visitors(sid,origin,activation,notice) values($1,$2,$3,$4) on conflict do nothing",
				[sid, origin, target, notice],
			);
			const valid = await c.query(
				"select 1 from uno.visitors where sid=$1 and origin=$2 and activation=$3 and notice=$4 and not withdrawn",
				[sid, origin, target, notice],
			);
			check(valid.rowCount, "Consent expired or withdrawn.", 403);
			if (rel.snapshot.retainConversations) await requireBot(c, sid);
			if (body.operation !== undefined)
				return submitFields(c, embed, sid, target, body, rel.snapshot);
			return submitContact(c, embed, sid, target, body);
		});
	}
	const load = (initial = false) =>
		transaction(async (c) => {
			const { rel, activation } = await resolve(c, embed, origin);
			check(
				activation === target,
				"The assistant has changed. Please reopen it.",
				409,
			);
			permitted(rel);
			const notice = digest(disclosed(rel.snapshot));
			if (initial) {
				await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
					sid,
				]);
				await c.query(
					"insert into uno.visitors(sid,origin,activation,notice) values($1,$2,$3,$4) on conflict do nothing",
					[sid, origin, target, notice],
				);
			}
			const valid = await c.query(
				"select 1 from uno.visitors where sid=$1 and origin=$2 and activation=$3 and notice=$4 and not withdrawn",
				[sid, origin, target, notice],
			);
			check(valid.rowCount, "Consent expired or withdrawn.", 403);
			if (initial) {
				await reserve(c, key, sid, activation);
				await c.query("update uno.turns set embed_id=$1 where request_key=$2", [
					embed,
					key,
				]);
				if (
					rel.snapshot.retainConversations &&
					(await mode(c, sid, true)) !== "assistant"
				) {
					await c.query(
						"update uno.turns set state='waiting',transcript=$1 where request_key=$2",
						[archive(key, message, "", { human: true }), key],
					);
					return null;
				}
			} else if (rel.snapshot.retainConversations) await requireBot(c, sid);
			return rel;
		});
	const current = await load(true);
	if (!current)
		return {
			text: "Your message is in the team inbox. Keep this chat open to receive replies.",
			sources: [],
			handoff: true,
		};
	return finishTurn(key, async () => {
		const result = await reply(
			current,
			message,
			async () => {
				await load();
			},
			buyerIp,
			questions(body.history),
		);
		if (current.snapshot.retainConversations)
			await transaction(async (c) => {
				await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
					sid,
				]);
				const { activation } = await resolve(c, embed, origin, true);
				check(
					activation === target,
					"The assistant has changed. Please reopen it.",
					409,
				);
				await requireBot(c, sid);
				const updated = await c.query(
					"update uno.turns set transcript=$1 where request_key=$2 and exists (select 1 from uno.visitors where sid=$3 and activation=$4 and not withdrawn)",
					[
						archive(key, message, result.text, {
							sources: result.sources,
							coverage:
								"coverage" in result
									? result.coverage
									: result.sources.length
										? "answered"
										: "unknown",
						}),
						key,
						sid,
						target,
					],
				);
				check(updated.rowCount, "Consent expired or withdrawn.", 403);
				await attachReview(c, embed, sid, target, key);
			});
		return result;
	});
}
