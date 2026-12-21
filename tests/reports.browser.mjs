import { chromium } from "../runtime/node_modules/playwright/index.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
const { PUBLIC_ORIGIN: site, UNO_SETUP_TOKEN: token } = process.env;
if (
	process.env.UNO_DISPOSABLE_TEST !== "yes" ||
	!token ||
	new URL(site).hostname !== "127.0.0.1"
)
	throw Error("Use an isolated database on loopback.");
const browser = await chromium.launch();
try {
	const page = await browser.newPage({
			viewport: { width: 1280, height: 950 },
		}),
		errors = [];
	page.setDefaultTimeout(8500);
	page.on("pageerror", (e) => errors.push(e.message));
	const get = async () => (await page.request.get(site + "/api/state")).json();
	let state = await get();
	async function api(path, data = {}, status = 200) {
		const res = await page.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": state.csrf },
			data: { scope: state.assistantId, ...data },
		});
		const value = await res.json();
		assert.equal(res.status(), status, path + " " + (value.error ?? ""));
		if (status === 200 && value.authenticated) state = value;
		return value;
	}
	const click = (name) =>
		page.getByRole("button", { name, exact: true }).click();
	await api("setup", { password: randomUUID(), setupToken: token });
	const faq = {
		question: "Where is the studio?",
		answer: "Next to the river.",
	};
	await api("onboarding", {
		name: "Willow Studio",
		draft: {
			...state.draft,
			name: "Willow",
			faqs: [faq],
			contact: true,
			retainConversations: true,
		},
	});
	await api("test", { revision: state.revision });
	await api("preview", {
		testId: state.test.id,
		message: faq.question,
		requestId: randomUUID(),
	});
	await api("publish", { testId: state.test.id, activation: state.activation });
	assert.equal(state.notifications.unseen, 1);
	await api("insights/summary", { assistant: randomUUID() }, 403);
	await api("insights/summary", { start: "2000-01-02" }, 400);
	await api(
		"insights/summary",
		{ channel: "whatsapp", environment: "test" },
		400,
	);
	assert.equal(
		(await api("insights/summary", { environment: "test" })).counts.messages,
		1,
	);
	assert.equal((await api("insights/summary")).counts.messages, 0);
	await page.goto(site + "/?page=analytics");
	await page.locator("#alert-count").click();
	await page.getByText("New version live", { exact: true }).waitFor();
	await click("Mark read");
	await page.getByText("Read", { exact: true }).waitFor();
	await click("Archive");
	await click("Archived");
	await click("Restore");
	await click("All");
	await click("Preferences");
	const prefs = page.getByRole("dialog");
	await prefs.getByText(/receiver.example.org/).waitFor();
	await prefs.locator('[name="delivery"][value="request"]').check();
	await prefs.locator("#approve-delivery").check();
	await click("Save webhook settings");
	await page.getByText("Preferences saved.").waitFor();
	await page.keyboard.press("Escape");
	assert(await page.locator("#alert-count").isHidden());
	const guest = site + "/api/live/" + state.embedId;
	const sessionId = randomUUID();
	const invoke = async (path, data) => {
		const res = await fetch(guest + "/" + path, {
			method: "POST",
			headers: { "content-type": "application/json", origin: site },
			body: JSON.stringify({
				versionId: state.activation,
				sessionId,
				consent: true,
				requestId: randomUUID(),
				...data,
			}),
		});
		const body = await res.json();
		assert.equal(res.status, 200, body.error);
		return body;
	};
	await invoke("turn", { message: faq.question });
	await invoke("turn", { message: "Is there bicycle parking?" });
	await invoke("contact", {
		name: "Example",
		message: "Private customer message",
		email: "person@example.org",
		contactConsent: true,
	});
	await invoke("handoff", { revision: 0, requestTeam: true });
	const summary = await api("insights/summary", { assistant: "all" });
	assert.equal(summary.counts.requests, 1);
	assert.equal(summary.counts.sessions, 1);
	assert.equal(summary.counts.messages, 2);
	assert.equal(summary.counts.gaps, 1);
	assert.equal(
		(await api("insights/summary", { channel: "whatsapp" })).counts.messages,
		0,
	);
	const logs = await api("insights/records");
	assert.equal(logs.records.length, 3);
	assert.doesNotMatch(
		JSON.stringify([logs, summary]),
		/person@example|Private customer|blue bridge|bicycle parking|request_key|sid"/,
	);
	await page.goto(site + "/?page=analytics");
	await page.getByText("Recent activity", { exact: true }).waitFor();
	await page.getByText("Daily counts").click();
	const download = page.waitForEvent("download");
	await click("Download CSV");
	const csv = await readFile(await (await download).path(), "utf8");
	assert.equal(csv.trim().split("\n").length, 8);
	assert.doesNotMatch(csv, /person|@|Example/);
	await page.locator("#report-environment").selectOption("test");
	await click("Apply filters");
	await page.getByText("Test questions", { exact: true }).waitFor();
	await page.locator("#report-environment").selectOption("live");
	await click("Last 30 days");
	await page.getByText("Possible knowledge gaps", { exact: true }).waitFor();
	await page.setViewportSize({ width: 320, height: 720 });
	assert(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
		"analytics at 320px",
	);
	await page.getByRole("button", { name: "Navigation", exact: true }).click();
	await page.getByRole("button", { name: /^Notifications/ }).click();
	await prefs.getByText("Website handoff", { exact: true }).waitFor();
	await prefs.getByText("New form request", { exact: true }).waitFor();
	assert(
		await prefs.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
		"alerts at 320px",
	);
	await page.keyboard.press("Escape");
	await page.goto(site + "/?page=results");
	await page.getByText("Example", { exact: true }).first().waitFor();
	await page.locator("#request-status").selectOption("handled");
	await click("Filter requests");
	await page.getByText(/No Live requests/).waitFor();
	await invoke("turn", { message: "Waiting for a person." });
	let feed;
	for (let i = 0; i < 50; i++) {
		feed = await api("alerts/list");
		if (
			feed.events.some((e) => e.kind === "request" && e.delivery === "accepted")
		)
			break;
		await new Promise((r) => setTimeout(r, 200));
	}
	assert(
		feed.events.some((e) => e.kind === "request" && e.delivery === "accepted"),
	);
	assert.doesNotMatch(
		JSON.stringify(feed),
		/person@example|Private customer|source_id|visitor:|sid"/,
	);
	await api("alerts/mark", { change: "archive", ids: [randomUUID()] }, 409);
	await api("alerts/delivery", { confirm: true, kinds: [] });
	await invoke("withdraw", {});
	feed = await api("alerts/list");
	assert.deepEqual(
		feed.events.map((e) => e.kind),
		["release"],
	);
	assert.equal((await api("insights/summary")).counts.requests, 0);
	assert.equal((await api("insights/requests")).contacts.length, 0);
	const extra = randomUUID();
	for (let n = 0; n < 21; n++)
		await invoke("contact", {
			sessionId: extra,
			name: "Example " + n,
			message: "Test",
			email: "test@example.org",
			contactConsent: true,
		});
	const first = await api("insights/requests");
	assert.equal(first.contacts.length, 20);
	assert(first.more);
	const next = await api("insights/requests", { page: 1 });
	assert.equal(next.contacts.length, 1);
	assert(!next.more);
	assert(!first.contacts.some((r) => r.id === next.contacts[0].id));
	assert.equal((await api("insights/records")).more, true);
	assert.equal((await api("alerts/list")).more, true);
	await invoke("withdraw", { sessionId: extra });
	assert.equal((await api("insights/requests")).contacts.length, 0);
	const before = state.assistantId;
	await api("assistant/create", {
		draft: { ...state.draft, name: "Other studio" },
	});
	assert.equal((await api("insights/summary")).counts.messages, 0);
	assert.equal(
		(await api("insights/summary", { assistant: "all" })).counts.messages,
		3,
	);
	await api("workspace/create", {
		name: "Separate studio",
		task: "knowledge",
		goal: "Answer questions",
		draft: state.draft,
	});
	await api("insights/summary", { assistant: before }, 403);
	assert.equal(
		(await api("insights/summary", { assistant: "all" })).counts.messages,
		0,
	);
	assert.equal((await api("alerts/list")).events.length, 0);
	assert.deepEqual(errors, []);
	console.log(
		"Passed scoped analytics, Live and Test counts, UTC ranges, CSV, access filters, seen/read/archive, signed delivery retry, mobile and withdrawal.",
	);
} finally {
	await browser.close();
}
