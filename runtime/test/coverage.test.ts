import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, type Snapshot } from "../src/engine.ts";
import { coverageReply, questionParts } from "../src/knowledge/coverage.ts";

const first = {
	title: "Store policy",
	text: "Returns are accepted within 30 days.",
};
const second = {
	title: "Updated policy",
	text: "Returns are accepted within 14 days.",
};
const questions = "What is the returns policy? Do you deliver internationally?";
const snapshot: Snapshot = {
	name: "Studio",
	instructions: "",
	knowledgeProvider: "local",
	faqs: [],
	sources: [first],
};
test("local answers distinguish a missing part and a disagreement with both original excerpts", async () => {
	const partial = await answer({ snapshot, message: questions });
	assert.equal(partial.coverage, "partial");
	assert.match(partial.text, /30 days/);
	assert.match(partial.text, /couldn’t verify/);
	assert.equal(partial.citations?.length, 1);
	const conflict = await answer({
		snapshot: { ...snapshot, sources: [first, second] },
		message: "What is the returns policy?",
	});
	assert.equal(conflict.coverage, "conflict");
	assert.match(conflict.text, /disagree/);
	assert.deepEqual(
		conflict.citations?.map((c) => c.quote),
		[first.text, second.text],
	);
	assert.equal(
		questionParts("What are your hours and do you take reservations?").length,
		2,
	);
});
test("a model cannot manufacture a conflict, invent a quote, substitute a URL or hide a missing answer", () => {
	const hit = { ...first, kind: "document" as const },
		valid = { source: 1, quote: first.text };
	for (const entry of [
		{ part: 1, status: "conflict", evidence: [valid, valid] },
		{
			part: 1,
			status: "answered",
			evidence: [{ ...valid, quote: "Returns are unlimited." }],
		},
		{
			part: 1,
			status: "answered",
			evidence: [{ ...valid, url: "https://bad.example" }],
		},
		{ part: 2, status: "answered", evidence: [valid] },
		{ part: 1, status: "answered", evidence: [{ ...valid, source: 2 }] },
	]) {
		const result = coverageReply({ parts: [entry] }, ["Returns?"], [hit]);
		assert.equal(result.coverage, "missing");
		assert.equal(result.citations, undefined);
		assert.doesNotMatch(result.text, /unlimited|30 days|bad.example|disagree/);
	}
});
test("two approved conflicting passages must have distinct source identities and text", () => {
	const hits = [first, second].map((f) => ({
		...f,
		kind: "document" as const,
	}));
	const result = coverageReply(
		{
			parts: [
				{
					part: 1,
					status: "conflict",
					evidence: hits.map((h, i) => ({ source: i + 1, quote: h.text })),
				},
			],
		},
		["Returns?"],
		hits,
	);
	assert.equal(result.coverage, "conflict");
	assert.equal(result.citations?.length, 2);
});
test("the open model returns attributed extracts and missing parts without a hosted search", async (t) => {
	const env = process.env;
	const saved = [env.OLLAMA_BASE_URL, env.OLLAMA_MODEL];
	t.after(() => {
		for (const [i, k] of ["OLLAMA_BASE_URL", "OLLAMA_MODEL"].entries())
			if (saved[i] === undefined) delete env[k];
			else env[k] = saved[i];
	});
	env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";
	env.OLLAMA_MODEL = "local";
	const requests = t.mock.method(
		globalThis,
		"fetch",
		async (url: string, opts: RequestInit) => {
			assert.equal(url, "http://127.0.0.1:11434/api/chat");
			const format = JSON.parse(String(opts.body)).format;
			const data = format.properties.queries
				? { queries: ["returns"] }
				: {
						parts: [
							{
								part: 1,
								status: "answered",
								evidence: [{ source: 1, quote: first.text }],
							},
							{ part: 2, status: "missing", evidence: [] },
						],
					};
			return Response.json({
				done: true,
				message: { role: "assistant", content: JSON.stringify(data) },
			});
		},
	);
	const result = await answer({
		snapshot: { ...snapshot, knowledgeProvider: "ollama" },
		message: questions,
	});
	assert.equal(requests.mock.callCount(), 2);
	assert.equal(result.coverage, "partial");
	assert.equal(result.citations?.[0]?.quote, first.text);
});
test("a shared word does not support multiple different questions", async () => {
	const policy = {
		title: "Return policy",
		text: "We accept returns within 30 days of purchase.",
	};
	for (const message of [
		"What is your return policy? What is your shipping policy?",
		"Do you accept returns? Do you accept international payments?",
		"What is your shipping policy? What is your return policy? When are you open?",
	]) {
		const reply = await answer({
			snapshot: { ...snapshot, sources: [policy] },
			message,
		});
		assert.equal(reply.coverage, "partial");
		assert.deepEqual(
			reply.citations?.map((c) => c.quote),
			[policy.text],
		);
		assert.match(reply.text, /couldn’t verify/);
	}
});
test("one passage can substantiate different parts and an exact FAQ still wins", async () => {
	const policy = {
		title: "Studio policies",
		text: "We accept returns within 30 days. We accept payment by bank transfer.",
	};
	const reply = await answer({
		snapshot: {
			...snapshot,
			sources: [policy],
			faqs: [
				{
					question: "Do you accept exchanges?",
					answer: "Yes, within 14 days.",
				},
			],
		},
		message:
			"Do you accept returns? Do you accept payment? Do you accept exchanges?",
	});
	assert.equal(reply.coverage, "answered");
	assert.deepEqual(
		reply.citations?.map((c) => c.quote),
		[policy.text, policy.text, "Yes, within 14 days."],
	);
});
