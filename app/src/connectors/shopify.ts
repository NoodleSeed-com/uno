// Adapted from Noodle Seed's Storefront transport and Runtime product queries.
// Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
// Uno changes: operator credentials, fixed read queries and a minimal public projection.
import { isIP } from "node:net";
import { field, object, providerRequest, secret } from "./provider.ts";

// Operators bind each merchant to an immutable workspace ID. A configured
// registry never falls back to an installation-wide token on a missing match.
export function storefrontConfig(workspace?: string) {
	const e = process.env;
	let input: Record<string, unknown> = {
		domain: e.SHOPIFY_STORE_DOMAIN,
		token: e.SHOPIFY_STOREFRONT_PRIVATE_TOKEN,
		version: e.SHOPIFY_API_VERSION,
		cart: e.SHOPIFY_CART_ENABLED === "1",
		orderToken: e.SHOPIFY_ORDER_READ_TOKEN,
		mailUrl: e.SHOPIFY_ORDER_MAIL_URL,
		mailToken: e.SHOPIFY_ORDER_MAIL_TOKEN,
	};
	if (e.SHOPIFY_STORES_JSON?.trim()) {
		try {
			const stores: unknown = JSON.parse(e.SHOPIFY_STORES_JSON);
			if (!workspace || !object(stores) || !Object.hasOwn(stores, workspace))
				return;
			const selected = stores[workspace];
			if (!object(selected)) return;
			input = selected;
		} catch {
			return;
		}
	}
	const {
		domain: host,
		token,
		version = "2026-07",
		orderToken,
		mailUrl,
		mailToken,
	} = input;
	if (
		!field(host, /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/i) ||
		!secret(token) ||
		!field(version, /^20\d\d-(?:01|04|07|10)$/)
	)
		return;
	const orders = () => {
		if (
			!secret(orderToken) ||
			!secret(mailToken) ||
			orderToken === token ||
			mailToken === orderToken ||
			mailToken === token ||
			typeof mailUrl !== "string" ||
			!URL.canParse(mailUrl)
		)
			return;
		const u = new URL(mailUrl);
		if (
			u.protocol !== "https:" ||
			u.username ||
			u.password ||
			u.hash ||
			u.search ||
			u.port
		)
			return;
		return { orderToken, mailToken, mailUrl: u.href };
	};
	return {
		host: host.toLowerCase(),
		token,
		version,
		cart: input.cart === true,
		orders: orders(),
	};
}
export type Store = NonNullable<ReturnType<typeof storefrontConfig>>;
export function shopFeatures(workspace?: string) {
	const store = storefrontConfig(workspace);
	return store ? { cart: store.cart, orders: !!store.orders } : null;
}
export function shopBinding(workspace?: string) {
	const e = process.env,
		store = storefrontConfig(workspace);
	if (e.SHOPIFY_STORES_JSON?.trim() || store?.cart || store?.orders)
		return [workspace, store];
	return [
		e.SHOPIFY_STORE_DOMAIN,
		e.SHOPIFY_STOREFRONT_PRIVATE_TOKEN,
		e.SHOPIFY_API_VERSION,
	];
}
export type StoreProduct = {
	id: string;
	variantId: string;
	title: string;
	price: string;
	url: string;
	available: boolean | null;
};

// The visitor supplies words only. Neither endpoint, field selection nor query syntax is user-defined.
const details =
	"id title availableForSale price { amount currencyCode } selectedOptions { name value }";
const searchQuery =
	"query UnoSearch($query: String!) {" +
	" shop { primaryDomain { host } }" +
	" search(query: $query, first: 8, types: [PRODUCT], unavailableProducts: SHOW) {" +
	" nodes { ... on Product { id title onlineStoreUrl variants(first: 40) {" +
	" nodes { " +
	details +
	" } pageInfo { hasNextPage endCursor } } } } } }";
const moreQuery =
	"query UnoVariants($id: ID!, $after: String!) {" +
	" product(id: $id) { id variants(first: 80, after: $after) { nodes { " +
	details +
	" } } } }";

const filler = new Set(
	"a an and are at buy can colour color could do does for from get give have hello hey hi how i in is it like looking me much of on or please price prices product products sale sell show size sizes some stock store tell that the there this to want what whats which will with would you your available availability carry find cost search looking get stock order sell purchase variant variants option options style styles priced item items how see catalogue catalog check could please any has currently now".split(
		" ",
	),
);
const sizeAliases = new Map([
	["small", "s"],
	["medium", "m"],
	["large", "l"],
]);
function words(text: string): string[] {
	return (
		text
			.normalize("NFKC")
			.toLowerCase()
			.match(/[\p{L}\p{N}]+/gu) ?? []
	).map((word) => sizeAliases.get(word) ?? word);
}

function clean(value: unknown): string {
	if (typeof value !== "string" || !value || value.length > 256) return "";
	return value
		.replace(/[\p{Cc}\p{Cf}]+/gu, " ")
		.replace(/https?:\/\/\S+/gi, "")
		.trim();
}

// Only link to a path reported by this storefront, without tracking parameters or user info.
function link(url: unknown, hosts: Set<string>, variant: string): string {
	if (typeof url !== "string" || !URL.canParse(url)) return "";
	const target = new URL(url);
	if (
		target.protocol !== "https:" ||
		target.username ||
		target.password ||
		target.port ||
		!hosts.has(target.hostname) ||
		!/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?products\/[^/]+$/i.test(target.pathname)
	)
		return "";
	target.search = "";
	target.hash = "";
	target.searchParams.set(
		"variant",
		variant.slice(variant.lastIndexOf("/") + 1),
	);
	return target.href;
}

// Conservative trigger. The explicit form also works for product names outside English.
function searchTerms(message: string): string[] {
	const input = message.normalize("NFKC").trim();
	if (
		!input ||
		input.length > 140 ||
		/[@:;\\#\n\r]|(?:\d[\s().+-]*){6,}|\.\w{2,}/u.test(input)
	)
		return [];
	if (
		/\b(address|tracking|delivery|order|return|refund|payment|card|refunds?|phone|contact|shipping|hours?|open|support|account|password|invoice|email|appointment|booking|service|private|name|customer|my|our|location|address|login|number)\b/i.test(
			input,
		)
	)
		return [];
	const explicit = /^\/product\s+/i.test(input);
	if (
		!explicit &&
		!/\b(in stock|stock|available|availability|buy|price|prices|cost|products?|catalogue|catalog|do you (have|sell|carry)|show me|looking for|how much (is|are|does))\b/i.test(
			input,
		)
	)
		return [];
	const terms = [...new Set(words(input).filter((word) => !filler.has(word)))];
	return terms.length > 6 || terms.some((term) => term.length > 36)
		? []
		: terms;
}

export function productIntent(message: string): boolean {
	return searchTerms(message).length > 0;
}

export async function searchProducts(
	message: string,
	signal?: AbortSignal,
	buyerIp?: string,
	workspace?: string,
): Promise<StoreProduct[]> {
	const terms = searchTerms(message);
	if (!terms.length) return [];
	const config = storefrontConfig(workspace);
	if (!config) throw new Error("Shopify is not configured.");
	const query = terms.map((term) => '"' + term + '"').join(" OR ");
	const timeout = AbortSignal.timeout(10_000);
	const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
	const execute = async (
		document: string,
		variables: Record<string, string>,
	) => {
		const result = await providerRequest(
			"https://" + config.host + "/api/" + config.version + "/graphql.json",
			{
				"Shopify-Storefront-Private-Token": config.token,
				...(buyerIp && isIP(buyerIp)
					? { "Shopify-Storefront-Buyer-IP": buyerIp }
					: {}),
			},
			{ query: document, variables },
			stop,
		);
		if (!object(result.data)) throw new Error("Shopify result unavailable.");
		return result.data;
	};
	const data = await execute(searchQuery, { query });
	if (!object(data.search) || !Array.isArray(data.search.nodes))
		throw new Error("Shopify search unavailable.");
	const hosts = new Set([config.host]);
	if (
		object(data.shop) &&
		object(data.shop.primaryDomain) &&
		typeof data.shop.primaryDomain.host === "string"
	) {
		hosts.add(data.shop.primaryDomain.host.toLowerCase());
	}

	const matches: StoreProduct[] = [];
	let extraPages = 0;
	for (const product of data.search.nodes.slice(0, 8)) {
		if (
			!object(product) ||
			!field(product.id, /^gid:\/\/shopify\/Product\/\d+$/) ||
			!object(product.variants) ||
			!Array.isArray(product.variants.nodes)
		)
			continue;
		const title = clean(product.title);
		const titleWords = new Set(words(title));
		if (!title || !terms.some((term) => titleWords.has(term))) continue;
		const remaining = terms.filter((term) => !titleWords.has(term));
		const variants: unknown[] = product.variants.nodes.slice(0, 40);
		const page = product.variants.pageInfo;
		if (
			remaining.length &&
			object(page) &&
			page.hasNextPage === true &&
			field(page.endCursor, /^.{1,1024}$/) &&
			extraPages < 2
		) {
			extraPages++;
			const next = await execute(moreQuery, {
				id: product.id,
				after: page.endCursor,
			});
			const row = next.product;
			if (
				!object(row) ||
				row.id !== product.id ||
				!object(row.variants) ||
				!Array.isArray(row.variants.nodes)
			) {
				throw new Error("Shopify product changed during lookup.");
			}
			variants.push(...row.variants.nodes.slice(0, 80));
		}
		for (const variant of variants) {
			if (
				!object(variant) ||
				!field(variant.id, /^gid:\/\/shopify\/ProductVariant\/\d+$/)
			)
				continue;
			const label = clean(variant.title);
			const options = Array.isArray(variant.selectedOptions)
				? variant.selectedOptions.map((option: unknown) =>
						object(option) ? clean(option.value) : "",
					)
				: [];
			const values = new Set(words([label, ...options].join(" ")));
			if (!label || !remaining.every((word) => values.has(word))) continue;
			if (
				!object(variant.price) ||
				!field(variant.price.amount, /^\d{1,16}(?:\.\d{1,12})?$/) ||
				!field(variant.price.currencyCode, /^[A-Z]{3}$/)
			)
				throw new Error("Shopify price unavailable.");
			matches.push({
				id: product.id,
				variantId: variant.id,
				title: label === "Default Title" ? title : title + " · " + label,
				price: variant.price.amount + " " + variant.price.currencyCode,
				url: link(product.onlineStoreUrl, hosts, variant.id),
				available:
					typeof variant.availableForSale === "boolean"
						? variant.availableForSale
						: null,
			});
			if (matches.length === 4) return matches;
		}
	}
	return matches;
}
