import { isIP } from "node:net";
import { check, object, text, Problem } from "../contracts.ts";
import { providerRequest } from "./provider.ts";
import type { Store } from "./shopify.ts";

// No browser-supplied GraphQL or provider identifier reaches the order API.
const money = "amount currencyCode";
const variantShape = `id title availableForSale quantityAvailable price { ${money} }`;
const cartShape = `id checkoutUrl cost { subtotalAmount { ${money} } totalAmount { ${money} } }
 lines(first: 51){ nodes { id quantity merchandise { ... on ProductVariant { ${variantShape} product { title } } } } pageInfo { hasNextPage } }`;
const shopShape = "shop {primaryDomain {host}}";
const payload = `{cart { ${cartShape} } userErrors { code } warnings { code } }`;
export const queries = {
	product: `query UnoProduct($id:ID!){ product(id:$id) { id title description(truncateAt:1000) variants(first:100) { nodes { ${variantShape} } pageInfo {hasNextPage} } } }`,
	variant: `query UnoVariant($id:ID!){ node(id:$id) { ... on ProductVariant { ${variantShape} product {title} } } }`,
	policies: `query UnoPolicies { shop { primaryDomain {host} refundPolicy {title url} shippingPolicy {title url} privacyPolicy {title url} termsOfService {title url} } }`,
	cart: `query UnoCart($id:ID!){ ${shopShape} cart(id:$id){ ${cartShape} } }`,
	create: `mutation UnoCreate($lines:[CartLineInput!]!) { cartCreate(input:{lines:$lines}) ${payload} }`,
	add: `mutation UnoAdd($id:ID!,$lines:[CartLineInput!]!) {cartLinesAdd(cartId:$id,lines:$lines) ${payload}}`,
	change: `mutation UnoChange($id:ID!,$lines:[CartLineUpdateInput!]!) {cartLinesUpdate(cartId:$id,lines:$lines) ${payload}}`,
	remove: `mutation UnoRemove($id:ID!,$lines:[ID!]!) {cartLinesRemove(cartId:$id,lineIds:$lines) ${payload}}`,
};
export const orderQueries = {
	find: `query UnoOrderMatch($query:String!){ orders(first:2,query:$query){nodes{id name email}} }`,
	status: `query UnoDelivery($id:ID!){ order(id:$id){id name email displayFulfillmentStatus fulfillments(first:10){ status estimatedDeliveryAt trackingInfo(first:5){ company number } }} }`,
};
type Data = Record<string, unknown>;
function valid(value: unknown, max = 200) {
	check(
		typeof value === "string" &&
			value.trim() &&
			value.length <= max &&
			!/[\x00-\x09\x0b-\x1f\x7f]/.test(value),
		"Store details unavailable.",
		502,
	);
	return value.trim();
}
function price(value: unknown) {
	const v = object(value);
	check(
		typeof v.amount === "string" &&
			/^\d{1,16}(\.\d{1,12})?$/.test(v.amount) &&
			typeof v.currencyCode === "string" &&
			/^[A-Z]{3}$/.test(v.currencyCode),
		"The current price is unavailable.",
		502,
	);
	return v.amount + " " + v.currencyCode;
}
export function variantId(value: unknown) {
	check(
		typeof value === "string" &&
			/^gid:\/\/shopify\/ProductVariant\/[0-9]{1,24}$/.test(value),
		"Choose a variant.",
	);
	return value;
}
function variant(v: unknown) {
	const row = object(v);
	return {
		variantId: variantId(row.id),
		name: valid(row.title),
		price: price(row.price),
		available: row.availableForSale === true,
		stock:
			typeof row.quantityAvailable === "number" &&
			Number.isSafeInteger(row.quantityAvailable)
				? Math.max(row.quantityAvailable, 0)
				: null,
	};
}
function publicVariant(v: unknown) {
	const { stock, ...rest } = variant(v);
	return { ...rest, available: rest.available && stock !== 0 };
}
function list(o: unknown, max: number) {
	check(
		Array.isArray(o) && o.length <= max,
		"Store response is incomplete.",
		502,
	);
	return o.map(object);
}
function shopLink(store: Store, shop: unknown, url: unknown, checkout = false) {
	const base = object(object(shop).primaryDomain).host;
	if (typeof url !== "string" || !URL.canParse(url)) return;
	const u = new URL(url);
	if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash)
		return;
	if (
		u.hostname !== store.host &&
		u.hostname !== base &&
		!(checkout && u.hostname === "checkout.shopify.com")
	)
		return;
	if (
		checkout
			? !/^\/(?:\d+\/)?(?:cart\/c|checkouts?)\/[^/]+/.test(u.pathname)
			: !/\/policies\/[a-z0-9-]+$/.test(u.pathname)
	)
		return;
	return u.href;
}
async function call(
	store: Store,
	document: string,
	variables: Data,
	ip?: string,
	admin = false,
) {
	const options = admin ? store.orders : null;
	check(!admin || options, "Delivery verification is unavailable.", 403);
	const request = await providerRequest(
		"https://" +
			store.host +
			(admin ? "/admin" : "") +
			"/api/" +
			store.version +
			"/graphql.json",
		options
			? { "X-Shopify-Access-Token": options.orderToken }
			: {
					"Shopify-Storefront-Private-Token": store.token,
					...(ip && isIP(ip) ? { "Shopify-Storefront-Buyer-IP": ip } : {}),
				},
		{ query: document, variables },
	);
	return object(request.data);
}
export async function product(store: Store, input: unknown, ip?: string) {
	check(
		typeof input === "string" &&
			/^gid:\/\/shopify\/Product\/[0-9]{1,24}$/.test(input),
		"Choose a product.",
	);
	const data = await call(store, queries.product, { id: input }, ip);
	check(data.product, "This product is no longer available.", 409);
	const p = object(data.product);
	check(p.id === input, "The product changed.", 409);
	const variants = object(p.variants);
	return {
		id: p.id,
		title: valid(p.title),
		description:
			typeof p.description === "string" ? p.description.slice(0, 1000) : "",
		variants: list(variants.nodes, 100).map(publicVariant),
		more: object(variants.pageInfo).hasNextPage === true,
	};
}
export async function policies(store: Store, ip?: string) {
	const { shop } = await call(store, queries.policies, {}, ip);
	return [
		"shippingPolicy",
		"refundPolicy",
		"privacyPolicy",
		"termsOfService",
	].flatMap((key) => {
		const row = object(shop)[key];
		if (!row) return [];
		const policy = object(row),
			url = shopLink(store, shop, policy.url);
		return url ? [{ title: valid(policy.title), url }] : [];
	});
}
export async function currentVariant(store: Store, id: string, ip?: string) {
	const { node } = await call(store, queries.variant, { id }, ip);
	check(
		node && object(node).id === id,
		"The selected variant is no longer available.",
		409,
	);
	return {
		...variant(node),
		product: valid(object(object(node).product).title),
	};
}
function parseCart(value: unknown) {
	const c = object(value),
		lines = object(c.lines),
		cost = object(c.cost);
	check(
		!object(lines.pageInfo).hasNextPage,
		"Open your merchant cart to review the full list.",
		409,
	);
	const entries = list(lines.nodes, 50).map((line) => {
		const row = object(line.merchandise),
			item = variant(row);
		check(
			Number.isSafeInteger(line.quantity) && Number(line.quantity) > 0,
			"Cart quantity unavailable.",
			502,
		);
		return {
			line: valid(line.id, 1024),
			...item,
			product: valid(object(row.product).title),
			quantity: Number(line.quantity),
		};
	});
	check(
		new Set(entries.map((l) => l.variantId)).size === entries.length,
		"Use the merchant site for this cart.",
		409,
	);
	return {
		id: valid(c.id, 1024),
		entries,
		subtotal: price(cost.subtotalAmount),
		total: price(cost.totalAmount),
	};
}
export type Cart = ReturnType<typeof parseCart>;
export const cartView = (cart: Cart | undefined) =>
	cart
		? {
				subtotal: cart.subtotal,
				total: cart.total,
				items: cart.entries.map(({ stock, line, ...entry }) => ({
					...entry,
					available:
						entry.available && (stock === null || stock >= entry.quantity),
				})),
			}
		: { items: [] };
export async function readCart(store: Store, id: string, ip?: string) {
	const r = await call(store, queries.cart, { id }, ip);
	if (r.cart === null) return;
	const cart = parseCart(r.cart);
	check(cart.id === id, "The store returned a different cart.", 409);
	return {
		cart,
		checkout: shopLink(store, r.shop, object(r.cart).checkoutUrl, true),
	};
}
export type CartChange = "add" | "change" | "remove";
export async function updateCart(
	store: Store,
	prior: Cart | undefined,
	action: CartChange,
	variant: string,
	quantity: number,
	ip?: string,
) {
	const line = prior?.entries.find((i) => i.variantId === variant);
	const update =
		action === "remove" ? "remove" : line ? "change" : prior ? "add" : "create";
	const field = {
		remove: "cartLinesRemove",
		change: "cartLinesUpdate",
		add: "cartLinesAdd",
		create: "cartCreate",
	}[update];
	const vars = {
		...(prior ? { id: prior.id } : {}),
		lines:
			action === "remove"
				? [line!.line]
				: [
						line
							? { id: line.line, quantity }
							: { merchandiseId: variant, quantity },
					],
	};
	const result = object((await call(store, queries[update], vars, ip))[field]);
	if (list(result.userErrors, 100).length)
		throw new Problem(
			409,
			"Shopify declined this change. Refresh the cart before trying again.",
		);
	const cart = parseCart(result.cart);
	check(
		!prior || cart.id === prior.id,
		"Unable to confirm this cart change.",
		502,
	);
	const actual =
		cart.entries.find((v) => v.variantId === variant)?.quantity ?? 0;
	return {
		cart,
		matched: actual === quantity && !list(result.warnings, 100).length,
	};
}
export function orderNumber(value: unknown) {
	const n = text(value, 40).replace(/^#/, "");
	check(/^[a-z0-9][a-z0-9_-]{0,38}$/i.test(n), "Enter a valid order number.");
	return n.toLowerCase();
}
export async function matchOrder(store: Store, number: string, email: string) {
	const r = await call(
		store,
		orderQueries.find,
		{ query: 'name:"' + number + '"' },
		undefined,
		true,
	);
	const found = list(object(r.orders).nodes, 2).filter(
		(o) =>
			typeof o.name === "string" &&
			o.name.replace(/^#/, "").toLowerCase() === number &&
			typeof o.email === "string" &&
			o.email.trim().toLowerCase() === email,
	);
	if (
		found.length === 1 &&
		typeof found[0].id === "string" &&
		/^gid:\/\/shopify\/Order\/\d+$/.test(found[0].id)
	)
		return found[0].id;
}
export async function sendCode(store: Store, email: string, code: string) {
	const cfg = store.orders!;
	const result = await providerRequest(
		cfg.mailUrl,
		{ Authorization: "Bearer " + cfg.mailToken },
		{ to: email, code, store: store.host, expiresInSeconds: 600 },
	);
	check(
		result.accepted === true,
		"Delivery verification could not be confirmed.",
		503,
	);
}
export async function delivery(
	store: Store,
	id: string,
	recipient: (v: string) => boolean,
) {
	const v = (await call(store, orderQueries.status, { id }, undefined, true))
		.order;
	if (!v || object(v).id !== id) return;
	const row = object(v);
	if (
		typeof row.email !== "string" ||
		!recipient(row.email.trim().toLowerCase())
	)
		return;
	return {
		name: valid(row.name),
		fulfillment: valid(row.displayFulfillmentStatus),
		checkedAt: new Date().toISOString(),
		shipments: list(row.fulfillments, 10).map((item) => ({
			status: valid(item.status),
			estimated:
				typeof item.estimatedDeliveryAt === "string"
					? item.estimatedDeliveryAt.slice(0, 10)
					: null,
			tracking: list(item.trackingInfo, 5).map((t) => ({
				company: typeof t.company === "string" ? t.company.slice(0, 72) : "",
				number: typeof t.number === "string" ? t.number.slice(0, 100) : "",
			})),
		})),
	};
}
