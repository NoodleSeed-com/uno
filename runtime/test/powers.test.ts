import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { answer, InvalidInput } from "../src/engine.ts";
import type { Tool } from "../src/powers.ts";
const request: Tool = {
	id: randomUUID(),
	title: "Enquire",
	summary: "Request a portrait",
	tool: "collect_contact_details",
};
const lesson: Tool = {
	id: randomUUID(),
	title: "Studio portrait",
	summary: "Bring a brush.",
	tool: "show_offerings",
	nextFormId: request.id,
};
const other: Tool = {
	id: randomUUID(),
	title: "Help form",
	summary: "Technical help",
	tool: "show_contact_form",
};
const snapshot = {
	tools: [request, lesson, other],
	name: "Acme",
	instructions: "",
	knowledgeProvider: "local" as const,
	faqs: [{ question: "What is a portrait?", answer: "A painted likeness." }],
	sources: [],
};
test("the approved offering selects only its own follow-up form and never invokes a write", async (t) => {
	const spy = t.mock.method(globalThis, "fetch", async () => {
		throw Error("unexpected network");
	});
	const result = await answer({
		message: "Please book a Studio portrait",
		snapshot,
	});
	assert.deepEqual(result.actions, [
		{ id: lesson.id, tool: lesson.tool },
		{ id: request.id, tool: request.tool, offeringId: lesson.id },
	]);
	assert.equal(spy.mock.callCount(), 0);
	assert(!JSON.stringify(result).includes(request.summary));
	assert.equal(
		(await answer({ message: "What is a portrait?", snapshot })).actions,
		undefined,
	);
	assert.equal(
		(await answer({ message: "Open the help form", snapshot })).actions?.[0]
			?.id,
		other.id,
	);
	assert.equal(
		(await answer({ message: "Where is the bus stop?", snapshot })).actions,
		undefined,
	);
});
test("ambiguous or unbound capability handles fail before answering", async () => {
	for (const tools of [
		[lesson],
		[lesson, lesson, request],
		[{ ...request, id: "not-an-id" }],
		[{ ...request, tool: "send_email" }],
		[{ ...request, nextFormId: other.id }, other],
	]) {
		await assert.rejects(
			answer({
				message: "hello",
				snapshot: { ...snapshot, tools: tools as Tool[] },
			}),
			InvalidInput,
		);
	}
});

test("one request can read a verified FAQ and open a linked offering and its form", async (t) => {
	const net = t.mock.method(globalThis, "fetch", async () => {
		throw Error("Unexpected provider call");
	});
	const combined = await answer({
		snapshot,
		message: "What is a portrait? Please book a Studio portrait",
	});
	assert.match(combined.text, /painted likeness/);
	assert.deepEqual(combined.sources, ["What is a portrait?"]);
	assert.deepEqual(
		combined.actions?.map((a) => a.id),
		[lesson.id, request.id],
	);
	assert.equal(combined.actions?.[1]?.offeringId, lesson.id);
	const follow = await answer({
		snapshot,
		history: ["Tell me about Studio portrait"],
		message: "Can I book that?",
	});
	assert.deepEqual(
		follow.actions?.map((a) => a.id),
		[lesson.id, request.id],
	);
	const changed = await answer({
		snapshot: { ...snapshot, tools: [other] },
		history: ["Tell me about Studio portrait"],
		message: "Can I book that?",
	});
	assert(
		!changed.actions?.some((a) => a.id === lesson.id || a.id === request.id),
	);
	assert.equal(net.mock.callCount(), 0);
});
