import { phoneBinding, phoneConfig } from "./connectors/whatsapp.ts";
import { shopBinding, storefrontConfig } from "./connectors/shopify.ts";
import { availableTools, checkedTools } from "./powers.ts";
import {
	check,
	hash,
	mac,
	object,
	type Snapshot,
	type Release,
	secret,
} from "./contracts.ts";
import { searchProducts, productIntent } from "./connectors/index.ts";

export function knowledgeProviders() {
	const openai = process.env.UNO_MODEL_ENABLED === "1";
	return {
		local: true,
		rank: openai,
		compose: openai,
		openai,
		ollama: process.env.UNO_OLLAMA_ENABLED === "1",
	};
}
export function providerMode(s: Snapshot) {
	if (s.knowledgeProvider) return s.knowledgeProvider;
	if (process.env.UNO_MODEL_ENABLED !== "1") return "local";
	return process.env.UNO_ANSWER_MODE === "compose"
		? "compose"
		: process.env.UNO_ANSWER_MODE && process.env.UNO_ANSWER_MODE !== "rank"
			? "local"
			: "rank";
}
export async function remote(operation: object, timeout = 20000) {
	const response = await fetch(base() + "/knowledge", {
		method: "POST",
		signal: AbortSignal.timeout(timeout),
		redirect: "error",
		headers: {
			"content-type": "application/json",
			authorization: "Bearer " + secret("UNO_SERVICE_TOKEN"),
		},
		body: JSON.stringify(operation),
	});
	check(response.ok, "Remote knowledge operation failed.", 502);
	return object(await response.json());
}
export function binding(s: Snapshot, workspace?: string) {
	const e = process.env;
	const shop = s.shopify ? shopBinding(workspace) : [];
	const phone = s.whatsapp ? phoneBinding(s.whatsappNumber) : [];
	return mac(
		JSON.stringify({
			shop,
			phone,
			model: providerMode(s) === "local" ? undefined : providerMode(s),
		}),
	);
}
export function permitted(release: Release) {
	const s = release.snapshot;
	check(
		knowledgeProviders()[providerMode(s)],
		"Configure this answer provider on the server first.",
		409,
	);
	if (providerMode(s) === "openai")
		check(
			release.index &&
				release.index.files.length === s.sources.length + s.faqs.length,
			"Wait for the knowledge index to finish.",
			409,
		);
	check(release.digest === hash(s), "Snapshot integrity check failed.", 409);
	check(
		!s.shopify || storefrontConfig(release.shopWorkspace),
		"Shopify is not configured.",
		409,
	);
	check(
		!s.whatsapp || !!phoneConfig(s.whatsappNumber),
		"WhatsApp is not configured.",
		409,
	);
	check(
		binding(s, release.shopWorkspace) === release.binding,
		"A connection changed. Test and publish again.",
		409,
	);
}
function base() {
	const u = new URL(process.env.UNO_RUNTIME_URL || "http://127.0.0.1:8787");
	check(
		["http:", "https:"].includes(u.protocol) && !u.username && !u.password,
		"Invalid Runtime origin.",
		503,
	);
	return u.origin;
}
export async function ready() {
	const r = await fetch(base() + "/readyz", {
		signal: AbortSignal.timeout(3000),
		redirect: "error",
	});
	await r.body?.cancel();
	check(r.ok, "Runtime is unavailable", 503);
}
export async function reply(
	rel: Release,
	message: string,
	authorize: () => Promise<void>,
	buyerIp?: string,
	history: string[] = [],
	interactive = true,
) {
	const snapshot = rel.snapshot;
	const signal = AbortSignal.timeout(45000);
	const {
		powers: _,
		appearance: _theme,
		businessProfile: _profile,
		...evidence
	} = snapshot;
	const tools = interactive ? availableTools(snapshot) : [];
	permitted(rel);
	await authorize();
	const exact = snapshot.faqs.some(
		(f) => f.question.toLowerCase() === message.trim().toLowerCase(),
	);
	const shopping = snapshot.shopify && !exact && productIntent(message);
	let products: Awaited<ReturnType<typeof searchProducts>> = [];
	if (shopping) {
		try {
			products = await searchProducts(
				message,
				signal,
				buyerIp,
				rel.shopWorkspace,
			);
		} catch {
			await authorize();
			return {
				text: "I could not check the store right now. Please try again later.",
				sources: [],
			};
		}
		if (!products.length) {
			await authorize();
			return {
				text: "I could not verify a matching product. Try the product name and size.",
				sources: [],
			};
		}
	}
	await authorize();
	const response = await fetch(base() + "/answer", {
		method: "POST",
		signal,
		redirect: "error",
		headers: {
			"content-type": "application/json",
			"x-uno-provider": providerMode(snapshot),
			authorization: "Bearer " + secret("UNO_SERVICE_TOKEN"),
		},
		body: JSON.stringify({
			snapshot: {
				...evidence,
				knowledgeProvider: providerMode(snapshot),
				...(tools.length ? { tools } : {}),
			},
			message,
			products,
			index: rel.index,
			history,
		}),
	});
	check(
		response.ok,
		"The assistant could not answer. Check Runtime and provider settings.",
		502,
	);
	const value = object(await response.json());
	check(
		typeof value.text === "string" &&
			value.text.trim() &&
			Array.isArray(value.sources) &&
			value.sources.every((s) => typeof s === "string"),
		"Invalid Runtime response.",
		502,
	);
	await authorize();
	const citations = [];
	if (Array.isArray(value.citations)) {
		for (const item of value.citations.slice(0, 8)) {
			const citation = object(item);
			if (
				typeof citation.title !== "string" ||
				!value.sources.includes(citation.title)
			)
				continue;
			const match = snapshot.sources.find(
				(source) =>
					source.title === citation.title &&
					(!citation.url || source.url === citation.url),
			);
			const faq = snapshot.faqs.find((f) => f.question === citation.title);
			if (!match && !faq) continue;
			const quote =
				typeof citation.quote === "string" &&
				citation.quote.length <= 1500 &&
				[match?.text, faq?.answer].some(
					(t) =>
						t &&
						t
							.replace(/\s+/gu, " ")
							.includes(String(citation.quote).replace(/\s+/gu, " ")),
				)
					? citation.quote
					: undefined;
			citations.push({
				title: citation.title,
				...(match?.url && citation.url === match.url ? { url: match.url } : {}),
				...(quote ? { quote } : {}),
			});
		}
	}
	return {
		text: value.text,
		sources: value.sources as string[],
		...(interactive && products.length
			? {
					shopProducts: products.map(({ id, title, variantId }) => ({
						id,
						title,
						variantId,
					})),
				}
			: {}),
		...(typeof value.coverage === "string" &&
		["answered", "partial", "missing", "conflict"].includes(value.coverage)
			? { coverage: value.coverage }
			: {}),
		...checkedTools(snapshot, value.actions),
		...(citations.length ? { citations } : {}),
	};
}
