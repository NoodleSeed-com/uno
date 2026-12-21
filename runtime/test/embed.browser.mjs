import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { chromium } from "playwright";

const script = await readFile(
	new URL("../public/embed.js", import.meta.url),
	"utf8",
);
const site = "https://site.example";
const edge = "https://uno.example";
const headers = {
	"access-control-allow-origin": site,
	"access-control-allow-methods": "POST,GET,OPTIONS",
	"access-control-allow-headers": "content-type",
};

test("embed, consent, send, withdrawal and keyboard at desktop and narrow widths", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		for (const [width, height] of [
			[1280, 800],
			[375, 730],
			[320, 470],
		]) {
			const page = await browser.newPage({
				viewport: { width, height },
				reducedMotion: "reduce",
			});
			page.setDefaultTimeout(5000);
			const errors = [],
				events = [];
			page.on("pageerror", (e) => errors.push(e.message));
			const snippet =
				'<script src="' + edge + '/embed.js" data-embed-id="test"></script>';
			await page.route("**/*", async (route) => {
				const request = route.request();
				const url = new URL(request.url());
				if (url.origin === site)
					return route.fulfill({
						contentType: "text/html",
						body: snippet + snippet,
					});
				if (url.origin !== edge) throw new Error("Unexpected network request");
				if (url.pathname === "/embed.js")
					return route.fulfill({
						contentType: "text/javascript; charset=utf-8",
						body: script,
					});
				if (request.method() === "OPTIONS")
					return route.fulfill({ status: 204, headers });
				assert.equal(request.headers().origin, site);
				const body = request.postDataJSON();
				events.push(body);
				if (url.pathname === "/api/live/test")
					return route.fulfill({
						headers,
						json: {
							name: "Pine Studio",
							notice:
								"We use your question to answer it. You can withdraw at any time.",
							versionId: "version-one",
						},
					});
				if (url.pathname.endsWith("/withdraw"))
					return route.fulfill({ headers, json: { ok: true } });
				if (url.pathname.endsWith("/turn"))
					return route.fulfill({
						headers,
						json: {
							text: "Monday, 10 to 4.<img src=x onerror=void(0)>",
							sources: ["Studio hours"],
						},
					});
				return route.abort();
			});
			await page.goto(site);
			assert.equal(await page.locator("uno-assistant").count(), 1);
			assert.equal(events.length, 0);
			const button = (name) => page.getByRole("button", { name, exact: true });
			await button("Ask a question").click();
			await page.getByText("We use your question", { exact: false }).waitFor();
			if (process.env.UNO_SCREENSHOTS)
				await page.screenshot({
					path: process.env.UNO_SCREENSHOTS + "/notice" + width + ".png",
				});
			await button("Agree and continue").click();
			const input = page.getByRole("textbox", { name: "Your question" });
			await input.fill("When are you open?");
			await input.press("Enter");
			await page.getByText("Source · Studio hours").waitFor();
			assert.equal(await page.locator("uno-assistant img").count(), 0);
			assert.equal(events[1].consent, true);
			assert.equal(events[1].versionId, "version-one");
			assert.notEqual(events[1].requestId, events[1].sessionId);
			const bounds = await page.getByRole("dialog").boundingBox();
			assert.ok(
				bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1,
			);
			await input.press("Escape");
			assert.ok(
				await button("Ask a question").evaluate((el) => el.matches(":focus")),
			);
			await button("Ask a question").click();
			await button("Withdraw consent").click();
			await page.getByText("Consent withdrawn.", { exact: false }).waitFor();
			assert.equal(events[2].sessionId, events[1].sessionId);
			assert.equal(await page.getByText("Source · Studio hours").count(), 0);
			assert.deepEqual(errors, []);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});

test("late replies and failed withdrawal cannot restore the conversation", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({
			viewport: { width: 360, height: 540 },
		});
		page.setDefaultTimeout(5000);
		const received = Promise.withResolvers(),
			release = Promise.withResolvers();
		let attempts = 0;
		await page.route("**/*", async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			if (url.origin === site)
				return route.fulfill({
					contentType: "text/html",
					body:
						'<script src="' +
						edge +
						'/embed.js" data-embed-id="second"></script>',
				});
			if (url.origin !== edge) throw new Error("Unexpected request");
			if (url.pathname === "/embed.js")
				return route.fulfill({
					contentType: "text/javascript; charset=utf-8",
					body: script,
				});
			if (req.method() === "OPTIONS")
				return route.fulfill({ status: 204, headers });
			if (url.pathname === "/api/live/second")
				return route.fulfill({
					headers,
					json: { versionId: "a", notice: "May we answer?", name: "Pine" },
				});
			if (url.pathname.endsWith("/turn")) {
				received.resolve();
				await release.promise;
				return route
					.fulfill({ headers, json: { text: "Aborted response", sources: [] } })
					.catch(() => {});
			}
			if (url.pathname.endsWith("/withdraw")) {
				attempts++;
				return route.fulfill({
					status: attempts === 1 ? 503 : 200,
					headers,
					json: { ok: attempts === 2 },
				});
			}
			return route.abort();
		});
		await page.goto(site);
		const click = (name) =>
			page.getByRole("button", { name, exact: true }).click();
		await click("Ask a question");
		await click("Agree and continue");
		const input = page.getByRole("textbox");
		await input.fill("Do you have a vacancy?");
		await click("Send");
		await received.promise;
		await click("Withdraw consent");
		release.resolve();
		await page.getByRole("button", { name: "Retry withdrawal" }).waitFor();
		assert.ok(await input.isDisabled());
		await click("Retry withdrawal");
		await page.getByText("Consent withdrawn.", { exact: false }).waitFor();
		assert.equal(attempts, 2);
		assert.equal(await page.getByText("Aborted response").count(), 0);
	} finally {
		await browser.close();
	}
});

async function configuredPage(
	browser,
	settings,
	size = { width: 390, height: 740 },
) {
	const page = await browser.newPage({
		viewport: size,
		reducedMotion: "reduce",
	});
	page.setDefaultTimeout(4500);
	const requests = [];
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route("**/*", async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		if (url.origin === site)
			return route.fulfill({
				contentType: "text/html",
				body:
					'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><script src="' +
					edge +
					'/embed.js" data-embed-id="custom" data-idle-color="#152240"></script>',
			});
		if (url.origin !== edge) throw new Error("Unexpected request");
		if (url.pathname === "/embed.js")
			return route.fulfill({
				contentType: "text/javascript; charset=utf-8",
				body: script,
			});
		if (req.method() === "OPTIONS")
			return route.fulfill({ status: 204, headers });
		requests.push({ path: url.pathname, body: req.postDataJSON() });
		if (url.pathname.endsWith("/custom"))
			return route.fulfill({
				headers,
				json: {
					versionId: "uno-a",
					notice:
						"This site saves your conversation for 30 days. Withdraw consent to delete the saved messages.",
					name: "Pine Studio",
					...settings,
				},
			});
		if (url.pathname.endsWith("/turn"))
			return route.fulfill({ status: 503, headers, json: {} });
		return route.abort();
	});
	await page.goto(site);
	const button = (name) => page.getByRole("button", { name, exact: true });
	return { page, requests, errors, button };
}

test("live branding and suggested drafts respect consent, keyboard, retry and a lazy first open", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const greeting = "Hi, welcome to Pine Studio! How can I help?";
		const question = "When can I visit the studio?";
		const { page, requests, errors, button } = await configuredPage(browser, {
			greeting,
			idleColor: "#ffedb5",
			suggestions: [
				question,
				"Do I need to book?",
				"Can I bring my own tools?",
			],
		});
		const launcher = button("Ask a question");
		const color = () =>
			launcher.evaluate((el) => {
				const style = getComputedStyle(el);
				return [style.backgroundColor, style.color];
			});
		assert.deepEqual(await color(), ["rgb(21, 34, 64)", "rgb(255, 255, 255)"]);
		assert.equal(requests.length, 0);
		await launcher.press("Enter");
		await page
			.getByText("This site saves your conversation", { exact: false })
			.waitFor();
		assert.equal(await page.getByRole("textbox").count(), 0);
		assert.equal(await button(question).count(), 0);
		await button("Close").press("Escape");
		assert.deepEqual(await color(), ["rgb(255, 237, 181)", "rgb(0, 0, 0)"]);
		await launcher.press("Space");
		await button("Agree and continue").press("Enter");
		await page.getByText(greeting).waitFor();
		const input = page.getByRole("textbox");
		const focused = (locator) => locator.evaluate((el) => el.matches(":focus"));
		assert.ok(await focused(page.getByRole("log")));
		await page.keyboard.press("Tab");
		assert.ok(await focused(button(question)));
		if (process.env.UNO_SCREENSHOTS)
			await page.screenshot({
				path: process.env.UNO_SCREENSHOTS + "/suggestions.png",
			});
		await page.keyboard.press("Enter");
		assert.ok(await focused(input));
		assert.equal(await input.inputValue(), question);
		assert.equal(requests.length, 1);
		await input.press("Shift+Enter");
		await page.keyboard.type("On Friday?");
		assert.equal(await input.inputValue(), question + "\nOn Friday?");
		await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
		assert.equal(requests.length, 1);
		await input.press("Escape");
		await launcher.press("Enter");
		assert.equal(await input.inputValue(), question + "\nOn Friday?");
		await input.press("Enter");
		await page.getByText("No reply confirmed.", { exact: false }).waitFor();
		assert.equal(requests.length, 2);
		assert.equal(requests[1].body.message, question + "\nOn Friday?");
		assert.equal(requests[1].body.consent, true);
		assert.equal(await input.inputValue(), requests[1].body.message);
		assert.deepEqual(errors, []);
	} finally {
		await browser.close();
	}
});

test("long notices, literal multilingual prompts and oversized settings reflow on phones, tablets and short screens", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		for (const [width, height] of [
			[320, 510],
			[390, 720],
			[430, 810],
			[768, 860],
			[650, 300],
		]) {
			const long = "x".repeat(120);
			const first = "هل يمكنني الحجز؟";
			const hostile = "<img src=x onerror=alert(1)>";
			const { page, requests, errors, button } = await configuredPage(
				browser,
				{
					name: "Pine Studio " + "a".repeat(68),
					notice:
						"Here is our policy. ".repeat(46) + "We save messages for 30 days.",
					greeting: "A".repeat(300),
					idleColor: "red;display:none",
					suggestions: [
						first,
						long,
						hostile,
						"Can I use a gift card?",
						"Can I reserve a seat?",
						"Extra question",
					],
				},
				{ width, height },
			);
			await button("Ask a question").click();
			await page
				.getByText("We save messages for 30 days.", { exact: false })
				.waitFor();
			const dialog = page.getByRole("dialog");
			const fit = async (locator) => {
				const dims = await locator.evaluate((el) => {
					const r = el.getBoundingClientRect();
					return [
						r.left,
						r.top,
						r.right,
						r.bottom,
						el.clientWidth,
						el.scrollWidth,
					];
				});
				assert.ok(
					dims[0] >= 0 &&
						dims[1] >= 0 &&
						dims[2] <= width + 1 &&
						dims[3] <= height + 1 &&
						dims[4] + 1 >= dims[5],
					width + "px " + JSON.stringify(dims),
				);
			};
			await fit(dialog);
			await fit(button("Close"));
			await button("Agree and continue").click();
			assert.equal(
				await page
					.getByRole("group", { name: "Suggested questions" })
					.getByRole("button")
					.count(),
				5,
			);
			assert.equal(await button("Extra question").count(), 0);
			assert.equal(await page.locator("uno-assistant img").count(), 0);
			await fit(dialog);
			await fit(page.getByRole("log"));
			await fit(page.getByRole("textbox"));
			await fit(button("Close"));
			await fit(button("Withdraw consent"));
			// A control can be inside the viewport but clipped by the dialog.
			const overflow = await dialog.evaluate(
				(el) => el.scrollHeight - el.clientHeight,
			);
			assert.ok(
				overflow <= 1,
				width + "px: the dialog overflows vertically by " + overflow + "px",
			);
			await button(hostile).click();
			assert.equal(await page.getByRole("textbox").inputValue(), hostile);
			await page.getByRole("textbox").fill("");
			await button(long).click();
			assert.equal(await page.getByRole("textbox").inputValue(), long);
			await page.getByRole("textbox").fill("");
			await button(first).click();
			assert.equal(await page.getByRole("textbox").inputValue(), first);
			assert.equal(requests.length, 1);
			await button("Withdraw consent").click();
			await page.getByText("Consent withdrawn.", { exact: false }).waitFor();
			assert.ok(requests.every((req) => !req.body));
			await button("Close").click();
			assert.equal(
				await button("Ask a question").evaluate(
					(el) => getComputedStyle(el).backgroundColor,
				),
				"rgb(21, 34, 64)",
			);
			assert.deepEqual(errors, []);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});

const publishedId = "fedcba98-7654-4321-89ab-cdef01234567";
async function visitPage(browser, width, height, failure = "", settings = {}) {
	const page = await browser.newPage({
		viewport: { width, height },
		reducedMotion: "reduce",
	});
	page.setDefaultTimeout(4000);
	const events = [],
		errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const assets = new Map([
		["/assistant.js", "text/javascript"],
		["/assistant.css", "text/css"],
		["/assets/GeistSans.woff2", "font/woff2"],
		["/assets/Grain.png", "image/png"],
	]);
	const path =
		"/assistant/" + (failure === "incomplete" ? "invalid" : publishedId);
	await page.route("**/*", async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		assert.equal(url.origin, edge);
		const name = url.pathname;
		const asset = (file) =>
			readFile(new URL("../../app/public" + file, import.meta.url));
		if (name === path)
			return route.fulfill({
				contentType: "text/html",
				headers: {
					"content-security-policy":
						"default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
				},
				body: await asset("/assistant.html"),
			});
		if (assets.has(name))
			return route.fulfill({
				contentType: assets.get(name),
				body: await asset(name),
			});
		if (name === "/embed.js") {
			if (failure === "script") return route.abort("failed");
			return route.fulfill({ contentType: "text/javascript", body: script });
		}
		const live = "/api/live/" + publishedId;
		events.push({ path: name, body: req.postDataJSON() });
		if (name === live) {
			if (failure === "config" && events.length === 1)
				return route.fulfill({ status: 403, json: {} });
			return route.fulfill({
				json: {
					name: "Pine Studio",
					versionId: "publication-a",
					...settings,
					idleColor: "#ed285d",
					notice:
						"Your messages help us answer your questions. This site saves your conversation for 30 days. Withdraw consent to delete the saved messages.",
					greeting: "Welcome to Pine Studio. How can we help you today?",
					suggestions: [
						"When can I visit?",
						"Do I need to book?",
						"Can I bring my own supplies?",
					],
				},
			});
		}
		if (name === live + "/turn")
			return route.fulfill({
				json: { text: "The studio opens at 10 am.", sources: ["Studio hours"] },
			});
		if (name === live + "/withdraw")
			return route.fulfill({ json: { ok: true } });
		throw new Error("Unexpected visitor request");
	});
	await page.goto(edge + path);
	const button = (name) => page.getByRole("button", { name, exact: true });
	return { page, button, errors, events };
}

test("the standalone assistant opens into consent, with the same visitor controls and session on desktop and mobile", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		for (const [width, height] of [
			[1280, 800],
			[390, 760],
			[320, 540],
			[640, 300],
		]) {
			const { page, button, errors, events } = await visitPage(
				browser,
				width,
				height,
			);
			await page
				.getByText("This site saves your conversation", { exact: false })
				.waitFor();
			assert.equal(await page.title(), "Pine Studio · Uno");
			assert.equal(
				await page.getByRole("main", { name: "Pine Studio" }).count(),
				1,
			);
			assert.equal(await page.getByRole("dialog").count(), 0);
			assert.equal(await button("Ask a question").count(), 0);
			assert.equal(await button("Close").count(), 0);
			assert.equal(await page.getByRole("textbox").count(), 0);
			assert.equal(events.length, 1);
			const capture = async (phase) => {
				if (!process.env.UNO_SCREENSHOTS) return;
				await page.evaluate(() => document.fonts.ready);
				await page.screenshot({
					path:
						process.env.UNO_SCREENSHOTS +
						"/page-" +
						phase +
						"-" +
						width +
						".png",
				});
			};
			await capture("notice");
			await button("Agree and continue").click();
			const input = page.getByRole("textbox");
			await page
				.getByText("Welcome to Pine Studio.", { exact: false })
				.waitFor();
			await capture("greeting");
			await page.keyboard.press("Escape");
			const fits = async (locator) => {
				const b = await locator.boundingBox();
				assert.ok(
					b.x >= 0 &&
						b.y >= 0 &&
						b.x + b.width <= width + 1 &&
						b.y + b.height <= height + 1,
					JSON.stringify({ width, height, b }),
				);
			};
			await fits(page.getByRole("main"));
			await fits(input);
			await fits(button("Withdraw consent"));
			await button("When can I visit?").click();
			assert.equal(events.length, 1);
			await input.press("Enter");
			await page
				.getByText("The studio opens at 10 am.", { exact: false })
				.waitFor();
			assert.equal(events[1].body.message, "When can I visit?");
			assert.equal(events[1].body.versionId, "publication-a");
			await capture("chat");
			await button("Withdraw consent").click();
			await page.getByText("Consent withdrawn.", { exact: false }).waitFor();
			assert.equal(events[2].body.sessionId, events[1].body.sessionId);
			assert.equal(await page.getByRole("textbox").count(), 0);
			assert.deepEqual(errors, []);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});

test("standalone chat handles malformed links, script failures and refused Live configuration without sending a message", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		for (const failure of ["incomplete", "script", "config"]) {
			const { page, button, errors, events } = await visitPage(
				browser,
				390,
				720,
				failure,
			);
			if (failure === "incomplete")
				await page
					.getByText("This assistant link is incomplete.", { exact: false })
					.waitFor();
			if (failure === "script")
				await page.getByRole("link", { name: "Try again" }).waitFor();
			if (failure === "config") {
				await page
					.getByText("Unable to open this assistant.", { exact: false })
					.waitFor();
				await button("Try again").click();
				await page
					.getByText("This site saves your conversation", { exact: false })
					.waitFor();
			}
			assert.equal(events.length, failure === "config" ? 2 : 0);
			assert.ok(events.every((event) => !event.body));
			assert.equal(await page.getByRole("textbox").count(), 0);
			assert.deepEqual(errors, []);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});

test("standalone chat keeps actions accessible with enlarged text and forced colors", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const { page, button, errors, events } = await visitPage(browser, 320, 580);
		await page.emulateMedia({
			forcedColors: "active",
			reducedMotion: "reduce",
		});
		await page.addStyleTag({
			content: "uno-assistant {font-size:32px !important}",
		});
		await button("Agree and continue").press("Space");
		const input = page.getByRole("textbox");
		await button("Do I need to book?").press("Enter");
		assert.equal(await input.inputValue(), "Do I need to book?");
		assert.equal(
			await input.evaluate((el) => getComputedStyle(el).fontSize),
			"32px",
		);
		const noOverflow = (locator) =>
			locator.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
		assert.ok(await noOverflow(page.getByRole("main")));
		assert.ok(await noOverflow(page.getByRole("log")));
		await input.fill("What are your hours?");
		await button("Send").press("Enter");
		await page
			.getByText("The studio opens at 10 am.", { exact: false })
			.waitFor();
		await button("Withdraw consent").press("Enter");
		await page.getByText("Consent withdrawn.", { exact: false }).waitFor();
		assert.equal(events[2].body.sessionId, events[1].body.sessionId);
		assert.ok(await noOverflow(page.getByRole("main")));
		assert.deepEqual(errors, []);
	} finally {
		await browser.close();
	}
});

async function contactFixture(
	browser,
	{ standalone = false, contact = true, respond } = {},
) {
	const fixture = standalone
		? await visitPage(browser, 1280, 850, "", { contact })
		: await configuredPage(browser, { contact }, { width: 320, height: 510 });
	const { page, button } = fixture;
	const sent = [];
	const withdrawn = [];
	await page.route("**/api/live/*/{contact,withdraw}", async (route) => {
		const request = route.request();
		if (request.method() === "OPTIONS")
			return route.fulfill({ status: 204, headers });
		const url = new URL(request.url());
		assert.equal(url.origin, edge);
		assert.equal(request.method(), "POST");
		assert.equal(request.headers().cookie, undefined);
		if (url.pathname.endsWith("/withdraw")) {
			withdrawn.push(request.postDataJSON());
			return route.fulfill({ headers, json: { ok: true } });
		}
		sent.push(request.postDataJSON());
		const result = respond
			? await respond(sent.length)
			: { json: { ok: true } };
		return route.fulfill({ headers, ...result }).catch(() => {});
	});
	if (!standalone) await button("Ask a question").click();
	await button("Agree and continue").waitFor();
	assert.equal(await button("Contact us").count(), 0);
	assert.equal(await page.locator("uno-assistant [name=email]").count(), 0);
	await button("Agree and continue").click();
	const field = (name) => page.getByRole("textbox", { name, exact: true });
	const permit = page.getByRole("checkbox", {
		name: /save my contact details and message for 30 days/,
	});
	const fill = async () => {
		await button("Contact us").press("Enter");
		await field("Name").fill("Alex Chen");
		await field("Email").fill("alex@example.org");
		await field("Message").fill("Can I bring <img src=x> to the studio?");
	};
	const review = async () => {
		await fill();
		await button("Review message").click();
		await permit.check();
	};
	return { ...fixture, field, permit, fill, review, sent, withdrawn };
}

test("contact requires an explicit capability, review and separate consent on embedded and standalone chat", async () => {
	const browser = await chromium.launch();
	try {
		for (const contact of [false, "true"]) {
			const { page, button } = await contactFixture(browser, { contact });
			assert.equal(await button("Contact us").count(), 0);
			await page.close();
		}
		for (const standalone of [false, true]) {
			const { page, field, button, fill, permit, sent, withdrawn, errors } =
				await contactFixture(browser, { standalone });
			await field("Your question").fill("Keep my chat draft");
			await fill();
			assert.equal(await field("Name").getAttribute("maxlength"), "80");
			assert.equal(await field("Email").getAttribute("maxlength"), "254");
			assert.equal(await field("Message").getAttribute("maxlength"), "2000");
			await field("Email").fill("incomplete");
			await button("Review message").click();
			assert.equal(
				await field("Email").evaluate((el) => el.validity.typeMismatch),
				true,
			);
			await field("Email").fill("alex@example.org");
			await field("Email").press("Escape");
			assert.equal(
				await field("Your question").inputValue(),
				"Keep my chat draft",
			);
			assert(await button("Contact us").evaluate((el) => el.matches(":focus")));
			await button("Contact us").click();
			assert.equal(await field("Name").inputValue(), "Alex Chen");
			if (process.env.UNO_SCREENSHOTS)
				await page.screenshot({
					path:
						process.env.UNO_SCREENSHOTS +
						(standalone ? "/contact-page.png" : "/contact-embed.png"),
				});
			await button("Review message").press("Enter");
			assert.equal(await page.locator("uno-assistant img").count(), 0);
			await page
				.getByText("Can I bring <img src=x> to the studio?", { exact: true })
				.waitFor();
			await button("Submit message").click();
			assert(await permit.evaluate((el) => el.validity.valueMissing));
			assert.equal(sent.length, 0);
			await permit.check();
			await button("Edit").click();
			await field("Name").fill("Alex");
			await button("Review message").click();
			assert.equal(await permit.isChecked(), false);
			await permit.press("Space");
			await button("Submit message").click();
			await page.getByRole("heading", { name: "Message received" }).waitFor();
			assert.equal(sent.length, 1);
			const { sessionId, requestId, ...rest } = sent[0];
			assert.match(requestId, /^[\da-f-]{36}$/i);
			assert.match(sessionId, /^[\da-f-]{36}$/i);
			assert.notEqual(requestId, sessionId);
			assert.deepEqual(rest, {
				versionId: standalone ? "publication-a" : "uno-a",
				consent: true,
				contactConsent: true,
				name: "Alex",
				email: "alex@example.org",
				message: "Can I bring <img src=x> to the studio?",
			});
			assert.equal(
				await page.getByText("alex@example.org", { exact: true }).count(),
				0,
			);
			await button("Back to chat").click();
			await button("View receipt").click();
			assert.equal(await button("Submit message").count(), 0);
			await button("Withdraw consent").click();
			await page.getByText("Consent withdrawn.", { exact: false }).waitFor();
			assert.deepEqual(withdrawn, [{ sessionId }]);
			await button("Agree and continue").click();
			await button("Contact us").click();
			assert.equal(await field("Name").inputValue(), "");
			assert.equal(await field("Email").inputValue(), "");
			assert.equal(await field("Message").inputValue(), "");
			assert.deepEqual(errors, []);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});

test("unconfirmed contact retries reuse the exact request, while stale requests never show success", async () => {
	const browser = await chromium.launch();
	try {
		for (const stale of [false, true]) {
			const { page, button, review, sent, errors } = await contactFixture(
				browser,
				{
					respond: (count) =>
						count === 1
							? { status: 503, json: {} }
							: stale
								? { status: 409, json: {} }
								: { json: { ok: true, duplicate: true } },
				},
			);
			await review();
			await button("Submit message").click();
			await button("Retry submission").waitFor();
			assert.equal(sent.length, 1);
			assert.equal(await button("Edit").count(), 0);
			await button("Back to chat").click();
			await button("Review submission").click();
			await button("Retry submission").click();
			if (stale) {
				await page
					.getByRole("heading", { name: "Submission not confirmed" })
					.waitFor();
				assert.equal(
					await page.getByRole("heading", { name: "Message received" }).count(),
					0,
				);
			} else {
				await page
					.getByText("No duplicate was created.", { exact: false })
					.waitFor();
			}
			assert.equal(sent.length, 2);
			assert.deepEqual(sent[0], sent[1]);
			assert.deepEqual(errors, []);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});

test("withdrawal cancels in-flight contact and ignores late delivery", async () => {
	const browser = await chromium.launch();
	const received = Promise.withResolvers(),
		release = Promise.withResolvers();
	try {
		const { page, button, review, sent, withdrawn, errors } =
			await contactFixture(browser, {
				respond: async () => {
					received.resolve();
					await release.promise;
					return { json: { ok: true } };
				},
			});
		await review();
		await button("Submit message").click();
		await received.promise;
		assert(await button("Submit message").isDisabled());
		await button("Withdraw consent").click();
		release.resolve();
		await page.getByText("Consent withdrawn.", { exact: false }).waitFor();
		assert.deepEqual(withdrawn, [{ sessionId: sent[0].sessionId }]);
		assert.equal(
			await page.getByRole("heading", { name: "Message received" }).count(),
			0,
		);
		assert.equal(
			await page.getByText("alex@example.org", { exact: true }).count(),
			0,
		);
		assert.deepEqual(errors, []);
	} finally {
		release.resolve();
		await browser.close();
	}
});

test("contact validation preserves edits and the controls reflow with enlarged text", async () => {
	const browser = await chromium.launch();
	try {
		const { page, button, field, permit, sent, errors, review } =
			await contactFixture(browser, {
				respond: (count) =>
					count === 1 ? { status: 400, json: {} } : { json: { ok: true } },
			});
		await review();
		await button("Submit message").click();
		await page
			.getByText("Check your contact details", { exact: false })
			.waitFor();
		assert.equal(await field("Name").inputValue(), "Alex Chen");
		assert.equal(
			await field("Message").inputValue(),
			"Can I bring <img src=x> to the studio?",
		);
		await page.emulateMedia({
			forcedColors: "active",
			reducedMotion: "reduce",
		});
		await page.addStyleTag({
			content: "uno-assistant {font-size:28px !important}",
		});
		await field("Email").fill("corrected@example.org");
		await field("Message").fill("A".repeat(2000));
		await button("Review message").click();
		assert.equal(await permit.isChecked(), false);
		const form = page.getByRole("form", { name: "Review your message" });
		assert(await form.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
		assert(
			await page
				.getByRole("dialog")
				.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
		);
		await permit.check();
		await button("Submit message").click();
		await page.getByRole("heading", { name: "Message received" }).waitFor();
		assert.equal(sent[1].email, "corrected@example.org");
		assert.notEqual(sent[0].requestId, sent[1].requestId);
		assert.deepEqual(errors, []);
	} finally {
		await browser.close();
	}
});
