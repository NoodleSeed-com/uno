import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import type { Account } from "./team.ts";
import { threadViews } from "./conversations.ts";
import { mac } from "./contracts.ts";

const key = () => Buffer.from(mac("uno/visitor-history/v1"), "hex");
export function archive(
	ref: string,
	question: string,
	answer: string,
	detail: object = {},
) {
	return sealPrivate(ref, { question, answer, ...detail });
}
export function sealPrivate(ref: string, fields: object) {
	const nonce = randomBytes(12),
		cipher = createCipheriv("aes-256-gcm", key(), nonce);
	cipher.setAAD(Buffer.from(ref));
	const body = Buffer.concat([
		cipher.update(JSON.stringify(fields), "utf8"),
		cipher.final(),
	]);
	return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
}
export function reveal(ref: string, encoded: string) {
	const data = Buffer.from(encoded, "base64");
	const cipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
	cipher.setAAD(Buffer.from(ref));
	cipher.setAuthTag(data.subarray(12, 28));
	return JSON.parse(
		Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString(
			"utf8",
		),
	);
}
export async function insights(
	c: PoolClient,
	embed: string,
	account: Account,
	activation: string,
	includeContent = true,
) {
	const totals = (
		await c.query(
			`select count(*)::int as turns,count(*) filter(where state='completed')::int as completed,
 count(distinct sid)::int as sessions from uno.turns where embed_id=$1 and created_at>=now()-interval '30 days'`,
			[embed],
		)
	).rows[0];
	const phone = (
		await c.query(
			`select count(*)::int as count from uno.inbox where embed_id=$1 and kind<>'human' and created_at>=now()-interval '30 days'`,
			[embed],
		)
	).rows[0].count;
	if (!includeContent)
		return {
			insights: { ...totals, periodDays: 30, whatsapp: phone },
			conversations: [],
		};
	const { rows } = await c.query(
		`select * from (
    select request_key as ref,sid,created_at,state,transcript,'website' as channel from uno.turns where embed_id=$1
    union all select event_id,sender,created_at,state,null,'whatsapp' as channel from uno.inbox where embed_id=$1
    ) history where created_at>=now()-interval '30 days' order by created_at desc limit 200`,
		[embed],
	);
	const threads = await threadViews(
		c,
		embed,
		account,
		rows.filter((row) => row.channel === "website").map((row) => row.sid),
		activation,
	);
	const groups = new Map<
		string,
		{
			id: string;
			at: string;
			channel: string;
			turns: number;
			state: string;
			messages: { question: string; answer: string; at: string }[];
		}
	>();
	for (const row of rows) {
		const k = row.channel + ":" + row.sid;
		const at = row.created_at.toISOString();
		const group = groups.get(k) ?? {
			id: mac(embed + ":" + k).slice(0, 12),
			channel: row.channel,
			...(row.channel === "website" ? { review: threads.get(row.sid) } : {}),
			at,
			turns: 0,
			state: row.state,
			messages: [] as { question: string; answer: string; at: string }[],
		};
		group.turns++;
		if (row.transcript) {
			try {
				group.messages.unshift({
					...reveal(row.ref, row.transcript),
					ref: row.ref,
					complete: row.state === "completed",
					at,
				});
			} catch {
				/* Key rotated or content damaged. Counts remain available. */
			}
		}
		groups.set(k, group);
	}
	return {
		insights: { ...totals, periodDays: 30, whatsapp: phone },
		conversations: [...groups.values()],
	};
}
