// Adapted from Noodle Seed's Runtime Meta webhook and channel adapters.
// Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
// Uno changes: operator-owned numbers, bounded event parsing and a bounded transport.
import { createHmac, timingSafeEqual } from "node:crypto";
import { field, object, providerRequest, secret } from "./provider.ts";

const phone = /^[1-9]\d{5,14}$/;
const id = /^\d{1,32}$/;
const messageId = /^[A-Za-z0-9._+=:/-]{1,512}$/;
const status = new Set(["sent", "delivered", "read", "failed"]);

export type Phone = {
	key: string;
	label: string;
	workspaceId?: string;
	account: string;
	phoneId: string;
	token: string;
	appSecret: string;
	verifyToken: string;
	version: string;
	team: boolean;
};

// Additional numbers are scoped by the operator. All use one Meta app and callback.
// A malformed or overlapping configuration cannot silently route to another phone.
export function phoneList(): Phone[] {
	const e = process.env,
		appSecret = e.WHATSAPP_APP_SECRET,
		verifyToken = e.WHATSAPP_VERIFY_TOKEN,
		version = e.WHATSAPP_GRAPH_VERSION ?? "v25.0",
		team = e.WHATSAPP_TEAM_ENABLED === "1";
	if (
		!secret(appSecret) ||
		!secret(verifyToken) ||
		appSecret === verifyToken ||
		!/^v\d{1,3}\.\d{1,2}$/.test(version)
	)
		return [];
	const result: Phone[] = [];
	const entries: unknown[] = [];
	if (
		e.WHATSAPP_PHONE_NUMBER_ID ||
		e.WHATSAPP_ACCESS_TOKEN ||
		e.WHATSAPP_BUSINESS_ACCOUNT_ID
	)
		entries.push({
			key: "default",
			label: "Primary number",
			phoneId: e.WHATSAPP_PHONE_NUMBER_ID,
			account: e.WHATSAPP_BUSINESS_ACCOUNT_ID,
			token: e.WHATSAPP_ACCESS_TOKEN,
		});
	if (e.WHATSAPP_BINDINGS?.trim()) {
		let extra: unknown;
		try {
			extra = JSON.parse(e.WHATSAPP_BINDINGS);
		} catch {
			return [];
		}
		if (
			!Array.isArray(extra) ||
			extra.length > 24 ||
			extra.some(
				(x) =>
					!object(x) ||
					x.key === "default" ||
					!field(
						x.workspaceId,
						/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/,
					),
			)
		)
			return [];
		entries.push(...extra);
	}
	for (const entry of entries) {
		if (!object(entry)) return [];
		const { key, label, phoneId, account, token, workspaceId } = entry;
		if (
			!field(key, /^[a-z][a-z0-9_-]{0,29}$/) ||
			!field(label, /^[^\u0000-\u001f]{1,60}$/) ||
			!label.trim() ||
			!field(phoneId, id) ||
			!field(account, id) ||
			!secret(token) ||
			[appSecret, verifyToken].includes(token) ||
			result.some((p) => p.key === key || p.phoneId === phoneId)
		)
			return [];
		result.push({
			key,
			label: label.trim(),
			phoneId,
			account,
			token,
			appSecret,
			verifyToken,
			version,
			team,
			...(typeof workspaceId === "string" ? { workspaceId } : {}),
		});
	}
	return result;
}

export const metaConfig = () => phoneList()[0];
export const phoneConfig = (key = "default") =>
	phoneList().find((p) => p.key === key);
export function phoneBinding(key = "default") {
	const p = phoneConfig(key);
	if (!p) return ["unconfigured"];
	const result = [
		p.phoneId,
		p.account,
		p.token,
		p.appSecret,
		process.env.WHATSAPP_GRAPH_VERSION,
	];
	if (key !== "default") result.push(key, p.workspaceId);
	if (p.team) result.push("team");
	return result;
}

export function verifyChallenge(params: URLSearchParams): string | null {
	const config = metaConfig();
	const read = (key: string) =>
		params.getAll(key).length === 1 ? params.get(key) : null;
	const token = read("hub.verify_token");
	const challenge = read("hub.challenge");
	if (
		!config ||
		read("hub.mode") !== "subscribe" ||
		!secret(token) ||
		!field(challenge, /^[\x21-\x7e]{1,1024}$/)
	)
		return null;
	const given = Buffer.from(token);
	const expected = Buffer.from(config.verifyToken);
	return given.length === expected.length && timingSafeEqual(given, expected)
		? challenge
		: null;
}

export type MetaBatch = {
	messages: Array<{
		id: string;
		from: string;
		text: string;
		at: number;
		number?: string;
		media?: string;
	}>;
	statuses: Array<{ id: string; status: string; number?: string }>;
};

/** Authenticate before decoding. Never fetch message URLs or attachment bytes. */
export function parseMeta(body: Buffer, signature: string): MetaBatch {
	const config = metaConfig();
	if (
		!config ||
		!Buffer.isBuffer(body) ||
		body.byteLength > 1_048_576 ||
		!field(signature, /^sha256=[a-f0-9]{64}$/i) ||
		!timingSafeEqual(
			createHmac("sha256", config.appSecret).update(body).digest(),
			Buffer.from(signature.slice(7), "hex"),
		)
	) {
		throw new Error("Webhook authentication failed.");
	}
	let envelope: unknown;
	try {
		envelope = JSON.parse(
			new TextDecoder("utf-8", { fatal: true }).decode(body),
		);
	} catch {
		throw new Error("Malformed webhook.");
	}
	if (
		!object(envelope) ||
		envelope.object !== "whatsapp_business_account" ||
		!Array.isArray(envelope.entry)
	)
		throw new Error("Invalid webhook envelope.");

	const phones = phoneList();
	const result: MetaBatch = { messages: [], statuses: [] };
	const seen = new Set<string>();
	for (const entry of envelope.entry) {
		if (!object(entry) || !Array.isArray(entry.changes)) continue;
		for (const change of entry.changes) {
			if (
				!object(change) ||
				change.field !== "messages" ||
				!object(change.value)
			)
				continue;
			const value = change.value;
			if (value.messaging_product !== "whatsapp" || !object(value.metadata))
				continue;
			const phoneId = value.metadata.phone_number_id;
			const binding = phones.find(
				(p) => p.account === entry.id && p.phoneId === phoneId,
			);
			if (!binding) continue;
			const scope = binding.key === "default" ? {} : { number: binding.key };
			for (const message of Array.isArray(value.messages)
				? value.messages
				: []) {
				if (
					!object(message) ||
					!field(message.id, messageId) ||
					!field(message.from, phone) ||
					!field(message.timestamp, /^\d{1,10}$/) ||
					seen.has(binding.key + ":" + message.id)
				)
					continue;
				const at = Number(message.timestamp) * 1000;
				if (at < 1 || at > Date.now() + 60000) continue;
				if (message.type === "text") {
					if (
						!object(message.text) ||
						typeof message.text.body !== "string" ||
						!message.text.body.trim() ||
						message.text.body.length > 4096
					)
						continue;
					result.messages.push({
						id: message.id,
						from: message.from,
						text: message.text.body.trim(),
						at,
						...scope,
					});
				} else if (
					binding.team &&
					field(message.type, /^(?:image|document|audio|video|sticker)$/) &&
					object(message[message.type])
				) {
					result.messages.push({
						id: message.id,
						from: message.from,
						text: "",
						media: message.type,
						at,
						...scope,
					});
				} else continue;
				seen.add(binding.key + ":" + message.id);
			}
			for (const event of Array.isArray(value.statuses) ? value.statuses : []) {
				if (
					object(event) &&
					field(event.id, messageId) &&
					typeof event.status === "string" &&
					status.has(event.status)
				) {
					result.statuses.push({
						id: event.id,
						status: event.status,
						...scope,
					});
				}
			}
		}
	}
	return result;
}

/** Called only after the app claims a reply and checks current access and window. */
export async function sendText(
	to: string,
	text: string,
	signal?: AbortSignal,
	number?: string,
): Promise<string> {
	const config = phoneConfig(number);
	if (
		!config ||
		!field(to, phone) ||
		typeof text !== "string" ||
		!text.trim() ||
		text.length > 4096
	) {
		throw new Error("Invalid WhatsApp configuration or reply.");
	}
	const response = await providerRequest(
		"https://graph.facebook.com/" +
			config.version +
			"/" +
			config.phoneId +
			"/messages",
		{ Authorization: "Bearer " + config.token },
		{
			messaging_product: "whatsapp",
			recipient_type: "individual",
			to,
			type: "text",
			text: { body: text, preview_url: false },
		},
		signal,
	);
	const receipt: unknown =
		Array.isArray(response.messages) && response.messages.length === 1
			? response.messages[0]
			: null;
	if (!object(receipt) || !field(receipt.id, messageId)) {
		throw new Error("WhatsApp acceptance is unknown.");
	}
	return receipt.id;
}
