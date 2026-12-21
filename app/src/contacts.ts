import type { PoolClient } from "pg";
import {
	check,
	id,
	mac,
	text,
	equal,
	Problem,
	type Snapshot,
} from "./contracts.ts";
import { sealPrivate, reveal } from "./insights.ts";
import { catalog } from "./powers.ts";
import {
	parseContactValues,
	ContactValidationError,
} from "./contact/values.ts";
import type { ContactFormConfig } from "./contact/config.ts";

const form: ContactFormConfig = {
	enabled: true,
	title: "Contact us",
	fields: [
		{
			id: "name",
			key: "name",
			label: "Name",
			type: "short_text",
			required: true,
			helpText: "",
		},
		{
			id: "email",
			key: "email",
			label: "Email",
			type: "email",
			required: true,
			helpText: "",
		},
		{
			id: "message",
			key: "message",
			label: "Message",
			type: "long_text",
			required: true,
			helpText: "",
		},
	],
};
export async function submitContact(
	c: PoolClient,
	embed: string,
	sid: string,
	target: string,
	body: Record<string, unknown>,
) {
	check(
		body.contactConsent === true,
		"Confirm the contact request before submitting.",
		403,
	);
	const fields = parseContactValues(form, {
		name: text(body.name, 80),
		email: text(body.email, 254),
		message: text(body.message, 2000),
	});
	const key = mac("contact:" + sid + ":" + id(body.requestId)),
		fingerprint = mac(key + JSON.stringify(fields));
	const row = await c.query(
		`insert into uno.contacts(request_key,embed_id,sid,activation,fingerprint,payload) values($1,$2,$3,$4,$5,$6) on conflict do nothing`,
		[
			key,
			embed,
			sid,
			target,
			fingerprint,
			sealPrivate("contact:" + key, fields),
		],
	);
	if (row.rowCount) return { ok: true };
	const prior = await c.query(
		"select id from uno.contacts where request_key=$1 and fingerprint=$2 and activation=$3 and payload is not null",
		[key, fingerprint, target],
	);
	check(prior.rowCount, "This request has already been used.", 409);
	return { ok: true, duplicate: true };
}
export async function contacts(c: PoolClient, embed: string) {
	const { rows } = await c.query(
		"select id,created_at as at,state as status,request_key,payload from uno.contacts where embed_id=$1 and payload is not null and created_at>=now()-interval '30 days' order by created_at desc limit 200",
		[embed],
	);
	return rows.map((row) => ({
		id: row.id,
		at: row.at,
		status: row.status,
		...reveal("contact:" + row.request_key, row.payload),
	}));
}
export async function decide(
	c: PoolClient,
	embed: string,
	action: string,
	request: unknown,
) {
	const change =
		action === "/api/contact/delete"
			? "payload=null,fingerprint=null"
			: "state='handled'";
	const result = await c.query(
		"update uno.contacts set " +
			change +
			" where id=$1 and embed_id=$2 and payload is not null and created_at>=now()-interval '30 days'",
		[id(request), embed],
	);
	check(result.rowCount, "This request is no longer available.", 404);
}
// The review is stateless and bound to the exact session, published version,
// request and validated values. Only the confirmed write receives a receipt.
export function publishedPowers(s: Snapshot) {
	const list = catalog(s);
	if (list && s.contact) list.forms.unshift({ ...form, id: "default" });
	return list;
}
export function reviewFields(s: Snapshot, body: Record<string, unknown>) {
	const definitions = publishedPowers(s);
	const current = definitions?.forms.find((f) => f.id === body.formId);
	check(current, "This form is not enabled.", 403);
	const choice = definitions?.offerings.find((o) => o.id === body.offeringId);
	if (body.offeringId !== undefined)
		check(
			choice &&
				choice.action.kind === "form" &&
				choice.action.formId === current.id,
			"This form is not available for that offering.",
			403,
		);
	let values;
	try {
		values = parseContactValues(current, body.values);
	} catch (e) {
		if (e instanceof ContactValidationError)
			throw new Problem(400, "Check all answers and required fields.");
		throw e;
	}
	check(Object.keys(values).length, "Answer at least one question.");
	const answers = current.fields
		.filter((f) => Object.hasOwn(values, f.key))
		.map((f) => {
			const v = values[f.key];
			const label = (value: unknown) =>
				f.options?.find((option) => option.value === value)?.label ??
				String(value);
			return {
				label: f.label,
				answer: Array.isArray(v)
					? v.map(label).join(", ")
					: typeof v === "boolean"
						? v
							? "Yes"
							: "No"
						: label(v),
			};
		});
	return {
		formId: current.id,
		title: current.title,
		...(choice ? { offeringId: choice.id, offering: choice.title } : {}),
		answers,
		values,
	};
}
export async function submitFields(
	c: PoolClient,
	embed: string,
	sid: string,
	target: string,
	body: Record<string, unknown>,
	snapshot: Snapshot,
) {
	const request = reviewFields(snapshot, body);
	const key = mac("contact:" + sid + ":" + id(body.requestId));
	const fingerprint = mac(JSON.stringify([key, embed, target, request]));
	const proof = (expires: number) =>
		mac("review:" + fingerprint + ":" + expires);
	if (body.operation === "review") {
		const expires = Date.now() + 15 * 60_000;
		return {
			stage: "review",
			...request,
			expires,
			reviewToken: proof(expires),
		};
	}
	check(
		body.operation === "confirm" && body.contactConsent === true,
		"Review and confirm before submitting.",
		403,
	);
	const expiry = body.expires;
	check(
		typeof expiry === "number" &&
			Number.isSafeInteger(expiry) &&
			equal(body.reviewToken, proof(expiry)),
		"Review the current answers first.",
		403,
	);
	// Return a prior receipt even after expiry, but never execute an expired grant.
	const prior = async () => {
		const result = await c.query(
			"select id from uno.contacts where request_key=$1 and fingerprint=$2 and activation=$3 and payload is not null",
			[key, fingerprint, target],
		);
		check(
			result.rowCount,
			"This request has already been used or expired.",
			409,
		);
		return { ok: true, duplicate: true, receipt: result.rows[0].id };
	};
	if (expiry < Date.now()) return prior();
	const record = await c.query(
		"insert into uno.contacts(request_key,embed_id,sid,activation,fingerprint,payload) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id",
		[
			key,
			embed,
			sid,
			target,
			fingerprint,
			sealPrivate("contact:" + key, request),
		],
	);
	if (!record.rowCount) return prior();
	return { ok: true, receipt: record.rows[0].id };
}
