import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";
const { PUBLIC_ORIGIN: site, UNO_SETUP_TOKEN: token } = process.env;
if (
	process.env.UNO_DISPOSABLE_TEST !== "yes" ||
	!token ||
	new URL(site).hostname !== "127.0.0.1"
)
	throw Error("Use the disposable loopback harness.");
const browser = await chromium.launch();
try {
	const owner = await browser.newPage({
			viewport: { width: 1280, height: 870 },
		}),
		visitor = await browser.newPage({ viewport: { width: 320, height: 710 } }),
		errors = [];
	for (const p of [owner, visitor]) {
		p.setDefaultTimeout(8500);
		p.on("pageerror", (e) => errors.push(e.message));
	}
	const get = async (p = owner) =>
		(await p.request.get(site + "/api/state")).json();
	let state = await get();
	assert(state.setup);
	async function api(path, params, status = 200) {
		const r = await owner.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": state.csrf },
			data: { scope: state.assistantId, ...params },
		});
		const value = await r.json();
		assert.equal(r.status(), status, path + " " + (value.error ?? ""));
		if (status === 200) state = value;
		return value;
	}
	await api("setup", { password: randomUUID(), setupToken: token });
	const question = "What should I bring?",
		answer = "Bring an apron.";
	await api("onboarding", {
		name: "Workshop",
		draft: {
			...state.draft,
			faqs: [{ question, answer }],
			suggestions: [question],
			retainConversations: true,
		},
	});
	await api("test", { revision: state.revision });
	await api("publish", { testId: state.test.id, activation: state.activation });
	const visitorUrl = site + "/assistant/" + state.embedId;
	const click = (p, name) =>
		p.getByRole("button", { name, exact: true }).click();
	const vc = (name) => click(visitor, name),
		oc = (name) => click(owner, name);
	const confirm = (name) => click(owner.getByRole("dialog"), name);
	const inbox = site + "/?page=conversations";
	let sent;
	visitor.on("request", (r) => {
		if (r.url().endsWith("/turn")) sent = r.postDataJSON();
	});
	await visitor.goto(visitorUrl);
	await vc("Agree and continue");
	await vc(question);
	await vc("Send");
	await visitor.getByText(answer).first().waitFor();
	const gapQuestion = "Is bicycle parking available?";
	await visitor.getByRole("textbox").first().fill(gapQuestion);
	await vc("Send");
	await visitor
		.getByText(/couldn’t find that/)
		.first()
		.waitFor();
	await vc("Talk to a person");
	await visitor.getByText(/team has your request/).waitFor();
	await owner.goto(inbox);
	await owner.locator(".thread summary").first().click();
	await owner.getByText("Handoff requested", { exact: true }).waitFor();
	await oc("Add private note");
	await owner
		.getByLabel("Note", { exact: true })
		.fill("Private studio reminder");
	await confirm("Save note");
	await owner.getByText("Private studio reminder", { exact: true }).waitFor();
	state = await get();
	const thread = state.conversations[0];
	assert.equal(thread.review.note, "Private studio reminder");
	const turn = thread.messages[0].ref;
	const action = {
		turn,
		operation: randomUUID(),
		kind: "note",
		revision: 0,
		text: "stale",
	};
	await api("conversation", action, 409);
	await oc("Take over chat");
	await confirm("Take over");
	await oc("Reply to visitor");
	await owner
		.getByLabel("Your reply")
		.fill("I can check your booking with you.");
	await confirm("Send to chat");
	await visitor
		.getByText("Team · I can check your booking with you.", { exact: true })
		.waitFor();
	await visitor.reload();
	await vc("Agree and resume this chat");
	await visitor
		.getByText("Team · I can check your booking with you.", { exact: true })
		.waitFor();
	await visitor.getByText(/Automated replies are paused/).waitFor();
	assert.equal(await visitor.getByText(/Private studio reminder/).count(), 0);
	const h = site + "/api/live/" + state.embedId + "/handoff";
	const poll = async (sessionId) =>
		visitor.request.post(h, {
			headers: { origin: site },
			data: { versionId: state.activation, sessionId, consent: true },
		});
	const update = await poll(sent.sessionId);
	assert.equal(update.status(), 200);
	assert.doesNotMatch(
		await update.text(),
		/Private studio|request_id|actor|private-note/,
	);
	assert.equal((await poll(randomUUID())).status(), 403);
	const composer = visitor.getByRole("textbox").first();
	await composer.fill(question);
	await vc("Send");
	await visitor.getByText(/message is in the team inbox/).waitFor();
	assert.equal((await get()).conversations[0].messages.at(-1).human, true);
	await oc("Resume assistant");
	await confirm("Resume assistant");
	await oc("Mark complete");
	await confirm("Mark complete");
	await owner
		.locator(".review-flags")
		.getByText("Completed", { exact: true })
		.first()
		.waitFor();
	await oc("Reopen review");
	await confirm("Reopen");
	await owner.setViewportSize({ width: 320, height: 740 });
	await owner.locator("#review-filter").selectOption("gaps");
	const gap = owner.locator(".thread article").filter({ hasText: gapQuestion });
	await gap.getByRole("button", { name: "Improve answer" }).click();
	assert.equal(await owner.locator("#fix-answer").inputValue(), "");
	await owner.locator("#fix-question").fill(gapQuestion);
	await owner
		.locator("#fix-answer")
		.fill("Bicycle racks are behind the studio.");
	await confirm("Approve & save to draft");
	await owner.getByRole("dialog").waitFor({ state: "hidden" });
	assert.equal(
		(await get()).draft.faqs.at(-1).answer,
		"Bicycle racks are behind the studio.",
	);
	assert.equal((await get()).live.snapshot.faqs.length, 1);
	await owner
		.getByRole("button", { name: "Improve answer", exact: true })
		.first()
		.click();
	assert.equal(await owner.locator("#fix-question").inputValue(), "");
	await owner.locator("#fix-question").fill(question);
	await owner.locator("#fix-answer").fill("Bring an apron and closed shoes.");
	await confirm("Approve & save to draft");
	await owner.getByText(/explicitly approve replacing/).waitFor();
	assert.equal(
		await owner.locator("#fix-answer").inputValue(),
		"Bring an apron and closed shoes.",
	);
	await owner.locator('input[name="replace"]').check();
	assert(
		await owner.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
	await confirm("Approve & save to draft");
	await owner.getByRole("dialog").waitFor({ state: "hidden" });
	state = await get();
	assert.equal(state.live.snapshot.faqs[0].answer, answer);
	assert.equal(state.draft.faqs[0].answer, "Bring an apron and closed shoes.");
	assert.equal(state.test, null);
	const correction = {
		kind: "correction",
		turn,
		operation: randomUUID(),
		revision: state.revision,
		question: "What time?",
		answer: "Noon.",
		approved: true,
	};
	await api("conversation", correction);
	const revision = state.revision;
	await api("conversation", correction);
	assert.equal(state.revision, revision);
	await api("conversation", { ...correction, answer: "Changed." }, 409);
	await owner.goto(site + "/people");
	await owner.getByLabel("Email address").fill("reviewer@example.org");
	await oc("Create invitation");
	const member = await browser.newPage();
	await member.goto(await owner.getByLabel(/Single-use link/).inputValue());
	await member.getByLabel("Invited email address").fill("reviewer@example.org");
	await member.getByLabel(/Member password/).fill(randomUUID());
	await click(member, "Accept invitation");
	await member.waitForURL(site + "/");
	const other = await get(member);
	assert.equal(other.conversations[0].review.note, "");
	assert.equal(other.conversations[0].review.resolved, false);
	const denied = await member.request.post(site + "/api/conversation", {
		headers: { origin: site, "x-uno-csrf": other.csrf },
		data: { ...correction, scope: other.assistantId, operation: randomUUID() },
	});
	assert.equal(denied.status(), 403);
	await vc("Withdraw consent");
	await visitor.getByText(/Consent withdrawn/).waitFor();
	const withdrawn = await get();
	assert.equal(withdrawn.conversations[0].review, undefined);
	assert.deepEqual(withdrawn.conversations[0].messages, []);
	assert.equal((await poll(sent.sessionId)).status(), 403);
	await api("conversation", { ...action, revision: 1 }, 404);
	state = await get();
	const liveGreeting = state.live.snapshot.greeting;
	await api("draft", {
		draft: { ...state.draft, greeting: "Still private." },
		revision: state.revision,
	});
	await api("knowledge/stage", {
		mode: "draft",
		revision: state.revision,
		activation: state.activation,
	});
	const target = state.knowledgeTrial.id,
		activation = state.activation;
	const result = await api("preview", {
		knowledgeOnly: true,
		testId: target,
		message: question,
		requestId: randomUUID(),
	});
	assert.equal(result.text, "Bring an apron and closed shoes.");
	state = await get();
	await api("knowledge/publish", { testId: target, activation });
	assert.equal(state.live.snapshot.faqs[0].answer, result.text);
	assert.equal(state.live.snapshot.greeting, liveGreeting);
	assert.equal(state.draft.greeting, "Still private.");
	await api("test", { revision: state.revision });
	await api(
		"preview/correction",
		{
			testId: state.test.id,
			turn: randomUUID(),
			revision: state.revision,
			approved: true,
			question: "Other",
			answer: "No.",
		},
		409,
	);
	await owner.setViewportSize({ width: 1280, height: 870 });
	await owner.goto(site + "/?page=assistant");
	await owner.locator("#prompt").fill("Do you offer lockers?");
	await oc("Send question");
	await owner
		.locator("#transcript")
		.getByRole("button", { name: "Improve answer" })
		.click();
	assert.equal(await owner.locator("#fix-question").inputValue(), "");
	await owner.locator("#fix-question").fill("Do you offer lockers?");
	await owner.locator("#fix-answer").fill("Ask at reception for a key.");
	await confirm("Approve & save to draft");
	await owner.getByRole("dialog").waitFor({ state: "hidden" });
	state = await get();
	assert.equal(state.draft.faqs.at(-1).answer, "Ask at reception for a key.");
	assert(!state.live.snapshot.faqs.some((f) => f.question.includes("lockers")));
	assert.equal(state.test, null);
	assert.deepEqual(errors, []);
	console.log(
		"PASS · private notes, takeover, visitor poll isolation, resumed prose without actions, human replies, bot pause, resolution, stale edits, correction approval and receipts, 320px and withdrawal.",
	);
} finally {
	await browser.close();
}
