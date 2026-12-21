import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
const {
	PUBLIC_ORIGIN: site,
	UNO_SETUP_TOKEN: token,
	UNO_DISPOSABLE_TEST: safe,
	UNO_OFFLINE_PROVIDER_TEST: mock,
} = process.env;
if (
	mock !== "yes" ||
	safe !== "yes" ||
	!token ||
	!site ||
	new URL(site).hostname !== "127.0.0.1"
)
	throw Error("Run only through the disposable offline stack harness.");
let state,
	cookie = "";
async function api(route, data, expected = 200) {
	const r = await fetch(site + "/api/" + route, {
		method: data ? "POST" : "GET",
		headers: {
			origin: site,
			"content-type": "application/json",
			cookie,
			"x-uno-csrf": state?.csrf ?? "",
		},
		body: data
			? JSON.stringify({ scope: state?.assistantId, ...data })
			: undefined,
	});
	const b = await r.json();
	assert.equal(r.status, expected, route + " " + (b.error ?? ""));
	if (r.headers.has("set-cookie"))
		cookie = r.headers.get("set-cookie").split(";")[0];
	if (b.csrf) state = b;
	assert.doesNotMatch(
		JSON.stringify(b),
		/vs_[a-f0-9-]{36}|file-[a-f0-9-]{36}|knowledgeBlob|OPENAI_API_KEY/,
	);
	return b;
}
async function waitUntil(test) {
	for (let i = 0; i < 100; i++) {
		await api("state");
		if (test()) return;
		await delay(180);
	}
	throw Error(
		"Index did not reach expected state · " +
			JSON.stringify(state.knowledgeIndex),
	);
}
await api("state");
await api("setup", { setupToken: token, password: randomUUID() });
assert(state.knowledgeProviders.openai);
const extracted = await api("extract-document", {
	filename: "Studio.md",
	base64: Buffer.from("# Studio guide\nBring an apron to class.").toString(
		"base64",
	),
});
assert.equal(extracted.kind, "markdown");
await api("extract-document", { filename: "Studio.md", base64: "!!!!" }, 400);
await api("crawl", { url: "https://127.0.0.1", limit: 10 }, 400);
const page = {
	title: "Visiting the studio",
	kind: "website",
	url: "https://studio.example.org/visit",
	text: "Bring an apron to class.",
};
const original = {
	...state.draft,
	sources: [page],
	knowledgeProvider: "openai",
};
await api("onboarding", { name: "Willow", draft: original });
const prepare = { revision: 1, sourceIndexes: [0], provider: "openai" };
await api("knowledge/prepare", prepare, 403);
const grouped = await api("knowledge/prepare", { ...prepare, approved: true });
assert.match(grouped.text, /Products and services/);
assert.match(grouped.text, /Bring an apron to class/);
assert.equal(grouped.count, 1);
assert.equal(grouped.omitted, 0);
await api("knowledge/prepare", { ...prepare, revision: 0 }, 409);
await api("test", { revision: 1 }, 403);
assert.equal((await api("state")).remoteIndexes, 0);
await api("test", { revision: 1, uploadApproved: true });
assert.equal(state.test, null);
await waitUntil(() => state.knowledgeIndex?.state === "ready");
assert.equal(state.knowledgeIndex.indexed, 1);
const test = state.test;
const answer = await api("preview", {
	testId: test.id,
	requestId: randomUUID(),
	message: "And tools?",
	history: ["What do I need?"],
});
assert.equal(answer.citations[0].url, page.url);
assert.equal(answer.citations[0].quote, page.text);
await api("publish", { activation: state.activation, testId: test.id });
await api("knowledge/remove", { revision: 1 }, 409);
// Rebuild Live with a separate index. A failed attempt must never invalidate
// the approved version or alter the draft. Retry requires fresh consent.
const repair = { mode: "live", activation: state.activation, revision: 1 };
await api("knowledge/stage", repair, 403);
const retained = await api("knowledge/material", repair);
assert.equal(retained.sources[0].text, page.text);
await api("knowledge/stage", { ...repair, uploadApproved: true });
await waitUntil(() => state.knowledgeTrial?.state === "failed");
assert.match(state.knowledgeIndex.message, /Source 1 upload incomplete/);
await api("knowledge/remove-failed", { job: state.live.id }, 409);
await api("knowledge/remove-failed", { job: state.knowledgeIndex.id });
await waitUntil(() => state.remoteIndexes === 1);
assert.equal(state.knowledgeTrial, null);
assert.equal(state.live.id, test.id);
assert.equal(state.test.id, test.id);
await api("knowledge/stage", repair, 403);
await api("knowledge/stage", { ...repair, uploadApproved: true });
await waitUntil(() => state.knowledgeTrial?.state === "ready");
const repaired = state.knowledgeTrial.id;
assert.notEqual(repaired, test.id);
assert.equal(state.live.id, test.id);
const corrected = await api("preview", {
	knowledgeOnly: true,
	testId: repaired,
	requestId: randomUUID(),
	message: "What do I need?",
});
assert.equal(corrected.citations[0].quote, page.text);
await api("knowledge/publish", {
	activation: state.activation,
	testId: repaired,
});
assert.equal(state.live.id, repaired);
assert.equal(state.test, null);
assert.equal(state.draft.sources[0].text, page.text);
await api(
	"knowledge/publish",
	{ activation: repair.activation, testId: repaired },
	409,
);
const live = "live/" + state.embedId;
assert.match((await api(live)).notice, /OpenAI/);
await api("draft", {
	revision: 1,
	draft: {
		...original,
		knowledgeProvider: "local",
		sources: [{ title: "Updated", text: "Bring a smock." }],
	},
});
assert.equal(
	(
		await api(live + "/turn", {
			versionId: state.activation,
			consent: true,
			sessionId: randomUUID(),
			requestId: randomUUID(),
			message: "What do I need?",
		})
	).text,
	page.text,
);
assert.equal(state.knowledgeIndex.revision, 1);
assert.equal(state.test, null);
await api("test", { revision: 2 });
await api("publish", { activation: state.activation, testId: state.test.id });
await api("knowledge/remove", { revision: 2 });
await waitUntil(() => state.remoteIndexes === 0);
await api(
	"rollback",
	{ versionId: test.id, activation: state.activation },
	409,
);
const held = state.live.id;
await api("draft", {
	revision: 2,
	draft: {
		...original,
		sources: [{ title: "Fail safely", text: "REJECT_FIXTURE" }],
	},
});
await api("test", { revision: 3, uploadApproved: true });
await waitUntil(() => state.knowledgeIndex?.state === "failed");
assert.equal(state.test, null);
assert.equal(state.live.id, held);
await api("knowledge/remove", { revision: 3 });
await waitUntil(() => state.remoteIndexes === 0);
// A new edit during indexing must prevent activation of the abandoned Test.
await api("draft", { revision: 3, draft: original });
await api("test", { revision: 4, uploadApproved: true });
await waitUntil(() => state.knowledgeIndex?.state === "running");
await api("draft", {
	revision: 4,
	draft: {
		...original,
		knowledgeProvider: "local",
		sources: [{ title: "Safety", text: "Bring gloves." }],
	},
});
await waitUntil(() => state.remoteIndexes === 0);
assert.equal(state.test, null);
assert.equal(state.live.id, held);
assert.equal(state.revision, 5);
console.log(
	"Passed content-only Live index failure and retry, consent gate, private file upload, async readiness, scoped Responses search, source links, no provider IDs, Live isolation, provider failure, cleanup, stale upload and rollback guards.",
);
