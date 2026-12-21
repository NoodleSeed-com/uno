import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { chromium } from "../runtime/node_modules/playwright/index.mjs";
const {
	UNO_ROLE_TEST_DATABASE_URL: database,
	PUBLIC_ORIGIN: site,
	UNO_SETUP_TOKEN: setupToken,
} = process.env;
assert.equal(process.env.UNO_DISPOSABLE_TEST, "yes");
assert.equal(new URL(site).hostname, "127.0.0.1");
const db = new URL(database);
assert.equal(db.hostname, "127.0.0.1");
assert.equal(db.pathname, "/" + db.username);
const { Client } = createRequire(
	new URL("../app/package.json", import.meta.url),
)("pg");
const client = new Client({ connectionString: database });
await client.connect();
const browser = await chromium.launch();
const errors = [];
const tab = async (width = 1280) => {
	const p = await browser.newPage({ viewport: { width, height: 800 } });
	p.setDefaultTimeout(5900);
	p.on("pageerror", (e) => errors.push(e.message));
	await p.route("https://identity.example.org/**", async (route) =>
		route.abort(),
	);
	return p;
};
const state = async (p) => (await p.request.get(site + "/api/state")).json();
async function api(p, path, data = {}, status = 200) {
	const before = await state(p);
	const r = await p.request.post(site + "/api/" + path, {
		headers: { origin: site, "x-uno-csrf": before.csrf },
		data: { scope: before.assistantId, ...data },
	});
	const result = await r.json();
	assert.equal(r.status(), status, path + " · " + (result.error ?? ""));
	return result;
}
const click = (p, label) =>
	p.getByRole("button", { name: label, exact: true }).click();
const confirm = (p, label) => click(p.getByRole("dialog"), label);
const fit = async (p) =>
	assert(
		await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
		"Horizontal page overflow",
	);
const admin = await tab(),
	member = await tab(320),
	other = await tab(),
	oidc = await tab();
const email = "alex@example.org",
	password = randomUUID();
const recover = (mode, target, input) => {
	const result = spawnSync(
		process.execPath,
		["app/src/team-recovery.ts", mode, target, "--confirm"],
		{
			env: { PATH: process.env.PATH, DATABASE_URL: database },
			input: input ?? "",
			encoding: "utf8",
		},
	);
	assert.equal(result.status, 0, result.stderr);
	assert(!input || !result.stdout.includes(input));
};
try {
	const first = await api(admin, "setup", {
		password: randomUUID(),
		setupToken,
	});
	let w = await api(admin, "onboarding", {
		name: "Willow",
		draft: {
			...first.draft,
			retainConversations: true,
			contact: true,
			faqs: [{ question: "When?", answer: "On Friday." }],
		},
	});
	const created = await api(admin, "test", { revision: w.revision });
	w = await api(admin, "publish", {
		testId: created.test.id,
		activation: w.activation,
	});
	const live = site + "/api/live/" + w.embedId;
	const turn = await other.request.post(live + "/turn", {
		headers: { origin: site },
		data: {
			message: "When?",
			consent: true,
			requestId: randomUUID(),
			sessionId: randomUUID(),
			versionId: w.activation,
		},
	});
	assert.equal(turn.status(), 200);
	w = await api(admin, "draft", {
		revision: w.revision,
		draft: { ...w.draft, instructions: "Editorial secret" },
	});
	await admin.goto(site + "/people");
	await admin.getByLabel("Email address").fill(email);
	await admin.locator("#invite-role").selectOption("viewer");
	await click(admin, "Create invitation");
	const link = admin.getByLabel(/Single-use link/);
	const original = await link.inputValue();
	const secret = (link) =>
		new URLSearchParams(new URL(link).hash.slice(1)).get("invite");
	await click(admin, "Send email");
	const mailRequest = admin.waitForResponse((r) =>
		r.url().endsWith("/api/team/email"),
	);
	await confirm(admin, "Send email");
	const mailResponse = await mailRequest;
	assert.equal(mailResponse.status(), 200, (await mailResponse.json()).error);
	await admin.getByText(/mail server accepted/).waitFor();
	await api(
		admin,
		"team/email",
		{ invitation: secret(original), approved: true },
		409,
	);
	await client.query(
		"update uno.invites set expires_at=now()-interval '2 hours' where email=$1",
		[email],
	);
	await admin.reload();
	await admin
		.getByText(/Expired /)
		.first()
		.waitFor();
	await api(
		member,
		"team/accept",
		{ email, password, invitation: secret(original) },
		403,
	);
	await click(admin, "Resend");
	await confirm(admin, "Resend");
	const renewed = await link.inputValue();
	assert.notEqual(renewed, original);
	await api(
		member,
		"team/accept",
		{ email, password, invitation: secret(original) },
		403,
	);
	await member.goto(renewed);
	await member.getByLabel("Invited email address").fill(email);
	await member.getByLabel(/Member password/).fill(password);
	await click(member, "Accept invitation");
	await member.waitForURL(site + "/");
	await member.getByRole("heading", { name: "Workspace access" }).waitFor();
	await fit(member);
	const limited = await state(member);
	assert.equal(limited.account.role, "viewer");
	assert.equal(limited.conversations.length, 0);
	assert.equal(limited.contacts.length, 0);
	assert.equal(limited.insights.turns, 1);
	assert.equal(limited.live, null);
	assert.equal(limited.test, null);
	assert.doesNotMatch(JSON.stringify(limited), /Editorial secret|On Friday/);
	for (const path of [
		"draft",
		"knowledge/prepare",
		"publish",
		"disable",
		"preview",
		"conversation",
		"team/invite",
		"workspace/update",
		"contact/delete",
		"test",
		"assistant/create",
		"knowledge/publish",
	])
		await api(
			member,
			path,
			path === "preview"
				? { testId: randomUUID(), requestId: randomUUID(), message: "When?" }
				: {},
			403,
		);
	const update = async (role, canInvite = false) => {
		const snapshot = await state(admin);
		const before = snapshot.members.find((x) => x.email === email);
		return api(admin, "team/role", {
			role,
			canInvite,
			approved: true,
			id: before.id,
			memberRevision: before.revision,
		});
	};
	await admin.reload();
	await click(admin, "Change role");
	await admin.locator("#change-role").selectOption("editor");
	await confirm(admin, "Save changes");
	await admin
		.locator(".team-person")
		.getByText("Editor", { exact: true })
		.waitFor();
	const ed = await state(member);
	assert.equal(ed.draft.instructions, "Editorial secret");
	assert.equal(ed.conversations.length, 0);
	await api(member, "draft", {
		draft: { ...ed.draft, greeting: "Welcome!" },
		revision: ed.revision,
	});
	await api(member, "test", { revision: ed.revision + 1 });
	await api(member, "publish", {}, 403);
	await api(member, "mcp/issue", {}, 403);
	await api(member, "alerts/delivery", {}, 403);
	await api(member, "insights/summary", {});
	await update("reviewer");
	const rev = await state(member);
	assert.equal(rev.conversations[0].messages[0].answer, "On Friday.");
	assert.equal(rev.draft.instructions, "");
	await api(member, "draft", {}, 403);
	await api(member, "conversation", {
		turn: rev.conversations[0].messages[0].ref,
		kind: "note",
		text: "Review this",
		operation: randomUUID(),
		revision: 0,
	});
	await update("member", true);
	const delegated = await api(member, "team/invite", {
		email: "guest@example.org",
	});
	await api(
		member,
		"team/invite",
		{ email: "third@example.org", role: "editor" },
		403,
	);
	const adminInvite = await api(admin, "team/invite", {
		email: "private@example.org",
	});
	await api(
		member,
		"team/revoke",
		{
			id: adminInvite.pending.find((p) => p.email === "private@example.org").id,
		},
		403,
	);
	await api(member, "team/revoke", { id: delegated.pending[0].id });
	const snapshot = await state(admin),
		person = snapshot.members.find((m) => m.email === email);
	const transfer = {
		id: person.id,
		memberRevision: person.revision,
		revision: snapshot.account.accessRevision,
		approved: true,
		operation: randomUUID(),
	};
	await api(
		admin,
		"team/transfer",
		{ ...transfer, memberRevision: randomUUID() },
		409,
	);
	await api(member, "team/transfer", transfer, 403);
	await admin.reload();
	await click(admin, "Transfer ownership");
	const operation = admin.waitForRequest((r) =>
		r.url().endsWith("/team/transfer"),
	);
	await confirm(admin, "Transfer ownership");
	const real = (await operation).postDataJSON();
	await admin.getByText("Member · You", { exact: true }).waitFor();
	await api(admin, "team/transfer", real);
	await api(admin, "team/transfer", { ...real, id: null }, 409);
	assert.equal((await state(member)).account.workspaceOwner, true);
	assert.equal((await state(member)).pending.length, 0);
	await api(member, "team/leave", {}, 409);
	await api(admin, "team/remove", { id: person.id }, 403);
	await member.goto(site + "/people");
	await member.getByText("Owner · You", { exact: true }).waitFor();
	await fit(member);
	await click(member, "Transfer ownership");
	await fit(member);
	await member.keyboard.press("Escape");
	await member.getByRole("dialog").waitFor({ state: "hidden" });
	const superlong = "long".repeat(30) + "@example.net";
	const newLink = await api(member, "team/invite", {
		email: superlong,
		role: "editor",
	});
	await member.reload();
	await member.getByText(superlong).waitFor();
	await fit(member);
	const signIn = async (p, options, facts, expected = 303) => {
		const { redirect } = await api(p, "team/identity", options);
		const u = new URL(redirect);
		assert.equal(u.origin, "https://identity.example.org");
		const c = u.searchParams;
		assert.equal(c.get("code_challenge_method"), "S256");
		const code = Buffer.from(
			JSON.stringify({
				nonce: c.get("nonce"),
				challenge: c.get("code_challenge"),
				email: superlong,
				sub: "unique-subject",
				verified: true,
				...facts,
			}),
		).toString("base64url");
		const uri =
			c.get("redirect_uri") +
			"?" +
			new URLSearchParams({ state: c.get("state"), code });
		const callback = () => p.request.get(uri, { maxRedirects: 0 });
		assert.equal((await callback()).status(), expected);
		assert.equal((await callback()).status(), 403);
	};
	await signIn(
		oidc,
		{ invitation: newLink.invitation },
		{ verified: false },
		403,
	);
	await signIn(oidc, { invitation: newLink.invitation }, { tamper: true }, 403);
	await signIn(
		oidc,
		{ invitation: newLink.invitation },
		{ email: "other@example.net" },
		403,
	);
	await signIn(oidc, { invitation: newLink.invitation }, {});
	assert.equal((await state(oidc)).account.role, "editor");
	await api(oidc, "logout");
	await signIn(oidc, {}, { sub: "different-subject" }, 403);
	await oidc.route(
		"https://identity.example.org/authorize**",
		async (route) => {
			const params = new URL(route.request().url()).searchParams;
			const code = Buffer.from(
				JSON.stringify({
					nonce: params.get("nonce"),
					challenge: params.get("code_challenge"),
					email: superlong,
					sub: "unique-subject",
					verified: true,
				}),
			).toString("base64url");
			await route.fulfill({
				status: 302,
				headers: {
					location:
						params.get("redirect_uri") +
						"?" +
						new URLSearchParams({ state: params.get("state"), code }),
				},
			});
		},
	);
	await oidc.goto(site + "/");
	const arrived = oidc.waitForResponse((r) =>
		r.url().startsWith(site + "/auth/callback"),
	);
	await click(oidc, "Continue with identity provider");
	assert.equal((await arrived).status(), 303);
	await oidc.locator(".shell").waitFor();
	const admitted = await state(oidc);
	assert.equal(admitted.account.email, superlong);
	await api(member, "team/remove", { id: admitted.account.id });
	assert.equal((await state(oidc)).authenticated, false);
	await signIn(oidc, {}, {}, 403);
	await signIn(
		member,
		{ link: true, currentPassword: password },
		{ email, sub: "member-account" },
	);
	const replacement = randomUUID();
	recover("password", email, replacement);
	assert.equal((await state(member)).authenticated, false);
	await signIn(member, {}, { email, sub: "member-account" }, 403);
	await api(member, "login", { email, password: replacement });
	recover("ownership", w.workspaceId);
	assert.equal((await state(member)).authenticated, false);
	const newPassword = randomUUID();
	recover("password", "administrator", newPassword);
	await api(admin, "login", { password: newPassword });
	assert.equal((await state(admin)).account.workspaceOwner, true);
	assert.deepEqual(errors, []);
	console.log(
		"Passed role grants, private data isolation, invitation expiry and rotation, delegated invitations, transfer and replay, local recovery, synthetic mail, verified OIDC and 320px controls.",
	);
} finally {
	await browser.close();
	await client.end();
}
