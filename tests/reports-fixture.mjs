// Loaded only in the disposable app. All webhook traffic stays in this process.
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const { Client } = createRequire(
	new URL("../app/package.json", import.meta.url),
)("pg");
const {
	UNO_ALERT_URL: url,
	UNO_ALERT_SECRET: secret,
	DATABASE_URL: db,
	UNO_REPORT_FIXTURE,
} = process.env;
assert(
	UNO_REPORT_FIXTURE === "yes" &&
		url === "https://receiver.example.org/alerts" &&
		secret &&
		new URL(db).hostname === "127.0.0.1",
);
void (async () => {
	const pg = new Client({ connectionString: db });
	await pg.connect();
	try {
		for (let i = 0; i < 150; i++) {
			const res = await pg
				.query("select id from uno.spaces limit 1")
				.catch(() => null);
			if (res?.rows.length) {
				process.env.UNO_ALERT_WORKSPACE = res.rows[0].id;
				return;
			}
			await delay(80);
		}
		throw Error("No disposable workspace.");
	} finally {
		await pg.end();
	}
})();
const original = fetch,
	received = new Map();
globalThis.fetch = async (location, config) => {
	if (String(location) !== url) {
		assert.equal(new URL(location).hostname, "127.0.0.1");
		return original(location, config);
	}
	const headers = new Headers(config.headers),
		event = JSON.parse(config.body);
	assert.deepEqual(Object.keys(event).sort(), [
		"assistant",
		"at",
		"id",
		"kind",
		"version",
	]);
	assert.equal(headers.get("idempotency-key"), event.id);
	assert.equal(
		headers.get("x-uno-signature"),
		createHmac("sha256", secret)
			.update(headers.get("x-uno-timestamp") + "." + config.body)
			.digest("hex"),
	);
	if (!received.has(event.id)) {
		received.set(event.id, config.body);
		return new Response(null, { status: 503 });
	}
	assert.equal(received.get(event.id), config.body);
	return new Response(null, { status: 202 });
};
