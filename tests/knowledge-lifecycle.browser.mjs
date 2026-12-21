import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";
const {
	PUBLIC_ORIGIN: site,
	UNO_SETUP_TOKEN: token,
	UNO_DISPOSABLE_TEST: safe,
} = process.env;
if (safe !== "yes" || !token || !site || new URL(site).hostname !== "127.0.0.1")
	throw Error("Use the local disposable harness.");
const browser = await chromium.launch();
try {
	const page = await browser.newPage({
		viewport: { width: 1200, height: 850 },
		reducedMotion: "reduce",
	});
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.setDefaultTimeout(8000);
	await page.route("**/*", (r) =>
		new URL(r.request().url()).origin === site ? r.continue() : r.abort(),
	);
	const click = (name) =>
		page.getByRole("button", { name, exact: true }).first().click();
	let state;
	async function api(path, body, code = 200) {
		const r = body
			? await page.request.post(site + "/api/" + path, {
					headers: { origin: site, "x-uno-csrf": state.csrf },
					data: { scope: state.assistantId, ...body },
				})
			: await page.request.get(site + "/api/" + path);
		const b = await r.json();
		assert.equal(r.status(), code, path + " " + (b.error ?? ""));
		if (b.csrf) state = b;
		assert.doesNotMatch(
			JSON.stringify(b),
			/knowledgeBlob|vs_[a-f0-9-]{36}|file-[a-f0-9-]{36}|knowledge_digest/,
		);
		return b;
	}
	assert((await api("state")).setup);
	await api("setup", { setupToken: token, password: randomUUID() });
	const item = { question: "When can I visit?", answer: "Saturday." };
	await api("onboarding", {
		name: "Willow",
		draft: { ...state.draft, greeting: "Welcome to Willow.", faqs: [item] },
	});
	await api("test", { revision: state.revision });
	await api("publish", { testId: state.test.id, activation: state.activation });
	const first = state.live.id;
	await api("draft", {
		revision: state.revision,
		draft: {
			...state.draft,
			greeting: "This is a private change.",
			faqs: [{ ...item, answer: "Sunday." }],
		},
	});
	await page.goto(site + "/?page=knowledge");
	await click("Schedule refresh");
	await page.locator("#check-url").fill("https://studio.example.org/visit");
	await page.locator("#check-allow").fill("/visit");
	await page.locator("#check-deny").fill("/visit/old");
	await page.locator("[name=automaticRefresh]").check();
	await click("Save schedule");
	await page.getByRole("button", { name: "Edit schedule" }).waitFor();
	await api("state");
	assert(state.refreshSchedule.nextAt);
	assert.equal(state.refreshSchedule.generation, 1);
	await api(
		"knowledge/schedule",
		{ operation: "now", expectedGeneration: 0 },
		409,
	);
	await click("Edit schedule");
	await page.locator("[name=automaticRefresh]").uncheck();
	await click("Save schedule");
	await page.locator("#review").waitFor({ state: "hidden" });
	await api("state");
	assert.equal(state.refreshSchedule.nextAt, null);
	assert.equal(state.refreshSchedule.generation, 2);
	await click("Test knowledge only");
	await click("Create knowledge Test");
	await page.locator("#knowledge-question").waitFor();
	await api("state");
	const id = state.knowledgeTrial.id;
	assert.equal(state.live.id, first);
	assert.equal(state.knowledgeTrial.state, "ready");
	await api(
		"knowledge/publish",
		{ testId: id, activation: state.activation },
		409,
	);
	await page.locator("#knowledge-question").fill(item.question);
	await click("Ask privately");
	await page.getByText("Sunday.", { exact: true }).first().waitFor();
	await click("Publish knowledge only");
	await click("Publish knowledge");
	await page.getByRole("button", { name: "Restore knowledge" }).waitFor();
	await api("state");
	assert.equal(state.live.snapshot.greeting, "Welcome to Willow.");
	assert.equal(state.live.snapshot.faqs[0].answer, "Sunday.");
	assert.equal(state.draft.greeting, "This is a private change.");
	assert.equal(state.knowledgeTrial, null);
	await page.setViewportSize({ width: 320, height: 620 });
	await click("Restore knowledge");
	await page.getByRole("button", { name: /^Version 1 · / }).click();
	await click("Create knowledge Test");
	await page.locator("#knowledge-question").fill(item.question);
	await click("Ask privately");
	await page.getByText("Saturday.", { exact: true }).first().waitFor();
	assert(
		await page.evaluate(
			() =>
				document.documentElement.scrollWidth <=
					document.documentElement.clientWidth &&
				document.querySelector("#review").scrollWidth <=
					document.querySelector("#review").clientWidth + 1,
		),
	);
	await click("Publish knowledge only");
	await click("Publish knowledge");
	await page.locator("#review").waitFor({ state: "hidden" });
	await page
		.getByText("Use Live version 3", { exact: false })
		.first()
		.waitFor();
	await api("state");
	assert.equal(state.live.snapshot.faqs[0].answer, "Saturday.");
	assert.equal(state.draft.faqs[0].answer, "Sunday.");
	const stage = () =>
		api("knowledge/stage", {
			activation: state.activation,
			mode: "draft",
			revision: state.revision,
		});
	await stage();
	const target = state.knowledgeTrial.id;
	await api("draft", {
		draft: { ...state.draft, greeting: "Still private." },
		revision: state.revision,
	});
	assert.equal(state.knowledgeTrial.id, target);
	await api("preview", {
		knowledgeOnly: true,
		testId: target,
		message: item.question,
		requestId: randomUUID(),
	});
	const before = state.draft;
	await api("draft", {
		draft: { ...before, faqs: [{ ...item, answer: "Friday." }] },
		revision: state.revision,
	});
	await api("draft", { draft: before, revision: state.revision });
	await api(
		"knowledge/publish",
		{ testId: target, activation: state.activation },
		409,
	);
	await stage();
	const changing = state.knowledgeTrial.id;
	await api("rollback", { activation: state.activation, versionId: first });
	await api(
		"preview",
		{
			knowledgeOnly: true,
			testId: changing,
			message: item.question,
			requestId: randomUUID(),
		},
		409,
	);
	assert.deepEqual(errors, []);
	console.log(
		"Passed scheduled refresh setup, private knowledge Test, content-only publish and restore, mobile review, stale-source and activation guards.",
	);
} finally {
	await browser.close();
}
