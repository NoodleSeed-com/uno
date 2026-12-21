// Local-only, deterministic merchant double for the disposable stack.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
const e = process.env;
assert(
	e.UNO_SHOP_FIXTURE === "yes" &&
		e.UNO_SHOP_MAILBOX &&
		new URL(e.PUBLIC_ORIGIN).hostname === "127.0.0.1" &&
		e.SHOPIFY_STORE_DOMAIN === "ceramic-fixture.myshopify.com",
);
const real = globalThis.fetch;
const price = (amount) => ({ amount: String(amount), currencyCode: "USD" });
const shop = {
	primaryDomain: { host: "studio.example.org" },
	shippingPolicy: {
		title: "Shipping policy",
		url: "https://studio.example.org/policies/shipping-policy",
	},
	refundPolicy: {
		title: "Unsafe link",
		url: "https://invalid.example/policies/refund-policy",
	},
};
const variant = (id, title, priceAmount, stock) => ({
	id: "gid://shopify/ProductVariant/" + id,
	title,
	availableForSale: stock > 0,
	price: price(priceAmount),
	quantityAvailable: stock,
	product: { title: "Willow mug" },
});
const variants = [
	variant(20, "Mint", 12, 8),
	variant(21, "Lilac", 15, 0),
	variant(22, "Clay", 14, 2),
];
const product = {
	id: "gid://shopify/Product/10",
	onlineStoreUrl: "https://studio.example.org/products/mug",
	title: "Willow mug",
	description: "A hand-thrown mug with a satin glaze.",
	variants: { nodes: variants, pageInfo: { hasNextPage: false } },
};
const carts = new Map();
let adjusted = false;
const order = {
	id: "gid://shopify/Order/4711",
	name: "#4711",
	email: "guest@example.org",
	displayFulfillmentStatus: "FULFILLED",
	fulfillments: [
		{
			status: "SUCCESS",
			estimatedDeliveryAt: "2030-01-08T10:00:00Z",
			trackingInfo: [{ company: "Parcel Post", number: "SHIP-42" }],
		},
	],
};
function total(c) {
	const current = c.lines.nodes.reduce(
		(n, x) => n + Number(x.merchandise.price.amount) * x.quantity,
		0,
	);
	c.cost = { subtotalAmount: price(current), totalAmount: price(current) };
	return c;
}
globalThis.fetch = async (input, opts) => {
	const u = new URL(input);
	if (u.origin === e.UNO_RUNTIME_URL) return real(input, opts);
	const body = JSON.parse(opts.body);
	if (u.href === e.SHOPIFY_ORDER_MAIL_URL) {
		assert.equal(
			opts.headers.Authorization,
			"Bearer " + e.SHOPIFY_ORDER_MAIL_TOKEN,
		);
		assert.equal(body.to, order.email);
		assert.match(body.code, /^\d{6}$/);
		writeFileSync(e.UNO_SHOP_MAILBOX, body.code, { flag: "wx", mode: 0o600 });
		return Response.json({ accepted: true });
	}
	assert.equal(u.origin, "https://" + e.SHOPIFY_STORE_DOMAIN);
	const { query: q, variables: v } = body;
	const result = (data) => Response.json({ data });
	if (u.pathname.startsWith("/admin/")) {
		assert.equal(
			opts.headers["X-Shopify-Access-Token"],
			e.SHOPIFY_ORDER_READ_TOKEN,
		);
		if (q.includes("UnoOrderMatch"))
			return result({
				orders: { nodes: v.query === 'name:"4711"' ? [order] : [] },
			});
		if (q.includes("UnoDelivery"))
			return result({ order: v.id === order.id ? order : null });
		throw Error("Unknown delivery query");
	}
	assert.equal(
		opts.headers["Shopify-Storefront-Private-Token"],
		e.SHOPIFY_STOREFRONT_PRIVATE_TOKEN,
	);
	if (q.includes("UnoSearch"))
		return result({ shop, search: { nodes: [product] } });
	if (q.includes("UnoPolicies")) return result({ shop });
	if (q.includes("UnoProduct")) return result({ product });
	if (q.includes("UnoVariant")) {
		const row = variants.find((x) => x.id === v.id);
		if (row === variants[2]) {
			const was = adjusted;
			adjusted = true;
			if (was) return result({ node: { ...row, quantityAvailable: 0 } });
		}
		return result({ node: row });
	}
	if (q.includes("UnoCart"))
		return result({ cart: carts.get(v.id) ?? null, shop });
	const mutation = [
		"cartCreate",
		"cartLinesAdd",
		"cartLinesRemove",
		"cartLinesUpdate",
	].find((k) => q.includes(k + "("));
	assert(mutation);
	const c =
		mutation === "cartCreate"
			? {
					id: "gid://shopify/Cart/" + randomUUID() + "?key=never-public",
					lines: { nodes: [], pageInfo: { hasNextPage: false } },
					checkoutUrl: "https://studio.example.org/cart/c/shop-link",
				}
			: carts.get(v.id);
	assert(c);
	const l = v.lines[0];
	if (l.merchandiseId)
		c.lines.nodes.push({
			id: "gid://shopify/CartLine/" + randomUUID(),
			merchandise: variants.find((x) => x.id === l.merchandiseId),
			quantity: l.quantity,
		});
	else if (l.id)
		c.lines.nodes.find((row) => row.id === l.id).quantity = l.quantity;
	else c.lines.nodes = c.lines.nodes.filter((row) => row.id !== l);
	carts.set(c.id, c);
	return result({
		[mutation]: { cart: total(c), userErrors: [], warnings: [] },
	});
};
