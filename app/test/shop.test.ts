import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import {
	storefrontConfig,
	shopFeatures,
	searchProducts,
} from "../src/connectors/shopify.ts";
import {
	readCart,
	policies,
	delivery,
	matchOrder,
	orderNumber,
} from "../src/connectors/commerce.ts";
import { binding, permitted } from "../src/runtime.ts";
import { hash, blank, type Release } from "../src/contracts.ts";

const random = () => randomBytes(24).toString("hex");
const a = randomUUID(),
	b = randomUUID();
const first = { domain: "willow.myshopify.com", token: random(), cart: true };
const second = { domain: "clay.myshopify.com", token: random() };
function env(t: import("node:test").TestContext) {
	const previous = { ...process.env };
	Object.assign(process.env, {
		UNO_SESSION_KEY: random(),
		SHOPIFY_STORE_DOMAIN: "global.myshopify.com",
		SHOPIFY_STOREFRONT_PRIVATE_TOKEN: random(),
		SHOPIFY_STORES_JSON: JSON.stringify({ [a]: first, [b]: second }),
	});
	t.after(() => {
		for (const k of Object.keys(process.env))
			if (!(k in previous)) delete process.env[k];
		Object.assign(process.env, previous);
	});
}
test("workspace mappings isolate merchant traffic and changing a merchant invalidates only its releases", async (t) => {
	env(t);
	assert.deepEqual(shopFeatures(a), { cart: true, orders: false });
	assert.deepEqual(shopFeatures(b), { cart: false, orders: false });
	assert.equal(storefrontConfig(randomUUID()), undefined);
	assert.equal(storefrontConfig(), undefined);
	const snapshot = { ...blank("http://localhost"), shopify: true };
	const release: Release = {
		id: randomUUID(),
		at: new Date().toISOString(),
		number: 1,
		revision: 1,
		snapshot,
		digest: hash(snapshot),
		binding: binding(snapshot, a),
		shopWorkspace: a,
	};
	permitted(release);
	assert.throws(() => permitted({ ...release, shopWorkspace: b }));
	const before = binding(snapshot, b);
	const seen: string[] = [];
	t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
		const host = new URL(url).hostname;
		seen.push(host);
		assert.equal(
			new Headers(opts.headers).get("Shopify-Storefront-Private-Token"),
			host === first.domain ? first.token : second.token,
		);
		return Response.json({ data: { search: { nodes: [] } } });
	});
	await searchProducts("/product clay", undefined, undefined, a);
	await searchProducts("/product clay", undefined, undefined, b);
	assert.deepEqual(seen, [first.domain, second.domain]);
	process.env.SHOPIFY_STORES_JSON = JSON.stringify({
		[a]: { ...first, token: random() },
		[b]: second,
	});
	assert.throws(() => permitted(release));
	assert.equal(binding(snapshot, b), before);
	process.env.SHOPIFY_STORES_JSON = "malformed";
	assert(!storefrontConfig(a));
});
test("merchant links must use approved HTTPS hosts and checkout paths", async (t) => {
	env(t);
	const store = storefrontConfig(a)!;
	const shop = {
		primaryDomain: { host: "shop.example.org" },
		refundPolicy: {
			title: "Refund terms",
			url: "https://shop.example.org/policies/refund-policy",
		},
		shippingPolicy: {
			title: "External",
			url: "https://other.example.org/policies/shipping-policy",
		},
	};
	const zero = { amount: "0", currencyCode: "USD" };
	const cart = {
		id: "secret-cart-reference",
		cost: { subtotalAmount: zero, totalAmount: zero },
		lines: { nodes: [], pageInfo: { hasNextPage: false } },
		checkoutUrl: "",
	};
	t.mock.method(globalThis, "fetch", async () =>
		Response.json({ data: { shop, cart } }),
	);
	assert.deepEqual(await policies(store), [shop.refundPolicy]);
	for (const candidate of [
		"https://other.example.org/cart/c/123",
		"https://shop.example.org@other.example.org/cart/c/123",
		"http://shop.example.org/cart/c/123",
		"https://shop.example.org/admin",
	]) {
		cart.checkoutUrl = candidate;
		assert.equal((await readCart(store, cart.id))?.checkout, undefined);
	}
	cart.checkoutUrl = "https://shop.example.org/cart/c/123";
	assert.equal((await readCart(store, cart.id))?.checkout, cart.checkoutUrl);
});
test("separate order credentials and an exact fresh email match are required", async (t) => {
	env(t);
	const keys = {
		...first,
		orderToken: random(),
		mailToken: random(),
		mailUrl: "https://relay.example.org/codes",
	};
	for (const invalid of [
		{ orderToken: first.token },
		{ mailToken: first.token },
		{ mailToken: keys.orderToken },
		{ mailUrl: "http://relay.example.org" },
		{ mailUrl: "https://user:pass@relay.example.org/" },
	]) {
		process.env.SHOPIFY_STORES_JSON = JSON.stringify({
			[a]: { ...keys, ...invalid },
		});
		assert.equal(shopFeatures(a)?.orders, false);
	}
	process.env.SHOPIFY_STORES_JSON = JSON.stringify({ [a]: keys });
	const store = storefrontConfig(a)!;
	assert.throws(() => orderNumber("123 OR *"));
	const order = {
		id: "gid://shopify/Order/22",
		name: "#22",
		email: "owner@example.org",
		displayFulfillmentStatus: "UNFULFILLED",
		fulfillments: [],
	};
	t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
		assert.equal(new URL(url).pathname, "/admin/api/2026-07/graphql.json");
		assert.equal(
			new Headers(opts.headers).get("X-Shopify-Access-Token"),
			keys.orderToken,
		);
		return Response.json({ data: { orders: { nodes: [order] }, order } });
	});
	assert.equal(await matchOrder(store, "22", "wrong@example.org"), undefined);
	assert.equal(await matchOrder(store, "22", "owner@example.org"), order.id);
	assert.equal(
		await delivery(store, order.id, (email) => email === "wrong@example.org"),
		undefined,
	);
	const status = await delivery(
		store,
		order.id,
		(email) => email === "owner@example.org",
	);
	assert.equal(status?.fulfillment, "UNFULFILLED");
	assert.doesNotMatch(JSON.stringify(status), /owner@example|gid:\/\//);
});
