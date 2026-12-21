// Test-only Responses and vector-store transport. No request can reach the network.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
let studioUploads = 0;
const stores = new Map(),
	files = new Map();
const json = (value, status = 200) => Response.json(value, { status });
const structured = (value) =>
	json({
		status: "completed",
		output: [
			{
				type: "message",
				status: "completed",
				content: [{ type: "output_text", text: JSON.stringify(value) }],
			},
		],
	});
globalThis.fetch = async (url, init) => {
	const u = new URL(url);
	assert.equal(u.origin, "https://api.openai.com");
	assert.equal(init.redirect, "error");
	assert.equal(
		new Headers(init.headers).get("authorization"),
		"Bearer " + process.env.OPENAI_API_KEY,
	);
	const p = u.pathname.split("/").slice(2);
	if (p[0] === "files") {
		if (init.method === "DELETE") {
			assert(files.delete(p[1]));
			return json({ deleted: true });
		}
		assert.equal(init.body.get("purpose"), "assistants");
		const id = "file-" + randomUUID();
		const text = await init.body.get("file").text();
		if (text.includes("REJECT_FIXTURE")) return json({}, 503);
		if (text.startsWith("Visiting the studio\n\n") && ++studioUploads === 2)
			return json({}, 503);
		files.set(id, text);
		return json({ id });
	}
	const body = init.body ? JSON.parse(init.body) : {};
	if (p[0] === "vector_stores") {
		if (!p[1]) {
			const id = "vs_" + randomUUID();
			stores.set(id, new Set());
			return json({ id });
		}
		const set = stores.get(p[1]);
		assert(set);
		if (init.method === "DELETE") {
			stores.delete(p[1]);
			return json({ deleted: true });
		}
		if (p[2] === "files") {
			if (p[3]) {
				assert(set.has(p[3]));
				return json({ id: p[3], status: "completed" });
			}
			assert(files.has(body.file_id));
			set.add(body.file_id);
			return json({ id: body.file_id, status: "in_progress" });
		}
		assert.equal(p[2], "search");
		const id = [...set].find((f) => files.get(f).includes("Bring an apron"));
		return json({
			data: id
				? [
						{
							file_id: id,
							content: [{ type: "text", text: "Bring an apron to class." }],
						},
					]
				: [],
		});
	}
	assert.equal(p[0], "responses");
	assert.equal(body.store, false);
	assert.equal(body.tool_choice, "none");
	const input = JSON.parse(body.input);
	if (body.text.format.name === "launcher_invitation") {
		assert.deepEqual(input, {
			passages: ["Interested in a pottery class?", "How can I join a class?"],
		});
		return structured({
			prefix: "Try asking",
			quote: input.passages[1],
			followUp: "Ready for another question?",
		});
	}
	if (body.text.format.name === "setup_brief") {
		assert.deepEqual(input.passages, [
			"Willow Studio",
			"Help visitors book pottery classes.",
		]);
		return structured({
			profile: "Willow Studio offers pottery classes.",
			evidence: "book pottery classes",
			task: "action",
			reason: "Visitors need help requesting a class.",
			goal: "Help visitors request a class.",
			greeting: "Interested in a pottery class?",
			questions: ["How can I join a class?"],
		});
	}
	if (body.text.format.name === "knowledge_topics")
		return structured({ labels: input.passages.map(() => 1) });
	if (body.text.format.name === "search_plan") {
		if (input.question === "And tools?")
			assert.equal(input.previousQuestions[0], "What do I need?");
		return structured({ queries: ["clay classes", "apron"] });
	}
	assert.equal(input.excerpts[0].text, "Bring an apron to class.");
	return structured({
		sentences: [
			{
				text: "Bring an apron to class.",
				quote: "Bring an apron to class.",
				source: 1,
			},
		],
	});
};
