import { chromium } from "../runtime/node_modules/playwright/index.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const { PUBLIC_ORIGIN: site, UNO_SETUP_TOKEN: token } = process.env;
if (
	process.env.UNO_DISPOSABLE_TEST !== "yes" ||
	!token ||
	new URL(site).hostname !== "127.0.0.1"
)
	throw Error("Only run on the disposable local stack.");
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
	page.setDefaultTimeout(8500);
	let state = await (await page.request.get(site + "/api/state")).json();
	async function api(path, data, status = 200) {
		const response = await page.request.post(site + "/api/" + path, {
			headers: { origin: site, "x-uno-csrf": state.csrf },
			data: { scope: state.assistantId, ...data },
		});
		const value = await response.json();
		assert.equal(response.status(), status, path + " " + (value.error ?? ""));
		if (status === 200 && value.authenticated) state = value;
		return value;
	}
	await api("setup", { password: randomUUID(), setupToken: token });
	const faq = {
		question: "Where is the studio?",
		answer: "Across the blue bridge.",
	};
	await api("onboarding", {
		name: "Studio",
		draft: { ...state.draft, instructions: "Private instruction", faqs: [faq] },
	});
	async function publish() {
		await api("test", { revision: state.revision });
		await api("publish", {
			testId: state.test.id,
			activation: state.activation,
		});
	}
	await publish();
	const prior = state.live.id;
	const url = site + "/mcp/" + state.embedId;
	const rpc = async (key, method, params = {}, headers = {}, extra = {}) =>
		fetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				...(key ? { authorization: "Bearer " + key } : {}),
				...headers,
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 10,
				method,
				params,
				...extra,
			}),
		});
	const click = (name) =>
		page.getByRole("button", { name, exact: true }).click();
	await page.goto(site + "/?page=share");
	await click("Manage client access");
	await page.getByLabel("Client name").fill("Assistant for a course");
	await page.getByLabel("Search published knowledge").check();
	await click("Create read-only key");
	const key = await page.locator("#rpc-once").inputValue();
	assert.equal(key.length, 43);
	assert(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
	assert.equal((await rpc("", "tools/list")).status, 401);
	assert.equal(
		(await rpc(key, "tools/list", {}, { origin: "https://unrelated.example" }))
			.status,
		403,
	);
	assert.equal(
		(await rpc(key, "ping", {}, { "mcp-protocol-version": "invalid" })).status,
		400,
	);
	assert.equal(
		(await rpc(key, "initialize", { protocolVersion: "2025-11-25" })).status,
		200,
	);
	assert.equal(
		(await rpc(key, "notifications/initialized", {}, {}, { id: undefined }))
			.status,
		202,
	);
	const tools = (await (await rpc(key, "tools/list")).json()).result.tools;
	assert.deepEqual(
		tools.map((t) => t.name),
		["search_knowledge"],
	);
	assert(!("snapshot" in tools[0].inputSchema.properties));
	const call = { name: "search_knowledge", arguments: { query: faq.question } };
	for (const params of [
		{ ...call, arguments: { ...call.arguments, snapshot: {} } },
		{ ...call, name: "list_offerings" },
		{ ...call, name: "update_cart" },
	]) {
		assert.equal(
			(await (await rpc(key, "tools/call", params)).json()).error.code,
			-32602,
		);
	}
	await api("draft", {
		revision: state.revision,
		draft: { ...state.draft, faqs: [{ ...faq, answer: "Private draft" }] },
	});
	const answer = await (await rpc(key, "tools/call", call)).text();
	assert.match(answer, /blue bridge/);
	assert.doesNotMatch(answer, /Private|snapshot/);
	await click("Revoke");
	await click("Revoke key");
	await page.getByText("Active clients · 0").waitFor();
	assert.equal((await rpc(key, "tools/list")).status, 401);
	const issue = async () =>
		(
			await api("mcp/issue", {
				activation: state.activation,
				days: 1,
				tools: ["search_knowledge"],
				label: "New client",
				confirm: true,
			})
		).token;
	const second = await issue();
	await publish();
	assert.equal((await rpc(second, "tools/list")).status, 401);
	const third = await issue();
	await api("rollback", { versionId: prior, activation: state.activation });
	assert.equal((await rpc(third, "tools/list")).status, 401);
	assert.equal((await rpc(second, "tools/list")).status, 401);
	const fourth = await issue();
	await api("disable", { activation: state.activation });
	assert.equal((await rpc(fourth, "tools/list")).status, 401);
	console.log(
		"Passed scoped MCP discovery, published-only retrieval, client denial, key revocation, activation rotation, rollback and disable.",
	);
} finally {
	await browser.close();
}
