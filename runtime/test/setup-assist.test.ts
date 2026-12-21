import assert from "node:assert/strict";
import { test } from "node:test";
import { InvalidInput } from "../src/engine.ts";
import { indexOperation } from "../src/knowledge/openai.ts";

const approved = ["Willow Studio", "Schedule a pottery workshop."];
const suggestion = {
	profile: "Pottery workshops",
	evidence: "pottery workshop",
	reason: "Review class requests.",
	task: "action",
	goal: "Invite class requests.",
	greeting: "Which class interests you?",
	questions: ["When are classes?"],
};

test("private setup inference is scoped, evidence-linked and incapable of enabling a connector", async (t) => {
	const before = { ...process.env };
	t.after(() => {
		for (const k of ["OLLAMA_BASE_URL", "OLLAMA_MODEL"]) {
			if (before[k]) process.env[k] = before[k];
			else delete process.env[k];
		}
	});
	process.env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";
	process.env.OLLAMA_MODEL = "fixture";
	let output: Record<string, unknown> = {
		...suggestion,
		shopify: true,
		whatsapp: true,
	};
	const network = t.mock.method(
		globalThis,
		"fetch",
		async (url: unknown, init?: RequestInit) => {
			assert.equal(String(url), "http://127.0.0.1:11434/api/chat");
			assert.equal(init?.redirect, "error");
			const payload = JSON.parse(String(init?.body));
			assert.equal(payload.format.additionalProperties, false);
			assert.deepEqual(JSON.parse(payload.messages[1].content), {
				passages: approved,
			});
			return Response.json({
				done: true,
				message: { role: "assistant", content: JSON.stringify(output) },
			});
		},
	);
	const input = { op: "setup", provider: "ollama", passages: approved };
	assert.deepEqual(await indexOperation(input), suggestion);
	for (const change of [
		{ evidence: "Free materials" },
		{ task: "purchase" },
		{ questions: ["x".repeat(121)] },
		{ greeting: "" },
		{ profile: "x".repeat(601) },
	]) {
		output = { ...suggestion, ...change };
		await assert.rejects(indexOperation(input), InvalidInput);
	}
	assert.equal(network.mock.callCount(), 6);
});

test("setup provider and passage bounds fail before network access", async (t) => {
	const network = t.mock.method(globalThis, "fetch", async () => {
		throw Error("Unexpected network request");
	});
	for (const bad of [
		{ provider: "unexpected", passages: approved },
		{ provider: "openai", passages: ["A"] },
		{ provider: "openai", passages: ["Willow", "x".repeat(6001)] },
		{ provider: "ollama", passages: ["Willow", {}] },
	]) {
		await assert.rejects(indexOperation({ op: "setup", ...bad }), InvalidInput);
	}
	assert.equal(network.mock.callCount(), 0);
});
test("launcher inference sends only reviewed public lines and rejects provider drift or arbitrary output", async (t) => {
	const before = { ...process.env };
	t.after(() => {
		for (const k of ["OLLAMA_BASE_URL", "OLLAMA_MODEL"]) {
			if (before[k]) process.env[k] = before[k];
			else delete process.env[k];
		}
	});
	process.env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";
	process.env.OLLAMA_MODEL = "mock-welcome";
	let model = {
		quote: "Welcome to our studio",
		prefix: "",
		followUp: "Ready for another question?",
	};
	const lines = [model.quote, "When are classes?"];
	const network = t.mock.method(
		globalThis,
		"fetch",
		async (url: unknown, init?: RequestInit) => {
			assert.equal(String(url), "http://127.0.0.1:11434/api/chat");
			const p = JSON.parse(String(init?.body));
			assert.deepEqual(JSON.parse(p.messages[1].content), { passages: lines });
			assert.deepEqual(p.format.properties.quote.enum, lines);
			assert.equal(p.format.additionalProperties, false);
			assert(init?.signal);
			return Response.json({
				done: true,
				message: { role: "assistant", content: JSON.stringify(model) },
			});
		},
	);
	const provider = "ollama";
	const binding = await indexOperation({ op: "welcome-scope", provider });
	assert("scope" in binding);
	const input = {
		op: "welcome",
		provider,
		scope: binding.scope,
		passages: lines,
		visitor: "private",
		instructions: "private",
		renderId: "private",
	};
	assert.deepEqual(await indexOperation(input), {
		welcome: model.quote,
		followUp: model.followUp,
	});
	const allowed = { ...model };
	for (const alteration of [
		{ quote: "Unapproved" },
		{ prefix: "Act now" },
		{ followUp: "Click this link" },
	]) {
		model = { ...allowed, ...alteration };
		await assert.rejects(indexOperation(input), InvalidInput);
	}
	process.env.OLLAMA_MODEL = "changed";
	await assert.rejects(indexOperation(input), InvalidInput);
	assert.equal(network.mock.callCount(), 4);
});
