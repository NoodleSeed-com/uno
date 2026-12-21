import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { binding, reply } from "../src/runtime.ts";
import {
	blank,
	parseDraft,
	validate,
	hash,
	origin,
	Problem,
} from "../src/contracts.ts";

test("origins are exact and never use implicit wildcard domains", () => {
	for (const s of [
		"*",
		"http://example.com",
		"https://store.example/path",
		"https://a.invalid:443",
		"https://a:b@store.example",
		"https://store.local",
	])
		assert.throws(() => origin(s));
	for (const s of ["http://localhost:4180", "https://shop.example"])
		assert.equal(origin(s), s);
});
test("review hashes are stable across JSON key order and reject an empty build", () => {
	const d = blank("https://example.org");
	assert.throws(() => validate(d));
	assert.equal(hash(d), hash(Object.fromEntries(Object.entries(d).reverse())));
	const input = {
		...d,
		faqs: [{ question: "What time?", answer: "Noon" }],
		unknown: "discard",
	};
	assert.equal("unknown" in parseDraft(input), false);
	validate(parseDraft(input));
	assert.notEqual(hash(parseDraft(input)), hash(d));
	assert.throws(() =>
		parseDraft({
			...d,
			sources: [{ title: "test", text: "x".repeat(262145) }],
		}),
	);
});

test("the editor accepts 100 full-size documents and enforces UTF-8 byte limits before publishing", () => {
	const exact = "é".repeat(128 * 1024);
	assert.equal(Buffer.byteLength(exact), 256 * 1024);
	const sources = Array.from({ length: 100 }, (_, i) => ({
		title: "Guide " + i,
		kind: "markdown",
		text: exact,
	}));
	const draft = { ...blank("https://studio.example"), sources };
	const parsed = parseDraft(draft);
	assert.equal(parsed.sources.length, 100);
	assert.equal(parsed.sources[99]?.text, exact);
	validate(parsed);
	assert.throws(
		() => parseDraft({ ...draft, sources: [...sources, sources[0]] }),
		Problem,
	);
	for (const text of [exact + "a", "\ud800", "not\0text"]) {
		assert.throws(
			() => parseDraft({ ...draft, sources: [{ title: "Invalid", text }] }),
			Problem,
		);
	}
});

test("draft input cannot inject stored content handles, provider indexes or credential-bearing source URLs", () => {
	const draft = blank("https://studio.example");
	const source = {
		title: "Visit",
		text: "Open on Tuesdays.",
		kind: "website",
		url: "https://studio.example/hours",
	};
	const parsed = parseDraft({
		...draft,
		index: { store: "vs_private" },
		sources: [{ ...source, knowledgeBlob: "a".repeat(64) }],
	});
	assert.deepEqual(parsed.sources, [source]);
	assert(!("index" in parsed));
	for (const url of [
		"http://studio.example",
		"https://person@studio.example",
		"https://studio.example/path?token=x",
		"https://studio.example/#fragment",
	]) {
		assert.throws(
			() => parseDraft({ ...draft, sources: [{ ...source, url }] }),
			Problem,
		);
	}
	for (const knowledgeProvider of [["openai"], "unknown", false]) {
		assert.throws(() => parseDraft({ ...draft, knowledgeProvider }), Problem);
	}
});

test("the app pins local answers at the Runtime boundary even with hosted and local models configured", async (t) => {
	const environment = {
		UNO_SESSION_KEY: randomUUID(),
		UNO_SERVICE_TOKEN: randomUUID(),
		UNO_RUNTIME_URL: "http://127.0.0.1:8787",
		UNO_MODEL_ENABLED: "1",
		UNO_OLLAMA_ENABLED: "1",
		UNO_ANSWER_MODE: "compose",
	};
	const previous = new Map(
		Object.keys(environment).map((key) => [key, process.env[key]]),
	);
	Object.assign(process.env, environment);
	t.after(() => {
		for (const [key, value] of previous) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});
	const requests: { url: string; init: RequestInit }[] = [];
	t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		return Response.json({
			text: "Tuesday.",
			sources: ["Hours"],
			citations: [
				{
					title: "Hours",
					url: "https://unapproved.example/hours",
					quote: "Friday",
				},
				{
					title: "Hours",
					url: "https://studio.example/hours",
					quote: "Tuesday.",
				},
				{ title: "Hidden", quote: "Unpublished material." },
			],
		});
	});
	const local = parseDraft({
		...blank("https://studio.example"),
		sources: [
			{ title: "Hours", text: "Tuesday.", url: "https://studio.example/hours" },
		],
	});
	const release = {
		id: randomUUID(),
		snapshot: local,
		digest: hash(local),
		binding: binding(local),
		number: 1,
		at: new Date().toISOString(),
		revision: 1,
	};
	let checks = 0;
	const result = await reply(release, "When are you open?", async () => {
		checks++;
	});
	assert.equal(checks, 3);
	assert.deepEqual(result.citations, [
		{ title: "Hours", url: "https://studio.example/hours", quote: "Tuesday." },
	]);
	assert.equal(requests.length, 1);
	const request = requests[0]!;
	assert.equal(request.url, "http://127.0.0.1:8787/answer");
	assert.equal(
		new Headers(request.init.headers).get("x-uno-provider"),
		"local",
	);
	const body = JSON.parse(String(request.init.body));
	assert.equal(body.snapshot.knowledgeProvider, "local");
	assert(!("index" in body));
	// An indexed provider requires its own tested binding and a complete index.
	const online = parseDraft({ ...local, knowledgeProvider: "openai" });
	const candidate = {
		...release,
		snapshot: online,
		digest: hash(online),
		binding: binding(online),
	};
	assert.notEqual(candidate.binding, release.binding);
	await assert.rejects(
		reply(candidate, "Hours?", async () => {}),
		Problem,
	);
	await assert.rejects(
		reply(
			{
				...candidate,
				index: { store: "vs_fixture", files: [], scope: "fixture" },
			},
			"Hours?",
			async () => {},
		),
		Problem,
	);
	assert.equal(requests.length, 1);
});
