import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { ollamaAvailable, ollamaAnswer } from "../src/knowledge/ollama.ts";
import {
	answer,
	search,
	type Snapshot,
	type Turn,
	type Passage,
} from "../src/engine.ts";

const url = "https://shop.example/visits";
const excerpt = "The studio opens at 10 am on Saturday.";
const hit: Passage = { title: "Visits", kind: "document", text: excerpt, url };
const snapshot: Snapshot = {
	name: "Studio",
	knowledgeProvider: "ollama",
	instructions: "Short replies",
	faqs: [],
	sources: [{ title: hit.title, text: excerpt, url }],
};
const turn: Turn = { snapshot, message: "Saturday" };
const supported = { sentences: [{ text: excerpt, quote: excerpt, source: 1 }] };
const reply = (data: unknown) =>
	Response.json({
		done: true,
		message: { role: "assistant", content: JSON.stringify(data) },
	});
function service(
	t: TestContext,
	responses: Array<Response | Error | ((opts: RequestInit) => Response)>,
) {
	const calls: {
		endpoint: string;
		opts: RequestInit;
		body: {
			model: string;
			stream: boolean;
			format: { required: string[] };
			messages: [{ content: string }, { content: string }];
		};
	}[] = [];
	process.env.OLLAMA_BASE_URL = "http://ollama:11434";
	process.env.OLLAMA_MODEL = "qwen3:8b";
	t.mock.method(
		globalThis,
		"fetch",
		async (endpoint: string, opts: RequestInit) => {
			calls.push({ endpoint, opts, body: JSON.parse(String(opts.body)) });
			const next = responses.shift();
			if (!next || next instanceof Error)
				throw next ?? Error("Unexpected request");
			return typeof next === "function" ? next(opts) : next;
		},
	);
	return calls;
}
test("only operator-owned local origins and local model labels are accepted", (t) => {
	const calls = service(t, []);
	for (const raw of [
		"http://ollama:11434",
		"http://127.0.0.1:11434",
		"https://host.docker.internal:11434/",
		"http://localhost:11434",
		"http://[::1]:11434",
		"http://192.168.1.40",
		"https://inference.svc.cluster.local",
	]) {
		process.env.OLLAMA_BASE_URL = raw;
		assert.equal(ollamaAvailable(), true, raw);
	}
	for (const raw of [
		"",
		"https://ollama.com",
		"https://api.ollama.com",
		"https://example.com",
		"http://8.8.8.8:11434",
		"http://169.254.169.254/",
		"http://metadata.google.internal",
		"ftp://localhost",
		"http://user:pass@localhost",
		"http://ollama/other",
		"http://ollama?key=abc",
		"http://ollama#x",
	]) {
		process.env.OLLAMA_BASE_URL = raw;
		assert.equal(ollamaAvailable(), false, raw);
	}
	process.env.OLLAMA_BASE_URL = "http://ollama:11434";
	for (const model of [
		"",
		"cloud",
		"remote",
		"qwen3:cloud",
		"llama3:latest-cloud",
		"model-cloud:8b",
		"https://remote.example/model",
	]) {
		process.env.OLLAMA_MODEL = model;
		assert.equal(ollamaAvailable(), false, model);
	}
	assert.equal(calls.length, 0);
});
test("a short direct match uses one structured local request with exact published citations", async (t) => {
	const calls = service(t, [reply(supported)]);
	const r = await answer(turn);
	assert.deepEqual(r, {
		text: excerpt,
		sources: [hit.title],
		citations: [{ title: hit.title, url, quote: excerpt }],
	});
	assert.equal(calls.length, 1);
	const call = calls[0]!;
	assert.equal(call.endpoint, "http://ollama:11434/api/chat");
	assert.equal(call.opts.redirect, "error");
	assert.equal(call.opts.credentials, "omit");
	assert.ok(call.opts.signal);
	assert.equal(call.body.model, "qwen3:8b");
	assert.equal(call.body.stream, false);
	assert.deepEqual(call.body.format.required, ["sentences"]);
	assert.ok(!JSON.stringify(call.body).includes(url));
	assert.ok(
		!JSON.stringify(call.opts.headers).toLowerCase().includes("authorization"),
	);
});
test("a follow-up plans at most two searches, fuses repeated evidence, and transmits only recent questions and supplied passages", async (t) => {
	const calls = service(t, [
		reply({ queries: ["studio", "Saturday"] }),
		reply(supported),
	]);
	const searches: string[] = [];
	const result = await ollamaAnswer(
		{
			...turn,
			message: "What about then?",
			history: ["old private question", "recent 1", "recent 2", "recent 3"],
		},
		(s, q) => {
			assert.equal(s, snapshot);
			searches.push(q);
			return q === "What about then?" ? [] : [hit];
		},
	);
	assert.deepEqual(searches, ["What about then?", "studio", "Saturday"]);
	assert.equal(calls.length, 2);
	assert.deepEqual(calls[0]!.body.format.required, ["queries"]);
	assert.equal(JSON.stringify(calls[0]!.body).includes("old private"), false);
	assert.equal(JSON.stringify(calls[0]!.body).includes("recent 3"), true);
	assert.equal(
		JSON.parse(calls[1]!.body.messages[1].content).evidence.length,
		1,
	);
	assert.equal(result.text, excerpt);
});
test("nonexistent sources, invented quotes, links, values, polarity and malformed support cannot become an answer", async (t) => {
	for (const data of [
		{ sentences: [] },
		{ sentences: [{ text: excerpt, source: 2, quote: excerpt }] },
		{ sentences: [{ text: excerpt, source: 1, quote: "unpublished" }] },
		{
			sentences: [
				{ text: "The studio opens at 9 am.", source: 1, quote: excerpt },
			],
		},
		{
			sentences: [
				{
					text: "The studio opens on Saturday. https://unknown.example",
					source: 1,
					quote: excerpt,
				},
			],
		},
		{
			sentences: [
				{
					text: "The studio does not open on Saturday.",
					source: 1,
					quote: excerpt,
				},
			],
		},
		{
			sentences: [
				{ ...supported.sentences[0], url: "https://unknown.example" },
			],
		},
	]) {
		service(t, [reply(data)]);
		const result = await ollamaAnswer(turn, () => [hit]);
		assert.match(result.text, /couldn’t find/);
		assert.deepEqual(result.sources, []);
		assert.equal(result.citations, undefined);
	}
});
test("no evidence never triggers free generation and a malicious plan cannot initiate network tools", async (t) => {
	const calls = service(t, [
		reply({ queries: ["https://attacker.example/", "Saturday"] }),
	]);
	const seen: string[] = [];
	const result = await ollamaAnswer(
		{ ...turn, message: "Unrelated" },
		(_s, q) => {
			seen.push(q);
			return [];
		},
	);
	assert.deepEqual(seen, ["Unrelated", "Saturday"]);
	assert.equal(calls.length, 1);
	assert.match(result.text, /couldn’t find/);
	const empty = await ollamaAnswer(
		{ ...turn, snapshot: { ...snapshot, sources: [] } },
		search,
	);
	assert.equal(empty.text, result.text);
	assert.equal(calls.length, 1);
});
test("provider failure is reported distinctly, with an approved fallback excerpt only when available", async (t) => {
	for (const result of [
		new Error("secret failure"),
		new Response("", { status: 503 }),
		new Response("x".repeat(65537)),
		new Response("bad json"),
		Response.json({ done: false }),
	]) {
		const calls = service(t, [result]);
		const r = await ollamaAnswer(turn, () => [hit]);
		assert.equal(calls.length, 1);
		assert.match(r.text, /local answer service is unavailable/);
		assert.doesNotMatch(r.text, /secret failure/);
		assert.ok(r.text.includes(excerpt));
		assert.deepEqual(r.citations, [{ title: hit.title, url, quote: excerpt }]);
	}
	const calls = service(t, [new Error("provider unavailable")]);
	const r = await ollamaAnswer(turn, () => []);
	assert.equal(calls.length, 1);
	assert.match(r.text, /unavailable/);
	assert.deepEqual(r.sources, []);
	delete process.env.OLLAMA_MODEL;
	await ollamaAnswer(turn, () => [hit]);
	assert.equal(calls.length, 1);
});
test("aborted turns never return provider fallbacks or launch more work", async (t) => {
	const c = new AbortController();
	const calls = service(t, [
		(opts) => {
			c.abort();
			assert.ok(opts.signal?.aborted);
			return reply(supported);
		},
	]);
	await assert.rejects(
		ollamaAnswer({ ...turn, signal: AbortSignal.abort() }, search),
		{ name: "AbortError" },
	);
	assert.equal(calls.length, 0);
	await assert.rejects(ollamaAnswer({ ...turn, signal: c.signal }, search), {
		name: "AbortError",
	});
	assert.equal(calls.length, 1);
});
