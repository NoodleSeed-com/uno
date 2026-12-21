import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";
const {
	PUBLIC_ORIGIN: site,
	UNO_SETUP_TOKEN: token,
	UNO_DISPOSABLE_TEST: safe,
} = process.env;
if (safe !== "yes" || !site || !token || new URL(site).hostname !== "127.0.0.1")
	throw Error("Use a disposable, local installation.");
let embed;
const web = createServer((req, res) => {
	res.setHeader("Content-Type", "text/html");
	res.end(
		'<!doctype html><title>Studio</title><script data-embed-id="' +
			embed +
			'" src="' +
			site +
			'/embed.js"></script>',
	);
});
web.listen(0, "127.0.0.1");
await once(web, "listening");
const origin = "http://127.0.0.1:" + web.address().port;
const browser = await chromium.launch();
const errors = [];
async function fresh(width = 1280) {
	const page = await browser.newPage({ viewport: { width, height: 740 } });
	page.setDefaultTimeout(6500);
	page.on("pageerror", (e) => errors.push(e.message));
	return page;
}
const click = (page, name) =>
	page.getByRole("button", { name, exact: true }).click();
const fill = (page, label, value) =>
	page.getByLabel(label, { exact: true }).fill(value);
const narrow = async (page) =>
	assert(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
try {
	const owner = await fresh();
	const state = async () =>
		(await owner.request.get(site + "/api/state")).json();
	let current = await state();
	async function api(path, payload, status = 200) {
		const r = await owner.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": current.csrf },
			data: { scope: current.assistantId, ...payload },
		});
		const body = await r.json();
		assert.equal(r.status(), status, path + " " + (body.error || ""));
		if (body.csrf) current = body;
		return body;
	}
	await api("setup", { password: randomUUID(), setupToken: token });
	await api("onboarding", {
		name: "Clay studio",
		draft: {
			...current.draft,
			name: "Studio",
			origins: [site, origin],
			retainConversations: true,
			faqs: [{ question: "What time?", answer: "Six." }],
		},
	});
	await owner.goto(site + "/?page=capabilities");
	await click(owner, "Add form");
	await fill(owner, "Form title", "Request a seat");
	await fill(
		owner,
		"When to offer this form",
		"When a visitor wants to join a class",
	);
	await owner.getByLabel("How to collect answers").selectOption("conversation");
	await owner.locator("#power-label2").fill("Experience level");
	await owner.locator("#power-type2").selectOption("select");
	await owner.locator("#power-choices2").fill("Beginner\nExperienced");
	await click(owner, "Apply to draft");
	await click(owner, "Add offering");
	await fill(owner, "Offering title", "Wheel class");
	await owner.getByLabel("Type", { exact: true }).selectOption("class");
	await fill(owner, "Description", "Learn to throw a pot.");
	await owner.getByLabel("Next step", { exact: true }).selectOption("form");
	await owner
		.getByLabel("Request form", { exact: true })
		.selectOption({ label: "Request a seat" });
	await fill(owner, "Action label", "Ask to join");
	await click(owner, "Apply to draft");
	await owner.setViewportSize({ width: 320, height: 620 });
	await narrow(owner);
	await click(owner, "Edit Wheel class");
	await narrow(owner);
	await click(owner, "Apply to draft");
	await owner.setViewportSize({ width: 1280, height: 850 });
	const saved = owner.waitForResponse((r) => r.url().endsWith("/api/draft"));
	await click(owner, "Save draft");
	assert.equal((await saved).status(), 200);
	current = await state();
	const powers = current.draft.powers;
	assert.equal(powers.forms[0].captureMode, "conversation");
	const form = powers.forms[0],
		offering = powers.offerings.items[0];
	assert.equal(offering.action.formId, form.id);
	await api("test", { revision: current.revision });
	const test = current.test;
	const sample = await api("preview", {
		testId: test.id,
		message: "I want to book a Wheel class",
		requestId: randomUUID(),
	});
	assert.deepEqual(sample.actions, [
		{ tool: "show_offerings", id: offering.id },
		{ tool: "collect_contact_details", id: form.id, offeringId: offering.id },
	]);
	const details = async (page) => {
		await page
			.getByRole("heading", { name: "Wheel class", exact: true })
			.waitFor();
		await click(page, "Ask to join");
		await fill(page, "Name", "Alex");
		await click(page, "Continue");
		await fill(page, "Email", "alex@example.org");
		await click(page, "Continue");
		await page
			.getByLabel("Experience level", { exact: true })
			.selectOption("Beginner");
		await click(page, "Review answers");
		await page.getByRole("heading", { name: "Review your answers" }).waitFor();
		await page.getByText("Beginner", { exact: true }).waitFor();
	};
	await owner.reload();
	await click(owner, "Explore offerings and forms");
	await click(owner, "Wheel class");
	await details(owner);
	await owner
		.getByText("Test complete. No request was saved or sent.")
		.waitFor();
	await click(owner, "Done");
	assert.equal((await state()).contacts.length, 0);
	await api("preview/form", { testId: test.id, operation: "confirm" }, 403);
	await api("publish", { testId: test.id, activation: current.activation });
	embed = current.embedId;
	const page = await fresh(320);
	await page.goto(origin);
	await click(page, "Ask a question");
	await click(page, "Agree and continue");
	await fill(page, "Your question", "I want to book a Wheel class");
	await click(page, "Send");
	await click(page, "Wheel class");
	await details(page);
	await narrow(page);
	assert.equal((await state()).contacts.length, 0);
	await page.getByRole("checkbox").check();
	await click(page, "Submit request");
	await page
		.getByRole("heading", { name: "Request received", exact: true })
		.waitFor();
	const submitted = (await state()).contacts[0];
	assert.equal(submitted.answers[0].answer, "Alex");
	assert.equal(submitted.offering, "Wheel class");
	await page.getByText("Reference " + submitted.id).waitFor();
	await owner.goto(site + "/?page=results");
	await owner.getByText("Request a seat", { exact: true }).first().click();
	await owner.getByText("alex@example.org", { exact: true }).first().waitFor();
	await click(owner, "Mark handled");
	await owner
		.locator("#request-output .request")
		.getByText("Handled", { exact: true })
		.waitFor();
	await click(page, "Withdraw consent");
	await page.getByRole("button", { name: "Agree and continue" }).waitFor();
	assert.equal((await state()).contacts.length, 0);
	const live = site + "/api/live/" + embed;
	const consent = {
		consent: true,
		versionId: current.activation,
		sessionId: randomUUID(),
		requestId: randomUUID(),
	};
	const values = Object.fromEntries(
		form.fields.map((f, i) => [
			f.key,
			["Pat", "pat@example.org", "Beginner"][i],
		]),
	);
	const payload = {
		...consent,
		operation: "review",
		formId: form.id,
		offeringId: offering.id,
		values,
	};
	const post = async (payload, status = 200, path = "/contact") => {
		const r = await fetch(live + path, {
			method: "POST",
			headers: { origin, "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
		const b = await r.json();
		assert.equal(r.status, status, path + " " + (b.error ?? ""));
		return b;
	};
	const check = await post(payload);
	assert.equal((await state()).contacts.length, 0);
	await post({ ...payload, values: { ...values, extra: "unexpected" } }, 400);
	await post({ ...payload, offeringId: randomUUID() }, 403);
	await post({ ...payload, formId: randomUUID() }, 403);
	const confirmed = {
		...payload,
		operation: "confirm",
		reviewToken: check.reviewToken,
		expires: check.expires,
		contactConsent: true,
	};
	await post({ ...confirmed, contactConsent: false }, 403);
	await post({ ...confirmed, sessionId: randomUUID() }, 403);
	await post(
		{ ...confirmed, values: { ...values, [form.fields[0].key]: "Tampered" } },
		403,
	);
	const [first, second] = await Promise.all([post(confirmed), post(confirmed)]);
	assert.equal(first.receipt, second.receipt);
	assert.notEqual(first.duplicate, second.duplicate);
	assert.equal((await state()).contacts.length, 1);
	await post({ sessionId: payload.sessionId }, 200, "/withdraw");
	await post(confirmed, 403);
	assert.equal((await state()).contacts.length, 0);
	// The owner can pause automation between the server review and write.
	const paused = {
		...payload,
		sessionId: randomUUID(),
		requestId: randomUUID(),
	};
	await post(
		{
			...paused,
			requestId: randomUUID(),
			message: "Can I book a Wheel class?",
		},
		200,
		"/turn",
	);
	const before = await post(paused);
	const prior = await post(paused, 200, "/handoff");
	const hold = await post(
		{ ...paused, requestTeam: true, revision: prior.revision },
		200,
		"/handoff",
	);
	assert.equal(hold.mode, "requested");
	await post(
		{
			...paused,
			operation: "confirm",
			reviewToken: before.reviewToken,
			expires: before.expires,
			contactConsent: true,
		},
		409,
	);
	await post({ sessionId: paused.sessionId }, 200, "/withdraw");
	assert.equal((await state()).contacts.length, 0);
	const changed = {
		...payload,
		sessionId: randomUUID(),
		requestId: randomUUID(),
	};
	const pending = await post(changed);
	await api("disable", { activation: current.activation });
	await post(
		{
			...changed,
			operation: "confirm",
			contactConsent: true,
			reviewToken: pending.reviewToken,
			expires: pending.expires,
		},
		404,
	);
	assert.equal((await state()).contacts.length, 0);
	assert.deepEqual(errors, []);
	console.log(
		"Passed form and offering authoring, Runtime selection, multi-step Test and Live, cross-origin dialog, narrow layout, explicit confirmation, receipt, replay, withdrawal, handoff, owner review and stale publication.",
	);
} finally {
	await browser.close();
	web.close();
}
