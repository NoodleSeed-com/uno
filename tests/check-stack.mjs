// The administrator is used only for disposable database provisioning. Neither server
// receives its credentials or any of the developer's optional integration settings.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const { Client } = createRequire(
	new URL("../app/package.json", import.meta.url),
)("pg");
const admin = new URL(process.env.UNO_TEST_DATABASE_URL ?? "about:blank");
assert(
	["postgres:", "postgresql:"].includes(admin.protocol) &&
		["127.0.0.1", "localhost", "[::1]"].includes(admin.hostname) &&
		!admin.search &&
		!admin.hash,
	"Use UNO_TEST_DATABASE_URL for a disposable, local PostgreSQL cluster with CREATEDB and CREATEROLE.",
);
const random = () => randomBytes(32).toString("hex");
async function port() {
	const s = createServer().listen(0, "127.0.0.1");
	await once(s, "listening");
	const n = s.address().port;
	await new Promise((resolve) => s.close(resolve));
	return n;
}
async function stop(child) {
	if (child.exitCode !== null || child.signalCode !== null) return;
	const exited = once(child, "exit");
	child.kill("SIGTERM");
	const timer = setTimeout(() => child.kill("SIGKILL"), 4500);
	try {
		await exited;
	} finally {
		clearTimeout(timer);
	}
}
const control = new Client({ connectionString: admin.href });
await control.connect();
async function run(file) {
	const box =
		file === "shop.browser.mjs"
			? mkdtempSync(join(tmpdir(), "uno-mail-"))
			: null;
	const mailbox = box ? { UNO_SHOP_MAILBOX: join(box, "code") } : {};
	const id = "uno_test_" + random().slice(0, 20),
		pass = random();
	let role = false,
		db = false;
	const children = [];
	try {
		await control.query(
			"CREATE ROLE " +
				id +
				" LOGIN PASSWORD '" +
				pass +
				"' NOSUPERUSER NOCREATEDB NOCREATEROLE",
		);
		role = true;
		await control.query("CREATE DATABASE " + id + " OWNER " + id);
		db = true;
		const url = new URL(admin);
		url.pathname = "/" + id;
		url.username = id;
		url.password = pass;
		const p = await port(),
			r = await port();
		const mock = ["provider-flow.mjs", "setup-appearance.browser.mjs"].includes(
			file,
		);
		const env = {
			...(file === "reports.browser.mjs"
				? {
						NODE_OPTIONS: "--import=./tests/reports-fixture.mjs",
						UNO_REPORT_FIXTURE: "yes",
						UNO_ALERT_URL: "https://receiver.example.org/alerts",
						UNO_ALERT_SECRET: random(),
					}
				: {}),
			...(file === "roles.browser.mjs"
				? {
						NODE_OPTIONS: "--import=./tests/identity-fixture.mjs",
						UNO_OIDC_ISSUER: "https://identity.example.org",
						UNO_OIDC_CLIENT_ID: "synthetic",
						UNO_OIDC_CLIENT_SECRET: random(),
						UNO_SMTP_HOST: "127.0.0.1",
						UNO_SMTP_USER: "operator",
						UNO_SMTP_PASSWORD: random(),
						UNO_SMTP_FROM: "sender@example.org",
					}
				: {}),
			...(file === "whatsapp.browser.mjs"
				? { NODE_OPTIONS: "--import=./tests/whatsapp-fixture.mjs" }
				: {}),
			...(mock ? { UNO_MODEL_ENABLED: "1" } : {}),
			PATH: process.env.PATH,
			HOME: process.env.HOME,
			PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
			UNO_PORT: String(p),
			UNO_RUNTIME_PORT: String(r),
			PUBLIC_ORIGIN: "http://127.0.0.1:" + p,
			UNO_RUNTIME_URL: "http://127.0.0.1:" + r,
			UNO_SERVICE_TOKEN: random(),
			UNO_SESSION_KEY: random(),
			UNO_SETUP_TOKEN: random(),
			DATABASE_URL: url.href,
		};
		const start = (source, vars) =>
			spawn(process.execPath, [source], {
				cwd: root,
				stdio: "inherit",
				env: vars,
			});
		children.push(
			start("runtime/src/server.ts", {
				...(mock
					? {
							NODE_OPTIONS: "--import=./tests/provider-fixture.mjs",
							OPENAI_API_KEY: random(),
							OPENAI_MODEL: "offline-fixture",
						}
					: {}),
				PATH: env.PATH,
				UNO_RUNTIME_PORT: env.UNO_RUNTIME_PORT,
				UNO_SERVICE_TOKEN: env.UNO_SERVICE_TOKEN,
			}),
		);
		children.push(
			start(
				"app/src/main.ts",
				file === "shop.browser.mjs"
					? {
							...env,
							...mailbox,
							UNO_SHOP_FIXTURE: "yes",
							NODE_OPTIONS: "--import=./tests/shop-fixture.mjs",
							SHOPIFY_STORE_DOMAIN: "ceramic-fixture.myshopify.com",
							SHOPIFY_STOREFRONT_PRIVATE_TOKEN: random(),
							SHOPIFY_CART_ENABLED: "1",
							SHOPIFY_ORDER_MAIL_URL: "https://relay.example.org/codes",
							SHOPIFY_ORDER_MAIL_TOKEN: random(),
							SHOPIFY_ORDER_READ_TOKEN: random(),
						}
					: env,
			),
		);
		let healthy = false;
		for (let i = 0; i < 120; i++) {
			if (children.some((c) => c.exitCode !== null)) break;
			try {
				const response = await fetch(env.PUBLIC_ORIGIN + "/readyz", {
					signal: AbortSignal.timeout(1500),
				});
				await response.body?.cancel();
				if (response.ok) {
					healthy = true;
					break;
				}
			} catch {}
			await delay(100);
		}
		assert(healthy, "Stack failed to start");
		const suite = start("tests/" + file, {
			PATH: env.PATH,
			HOME: env.HOME,
			PLAYWRIGHT_BROWSERS_PATH: env.PLAYWRIGHT_BROWSERS_PATH,
			PUBLIC_ORIGIN: env.PUBLIC_ORIGIN,
			UNO_SETUP_TOKEN: env.UNO_SETUP_TOKEN,
			...mailbox,
			UNO_DISPOSABLE_TEST: "yes",
			...(file === "roles.browser.mjs"
				? { UNO_ROLE_TEST_DATABASE_URL: url.href }
				: {}),
			UNO_OFFLINE_PROVIDER_TEST: mock ? "yes" : "no",
		});
		const [status] = await once(suite, "exit");
		assert.equal(status, 0, file);
	} finally {
		await Promise.all(children.map(stop));
		if (box) rmSync(box, { recursive: true, force: true });
		if (db) await control.query("DROP DATABASE " + id);
		if (role) await control.query("DROP ROLE " + id);
	}
}
try {
	const suites = [
		"smoke.mjs",
		"setup.browser.mjs",
		"visitor.browser.mjs",
		"knowledge.browser.mjs",
		"provider-flow.mjs",
		"setup-appearance.browser.mjs",
		"knowledge-lifecycle.browser.mjs",
		"conversations.browser.mjs",
		"powers.browser.mjs",
		"shop.browser.mjs",
		"whatsapp.browser.mjs",
		"roles.browser.mjs",
		"reports.browser.mjs",
		"public-mcp.mjs",
	];
	const selected = process.env.UNO_TEST_SUITE;
	if (selected) assert(suites.includes(selected), "Unknown local suite");
	for (const f of selected ? [selected] : suites) await run(f);
} finally {
	await control.end();
}
