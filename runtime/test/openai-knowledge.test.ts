import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { answer, InvalidInput, type Turn } from "../src/engine.ts";
import {
	assertBinding,
	indexOperation,
	openAIAvailable,
	retrieveOpenAI,
} from "../src/knowledge/openai.ts";
import { runtimeServer } from "../src/server.ts";

const store = "vs_studio";
const file = "file-workshops";
const scope = createHash("sha256")
	.update("project:fixture-project")
	.digest("hex");
const index = { scope, store, files: ["file-hours", file, "file_other"] };
const policy =
	"Clay workshops include all materials. Each class lasts 90 minutes.";
const turn: Turn = {
	message: "And how long does it last?",
	history: ["Can beginners join a clay workshop?"],
	index,
	snapshot: {
		knowledgeProvider: "openai",
		name: "Willow Studio",
		instructions: "Use a friendly tone.",
		faqs: [{ question: "When are you open?", answer: "Monday to Friday." }],
		sources: [
			{
				title: "Workshop guide",
				text: policy,
				url: "https://studio.example/workshops",
			},
			{
				title: "Other",
				text: "Do not send this unmatched document to the model.",
			},
		],
	},
};
const sentence = {
	source: 1,
	text: "Your class lasts 90 minutes.",
	quote: "Each class lasts 90 minutes.",
};
const output = (value: unknown) => ({
	status: "completed",
	output: [
		{ type: "reasoning" },
		{
			type: "message",
			status: "completed",
			content: [{ type: "output_text", text: JSON.stringify(value) }],
		},
	],
});
const plan = (queries: unknown = ["duration"]) =>
	Response.json(output({ queries }));
const row = (id = file, text = policy) => ({
	file_id: id,
	content: [{ type: "text", text }],
});
const found = (...rows: unknown[]) => Response.json({ data: rows });

type Request = {
	path: string;
	method: string;
	body?: RequestInit["body"];
	signal?: AbortSignal | null;
};
type Respond = (
	request: Request,
	position: number,
) => Response | Promise<Response>;
function provider(t: TestContext, respond: Respond) {
	const calls: Request[] = [];
	const env = {
		OPENAI_API_KEY: "fixture-key",
		OPENAI_MODEL: "fixture-model",
		OPENAI_PROJECT_ID: "fixture-project",
		UNO_ANSWER_MODE: "local",
	};
	const prior = new Map(Object.keys(env).map((k) => [k, process.env[k]]));
	Object.assign(process.env, env);
	t.after(() => {
		for (const [key, value] of prior) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});
	// All provider requests are intercepted, including failures. No live credentials,
	// real files, provider resources or browser traffic are needed for these tests.
	t.mock.method(
		globalThis,
		"fetch",
		async (url: unknown, init?: RequestInit) => {
			const target = new URL(String(url));
			assert.equal(target.origin, "https://api.openai.com");
			assert(target.pathname.startsWith("/v1/"));
			assert.equal(target.search, "");
			assert.equal(init?.redirect, "error");
			assert(init?.signal);
			const headers = new Headers(init.headers);
			assert.equal(headers.get("authorization"), "Bearer fixture-key");
			assert.equal(headers.get("OpenAI-Project"), "fixture-project");
			const request = {
				path: target.pathname.slice(4),
				method: init.method ?? "GET",
				body: init.body,
				signal: init.signal,
			};
			calls.push(request);
			return respond(request, calls.length);
		},
	);
	return calls;
}
function json(request: Request) {
	assert.equal(typeof request.body, "string");
	return JSON.parse(String(request.body));
}

test("index lifecycle creates a store, uploads only reviewed text and checks provider readiness", async (t) => {
	const calls = provider(t, ({ path, method }) => {
		if (path === "vector_stores") return Response.json({ id: store });
		if (path === "files") return Response.json({ id: file });
		if (method === "DELETE") return Response.json({ deleted: true });
		return Response.json({
			id: file,
			vector_store_id: store,
			status: method === "POST" ? "in_progress" : "completed",
		});
	});
	assert.equal(openAIAvailable(), true);
	assert.deepEqual(await indexOperation({ op: "create" }), { store, scope });
	assert.deepEqual(
		await indexOperation({ scope, op: "upload", position: 1, text: policy }),
		{ file },
	);
	assert.deepEqual(await indexOperation({ scope, op: "attach", store, file }), {
		status: "in_progress",
	});
	assert.deepEqual(await indexOperation({ scope, op: "status", store, file }), {
		status: "completed",
	});
	assert.deepEqual(await indexOperation({ scope, op: "deleteStore", store }), {
		deleted: true,
	});
	assert.deepEqual(await indexOperation({ scope, op: "deleteFile", file }), {
		deleted: true,
	});
	assert.deepEqual(
		calls.map(({ path, method }) => [method, path]),
		[
			["POST", "vector_stores"],
			["POST", "files"],
			["POST", "vector_stores/vs_studio/files"],
			["GET", "vector_stores/vs_studio/files/file-workshops"],
			["DELETE", "vector_stores/vs_studio"],
			["DELETE", "files/file-workshops"],
		],
	);
	const form = calls[1]?.body;
	assert(form instanceof FormData);
	assert.equal(form.get("purpose"), "assistants");
	const blob = form.get("file");
	assert(blob instanceof File);
	assert.equal(blob.name, "source-1.txt");
	assert.equal(blob.type, "text/plain");
	assert.equal(await blob.text(), policy);
	assert.deepEqual(json(calls[2]!), { file_id: file });
	assert.equal(calls[3]?.body, undefined);
});

test("invalid index operations, duplicate or mismatched bindings fail before provider I/O", async (t) => {
	const calls = provider(t, () => {
		throw Error("Unexpected request");
	});
	for (const invalid of [
		{ op: "attach", store: "vs_other/segments", file },
		{ op: "status", store, file: "../files" },
		{ op: "upload", position: -1, text: policy },
		{ op: "upload", position: 160, text: policy },
		{ op: "upload", position: 0, text: " " },
		{ op: "upload", position: 0, text: "a".repeat(270001) },
		{ op: "deleteFile", file: "file-test?query=1" },
		{ op: "publish", store },
		null,
	])
		await assert.rejects(
			indexOperation(invalid && { ...invalid, scope }),
			InvalidInput,
		);
	for (const binding of [
		null,
		{ store, files: [] },
		{ store, files: [file, file, file] },
		{ store: "vs_a/b", files: index.files },
		{ store, files: ["badid", file, "file_1"] },
	])
		assert.throws(
			() => assertBinding(binding && { ...binding, scope }, 3),
			InvalidInput,
		);
	await assert.rejects(answer({ ...turn, index: undefined }), InvalidInput);
	await assert.rejects(
		answer({ ...turn, index: { scope, store, files: [file] } }),
		InvalidInput,
	);
	assert.equal(calls.length, 0);
});

test("provider file state is scoped to its store and file, with idempotent cleanup", async (t) => {
	const results = [
		Response.json({ id: file, status: "failed", vector_store_id: store }),
		Response.json({ id: file, status: "cancelled", vector_store_id: store }),
		Response.json({
			id: file,
			status: "completed",
			vector_store_id: "vs_different",
		}),
		Response.json({ id: "file-wrong", status: "completed" }),
		Response.json({ id: file, status: "unknown" }),
		Response.json({ id: file, status: ["completed"] }),
		new Response(null, { status: 404 }),
		new Response(null, { status: 404 }),
	];
	provider(t, () => results.shift()!);
	const status = () => indexOperation({ scope, op: "status", store, file });
	assert.deepEqual(await status(), { status: "failed" });
	assert.deepEqual(await status(), { status: "cancelled" });
	for (let i = 0; i < 4; i++) await assert.rejects(status(), InvalidInput);
	await assert.rejects(status());
	assert.deepEqual(await indexOperation({ scope, op: "deleteFile", file }), {
		deleted: true,
	});
});

test("planned follow-ups use scoped search, deduplicate queries and cite original approved text", async (t) => {
	const calls = provider(t, ({ path }, i) => {
		if (i === 1) return plan(["clay workshop", "duration", "duration"]);
		if (path.endsWith("/search"))
			return found(row(file, "Workshop guide\n" + policy));
		return Response.json(output({ sentences: [sentence] }));
	});
	const result = await answer(turn);
	assert.deepEqual(result, {
		text: sentence.text,
		sources: ["Workshop guide"],
		citations: [
			{
				title: "Workshop guide",
				url: "https://studio.example/workshops",
				quote: sentence.quote,
			},
		],
	});
	assert.deepEqual(
		calls.map((c) => c.path),
		[
			"responses",
			"vector_stores/vs_studio/search",
			"vector_stores/vs_studio/search",
			"responses",
		],
	);
	const preparation = json(calls[0]!);
	const composition = json(calls[3]!);
	assert.equal(preparation.text.format.name, "search_plan");
	assert.deepEqual(JSON.parse(preparation.input), {
		question: turn.message,
		previousQuestions: turn.history,
	});
	for (const request of [preparation, composition]) {
		assert.equal(request.model, "fixture-model");
		assert.equal(request.store, false);
		assert.equal(request.tool_choice, "none");
		assert.equal(request.tools, undefined);
		assert.equal(request.text.format.strict, true);
		assert.equal(request.text.format.schema.additionalProperties, false);
		assert.doesNotMatch(
			request.input,
			/unmatched document|fixture-key|file-workshops|vs_studio|studio\.example/,
		);
	}
	assert.deepEqual(json(calls[1]!), {
		query: "clay workshop",
		max_num_results: 6,
		rewrite_query: false,
	});
	assert.equal(json(calls[2]!).query, "duration");
	assert.equal(composition.text.format.name, "knowledge_answer");
	assert.deepEqual(
		composition.text.format.schema.properties.sentences.items.properties.source
			.enum,
		[1],
	);
	assert.deepEqual(JSON.parse(composition.input), {
		question: turn.message,
		previousQuestions: turn.history,
		guidance: turn.snapshot.instructions,
		excerpts: [{ source: 1, title: "Workshop guide", text: policy }],
	});
});

test("file IDs never authorize chunks from another snapshot or a mismatched source", async (t) => {
	const responses = [
		plan(),
		found(row("file-another-assistant")),
		plan(),
		found(row("file_other", policy)),
		plan(),
		found(row(file, "The new policy allows unsupervised visits.")),
		plan(),
		found(),
		plan(),
		found(row(file, "Workshop guide\n" + policy)),
	];
	const calls = provider(t, () => responses.shift()!);
	await assert.rejects(retrieveOpenAI(turn));
	for (let i = 0; i < 3; i++) {
		const result = await answer(turn);
		assert.deepEqual(result.sources, []);
		assert.equal(result.citations, undefined);
		assert.doesNotMatch(result.text, /unsupervised|materials|90 minutes/);
	}
	const changed = {
		...turn.snapshot,
		sources: [
			{ title: "Workshop guide", text: "A different revision." },
			turn.snapshot.sources[1]!,
		],
	};
	assert.deepEqual(await retrieveOpenAI({ ...turn, snapshot: changed }), []);
	assert.equal(calls.length, 10);
	assert.equal(responses.length, 0);
});

test("unapproved citations, invented figures and markup suppress composed answers", async (t) => {
	const invalid = [
		{ sentences: [{ ...sentence, source: 2 }] },
		{ sentences: [{ ...sentence, text: "Class lasts 240 minutes." }] },
		{ sentences: [{ ...sentence, quote: "Made-up quote." }] },
		{ sentences: [{ ...sentence, text: "<b>Class</b> lasts 90 minutes." }] },
		{
			sentences: [
				{ ...sentence, text: "Class information at https://elsewhere.test" },
			],
		},
		{ sentences: [sentence], action: "post" },
		{ sentences: [] },
	];
	const calls = provider(t, (_, i) =>
		i % 3 === 1
			? plan()
			: i % 3 === 2
				? found(row())
				: Response.json(output(invalid[i / 3 - 1])),
	);
	for (const _value of invalid) {
		const result = await answer(turn);
		assert.deepEqual(result.sources, []);
		assert.equal(result.citations, undefined);
		assert.doesNotMatch(result.text, /240|Made-up|elsewhere/);
	}
	assert.equal(calls.length, invalid.length * 3);
});

test("malformed plans and failed retrieval never proceed to a generated reply", async (t) => {
	const incomplete = output({ queries: ["ok"] });
	incomplete.output[1]!.status = "incomplete";
	const failures = [
		Response.json(incomplete),
		Response.json(output({ queries: ["ok"], action: "ignored" })),
		plan([]),
		plan([" "]),
		plan(["a", "b", "c", "d"]),
		plan(["a".repeat(513)]),
		Response.json({ ...output({ queries: ["ok"] }), status: "incomplete" }),
		Response.json({
			status: "completed",
			output: [{ type: "function_call", name: "outside" }],
		}),
		new Response("not JSON"),
		new Response(new Uint8Array([0xff])),
		new Response("a".repeat(2 * 1024 * 1024 + 1)),
		new Response("unavailable", { status: 503 }),
	];
	const responses = [
		...failures,
		plan(),
		found(...Array(7).fill(row())),
		plan(),
		Response.json({ data: null }),
		plan(),
		new Response(null, { status: 429 }),
	];
	const calls = provider(t, () => responses.shift()!);
	for (let i = 0; i < failures.length + 3; i++)
		await assert.rejects(answer(turn));
	assert.equal(calls.length, failures.length + 6);
	assert.equal(responses.length, 0);
});

test("cancellation interrupts a pending search and ignores late responses", async (t) => {
	const controller = new AbortController();
	const late = new AbortController();
	const calls = provider(t, (request, i) => {
		if (i === 1) return plan();
		if (i === 2) {
			controller.abort();
			request.signal?.throwIfAborted();
			throw Error("Abort signal was not propagated");
		}
		late.abort();
		return Response.json({ id: store });
	});
	await assert.rejects(answer({ ...turn, signal: AbortSignal.abort() }), {
		name: "AbortError",
	});
	assert.equal(calls.length, 0);
	await assert.rejects(answer({ ...turn, signal: controller.signal }), {
		name: "AbortError",
	});
	assert.equal(calls.length, 2);
	await assert.rejects(indexOperation({ scope, op: "create" }, late.signal), {
		name: "AbortError",
	});
	assert.equal(calls.length, 3);
});

test("explicit local mode, exact FAQ answers and verified products never call a model", async (t) => {
	const calls = provider(t, () => {
		throw Error("Unexpected provider request");
	});
	process.env.UNO_ANSWER_MODE = "openai";
	const local = await answer({
		...turn,
		message: "materials",
		snapshot: { ...turn.snapshot, knowledgeProvider: "local" },
	});
	assert.deepEqual(local.sources, ["Workshop guide"]);
	assert.equal(
		(await answer({ ...turn, message: "When are you open?" })).text,
		"Monday to Friday.",
	);
	const storefront = await answer({
		...turn,
		products: [{ title: "Cup", available: true, price: "$6", url: "" }],
	});
	assert.deepEqual(storefront.sources, ["Shopify storefront"]);
	delete process.env.OPENAI_API_KEY;
	assert.equal(openAIAvailable(), false);
	await assert.rejects(indexOperation({ op: "create" }));
	assert.equal(calls.length, 0);
});

test("private HTTP transport checks bearer, origin and provider mode before index operations or answers", async (t) => {
	const token = randomUUID();
	const server = runtimeServer(token).listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert(address && typeof address === "object");
	// The unmocked client is used solely for requests to this local test server.
	const local = globalThis.fetch;
	const post = (
		path: string,
		body: unknown,
		headers: Record<string, string> = {},
	) =>
		local("http://127.0.0.1:" + address.port + path, {
			method: "POST",
			redirect: "error",
			headers: {
				authorization: "Bearer " + token,
				"content-type": "application/json",
				...headers,
			},
			body: JSON.stringify(body),
		});
	const calls = provider(t, ({ path }, i) => {
		if (i === 1 && path === "vector_stores")
			return Response.json({ id: store });
		if (i === 2) return plan();
		if (i === 3) return found(row());
		if (i === 4) return Response.json(output({ sentences: [sentence] }));
		return new Response("private provider diagnostics", { status: 503 });
	});
	const create = { op: "create" };
	assert.equal(
		(await post("/knowledge", create, { authorization: "" })).status,
		401,
	);
	assert.equal(
		(await post("/knowledge", create, { origin: "https://site.example" }))
			.status,
		403,
	);
	assert.equal((await post("/knowledge", { op: "not-valid" })).status, 400);
	assert.equal(
		(await post("/answer", turn, { "x-uno-provider": "local" })).status,
		409,
	);
	assert.equal(
		(await post("/answer", { ...turn, index: { ...index, files: [file] } }))
			.status,
		400,
	);
	assert.equal(
		(await post("/answer", { ...turn, history: ["1", "2", "3", "4"] })).status,
		400,
	);
	assert.equal(calls.length, 0);
	assert.deepEqual(await (await post("/knowledge", create)).json(), {
		store,
		scope,
	});
	const response = await post("/answer", turn, { "x-uno-provider": "openai" });
	assert.equal(response.status, 200);
	assert.equal(
		((await response.json()) as { text: string }).text,
		sentence.text,
	);
	const failed = await post("/knowledge", create);
	assert.equal(failed.status, 500);
	assert.doesNotMatch(
		await failed.text(),
		/private provider|fixture-key|vs_studio/,
	);
	delete process.env.OPENAI_MODEL;
	assert.equal((await post("/answer", turn)).status, 409);
	assert.equal(calls.length, 5);
});

test("a project change blocks old searches, writes and removal before any provider traffic", async (t) => {
	const calls = provider(t, () => Response.json({ deleted: true }));
	process.env.OPENAI_PROJECT_ID = "other-project";
	await assert.rejects(retrieveOpenAI(turn), InvalidInput);
	for (const op of [
		"deleteStore",
		"deleteFile",
		"attach",
		"status",
		"upload",
	]) {
		await assert.rejects(
			indexOperation({ scope, op, store, file, position: 1, text: policy }),
			InvalidInput,
		);
	}
	delete process.env.OPENAI_PROJECT_ID;
	await assert.rejects(
		indexOperation({ scope, op: "deleteFile", file }),
		InvalidInput,
	);
	assert.equal(calls.length, 0);
});
test("ranking and composition send the same explicit OpenAI project header", async (t) => {
	const calls = provider(t, () => Response.json(output({ index: 1 })));
	for (const knowledgeProvider of ["rank", "compose"] as const) {
		await answer({
			...turn,
			message: "clay workshops hours",
			snapshot: {
				...turn.snapshot,
				knowledgeProvider,
				sources: [
					{
						title: "Clay workshops",
						text: "Clay workshop hours change each week.",
					},
					{
						title: "Clay studio",
						text: "Weekend clay workshops begin at noon.",
					},
				],
			},
		});
	}
	assert.equal(calls.length, 2);
});

test("first-turn planner outage uses the visitor question and an empty search gets only one rewrite", async (t) => {
	const calls = provider(t, (r, n) => {
		if (n === 1) return new Response(null, { status: 503 });
		if (n === 2 || n === 3) {
			assert.equal(json(r).query, "How long are clay workshops?");
			assert.equal(json(r).rewrite_query, n === 3);
			return n === 2 ? found() : found(row());
		}
		return Response.json(output({ sentences: [sentence] }));
	});
	const result = await answer({
		...turn,
		history: [],
		message: "How long are clay workshops?",
	});
	assert.equal(calls.length, 4);
	assert.equal(result.text, sentence.text);
});
test("Responses coverage binds evidence by question and explicitly identifies unsupported requests", async (t) => {
	const calls = provider(t, (r, n) => {
		if (n === 1) return plan(["workshop length"]);
		if (n === 2) return found(row());
		const request = json(r);
		assert.equal(request.text.format.name, "evidence_coverage");
		assert.equal(JSON.parse(request.input).questions.length, 2);
		return Response.json(
			output({
				parts: [
					{
						part: 1,
						status: "answered",
						evidence: [{ source: 1, quote: sentence.quote }],
					},
					{ part: 2, status: "missing", evidence: [] },
				],
			}),
		);
	});
	const result = await answer({
		...turn,
		message: "How long is a class? Do you offer parking?",
	});
	assert.equal(calls.length, 3);
	assert.equal(result.coverage, "partial");
	assert.match(result.text, /parking/);
	assert.equal(result.citations?.[0]?.quote, sentence.quote);
});
