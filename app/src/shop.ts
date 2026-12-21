import { randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import { transaction, limit } from "./db.ts";
import {
	check,
	text,
	mac,
	id,
	hash,
	equal,
	Problem,
	type Release,
} from "./contracts.ts";
import { sealPrivate, reveal } from "./insights.ts";
import { permitted } from "./runtime.ts";
import {
	storefrontConfig,
	searchProducts,
	type Store,
} from "./connectors/shopify.ts";
import {
	cartView,
	readCart,
	policies,
	product,
	currentVariant,
	variantId,
	matchOrder,
	orderNumber,
	delivery,
	sendCode,
	updateCart,
	type Cart,
	type CartChange,
} from "./connectors/commerce.ts";

type Input = Record<string, unknown>;
type Session = {
	cart?: string;
	challenge?: {
		id: string;
		email: string;
		proof: string;
		expires: number;
		attempts: number;
	};
	revision?: number;
};
const stale = "The store changed. Refresh the cart and review again.";
const unavailable =
	"The store could not confirm this request. Refresh before trying again.";
function connection(rel: Release) {
	permitted(rel);
	const store = storefrontConfig(rel.shopWorkspace);
	check(rel.snapshot.shopify && store, "Store unavailable.", 403);
	return store;
}
async function browse(store: Store, input: Input, ip?: string) {
	switch (input.operation) {
		case "search":
			return {
				matches: await searchProducts(
					"/product " + text(input.search, 120),
					undefined,
					ip,
					input.workspace as string | undefined,
				),
			};
		case "product":
			return { product: await product(store, input.product, ip) };
		case "policies":
			return { policies: await policies(store, ip) };
	}
}
function change(input: Input) {
	const value = text(input.action, 12);
	check(
		value === "add" ||
			value === "remove" ||
			value === "change" ||
			value === "checkout",
		"Choose a cart action.",
	);
	return value;
}
async function proposed(store: Store, input: Input, cart?: Cart, ip?: string) {
	const action = change(input);
	if (action === "checkout") {
		check(
			cart?.entries.length &&
				cart.entries.every(
					(l) => l.available && (l.stock === null || l.stock >= l.quantity),
				),
			"Check your cart and available quantities first.",
			409,
		);
		return {
			action,
			summary:
				"Open the merchant checkout for " +
				cart.total +
				" estimated. Shipping and taxes may change.",
		} as const;
	}
	const variant = variantId(input.variant);
	const existing = cart?.entries.find((l) => l.variantId === variant);
	check(existing || action === "add", "Refresh your cart first.", 409);
	if (action === "remove")
		return {
			action,
			variant,
			quantity: 0,
			summary: "Remove " + existing!.product + " · " + existing!.name + "?",
		} as const;
	const count = Number(input.quantity);
	check(
		Number.isInteger(count) && count >= 1 && count <= 99,
		"Enter a quantity from 1 to 99.",
	);
	const quantity = count + (action === "add" ? (existing?.quantity ?? 0) : 0);
	check(
		quantity <= 99 && (existing || (cart?.entries.length ?? 0) < 50),
		"This change would exceed the cart limit.",
	);
	const fresh = await currentVariant(store, variant, ip);
	check(
		fresh.available && (fresh.stock === null || fresh.stock >= quantity),
		"That quantity is unavailable. Choose another variant or amount.",
		409,
	);
	return {
		action,
		variant,
		quantity,
		price: fresh.price,
		summary:
			fresh.product +
			" · " +
			fresh.name +
			" · " +
			fresh.price +
			" each. Set quantity to " +
			quantity +
			"?",
	} as const;
}
// Test reads real catalog information but cannot reach a cart or an order.
export async function previewShop(rel: Release, input: Input) {
	const store = connection(rel);
	const view = await browse(store, { ...input, workspace: rel.shopWorkspace });
	if (view) return view;
	check(
		input.operation === "review" && input.action === "add" && store.cart,
		"Test is read-only.",
		403,
	);
	return { summary: (await proposed(store, input)).summary, preview: true };
}
const wrap = (sid: string, target: string) => "store:" + sid + ":" + target;
async function load(
	c: PoolClient,
	sid: string,
	target: string,
): Promise<Session> {
	const r = await c.query(
		"select sealed from uno.shop_sessions where sid=$1 and activation=$2 and expires_at>now() for update",
		[sid, target],
	);
	return r.rowCount ? reveal(wrap(sid, target), r.rows[0].sealed) : {};
}
async function save(c: PoolClient, sid: string, target: string, s: Session) {
	await c.query(
		"insert into uno.shop_sessions(sid,activation,sealed,expires_at) values($1,$2,$3,now()+interval '24 hours') on conflict (sid) do update set activation=excluded.activation,sealed=excluded.sealed,expires_at=excluded.expires_at",
		[sid, target, sealPrivate(wrap(sid, target), s)],
	);
}
function emailAddress(value: unknown) {
	const email = text(value, 254).toLowerCase();
	check(
		/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(email),
		"Enter the email address used for the order.",
	);
	return email;
}
async function challenge(store: Store, s: Session, sid: string, input: Input) {
	check(
		store.orders && input.approved === true,
		"Review the details and request a code.",
		403,
	);
	const email = emailAddress(input.email),
		number = orderNumber(input.number);
	const code = String(randomInt(100000, 1000000));
	delete s.challenge;
	try {
		const order = await matchOrder(store, number, email);
		if (order) {
			await sendCode(store, email, code);
			s.challenge = {
				id: order,
				email: mac("recipient:" + email),
				proof: mac(sid + ":" + order + ":" + code),
				attempts: 0,
				expires: Date.now() + 600000,
			};
		}
	} catch {
		// The browser must not learn whether an order or email exists.
	}
	return { requested: true };
}
async function verify(store: Store, s: Session, sid: string, input: Input) {
	check(store.orders, "Order verification unavailable.", 403);
	const ch = s.challenge,
		code = text(input.code, 6);
	if (!ch || ch.expires <= Date.now() || ch.attempts >= 5) {
		delete s.challenge;
		return { verified: false };
	}
	if (!equal(ch.proof, mac(sid + ":" + ch.id + ":" + code))) {
		ch.attempts++;
		if (ch.attempts >= 5) delete s.challenge;
		return { verified: false };
	}
	delete s.challenge;
	const status = await delivery(store, ch.id, (email) =>
		equal(ch.email, mac("recipient:" + email)),
	).catch(() => undefined);
	return status ? { verified: true, delivery: status } : { verified: false };
}
type Authorize = (c: PoolClient, lock: boolean) => Promise<Release>;
// Persist a claim before a write. A process crash can leave a pending claim but
// cannot turn a retry into a second provider mutation or verification email.
export async function shopAction(
	embed: string,
	sid: string,
	target: string,
	input: Input,
	authorize: Authorize,
	ip?: string,
) {
	const op = text(input.operation, 16);
	const kind = op === "confirm" ? change(input) : op;
	const write = ["confirm", "challenge", "verify"].includes(op);
	const key = mac("shop:" + sid + ":" + target + ":" + id(input.requestId));
	const fingerprint = mac(hash(input));
	if (op === "challenge") {
		await limit(
			"order-email:" + mac(embed + ":" + emailAddress(input.email)),
			3,
			600,
		);
		await limit("order-session:" + sid, 4, 600);
	}
	if (op === "verify") await limit("order-code:" + sid, 8, 600);
	const lock = async (c: PoolClient) => {
		await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
			sid,
		]);
	};
	const claim = await transaction(async (c) => {
		await lock(c);
		const rel = await authorize(c, false);
		connection(rel);
		if (!write) return { rel, duplicate: false };
		const result = await c.query(
			"insert into uno.shop_operations(request_key,embed_id,kind,state,fingerprint) values($1,$2,$3,'started',$4) on conflict do nothing",
			[key, embed, kind, fingerprint],
		);
		if (result.rowCount) return { rel, duplicate: false };
		const existing = (
			await c.query(
				"select state,fingerprint from uno.shop_operations where request_key=$1",
				[key],
			)
		).rows[0];
		check(
			existing?.fingerprint === fingerprint,
			"This request has already been used.",
			409,
		);
		check(
			existing.state === "completed" &&
				["add", "change", "remove"].includes(kind),
			"The previous operation cannot be repeated. Review the current state.",
			409,
		);
		return { rel, duplicate: true };
	});
	let submitted = false;
	try {
		const store = connection(claim.rel);
		const view = await browse(
			store,
			{ ...input, workspace: claim.rel.shopWorkspace },
			ip,
		);
		if (view) {
			await transaction(async (c) => {
				await authorize(c, false);
			});
			return view;
		}
		return await transaction(async (c) => {
			await lock(c);
			const rel = await authorize(c, true);
			check(rel.binding === claim.rel.binding, stale, 409);
			const s = await load(c, sid, target);
			const finish = async (result: Input, success = true) => {
				await save(c, sid, target, s);
				if (write && !claim.duplicate)
					await c.query(
						"update uno.shop_operations set state=$1 where request_key=$2",
						[success ? "completed" : "failed", key],
					);
				return result;
			};
			if (op === "challenge")
				return finish(await challenge(store, s, sid, input));
			if (op === "verify") {
				const result = await verify(store, s, sid, input);
				return finish(result, result.verified);
			}
			check(
				store.cart && ["cart", "review", "confirm"].includes(op),
				"Cart unavailable.",
				403,
			);
			const current = s.cart ? await readCart(store, s.cart, ip) : undefined;
			const cart = current?.cart;
			if (s.cart && !cart) {
				delete s.cart;
				s.revision = (s.revision ?? 0) + 1;
				return finish({ expired: true, cart: cartView(undefined) }, false);
			}
			if (claim.duplicate || op === "cart")
				return { cart: cartView(cart), replayed: claim.duplicate };
			const proposal = await proposed(store, input, cart, ip);
			const expires =
				op === "review" ? Date.now() + 300000 : Number(input.expires);
			const proof = mac(
				hash([
					sid,
					target,
					rel.binding,
					s.revision ?? 0,
					cart ?? null,
					proposal,
					expires,
				]),
			);
			if (op === "review")
				return {
					summary: proposal.summary,
					cart: cartView(cart),
					expires,
					proof,
				};
			check(
				input.approved === true &&
					expires > Date.now() &&
					equal(proof, input.proof),
				stale,
				409,
			);
			s.revision = (s.revision ?? 0) + 1;
			if (proposal.action === "checkout") {
				check(current?.checkout, "Merchant checkout unavailable.", 409);
				return finish({ checkout: current.checkout });
			}
			submitted = true;
			const updated = await updateCart(
				store,
				cart,
				proposal.action as CartChange,
				proposal.variant,
				proposal.quantity,
				ip,
			);
			s.cart = updated.cart.id;
			return finish(
				{ cart: cartView(updated.cart), adjusted: !updated.matched },
				updated.matched,
			);
		});
	} catch (e) {
		if (write && !claim.duplicate)
			await transaction((c) =>
				c.query(
					"update uno.shop_operations set state=$1 where request_key=$2 and state='started'",
					[submitted ? "unknown" : "failed", key],
				),
			);
		if (e instanceof Problem) throw e;
		throw new Problem(502, unavailable);
	}
}
