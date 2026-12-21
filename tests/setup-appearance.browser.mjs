import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";

const {
	PUBLIC_ORIGIN: site,
	UNO_SETUP_TOKEN: token,
	UNO_DISPOSABLE_TEST: safe,
	UNO_OFFLINE_PROVIDER_TEST: offline,
} = process.env;
if (
	safe !== "yes" ||
	offline !== "yes" ||
	!token ||
	!site ||
	new URL(site).hostname !== "127.0.0.1"
)
	throw Error("Run the disposable offline setup harness.");
const browser = await chromium.launch();
try {
	const page = await browser.newPage({
			viewport: { width: 1280, height: 840 },
			reducedMotion: "reduce",
		}),
		errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.setDefaultTimeout(6000);

	await page.route("**/*", (r) =>
		new URL(r.request().url()).origin === site ? r.continue() : r.abort(),
	);
	const state = async () =>
		(await page.request.get(site + "/api/state")).json();
	async function api(path, body, code = 200) {
		const s = await state();
		const r = await page.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": s.csrf },
			data: { scope: s.assistantId, ...body },
		});
		const b = await r.json();
		assert.equal(r.status(), code, path + " · " + (b.error ?? ""));
		return b;
	}
	const fill = (name, value) =>
			page.locator('[name="' + name + '"]').fill(value),
		click = (name) => page.getByRole("button", { name, exact: true }).click();
	async function capture(name, selector, width, height, offset = 40) {
		if (!process.env.UNO_SCREENSHOTS) return;
		await page.setViewportSize({ width, height });
		await page.evaluate(() => document.fonts.ready);
		await page
			.locator(selector)
			.first()
			.evaluate(
				(el, top) =>
					window.scrollTo({
						top: el.getBoundingClientRect().top + scrollY - top,
						behavior: "instant",
					}),
				offset,
			);
		await page.evaluate(() => document.activeElement.blur());
		await page.mouse.move(0, 0);
		await page.screenshot({
			path: process.env.UNO_SCREENSHOTS + "/" + name + ".png",
			animations: "disabled",
		});
	}
	const narrow = async () => {
		await page.setViewportSize({ width: 320, height: 560 });
		await page.evaluate(() => document.fonts.ready);
		assert(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
			"320px overflow",
		);
	};
	await page.goto(site);
	await page.locator("#setup-token").waitFor();
	assert((await state()).setup);
	await fill("setupToken", token);
	await fill("password", randomUUID());
	await click("Create workspace");
	await click("Set up manually");
	await fill("business", "Willow Studio");
	await fill("goal", "Help visitors book pottery classes.");
	await click("Suggest a brief");
	await page
		.getByRole("heading", { name: "Review suggested changes" })
		.waitFor();
	await narrow();
	await fill("goal", "Help visitors find our studio.");
	assert.equal(await page.locator("[data-apply]").count(), 0);
	await fill("goal", "Help visitors book pottery classes.");
	await page.locator("#setup-provider").selectOption("openai");
	await click("Suggest a brief");
	await page.getByText(/Review and approve what you want to share/).waitFor();
	await page.locator("#approve-setup").check();
	await click("Suggest a brief");
	await page
		.getByText("Willow Studio offers pottery classes.", { exact: true })
		.waitFor();
	const saved = await state();
	const fields = saved.setupProgress.fields;
	await api(
		"setup-assist",
		{ fields, provider: "openai", revision: saved.revision, approved: false },
		403,
	);
	await api(
		"setup-check",
		{
			fields: { ...fields, goal: "Other" },
			provider: "local",
			revision: saved.revision,
		},
		409,
	);
	await api(
		"setup-check",
		{ fields, provider: "local", revision: saved.revision + 1 },
		409,
	);
	assert.equal(await page.locator('[name="profile"]').inputValue(), "");
	await capture("setup-suggestions", ".setup-coach", 1000, 760, 12);
	await capture("setup-suggestions-phone", ".setup-coach", 390, 812, 16);
	await page.locator('[data-apply="goal"]').uncheck();
	await click("Apply selected");
	await page.getByText(/Selected suggestions applied/).waitFor();
	assert.equal(await page.locator('[name="goal"]').inputValue(), fields.goal);
	assert.equal(
		await page.locator('[name="greeting"]').inputValue(),
		"Interested in a pottery class?",
	);
	await fill("name", "Willow");
	await fill("question", "Where do I go?");
	await fill("answer", "The north studio.");
	await click("Review brief");
	await click("Create assistant");
	await page.locator(".shell").waitFor();
	const initial = await state();
	assert.equal(
		initial.draft.businessProfile,
		"Willow Studio offers pottery classes.",
	);
	assert(
		!initial.draft.contact && !initial.draft.shopify && !initial.draft.whatsapp,
	);
	await page.goto(site + "/?page=assistant");
	await page.getByLabel("Launcher text").fill("Talk to Willow");
	for (const [k, v] of [
		["theme", "dark"],
		["material", "glass"],
		["position", "left"],
	])
		await page.locator('[data-appearance="' + k + '"]').selectOption(v);
	await page.locator('[data-appearance="invitations"]').check();
	const png = await page.evaluate(() => {
		const c = document.createElement("canvas");
		c.width = 240;
		c.height = 240;
		const ctx = c.getContext("2d");
		ctx.fillStyle = "#1c493c";
		ctx.fillRect(0, 0, 240, 240);
		ctx.fillStyle = "#fff3d6";
		ctx.font = "italic 164px Georgia, serif";
		ctx.textBaseline = "middle";
		ctx.textAlign = "center";
		ctx.fillText("W", 112, 128);
		return c.toDataURL().split(",")[1];
	});
	await page.locator("#brand-logo").setInputFiles({
		name: "logo.png",
		mimeType: "image/png",
		buffer: Buffer.from(png, "base64"),
	});
	await page.locator("#brand-sample img").waitFor();
	await narrow();

	await page.setViewportSize({ width: 1280, height: 800 });
	const savedDraft = page.waitForResponse(
		(r) => r.url() === site + "/api/draft",
	);
	await page.locator('[data-action="save"]').click();
	assert.equal((await savedDraft).status(), 200);
	const d = await state();
	assert.equal(d.draft.appearance.position, "left");
	assert.match(d.draft.appearance.logo, /^data:image\/png/);
	await api(
		"draft",
		{
			revision: d.revision,
			draft: {
				...d.draft,
				appearance: {
					...d.draft.appearance,
					logo: "https://not-allowed.example/icon.png",
				},
			},
		},
		400,
	);
	const test = await api("test", { revision: d.revision });
	await page.reload();
	await page.locator("#preview .test-emblem").waitFor();
	await capture("branding-desktop", ".brand-controls", 1440, 960, 173);
	await capture("branding-phone", ".brand-controls", 390, 1060, 205);
	await page.setViewportSize({ width: 1280, height: 800 });
	assert.equal(test.test.snapshot.appearance.welcomeProvider, "local");
	const modelDraft = {
		...d.draft,
		appearance: {
			...d.draft.appearance,
			welcomeProvider: "openai",
			welcomeScope: "1".repeat(64),
		},
	};
	await api("draft", { revision: d.revision, draft: modelDraft }, 403);
	await page
		.locator('[data-appearance="welcomeProvider"]')
		.selectOption("openai");
	await page.locator("#approve-welcome").check();
	await page.locator('[data-field="greeting"]').fill("Changed copy");
	assert.equal(await page.locator("#approve-welcome").isChecked(), false);
	await page.locator('[data-field="greeting"]').fill(d.draft.greeting);
	await page.locator("#approve-welcome").check();
	const saving = page.waitForResponse((r) => r.url() === site + "/api/draft");
	await page.locator('[data-action="save"]').click();
	const res = await saving,
		enabled = await res.json();
	assert.equal(res.status(), 200, enabled.error);
	assert.equal(enabled.draft.appearance.welcomeProvider, "openai");
	assert.match(enabled.draft.appearance.welcomeScope, /^[a-f0-9]{64}$/);
	const active = await api("test", { revision: enabled.revision });
	const live = await api("publish", {
		activation: active.activation,
		testId: active.test.id,
	});
	const root = "/api/live/" + live.embedId;
	const cfg = await (
		await page.request.get(site + root, { headers: { origin: site } })
	).json();
	assert.equal(cfg.appearance.theme, "dark");
	assert(!("welcomeScope" in cfg.appearance));
	assert(!("welcomeProvider" in cfg.appearance));
	assert(!("businessProfile" in cfg));
	assert(!("instructions" in cfg));
	const resp = await page.request.post(site + root + "/welcome", {
		headers: { origin: site },
		data: { renderId: randomUUID(), versionId: randomUUID() },
	});
	assert.equal(resp.status(), 409);
	let calls = 0;
	page.on("request", (r) => {
		if (r.url().endsWith("/turn")) calls++;
	});
	await page.route(site + "/fixture", (r) =>
		r.fulfill({
			contentType: "text/html",
			body:
				'<html><body><script src="/embed.js" data-appearance="true" data-embed-id="' +
				live.embedId +
				'"></script></body></html>',
		}),
	);
	await page.goto(site + "/fixture");
	await page.getByText(/Try asking.*How can I join a class/).waitFor();
	await narrow();
	assert.equal(calls, 0);
	assert.equal(
		await page.locator("uno-assistant").getAttribute("data-side"),
		"left",
	);
	await page.locator(".quiet-copy").click();
	await page.getByRole("button", { name: "Agree and continue" }).waitFor();
	assert.equal(calls, 0);
	await page.keyboard.press("Escape");
	await page.locator(".quiet[data-follow]").waitFor();
	await page
		.getByText("Ready for another question?", { exact: true })
		.waitFor();
	await click("Dismiss");
	await click("Talk to Willow");
	await click("Agree and continue");
	await page.getByText("Interested in a pottery class?").waitFor();
	assert.equal(calls, 0);
	await page.goto(site + "/assistant/" + live.embedId);
	await page.locator(".head .identity").waitFor();
	assert.equal(await page.locator(".quiet").count(), 0);
	await narrow();
	const getWelcome = async (renderId = randomUUID()) => {
		const r = await page.request.post(site + root + "/welcome", {
			headers: { origin: site },
			data: { versionId: cfg.versionId, renderId },
		});
		assert.equal(r.status(), 200);
		return (await r.json()).followUp;
	};
	const mount = randomUUID();
	const generated = "Ready for another question?";
	assert.deepEqual(
		await Promise.all([
			getWelcome(mount),
			getWelcome(mount),
			getWelcome(mount),
		]),
		Array(3).fill(generated),
	);
	for (let i = 0; i < 18; i++) assert.equal(await getWelcome(), generated);
	assert.equal(await getWelcome(), "I’m here if you have another question.");
	assert.deepEqual(errors, []);
	console.log(
		"Passed reviewed setup, stale and consent guards, private profile, logo, appearance, quiet invitation, mobile and standalone checks.",
	);
} finally {
	await browser.close();
}
