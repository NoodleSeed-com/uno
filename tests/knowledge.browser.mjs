// The browser uses a disposable local installation. Remote websites and hosted
// providers are intercepted. File extraction and the local Test use real services.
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
		"Use a blank loopback install with PUBLIC_ORIGIN, UNO_SETUP_TOKEN and UNO_DISPOSABLE_TEST=yes.",
	);
}
const browser = await chromium.launch();
try {
	const page = await browser.newPage({
		viewport: { width: 1440, height: 950 },
		reducedMotion: "reduce",
	});
	page.setDefaultTimeout(11000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const state = async () => {
		const response = await page.request.get(site + "/api/state", {
			maxRedirects: 0,
		});
		assert.equal(response.status(), 200);
		return response.json();
	};
	const click = (name) =>
		page.getByRole("button", { name, exact: true }).first().click();
	const tab = (name) => page.getByRole("tab", { name, exact: true }).click();
	const editor = page.locator("#library-editor");
	const input = (selector, value) => page.locator(selector).fill(value);
	const checkSize = async (width, height) => {
		await page.setViewportSize({ width, height });
		await page.evaluate(() => document.fonts.ready);
		assert.equal(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth <=
					document.documentElement.clientWidth,
			),
			true,
			"Viewport overflow at " + width,
		);
	};
	const details = async (title, body) => {
		await editor.waitFor();
		await input("#source-title", title);
		await input("#source-text", body);
	};
	const dialogClick = (name) =>
		page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
	const getReady = async () => {
		await page.locator(".source-record").first().waitFor();
	};
	assert.equal(
		(await state()).setup,
		true,
		"Use a fresh database for the knowledge UI test.",
	);
	await page.route("**/*", (route) =>
		new URL(route.request().url()).origin === site
			? route.continue()
			: route.abort(),
	);
	await page.goto(site);
	await input('[name="setupToken"]', token);
	await input("#password", randomUUID());
	await click("Create workspace");
	await page
		.getByRole("heading", { name: "Let’s finish your setup" })
		.waitFor();
	// The guided and manual flows have a dedicated suite. Start here with a blank assistant.
	const initial = await state();
	const onboard = await page.request.post(site + "/api/onboarding", {
		headers: { origin: site, "x-uno-csrf": initial.csrf },
		data: {
			scope: initial.assistantId,
			name: "Fictional studio",
			website: "",
			goal: "Explain workshops",
			task: "knowledge",
			draft: {
				...initial.draft,
				name: "Studio guide",
				instructions: "Use approved answers.",
			},
		},
	});
	assert.equal(onboard.status(), 200);
	await page.goto(site + "/?page=knowledge");
	await page.getByRole("tab", { name: "Website" }).waitFor();
	await checkSize(320, 680);
	await page.getByRole("tab", { name: "Website" }).focus();
	await page.keyboard.press("ArrowRight");
	assert.equal(
		await page
			.getByRole("tab", { name: "Documents" })
			.getAttribute("aria-selected"),
		"true",
	);
	await tab("FAQs");
	await click("Add question");
	await details("What should I bring?", "Bring an apron.");
	await dialogClick("Add to draft");
	await getReady();
	assert.equal((await state()).draft.faqs.length, 0);
	await click("Review and edit");
	await input("#source-text", "Bring an apron and comfortable shoes.");
	await dialogClick("Update draft");
	await input("#library-search", "missing");
	await page.getByRole("heading", { name: "No matches" }).waitFor();
	await click("Clear filters");
	await page.locator("#library-status").selectOption("New");
	await getReady();
	await click("Save draft");
	await page.getByText("Draft saved.", { exact: true }).waitFor();
	assert.equal(
		(await state()).draft.faqs[0].answer,
		"Bring an apron and comfortable shoes.",
	);
	await tab("Documents");
	const file = page.locator("#source-file");
	await file.setInputFiles({
		name: "Workshop.md",
		mimeType: "text/markdown",
		buffer: Buffer.from("Our studio opens at nine. <b>Reviewed</b>"),
	});
	await editor.waitFor();
	assert.match(
		await page.locator("#source-text").inputValue(),
		/<b>Reviewed<\/b>/,
	);
	await dialogClick("Add to draft");
	await getReady();
	assert.equal(await page.locator(".source-record b").count(), 0);
	await click("Add source");
	await details("Materials", "Our studio provides clay and tools.");
	await dialogClick("Add to draft");
	await page.getByRole("button", { name: "Remove Materials" }).click();
	await dialogClick("Cancel");
	assert.equal(await page.locator(".source-record").count(), 2);
	await page.getByRole("button", { name: "Remove Materials" }).click();
	await dialogClick("Remove");
	assert.equal(await page.locator(".source-record").count(), 1);
	const pdfPage = await browser.newPage();
	await pdfPage.setContent("<p>Studio pottery handbook</p>");
	const pdf = await pdfPage.pdf();
	await pdfPage.close();
	await file.setInputFiles({
		name: "Handbook.pdf",
		mimeType: "application/pdf",
		buffer: pdf,
	});
	await editor.waitFor();
	assert.match(
		await page.locator("#source-text").inputValue(),
		/Studio pottery handbook/i,
	);
	await dialogClick("Add to draft");
	await file.setInputFiles({
		name: "Bad.pdf",
		mimeType: "application/pdf",
		buffer: Buffer.from("This is not a PDF."),
	});
	await page.locator("#review #form-error:not(:empty)").waitFor();
	await dialogClick("Close");
	assert.equal(await page.locator(".source-record").count(), 2);
	await checkSize(390, 710);
	await tab("Website");
	const url = "https://studio.example/visit";
	const demo = {
		title: "Visit the studio",
		url,
		text: "The studio is on Cedar Avenue.",
		description: "Directions",
	};
	let imports = 0;
	await page.route("**/api/import-site", (route) => {
		assert.equal(route.request().postDataJSON().scope, initial.assistantId);
		imports++;
		return route.fulfill({
			json: {
				...demo,
				text: imports === 1 ? demo.text : "The studio entrance is on Oak Lane.",
			},
		});
	});
	await click("Import website");
	await input("#url", url);
	await dialogClick("Import page");
	await editor.waitFor();
	await dialogClick("Add to draft");
	await click("Refresh page");
	await editor.waitFor();
	assert.match(await page.locator("#source-text").inputValue(), /Oak Lane/);
	await dialogClick("Cancel");
	await page.getByText(demo.text, { exact: true }).waitFor();
	await click("Refresh page");
	await editor.waitFor();
	await dialogClick("Update draft");
	const id = randomUUID();
	let polls = 0;
	const pages = [
		{
			title: "Hours",
			url: "https://studio.example/hours",
			text: "Saturday classes begin at noon.",
		},
		{
			title: "Access",
			url: "https://studio.example/access",
			text: "An accessible entrance is on Cedar Avenue.",
		},
	];
	await page.route("**/api/crawl", (route) => {
		const p = route.request().postDataJSON();
		assert.equal(p.scope, initial.assistantId);
		assert.equal(p.limit, 4);
		return route.fulfill({ json: { id, state: "queued" } });
	});
	await page.route("**/api/crawl/status", (route) =>
		route.fulfill({
			json:
				++polls === 1
					? { id, state: "running", pages: [], issues: [] }
					: {
							id,
							state: "ready",
							pages,
							issues: [
								{
									url: "https://studio.example/missing",
									message: "Page unavailable",
								},
							],
						},
		}),
	);
	await click("Import website");
	await input("#url", "studio.example");
	await input("#crawl-limit", "4");
	await dialogClick("Discover pages");
	await page.getByRole("heading", { name: "Review website pages" }).waitFor();
	await page.locator(".crawl-issues summary").click();
	await page.getByText("Page unavailable", { exact: false }).first().waitFor();
	await page
		.locator(".crawl-page")
		.first()
		.getByRole("button", { name: "Review" })
		.click();
	await editor.waitFor();
	await input(
		"#source-text",
		"Saturday classes begin at noon. The studio closes at six.",
	);
	await dialogClick("Keep changes");
	await click("Add selected pages");
	await dialogClick("Add to draft");
	await checkSize(320, 670);
	await checkSize(1300, 900);
	await click("Save draft");
	await page.getByText("Draft saved.", { exact: true }).waitFor();
	const saved = (await state()).draft;
	assert.equal(saved.sources.length, 4);
	assert.equal(
		saved.sources.some((item) => item.url === pages[1].url),
		false,
	);
	assert.equal(
		saved.sources.find((item) => item.url === url).text,
		"The studio entrance is on Oak Lane.",
	);
	assert.match(
		saved.sources.find((item) => item.url === pages[0].url).text,
		/closes at six/,
	);
	assert.equal(
		saved.sources.find((item) => item.kind === "pdf").title,
		"Handbook.pdf",
	);
	await page.locator(".actions [data-action=test]").click();
	await page.locator("#prompt:enabled").waitFor();

	const visitTest = () =>
		page.locator('.editor-nav [data-page="test"]').click();
	const visitKnowledge = () =>
		page.locator('.editor-nav [data-page="knowledge"]').click();
	let previewRequests = 0;
	page.on("request", (request) => {
		if (request.url() === site + "/api/preview") previewRequests++;
	});
	await visitTest();
	const checks = page.locator(".test-checks");
	await checks
		.getByText("Approved answer · Bring an apron and comfortable shoes.", {
			exact: true,
		})
		.waitFor();
	await checks
		.getByText("Visit the studio · The studio entrance is on Oak Lane.", {
			exact: true,
		})
		.waitFor();
	assert.equal(
		await checks
			.locator("[data-action=scenario]")
			.first()
			.getAttribute("data-test-id"),
		(await state()).test.id,
	);
	await checkSize(320, 650);
	await checks
		.getByRole("button", { name: "Do you validate parking for visitors?" })
		.click();
	assert.equal(
		await page.locator("#prompt").inputValue(),
		"Do you validate parking for visitors?",
	);
	assert.equal(
		await page
			.locator("#prompt")
			.evaluate((el) => el === document.activeElement),
		true,
	);
	await checks
		.getByRole("button", { name: "Where is the studio entrance?" })
		.click();
	assert.equal(
		await page.locator("#prompt").inputValue(),
		"Where is the studio entrance?",
	);
	await checks.getByRole("button", { name: "What should I bring?" }).click();
	assert.equal(
		await page.locator("#prompt").inputValue(),
		"What should I bring?",
	);
	assert.equal(previewRequests, 0);
	await checkSize(1300, 900);
	await visitKnowledge();

	await click("Send question");
	await page
		.locator(".turn.assistant")
		.getByText("Bring an apron and comfortable shoes.", { exact: true })
		.waitFor();
	// Group two saved sources locally. Reviewing and cancelling must leave the draft untouched.
	await click("Prepare knowledge");
	const prepare = page.locator("#library-prepare");
	await prepare.locator("[name=source]").first().check();
	await prepare.locator("[name=source]").nth(1).check();
	await dialogClick("Prepare note");
	await page.getByRole("heading", { name: "Review prepared note" }).waitFor();
	assert.match(await page.locator("#source-text").inputValue(), /studio/i);
	await dialogClick("Cancel");
	assert.equal((await state()).draft.sources.length, 4);
	await click("Prepare knowledge");
	await prepare.locator("[name=source]").first().check();
	await prepare.locator("[name=source]").nth(1).check();
	await checkSize(320, 650);
	await dialogClick("Prepare note");
	await page.getByRole("heading", { name: "Review prepared note" }).waitFor();
	await input("#source-title", "Workshop summary");
	await dialogClick("Add to draft");
	await page.getByRole("heading", { name: "Workshop summary" }).waitFor();
	await visitTest();
	assert.equal(await checks.count(), 0);
	await visitKnowledge();
	assert.equal((await state()).draft.sources.length, 4);
	assert.equal(
		await page
			.getByRole("button", { name: "Prepare knowledge", exact: true })
			.isDisabled(),
		true,
	);
	await checkSize(1300, 900);
	await click("Save draft");
	await page.getByText("Draft saved.", { exact: true }).waitFor();
	assert.equal((await state()).draft.sources.at(-1).kind, "note");
	await page.locator(".actions [data-action=test]").click();
	await page.locator("#prompt:enabled").waitFor();
	await input("#prompt", "What should I bring?");
	await click("Send question");
	await page.locator(".turn.assistant").first().waitFor();
	// A source can contain markup. Citations must remain text, with only safe HTTPS links.
	let prior;
	await page.route("**/api/preview", (route) => {
		prior = route.request().postDataJSON().history;
		return route.fulfill({
			json: {
				text: "Classes begin at noon.",
				sources: ["Hours"],
				citations: [
					{
						title: "Hours",
						url: pages[0].url,
						quote: "Saturday classes begin at noon.",
					},
					{ title: "Plain title", url: "javascript:void(0)" },
				],
			},
		});
	});
	await input("#prompt", "When do classes start?");
	await click("Send question");
	await page
		.locator(".reference-list")
		.getByRole("link", { name: "Hours" })
		.waitFor();
	assert.deepEqual(prior, ["What should I bring?"]);
	assert.equal(await page.locator(".reference-list a").count(), 1);
	await page.locator(".cited-quote summary").click();
	await page
		.getByText("Saturday classes begin at noon.", { exact: true })
		.first()
		.waitFor();

	// Simulate only the provider controls and indexing states. Never upload files
	// or call a paid service in this test.
	let fixture = await state();
	fixture.knowledgeProviders.openai = true;
	let approved = false,
		removal = false;
	await page.route("**/api/state", (route) => {
		if (fixture.knowledgeIndex?.state === "queued") {
			fixture = {
				...fixture,
				knowledgeIndex: { state: "ready", indexed: 5, total: 5 },
				test: {
					id: randomUUID(),
					revision: fixture.revision,
					snapshot: fixture.draft,
				},
			};
		}
		return route.fulfill({ json: fixture });
	});
	await page.route("**/api/draft", (route) => {
		const body = route.request().postDataJSON();
		assert.equal(body.scope, initial.assistantId);
		fixture = {
			...fixture,
			draft: body.draft,
			revision: fixture.revision + 1,
			test: null,
		};
		return route.fulfill({ json: fixture });
	});
	await page.route("**/api/test", (route) => {
		const body = route.request().postDataJSON();
		approved = body.uploadApproved === true;
		fixture = {
			...fixture,
			remoteIndexes: 1,
			knowledgeIndex: { state: "queued", indexed: 0, total: 5 },
		};
		return route.fulfill({ json: fixture });
	});
	await page.route("**/api/knowledge/remove", (route) => {
		assert.equal(route.request().postDataJSON().scope, initial.assistantId);
		removal = true;
		fixture = {
			...fixture,
			knowledgeIndex: { state: "removed", indexed: 0, total: 5 },
			remoteIndexes: 0,
			test: null,
		};
		return route.fulfill({ json: fixture });
	});
	await page.reload();
	await click("Prepare knowledge");
	await prepare.locator("[name=source]").first().check();
	await page.locator("#prepare-mode").selectOption("openai");
	assert.equal(await prepare.locator("button[type=submit]").isDisabled(), true);
	await prepare.locator("[name=approval]").check();
	assert.equal(
		await prepare.locator("button[type=submit]").isDisabled(),
		false,
	);
	await prepare.locator("[name=source]").nth(1).check();
	assert.equal(await prepare.locator("button[type=submit]").isDisabled(), true);
	await dialogClick("Cancel");
	await page.locator("#provider").selectOption("openai");
	await page.locator(".actions [data-action=test]").click();
	await dialogClick("Cancel");
	assert.equal(approved, false);
	await page.locator(".actions [data-action=test]").click();
	await dialogClick("Upload and test");
	await page.getByText("Index ready", { exact: true }).waitFor();
	assert.equal(approved, true);
	await page.locator("#provider").selectOption("local");
	await click("Save draft");
	await page.getByText("Draft saved.", { exact: true }).waitFor();
	await click("Remove hosted index");
	await page
		.getByText("Previous File Search versions", { exact: false })
		.waitFor();
	await dialogClick("Request removal");
	await page.getByText("Index removed", { exact: true }).waitFor();
	assert.equal(removal, true);
	assert.deepEqual(errors, []);
	console.log(
		"Knowledge browser checks passed for FAQs, text and PDF extraction, website review and refresh, selective crawl import, version-bound private test prompts, local knowledge preparation, private Test citations, and simulated provider consent and removal.",
	);
} finally {
	await browser.close();
}
