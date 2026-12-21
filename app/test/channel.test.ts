import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const adminUrl = process.env.UNO_TEST_DATABASE_URL;
const secret = () => randomBytes(32).toString("hex");
const syntheticNumber = "15555550126";
const question = "Do you have a navy jacket in medium?";

// A fresh database, a real loopback Runtime and HTTP doubles for both outside services.
// These tests never migrate the provided database. The local role needs CREATEDB.
test("durable WhatsApp and Shopify dispatch", {
	skip: !adminUrl,
	timeout: 60000,
}, async (t) => {
	const url = new URL(adminUrl!);
	assert.ok(["postgres:", "postgresql:"].includes(url.protocol));
	assert.ok(
		["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) &&
			!url.search &&
			!url.hash,
		"Use a local PostgreSQL URL without connection overrides",
	);
	const control = new Client({ connectionString: url.href });
	const database = "uno_channel_" + randomBytes(12).toString("hex");
	await control.connect();
	try {
		await control.query("create database " + database);
	} catch (error) {
		await control.end();
		throw error;
	}
	let closeDatabase: (() => Promise<void>) | undefined;
	t.after(async () => {
		try {
			await closeDatabase?.();
			await control.query("drop database " + database);
		} finally {
			await control.end();
		}
	});
	url.pathname = "/" + database;
	const listener = createServer().listen(0, "127.0.0.1");
	await once(listener, "listening");
	const address = listener.address();
	assert.ok(address && typeof address !== "string");
	await new Promise<void>((resolve) => listener.close(() => resolve()));
	const runtime = "http://127.0.0.1:" + address.port;
	const env = {
		DATABASE_URL: url.href,
		UNO_RUNTIME_URL: runtime,
		UNO_SERVICE_TOKEN: secret(),
		UNO_SESSION_KEY: secret(),
		SHOPIFY_STORE_DOMAIN: "uno-fixture.myshopify.com",
		SHOPIFY_API_VERSION: "2026-07",
		SHOPIFY_STOREFRONT_PRIVATE_TOKEN: secret(),
		WHATSAPP_APP_SECRET: secret(),
		WHATSAPP_ACCESS_TOKEN: secret(),
		WHATSAPP_PHONE_NUMBER_ID: "7771",
		WHATSAPP_GRAPH_VERSION: "v25.0",
		WHATSAPP_BUSINESS_ACCOUNT_ID: "7772",
		WHATSAPP_VERIFY_TOKEN: secret(),
	};
	const previous = { ...process.env };
	const originalFetch = globalThis.fetch;
	Object.assign(process.env, env);
	const service = spawn(
		process.execPath,
		[fileURLToPath(new URL("../../runtime/src/server.ts", import.meta.url))],
		{
			env: {
				UNO_RUNTIME_PORT: String(address.port),
				UNO_SERVICE_TOKEN: env.UNO_SERVICE_TOKEN,
				UNO_RUNTIME_HOST: "127.0.0.1",
			},
			stdio: ["ignore", "pipe", "inherit"],
		},
	);
	t.after(async () => {
		globalThis.fetch = originalFetch;
		for (const key of Object.keys(env)) {
			if (previous[key] === undefined) delete process.env[key];
			else process.env[key] = previous[key];
		}
		if (service.exitCode === null && service.signalCode === null) {
			const ended = once(service, "exit");
			service.kill("SIGTERM");
			await ended;
		}
	});
	await once(service.stdout, "data", { signal: AbortSignal.timeout(10000) });
	const db = await import("../src/db.ts");
	closeDatabase = db.stop;
	const { blank, hash, mac } = await import("../src/contracts.ts");
	const { binding } = await import("../src/runtime.ts");
	const { receive, processOne } = await import("../src/channel.ts");
	const { parseMeta } = await import("../src/connectors/index.ts");
	const site = "https://store.example";
	await db.init(site);
	const publish = (shopify: boolean, whatsapp: boolean) =>
		db.transaction(async (c) => {
			const w = await db.workspace(c, true);
			const snapshot = {
				...blank(site),
				shopify,
				whatsapp,
				faqs: [{ question: "Hours?", answer: "Monday at 10." }],
			};
			w.activation = randomUUID();
			w.live = {
				id: randomUUID(),
				number: 1,
				at: new Date().toISOString(),
				revision: 1,
				snapshot,
				digest: hash(snapshot),
				binding: binding(snapshot),
			};
			await db.save(c, w, "publish", "Synthetic release");
		});
	const row = (id: string) =>
		db.transaction(
			async (c) =>
				(
					await c.query("select * from uno.inbox where event_id=$1", [
						mac("in:" + id),
					])
				).rows[0],
		);
	function batch(
		id: string,
		text = question,
		at = Date.now(),
		phone = env.WHATSAPP_PHONE_NUMBER_ID,
	) {
		const payload = Buffer.from(
			JSON.stringify({
				object: "whatsapp_business_account",
				entry: [
					{
						id: env.WHATSAPP_BUSINESS_ACCOUNT_ID,
						changes: [
							{
								field: "messages",
								value: {
									messaging_product: "whatsapp",
									metadata: {
										phone_number_id: phone,
									},
									messages: [
										{
											id,
											from: syntheticNumber,
											timestamp: String(Math.floor(at / 1000)),
											type: "text",
											text: { body: text },
										},
									],
								},
							},
						],
					},
				],
			}),
		);
		const signature =
			"sha256=" +
			createHmac("sha256", env.WHATSAPP_APP_SECRET)
				.update(payload)
				.digest("hex");
		return parseMeta(payload, signature);
	}
	const sends: string[] = [],
		lookups: string[] = [],
		networkErrors: string[] = [];
	let onLookup: (() => Promise<void>) | undefined;
	let loseAcknowledgement = false;
	globalThis.fetch = async (input, init) => {
		const address = String(input);
		if (address === runtime + "/answer") return originalFetch(input, init);
		const hdr = new Headers(init?.headers);
		if (
			address ===
			"https://" + env.SHOPIFY_STORE_DOMAIN + "/api/2026-07/graphql.json"
		) {
			if (
				hdr.get("Shopify-Storefront-Private-Token") !==
				env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN
			)
				networkErrors.push("Shopify authorization");
			lookups.push(JSON.parse(String(init?.body)).variables.query);
			await onLookup?.();
			return Response.json({
				data: {
					shop: { primaryDomain: { host: "store.example" } },
					search: {
						nodes: [
							{
								id: "gid://shopify/Product/173",
								title: "Navy Jacket",
								onlineStoreUrl: site + "/products/navy-jacket",
								variants: {
									nodes: [
										{
											id: "gid://shopify/ProductVariant/178",
											title: "Medium",
											availableForSale: true,
											price: { amount: "79.00", currencyCode: "EUR" },
											selectedOptions: [{ name: "Size", value: "M" }],
										},
									],
								},
							},
						],
					},
				},
			});
		}
		if (address === "https://graph.facebook.com/v25.0/7771/messages") {
			const payload = JSON.parse(String(init?.body));
			if (
				hdr.get("authorization") !== "Bearer " + env.WHATSAPP_ACCESS_TOKEN ||
				payload.to !== syntheticNumber ||
				payload.type !== "text"
			)
				networkErrors.push("Meta authorization or recipient");
			sends.push(payload.text.body);
			if (loseAcknowledgement) throw Error("Response lost after dispatch");
			return Response.json({ messages: [{ id: "provider." + sends.length }] });
		}
		networkErrors.push("Unexpected outbound request");
		throw Error("Unexpected outbound request");
	};

	await t.test(
		"verified inbound → encrypted inbox → one real Runtime answer → acceptance → delivery",
		async () => {
			await publish(true, true);
			await Promise.all([
				receive(batch("question")),
				receive(batch("question")),
			]);
			const queued = await row("question");
			assert.equal(queued.state, "queued");
			assert.ok(queued.payload);
			assert.ok(
				!JSON.stringify(queued).includes(question) &&
					!JSON.stringify(queued).includes(syntheticNumber),
			);
			const workers = await Promise.all([processOne(), processOne()]);
			assert.equal(workers.filter(Boolean).length, 1);
			assert.equal(sends.length, 1);
			assert.match(sends[0], /Navy Jacket · Medium/);
			assert.match(sends[0], /79.00 EUR · Available for sale/);
			assert.ok(
				sends[0].includes(
					"https://store.example/products/navy-jacket?variant=178",
				),
			);
			const accepted = await row("question");
			assert.equal(accepted.state, "accepted");
			assert.equal(accepted.payload, null);
			assert.equal(accepted.provider_id, mac("provider.1"));
			await db.init(site);
			await receive(batch("question"));
			assert.equal(await processOne(), false);
			for (const status of ["delivered", "sent", "delivered"]) {
				await receive({
					messages: [],
					statuses: [{ id: "provider.1", status }],
				});
			}
			assert.equal((await row("question")).state, "delivered");
			assert.equal(sends.length, 1);
		},
	);

	await t.test(
		"pausing during a delayed Shopify read prevents dispatch",
		async () => {
			const started = Promise.withResolvers<void>(),
				release = Promise.withResolvers<void>();
			onLookup = async () => {
				started.resolve();
				await release.promise;
			};
			await receive(batch("paused"));
			const work = processOne();
			try {
				await Promise.race([
					started.promise,
					work.then(() => {
						throw Error("Shopify lookup did not start");
					}),
				]);
				await publish(true, false);
			} finally {
				release.resolve();
				onLookup = undefined;
			}
			await work;
			assert.equal((await row("paused")).state, "suppressed");
			await receive(batch("disabled"));
			assert.equal((await row("disabled")).state, "ignored");
			assert.equal(sends.length, 1);
		},
	);

	await t.test(
		"STOP during retrieval blocks existing and future messages until START",
		async () => {
			await publish(true, true);
			onLookup = () => receive(batch("control", "STOP"));
			await receive(batch("pending"));
			await processOne();
			onLookup = undefined;
			assert.equal((await row("pending")).state, "suppressed");
			await receive(batch("after-stop"));
			await processOne();
			assert.equal((await row("after-stop")).state, "suppressed");
			assert.equal(sends.length, 1);
			await receive(batch("start", "START"));
			await publish(false, true);
			await receive(batch("only-faq", "Hours?"));
			await processOne();
			assert.equal(sends[1], "Monday at 10.");
			assert.equal(lookups.length, 3);
		},
	);

	await t.test(
		"expired messages, rotated credentials and abandoned leases never trigger a send",
		async () => {
			await receive(batch("expired", question, Date.now() - 86401000));
			assert.equal(await row("expired"), undefined);
			await receive(batch("unbound"));
			process.env.WHATSAPP_ACCESS_TOKEN = secret();
			try {
				await processOne();
			} finally {
				process.env.WHATSAPP_ACCESS_TOKEN = env.WHATSAPP_ACCESS_TOKEN;
			}
			assert.equal((await row("unbound")).state, "suppressed");
			await receive(batch("lease"));
			await db.transaction(async (c) => {
				await c.query(
					"update uno.inbox set state='sending', lease_until=now()-interval '1 second' where event_id=$1",
					[mac("in:lease")],
				);
			});
			assert.equal(await processOne(), false);
			assert.equal((await row("lease")).state, "unknown");
			assert.equal((await row("lease")).payload, null);
			assert.equal(sends.length, 2);
		},
	);

	await t.test(
		"unknown provider acceptance cannot be automatically replayed",
		async () => {
			loseAcknowledgement = true;
			await receive(batch("uncertain", "Hours?"));
			await processOne();
			assert.equal((await row("uncertain")).state, "unknown");
			await receive(batch("uncertain", "Hours?"));
			assert.equal(await processOne(), false);
			assert.equal(sends.length, 3);
		},
	);
	await t.test(
		"two simultaneous numbers keep workspaces, events, opt-outs and receipts isolated",
		async () => {
			const space = randomUUID(),
				studio = secret(),
				phone = "8899";
			const config = {
				key: "studio",
				label: "Studio",
				phoneId: phone,
				account: env.WHATSAPP_BUSINESS_ACCOUNT_ID,
				token: studio,
				workspaceId: space,
			};
			const { phoneList } = await import("../src/connectors/whatsapp.ts");
			const { checkPhone } = await import("../src/channel.ts");
			const prev = process.env.WHATSAPP_BINDINGS;
			try {
				process.env.WHATSAPP_BINDINGS = JSON.stringify([
					config,
					{ ...config, key: "repeat" },
				]);
				assert.equal(phoneList().length, 0);
				process.env.WHATSAPP_BINDINGS = JSON.stringify([config]);
				assert.equal(phoneList().length, 2);
				const snap = {
					...blank(site),
					whatsapp: true,
					whatsappNumber: "studio",
					faqs: [{ question: "Hours?", answer: "Tuesday at noon." }],
				};
				assert.throws(() => checkPhone(snap, randomUUID()), /this workspace/);
				const other = db.empty(snap);
				const second = {
					...other,
					live: {
						id: randomUUID(),
						number: 1,
						at: new Date().toISOString(),
						revision: 1,
						snapshot: snap,
						digest: hash(snap),
						binding: binding(snap),
					},
				};
				await db.transaction(async (c) => {
					await c.query(
						"insert into uno.spaces(id,profile,onboarded) values($1,$2,true)",
						[space, { name: "Studio" }],
					);
					await c.query(
						"insert into uno.assistants(space_id,data) values($1,$2)",
						[space, second],
					);
				});
				// Re-running all migrations must preserve both numbers, even on an upgraded database.
				await db.init(site);
				const results: string[] = [];
				globalThis.fetch = async (input, init) => {
					const uri = String(input);
					if (uri === runtime + "/answer") return originalFetch(input, init);
					const extra = uri.endsWith("/" + phone + "/messages");
					if (
						new Headers(init?.headers).get("Authorization") !==
						"Bearer " + (extra ? studio : env.WHATSAPP_ACCESS_TOKEN)
					)
						throw Error("Invalid binding");
					results.push(
						[
							extra ? "studio" : "primary",
							JSON.parse(String(init?.body)).text.body,
						].join(" "),
					);
					return Response.json({
						messages: [{ id: "same-receipt-" + (results.length > 2 ? 2 : 1) }],
					});
				};
				await receive(batch("same-event", "Hours?"));
				await receive(batch("same-event", "Hours?", Date.now(), phone));
				await processOne();
				await processOne();
				assert.deepEqual(results, [
					"primary Monday at 10.",
					"studio Tuesday at noon.",
				]);
				await receive({
					messages: [],
					statuses: [
						{ number: "studio", id: "same-receipt-1", status: "delivered" },
					],
				});
				assert.equal((await row("same-event")).state, "accepted");
				await receive(batch("single-stop", "STOP", Date.now(), phone));
				await receive(batch("check-after", "Hours?", Date.now(), phone));
				await receive(batch("check-after", "Hours?"));
				await processOne();
				assert.equal(await processOne(), false);
				assert.equal(results.length, 3);
				assert.equal(results.at(-1), "primary Monday at 10.");
			} finally {
				if (prev === undefined) delete process.env.WHATSAPP_BINDINGS;
				else process.env.WHATSAPP_BINDINGS = prev;
			}
		},
	);
	assert.deepEqual(networkErrors, []);
});
