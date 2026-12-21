// Requires a fresh loopback installation. Uses three independent browser contexts.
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
if (
	safe !== "yes" ||
	!token ||
	!site ||
	!URL.canParse(site) ||
	new URL(site).origin !== site ||
	!["127.0.0.1", "localhost"].includes(new URL(site).hostname)
)
	throw Error("Use a disposable loopback installation.");
const browser = await chromium.launch();
let embed = "";
const server = createServer((req, res) => {
	res.writeHead(200, { "Content-Type": "text/html" });
	res.end(
		'<!doctype html><title>Willow</title><script src="' +
			site +
			'/embed.js" data-embed-id="' +
			embed +
			'"></script>',
	);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const website = "http://127.0.0.1:" + server.address().port;
try {
	const owner = await browser.newPage();
	const errors = [];
	for (const page of [owner])
		page.on("pageerror", (e) => errors.push(e.message));
	const state = async (p = owner) =>
		(await p.request.get(site + "/api/state")).json();
	let current = await state();
	assert(current.setup);
	async function api(path, payload) {
		const r = await owner.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": current.csrf },
			data: { scope: current.assistantId, ...payload },
		});
		assert.equal(r.status(), 200, path);
		current = await r.json();
	}
	await api("setup", { password: randomUUID(), setupToken: token });
	const question = "What should I bring?",
		answer = "Bring an apron and closed shoes.";
	await api("onboarding", {
		name: "Willow Studio",
		draft: {
			...current.draft,
			name: "Willow",
			origins: [site, website],
			faqs: [{ question, answer }],
			suggestions: [question],
			retainConversations: true,
			contact: true,
		},
	});
	await api("test", { revision: current.revision });
	await api("publish", {
		testId: current.test.id,
		activation: current.activation,
	});
	embed = current.embedId;
	for (const standalone of [true, false]) {
		const page = await browser.newPage({
			viewport: standalone
				? { width: 390, height: 844 }
				: { width: 1280, height: 840 },
		});
		page.on("pageerror", (e) => errors.push(e.message));
		page.setDefaultTimeout(8000);
		await page.goto(standalone ? site + "/assistant/" + embed : website);
		const click = (name) =>
			page.getByRole("button", { name, exact: true }).click();
		if (!standalone) await click("Ask a question");
		await page.getByText(/30 days/).waitFor();
		await click("Agree and continue");
		await click(question);
		await click("Send");
		await page.getByText(answer, { exact: false }).waitFor();
		assert.equal((await state()).conversations[0].messages[0].answer, answer);
		await click("Contact us");
		await page.getByRole("textbox", { name: "Name", exact: true }).fill("Alex");
		await page
			.getByRole("textbox", { name: "Email", exact: true })
			.fill("alex@example.org");
		await page
			.getByRole("textbox", { name: "Message", exact: true })
			.fill("Can I join a class?");
		await click("Review message");
		await page.getByRole("checkbox").check();
		await click("Submit message");
		await page.getByRole("heading", { name: "Message received" }).waitFor();
		assert.equal((await state()).contacts[0].message, "Can I join a class?");
		const withdrawn = page.waitForResponse(
			(r) => r.request().method() === "POST" && r.url().endsWith("/withdraw"),
		);
		await click("Withdraw consent");
		assert.equal((await withdrawn).status(), 200);
		assert.deepEqual((await state()).contacts, []);
		assert((await state()).conversations.every((t) => !t.messages.length));
		await page.close();
	}
	await owner.goto(site + "/people");
	await owner.getByLabel("Email address").fill("alex@example.org");
	await owner.getByRole("button", { name: "Create invitation" }).click();
	const link = await owner.getByLabel(/Single-use link/).inputValue();
	const member = await browser.newPage({
		viewport: { width: 320, height: 740 },
	});
	member.on("pageerror", (e) => errors.push(e.message));
	await member.goto(link);
	await member.getByLabel("Invited email address").fill("alex@example.org");
	assert.equal(member.url(), site + "/people");
	await member.getByLabel(/Member password/).fill(randomUUID());
	await member.getByRole("button", { name: "Accept invitation" }).click();
	await member.waitForURL(site + "/");
	assert.equal((await state(member)).account.owner, false);
	await member.goto(site + "/people");
	await member.getByText("Member · You", { exact: true }).waitFor();
	assert(
		await member.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
	await owner.reload();
	await owner.getByRole("button", { name: "Remove", exact: true }).click();
	const revoked = owner.waitForResponse((r) =>
		r.url().endsWith("/team/remove"),
	);
	await owner
		.getByRole("dialog")
		.getByRole("button", { name: "Remove" })
		.click();
	assert.equal((await revoked).status(), 200);
	assert.equal((await state(member)).authenticated, false);
	assert.deepEqual(errors, []);
	console.log(
		"Passed standalone chat, cross-origin embed, contact forms, history deletion, People, private invitation and revocation.",
	);
} finally {
	await browser.close();
	server.close();
}
