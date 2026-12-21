import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";
const {
	PUBLIC_ORIGIN: site,
	UNO_SETUP_TOKEN: token,
	UNO_SHOP_MAILBOX: box,
} = process.env;
assert(
	process.env.UNO_DISPOSABLE_TEST === "yes" &&
		box &&
		token &&
		new URL(site).hostname === "127.0.0.1",
);
const browser = await chromium.launch();
try {
	const owner = await browser.newPage(),
		visitor = await browser.newPage({ viewport: { width: 320, height: 720 } });
	const errors = [];
	for (const p of [owner, visitor]) {
		p.setDefaultTimeout(7000);
		p.on("pageerror", (e) => errors.push(e.message));
	}
	let state = await (await owner.request.get(site + "/api/state")).json();
	async function api(path, data, status = 200) {
		const r = await owner.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": state.csrf },
			data: { scope: state.assistantId, ...data },
		});
		const body = await r.json();
		assert.equal(r.status(), status, path + " " + (body.error ?? ""));
		if (body.authenticated) state = body;
		return body;
	}
	const click = (p, name) =>
		p.getByRole("button", { name, exact: true }).first().click();
	const vc = (name) => click(visitor, name),
		oc = (name) => click(owner, name);
	await api("setup", { password: randomUUID(), setupToken: token });
	await api("onboarding", {
		name: "Willow Studio",
		draft: {
			...state.draft,
			shopify: true,
			name: "Willow",
			origins: [site],
			retainConversations: true,
			faqs: [{ question: "Where are you?", answer: "By the lake." }],
		},
	});
	assert(state.shop?.orders && state.shop.cart);
	await api("test", { revision: state.revision });
	const tid = state.test.id;
	await api(
		"preview/shop",
		{ testId: tid, operation: "confirm", action: "add" },
		403,
	);
	await api("preview/shop", { testId: tid, operation: "challenge" }, 403);
	await owner.goto(site + "/?page=assistant");
	await oc("Browse store");
	await owner.getByLabel("Product name").fill("mug");
	await oc("Find products");
	await oc("Willow mug · Mint · 12 USD");
	await oc("Review addition");
	await owner.getByText(/Test stops before/).waitFor();
	await api("publish", { testId: tid, activation: state.activation });
	const path = site + "/api/live/" + state.embedId + "/shop";
	const session = randomUUID(),
		version = state.activation;
	async function shop(data, status = 200, sid = session) {
		const r = await visitor.request.post(path, {
			headers: { origin: site },
			data: {
				versionId: version,
				consent: true,
				sessionId: sid,
				requestId: randomUUID(),
				...data,
			},
		});
		const raw = await r.text();
		assert.doesNotMatch(
			raw,
			/never-public|gid:\/\/shopify\/(?:Cart|Order)|guest@example.org/,
		);
		const value = JSON.parse(raw);
		assert.equal(
			r.status(),
			status,
			data.operation + " " + (value.error ?? ""),
		);
		return value;
	}
	const current = "gid://shopify/ProductVariant/20",
		add = { action: "add", variant: current, quantity: 1 };
	const staged = await shop({ ...add, operation: "review" });
	const command = {
		...add,
		operation: "confirm",
		approved: true,
		requestId: randomUUID(),
		proof: staged.proof,
		expires: staged.expires,
	};
	await shop(command, 409, randomUUID());
	await shop({ ...command, quantity: 2, requestId: randomUUID() }, 409);
	const r = await shop(command);
	assert.equal(r.cart.items[0].quantity, 1);
	const replay = await shop(command);
	assert(replay.replayed);
	assert.deepEqual(r.cart, replay.cart);
	assert.equal(
		(await shop({ operation: "cart" }, 200, randomUUID())).cart.items.length,
		0,
	);
	const change = { action: "change", variant: current, quantity: 2 };
	const review = await shop({ ...change, operation: "review" });
	const changed = await shop({
		...change,
		operation: "confirm",
		approved: true,
		proof: review.proof,
		expires: review.expires,
	});
	assert.equal(changed.cart.items[0].quantity, 2);
	const stale = {
		action: "add",
		variant: "gid://shopify/ProductVariant/22",
		quantity: 1,
	};
	const previous = await shop({ ...stale, operation: "review" });
	await shop(
		{
			...stale,
			operation: "confirm",
			approved: true,
			proof: previous.proof,
			expires: previous.expires,
		},
		409,
	);
	await shop({
		operation: "challenge",
		number: "#4711",
		email: "someone@example.org",
		approved: true,
	});
	assert(!existsSync(box));
	await visitor.goto(site + "/assistant/" + state.embedId);
	await vc("Agree and continue");
	await visitor
		.getByLabel("Your question")
		.fill("Do you have a Willow mug in Mint?");
	await vc("Send");
	await vc("View options · Willow mug · Mint");
	await visitor.getByText("A hand-thrown mug with a satin glaze.").waitFor();
	assert.equal(
		await visitor.getByRole("button", { name: "Review addition" }).count(),
		2,
	);
	await vc("Review addition");
	await vc("Confirm change");
	await visitor.getByText("Cart updated.").waitFor();
	await visitor.getByLabel("New quantity").fill("2");
	await vc("Review change");
	await vc("Confirm change");
	await visitor.getByText("Estimated total · 24 USD").waitFor();
	await vc("Review checkout");
	assert.equal(
		await visitor
			.getByRole("link", { name: "Continue to merchant checkout" })
			.count(),
		0,
	);
	await vc("Get checkout link");
	const link = visitor.getByRole("link", {
		name: "Continue to merchant checkout",
	});
	assert.equal(
		await link.getAttribute("href"),
		"https://studio.example.org/cart/c/shop-link",
	);
	await vc("View cart");
	await vc("Remove item");
	await vc("Confirm change");
	await visitor.getByText("Your cart is empty.").waitFor();
	await vc("Browse store");
	await vc("Store policies");
	assert.equal(
		await visitor
			.getByRole("link", { name: "Shipping policy" })
			.getAttribute("href"),
		"https://studio.example.org/policies/shipping-policy",
	);
	assert.equal(await visitor.getByText("Unsafe link").count(), 0);
	await vc("Track an order");
	await visitor.getByLabel("Order number").fill("#4711");
	await visitor.getByLabel("Order email").fill("guest@example.org");
	await vc("Email a code");
	await visitor.getByLabel("Six-digit code").waitFor();
	const code = readFileSync(box, "utf8");
	assert.equal((await shop({ operation: "verify", code })).verified, false);
	await visitor.getByLabel("Six-digit code").fill(code);
	await vc("Check delivery");
	await visitor.getByText(/SHIP-42/).waitFor();
	const report = await api("insights/summary", { channel: "shopify" });
	assert.equal(report.counts.checkouts, 1);
	assert.equal(report.counts.verifications, 1);
	assert(report.counts.carts >= 3);
	assert.doesNotMatch(
		JSON.stringify(report),
		/guest@example|SHIP-42|shop-link|never-public/,
	);
	const inside = await visitor
		.getByRole("region", { name: "Store", exact: true })
		.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
	assert(inside);
	const saved = await (await owner.request.get(site + "/api/state")).text();
	assert.doesNotMatch(
		saved,
		/guest@example.org|SHIP-42|shop-link|never-public/,
	);
	await vc("Back to chat");
	await vc("Talk to a person");
	await visitor.getByText(/team has your request/).waitFor();
	assert(
		await visitor
			.getByRole("button", { name: "Shop", exact: true })
			.isDisabled(),
	);
	await vc("Withdraw consent");
	await visitor.getByText(/Consent withdrawn/).waitFor();
	const withdrawal = await visitor.request.post(
		path.replace(/\/shop$/, "/withdraw"),
		{ headers: { origin: site }, data: { sessionId: session } },
	);
	assert.equal(withdrawal.status(), 200);
	await shop({ operation: "cart" }, 403);
	await api("disable", { activation: state.activation });
	await shop({ operation: "cart" }, 404, randomUUID());
	assert.deepEqual(errors, []);
	console.log(
		"Passed isolated Shopify search, Test review, variant stock changes, cart confirmation, replay, merchant checkout, order verification, per-session handoff and withdrawal.",
	);
} finally {
	await browser.close();
}
