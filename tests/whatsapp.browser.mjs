import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";
const { PUBLIC_ORIGIN: site, UNO_SETUP_TOKEN: token } = process.env;
if (
	process.env.UNO_DISPOSABLE_TEST !== "yes" ||
	!token ||
	new URL(site).hostname !== "127.0.0.1"
)
	throw Error("Run in a disposable local database.");
const browser = await chromium.launch();
try {
	const page = await browser.newPage({
		viewport: { width: 1280, height: 900 },
	});
	page.setDefaultTimeout(7000);
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const get = async () => (await page.request.get(site + "/api/state")).json();
	let state = await get();
	const post = async (path, data, status = 200) => {
		const r = await page.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": state.csrf },
			data: { scope: state.assistantId, ...data },
		});
		const v = await r.json();
		assert.equal(r.status(), status, path + " " + (v.error ?? ""));
		if (status === 200) state = v;
		return v;
	};
	const wait = async (f) => {
		for (let i = 0; i < 65; i++) {
			state = await get();
			if (f(state)) return;
			await delay(120);
		}
		throw Error(
			"WhatsApp state did not settle. Last statuses " +
				JSON.stringify(
					state.whatsapp?.threads.map((t) => t.messages.map((m) => m.status)),
				),
		);
	};
	const last = (s) => s.whatsapp.threads[0]?.messages.at(-1);
	const click = (name, parent = page) =>
		parent.getByRole("button", { name, exact: true }).click();
	const dialog = page.getByRole("dialog");
	const confirm = async (label) => {
		await click(label, dialog);
		await dialog.waitFor({ state: "hidden" });
	};
	const panel = page.locator(".wa-inbox");
	const callback = site + "/v1/channels/whatsapp/meta";
	const secret = createHmac("sha256", token).update("mock-app").digest("hex");
	const send = async (
		id,
		body,
		{ wrong = false, phone = "8811", status = false, ago = 0 } = {},
	) => {
		const message = {
			id,
			timestamp: String(Math.floor(Date.now() / 1000) - ago),
			from: "15555550101",
			...(typeof body === "string"
				? { type: "text", text: { body } }
				: {
						type: "image",
						image: {
							id: "private-photo-ref",
							caption: "private photo caption",
						},
					}),
		};
		const data = JSON.stringify({
			object: "whatsapp_business_account",
			entry: [
				{
					id: "8822",
					changes: [
						{
							field: "messages",
							value: {
								metadata: { phone_number_id: phone },
								messaging_product: "whatsapp",
								...(status
									? { statuses: [{ id, status: body }] }
									: { messages: [message] }),
							},
						},
					],
				},
			],
		});
		const signature =
			"sha256=" +
			createHmac("sha256", secret)
				.update(wrong ? "changed" : data)
				.digest("hex");
		const response = await page.request.post(callback, {
			headers: {
				"content-type": "application/json",
				"x-hub-signature-256": signature,
			},
			data,
		});
		assert.equal(response.status(), wrong ? 403 : 200);
	};
	await post("setup", { password: randomUUID(), setupToken: token });
	await post("onboarding", {
		name: "Willow Studio",
		draft: {
			...state.draft,
			faqs: [{ question: "Hours?", answer: "Monday at 10." }],
		},
	});
	await page.goto(site + "/?page=connections");
	await page.getByRole("switch", { name: "Enable WhatsApp" }).click();
	await page.locator("#wa-media").selectOption("handoff");
	await click("Save draft");
	await wait((s) => s.draft.whatsapp && s.draft.whatsappMedia === "handoff");
	await post("test", { revision: state.revision });
	await post("publish", {
		testId: state.test.id,
		activation: state.activation,
	});
	await send("bad", "TEAM", { wrong: true });
	await send("wrong-number", "TEAM", { phone: "9933" });
	await send("old", "TEAM", { ago: 86405 });
	assert.equal((await get()).whatsapp.threads.length, 0);
	await send("request", "TEAM");
	await wait((s) =>
		s.activity.some((x) => x.kind === "WhatsApp" && x.detail === "accepted"),
	);
	await send("no-disclosure", "a private note before consent");
	assert.equal((await get()).whatsapp.threads.length, 0);
	await send("confirm", "AGREE");
	await send("late-before-consent", "Did you see this delayed text?", {
		ago: 300,
	});
	const msg = "Can someone tell me where to go?";
	await Promise.all([send("visitor", msg), send("visitor", msg)]);
	await wait((s) => s.whatsapp.threads[0]?.mode === "requested");
	const alerts = async () => {
		const r = await page.request.post(site + "/api/alerts/list", {
			headers: { origin: site, "x-uno-csrf": state.csrf },
			data: { scope: state.assistantId },
		});
		assert.equal(r.status(), 200);
		const { events } = await r.json();
		return events.filter((e) => e.kind === "phone");
	};
	assert.equal((await alerts()).length, 1);
	const thread = state.whatsapp.threads[0];
	const viewer = await browser.newPage(),
		email = "whatsapp-review@example.org";
	const { invitation } = await post("team/invite", { email, role: "viewer" });
	const other = async () =>
		(await viewer.request.get(site + "/api/state")).json();
	const asMember = async (path, params, status) => {
		const view = await other();
		const response = await viewer.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": view.csrf },
			data: { scope: view.assistantId, ...params },
		});
		assert.equal(response.status(), status, path);
		return response.json();
	};
	await asMember(
		"team/accept",
		{ invitation, email, password: randomUUID() },
		200,
	);
	assert.equal((await other()).whatsapp.threads.length, 0);
	const takeover = {
		thread: thread.id,
		revision: thread.revision,
		kind: "takeover",
		confirm: true,
	};
	await asMember("whatsapp", takeover, 403);
	const assign = async (role) => {
		const member = (await get()).members.find((m) => m.email === email);
		await post("team/role", {
			role,
			id: member.id,
			memberRevision: member.revision,
			approved: true,
		});
	};
	await assign("reviewer");
	assert.equal((await other()).whatsapp.threads[0].id, thread.id);
	await assign("editor");
	assert.equal((await other()).whatsapp.threads.length, 0);
	await asMember("whatsapp", takeover, 403);
	const edit = await other();
	await asMember(
		"draft",
		{ revision: edit.revision, draft: { ...edit.draft, whatsapp: false } },
		403,
	);
	await viewer.close();
	assert.equal(thread.messages.filter((m) => m.customer === msg).length, 1);
	assert.doesNotMatch(
		JSON.stringify(state),
		/15555550101|private note before consent|delayed text/,
	);
	await page.goto(site + "/");
	await page.locator('[data-action="alerts-open"]').click();
	await click(
		"Open",
		dialog.locator("article").filter({ hasText: "WhatsApp handoff" }),
	);
	await dialog.waitFor({ state: "hidden" });
	await page.locator("#wa-heading:focus").waitFor();
	await click("Escalated", panel);
	await panel.locator("summary").click();
	await panel.getByText(msg, { exact: true }).waitFor();
	await click("Take over WhatsApp chat", panel);
	await confirm("Take over");
	await post(
		"whatsapp",
		{
			kind: "resume",
			thread: thread.id,
			revision: thread.revision,
			confirm: true,
		},
		409,
	);
	await send("paused", "Hours?");
	await wait((s) => last(s)?.status === "waiting");
	assert.equal(last(state).reply, undefined);
	await page.reload();
	await panel.locator("summary").click();
	await page.setViewportSize({ width: 320, height: 720 });
	assert(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
	await click("Reply on WhatsApp", panel);
	await dialog.getByLabel("Message").fill("We'll meet you by the door.");
	assert(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
	const payload = page.waitForRequest(
		(r) => r.url() === site + "/api/whatsapp" && r.method() === "POST",
	);
	await confirm("Send WhatsApp reply");
	const sent = (await payload).postDataJSON();
	await post("whatsapp", sent);
	await post("whatsapp", { ...sent, text: "Changed" }, 409);
	await wait((s) => last(s)?.status === "accepted");
	assert.equal(
		state.whatsapp.threads[0].messages.filter((m) => m.team).length,
		1,
	);
	await send("fixture-2", "delivered", { status: true });
	await send("fixture-2", "sent", { status: true });
	await wait((s) => last(s)?.status === "delivered");
	await page.reload();
	await panel.locator("summary").click();
	await panel.getByText("Delivered", { exact: true }).waitFor();
	await click("Resume WhatsApp assistant", panel);
	await confirm("Resume assistant");
	await send("resumed", "Hours?");
	await wait((s) => last(s)?.reply === "Monday at 10.");
	await send("image", null);
	await wait((s) => s.whatsapp.threads[0].mode === "requested");
	assert.match(last(state).customer, /Attachment received/);
	assert.doesNotMatch(
		JSON.stringify(state),
		/private-photo-ref|private photo caption/,
	);
	const action = (kind, text) => ({
		kind,
		thread: thread.id,
		revision: state.whatsapp.threads[0].revision,
		confirm: true,
		text,
		operation: randomUUID(),
	});
	await post("whatsapp", action("takeover"));
	const ambiguous = action("reply", "Simulate a network interruption.");
	await post("whatsapp", ambiguous);
	await wait((s) => last(s)?.status === "unknown");
	await post("whatsapp", ambiguous);
	assert.equal(last(state).status, "unknown");
	await send("stop", "STOP");
	assert.equal((await get()).whatsapp.threads.length, 0);
	assert.equal((await alerts()).length, 0);
	await post("whatsapp", ambiguous, 404);
	await send("blocked", "TEAM");
	await send("blocked-consent", "AGREE");
	assert.equal((await get()).whatsapp.threads.length, 0);
	await send("start", "START");
	const notices = (s) =>
		s.activity.filter((x) => x.kind === "WhatsApp" && x.detail === "accepted")
			.length;
	const previous = notices(await get());
	await send("new-request", "TEAM");
	await wait((s) => notices(s) > previous);
	await send("new-agree", "AGREE");
	await wait((s) => s.whatsapp.threads.length === 1);
	assert.notEqual(state.whatsapp.threads[0].id, thread.id);
	await post("whatsapp", {
		...action("delete"),
		thread: state.whatsapp.threads[0].id,
	});
	assert.equal(state.whatsapp.threads.length, 0);
	assert.equal((await alerts()).length, 0);
	assert.deepEqual(errors, []);
	console.log(
		"Passed WhatsApp consent, signed callbacks, human takeover, bot silence, receipts, stale edits, attachment policy, mobile and opt-out erasure.",
	);
} finally {
	await browser.close();
}
