// Consumes the one-time owner setup of a fresh loopback instance, separate from smoke.mjs.
// With PUBLIC_ORIGIN and UNO_SETUP_TOKEN exported, run from the repository root:
// UNO_DISPOSABLE_TEST=yes node tests/setup.browser.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";

const {
	PUBLIC_ORIGIN: site,
	UNO_SETUP_TOKEN: token,
	UNO_DISPOSABLE_TEST,
} = process.env;
if (
	UNO_DISPOSABLE_TEST !== "yes" ||
	!site ||
	!token ||
	!URL.canParse(site) ||
	new URL(site).origin !== site ||
	!["localhost", "127.0.0.1"].includes(new URL(site).hostname)
) {
	throw Error(
		"Use a blank loopback install. Set PUBLIC_ORIGIN, UNO_SETUP_TOKEN and UNO_DISPOSABLE_TEST=yes.",
	);
}

const browser = await chromium.launch();
try {
	const desktop = { width: 1440, height: 950 };
	const phone = { width: 390, height: 844 };
	const page = await browser.newPage({
		viewport: desktop,
		reducedMotion: "reduce",
	});
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.setDefaultTimeout(10000);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const click = (name) => button(name).click();
	const field = (name) => page.locator('[name="' + name + '"]');
	const fill = (name, value) => field(name).fill(value);
	const heading = (name) =>
		page.getByRole("heading", { name, exact: true }).waitFor();
	const state = async () => {
		const response = await page.request.get(site + "/api/state", {
			maxRedirects: 0,
		});
		assert.equal(response.status(), 200);
		return response.json();
	};
	const fits = async (viewport) => {
		await page.setViewportSize(viewport);
		await page.evaluate(() => document.fonts.ready);
		const size = await page.evaluate(() => ({
			content: document.body.scrollWidth,
			screen: document.documentElement.clientWidth,
		}));
		assert(
			size.content <= size.screen,
			"Horizontal overflow at " + viewport.width + "px",
		);
	};

	assert.equal(
		(await state()).setup,
		true,
		"Use an empty database for the browser test.",
	);
	// Keep the browser on the local app. Website retrieval is performed by the server.
	await page.route("**/*", (route) =>
		new URL(route.request().url()).origin === site
			? route.continue()
			: route.abort(),
	);
	await page.goto(site);
	await fill("setupToken", token);
	const password = randomUUID();
	await fill("password", password);
	await click("Create workspace");
	await heading("Let’s finish your setup");
	await fits(desktop);
	const widths = await page
		.locator(".setup-choice")
		.evaluateAll((nodes) => nodes.map((node) => node.clientWidth));
	assert.equal(widths.length, 2);
	assert(
		widths.every((width) => width > 300),
		"Setup choice cards must not inherit the editor grid.",
	);
	await fits(phone);
	await click("Get started");
	await fill("business", "Willow Studio");
	await fill("website", "http://invalid.test");
	await click("Continue");
	assert(await field("website").evaluate((input) => !input.validity.valid));
	await fill("website", "willow.example");
	await field("business").press("Enter");
	await page.getByText("Guide a next step", { exact: true }).click();
	await fill(
		"goal",
		"Help visitors choose a pottery class and find studio hours.",
	);
	await fits(phone);
	await click("Continue");
	await fill("name", "Willow");
	await fill("greeting", "Welcome! What would you like to make today?");
	await page.getByRole("radio", { name: "Emerald" }).check();
	await fill("instructions", "Help beginners choose a class.");
	await fill(
		"suggestions",
		"Which class is best for beginners?\nWhat should I bring?\nWhen do you open?",
	);
	await click("Continue");
	await fill("question", "What should I bring?");
	await click("Review brief");
	assert(await field("answer").evaluate((input) => !input.validity.valid));
	await fill("answer", "Bring an apron and closed-toe shoes.");
	await click("Review brief");
	await heading("Your assistant brief");
	assert.equal((await state()).setupProgress.stage, "review");
	await page.reload();
	await heading("Your assistant brief");
	await fits(phone);
	await click("Create assistant");
	await heading("Willow Studio");
	const first = await state();
	assert.equal(first.setupProgress, null);
	assert.equal(first.onboarding, false);
	assert.equal(first.workspace.task, "action");
	assert.equal(first.draft.name, "Willow");
	assert.equal(
		first.draft.faqs[0].answer,
		"Bring an apron and closed-toe shoes.",
	);
	assert.equal(first.draft.suggestions.length, 3);
	assert.equal(first.draft.idleColor.toLowerCase(), "#00875d");
	assert.equal(first.draft.retainConversations, false);
	assert(first.draft.origins.includes("https://willow.example"));
	assert.equal(first.live, null);

	await fits(desktop);
	await click("New assistant");
	await click("Set up manually");
	await fill("name", "Visiting Artist");
	await fill("instructions", "Use only the supplied studio information.");
	await click("Save & exit");
	await button("Resume assistant setup").waitFor();
	await page.reload();
	await click("Resume assistant setup");
	assert.equal(await field("name").inputValue(), "Visiting Artist");
	await fits({ width: 320, height: 568 });
	// Only this response is synthetic. Imported text must remain inert, editable and unapproved.
	const importPath = site + "/api/import-site";
	await page.route(
		importPath,
		(route) =>
			route.fulfill({
				json: {
					url: "https://willow.example/",
					title: "Visiting artists",
					text: "</textarea><h1>Untrusted markup</h1>",
					description: "A sample public page.",
				},
			}),
		{ times: 1 },
	);
	await click("Import page");
	await field("approved").waitFor();
	assert.equal(
		await page.getByRole("heading", { name: "Untrusted markup" }).count(),
		0,
	);
	await click("Review brief");
	assert(await field("approved").evaluate((input) => !input.validity.valid));
	await field("approved").check();
	await fill("text", "Visiting artists teach on Saturdays.");
	assert.equal(await field("approved").isChecked(), false);
	await field("approved").check();
	await click("Review brief");
	await click("Create assistant");
	await heading("Willow Studio");
	const second = await state();
	assert.equal(second.draft.name, "Visiting Artist");
	assert.equal(
		second.draft.sources[0].text,
		"Visiting artists teach on Saturdays.",
	);
	assert.equal(second.workspaceId, first.workspaceId);
	assert.notEqual(second.assistantId, first.assistantId);
	assert.equal(second.live, null);

	await fits(desktop);
	await page.getByRole("button", { name: /Switch workspace,/ }).click();
	await click("New workspace");
	await click("Set up manually");
	await fill("business", "Clay Studio");
	await fill("name", "Clay");
	await fill("website", "https://127.0.0.1/");
	const blocked = page.waitForResponse((r) => r.url() === importPath);
	await click("Import page");
	assert.equal((await blocked).status(), 400);
	await page.locator(".setup-alert:not(:empty)").waitFor();
	await fill("website", "");
	await click("Review brief");
	await click("Create workspace");
	await heading("Clay Studio");
	const third = await state();
	assert.equal(third.workspace.name, "Clay Studio");
	assert.equal(third.workspaces.length, 2);
	assert.equal(
		third.workspaces.find((w) => w.id === first.workspaceId).assistants.length,
		2,
	);
	assert.equal(third.setupProgress, null);
	assert.equal(third.draft.sources.length, 0);
	assert.equal(third.live, null);
	assert.deepEqual(errors, []);
	console.log(
		"Setup browser checks passed for guided onboarding, manual setup, resume, source review and workspace isolation.",
	);
} finally {
	await browser.close();
}
