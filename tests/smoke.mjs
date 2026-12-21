// This test intentionally consumes the one-time setup of a disposable blank instance.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const site = process.env.PUBLIC_ORIGIN;
if (
	process.env.UNO_DISPOSABLE_TEST !== "yes" ||
	!site ||
	!["127.0.0.1", "localhost"].includes(new URL(site).hostname)
)
	throw Error(
		"Use a disposable loopback install and set UNO_DISPOSABLE_TEST=yes.",
	);
const token = process.env.UNO_SETUP_TOKEN;
let cookie = "",
	csrf = "",
	scope = "";
async function api(path, body, expected = 200, headers = {}) {
	const r = await fetch(site + "/api/" + path, {
		method: body ? "POST" : "GET",
		headers: {
			cookie,
			"content-type": "application/json",
			origin: site,
			"x-uno-csrf": csrf,
			...headers,
		},
		body: body
			? JSON.stringify(path.startsWith("live/") ? body : { scope, ...body })
			: undefined,
	});
	const b = await r.json();
	assert.equal(r.status, expected, path + " · " + (b.error || r.status));
	if (r.headers.has("set-cookie"))
		cookie = r.headers.get("set-cookie").split(";")[0];
	if (b.assistantId) scope = b.assistantId;
	if (b.csrf) csrf = b.csrf;
	return b;
}
const a = await api("state");
assert.equal(a.setup, true, "Use a fresh database");
const password = randomUUID();
await api("setup", { password, setupToken: "wrong" }, 403);
const owner = await api("setup", { password, setupToken: token });
assert(owner.authenticated);
await api("setup", { password, setupToken: token }, 409);
await api("draft", { draft: owner.draft, revision: 0 }, 403, {
	"x-uno-csrf": "bad",
});
await api("draft", { draft: owner.draft, revision: 0 }, 403, {
	origin: "https://attacker.invalid",
});
const origin = "https://store.example.com";
const draft = {
	...owner.draft,
	name: "Maple Studio",
	greeting: "Hello studio",
	suggestions: ["When do you open?"],
	retainConversations: true,
	contact: true,
	faqs: [{ question: "When do you open?", answer: "Saturday at 10 am." }],
	sources: [
		{
			title: "Studio guide",
			text: "The pottery workshop includes clay and glazing.",
		},
	],
	origins: [origin, site],
};
assert(owner.onboarding);
const partial = await api("setup-progress", {
	progress: { step: 3, name: "Studio" },
});
assert.equal(partial.setupProgress.step, 3);
await api("import-site", { url: "https://127.0.0.1" }, 400);
const profile = {
	name: "Maple Studio",
	website: origin,
	task: "knowledge",
	goal: "Visitors can check opening hours.",
};
const one = await api("onboarding", { ...profile, draft });
assert.equal(one.onboarding, false);
assert.equal(one.setupProgress, null);
assert.equal(one.workspace.name, profile.name);
assert(one.setupSteps.knowledge);
await api("onboarding", { ...profile, draft }, 409);
assert.equal(one.revision, 1);
await api("draft", { draft, revision: 0 }, 409);
await api(
	"draft",
	{ draft: { ...draft, origins: ["http://external.example"] }, revision: 1 },
	400,
);
const test = (await api("test", { revision: 1 })).test;
const preview = {
	message: draft.faqs[0].question,
	testId: test.id,
	requestId: randomUUID(),
};
assert.equal((await api("preview", preview)).text, draft.faqs[0].answer);
await api("preview", preview, 409);
const prefix = "live/" + one.embedId;
await api(prefix, null, 404, { origin });
const pub = await api("publish", {
	testId: test.id,
	activation: one.activation,
});
assert.equal(pub.live.digest, test.digest);
assert.equal(
	(await api("publish", { testId: test.id, activation: one.activation }))
		.versions.length,
	1,
);
await api(prefix, null, 403, { origin: "https://bad.example" });
const live = (path, data, code = 200) =>
	api(prefix + path, data, code, { origin, cookie: "" });
const config = await live("", null);
assert.match(config.notice, /30 days/);
assert.equal(config.greeting, draft.greeting);
assert.deepEqual(config.suggestions, draft.suggestions);
const versionId = config.versionId;
const question = {
	sessionId: randomUUID(),
	versionId,
	requestId: randomUUID(),
	message: "What does the pottery workshop include?",
	consent: true,
};
await live("/turn", { ...question, consent: false }, 403);
const result = await live("/turn", question);
assert.match(result.text, /glazing/);
assert.deepEqual(result.sources, ["Studio guide"]);
await live("/turn", question, 409);
assert.equal(config.contact, true);
const enquiry = {
	...question,
	requestId: randomUUID(),
	name: "Alex",
	email: "alex@example.org",
	message: "Can two people join?",
	contactConsent: true,
};
await live("/contact", { ...enquiry, contactConsent: false }, 403);
await live("/contact", { ...enquiry, email: "bad" }, 400);
assert.deepEqual(await live("/contact", enquiry), { ok: true });
assert.equal((await live("/contact", enquiry)).duplicate, true);
await live("/contact", { ...enquiry, message: "Changed" }, 409);
const logged = (await api("state")).contacts;
assert.equal(logged.length, 1);
assert.equal(logged[0].message, enquiry.message);
assert.equal(
	(await api("contact/handle", { id: logged[0].id })).contacts[0].status,
	"handled",
);
assert.deepEqual(
	(await api("contact/delete", { id: logged[0].id })).contacts,
	[],
);
await live("/contact", enquiry, 409);
const nextRequest = { ...enquiry, requestId: randomUUID() };
await live("/contact", nextRequest);
const log = await api("state");
assert.equal(log.contacts.length, 1);
assert.equal(log.insights.sessions, 1);
assert.equal(log.insights.completed, 1);
assert.equal(log.conversations[0].messages[0].question, question.message);
const twoWorkspace = await api("workspace/create", {
	...profile,
	name: "Two",
	draft: { ...draft, name: "Second", retainConversations: false },
});
assert.equal(twoWorkspace.workspaces.length, 2);
assert.equal(twoWorkspace.live, null);
assert.equal(twoWorkspace.insights.sessions, 0);
assert.deepEqual(twoWorkspace.contacts, []);
await api("contact/delete", { id: log.contacts[0].id }, 404);
assert.notEqual(twoWorkspace.embedId, one.embedId);
await api("draft", { draft, scope: one.assistantId, revision: 1 }, 409);
assert.equal((await live("", null)).versionId, versionId);
const third = await api("assistant/create", {
	draft: { ...draft, name: "Third" },
});
assert.equal(third.workspaces[1].assistants.length, 2);
assert.equal(third.workspaceId, twoWorkspace.workspaceId);
assert.notEqual(third.assistantId, twoWorkspace.assistantId);
assert.equal(
	(await api("workspace/update", { ...profile, name: "Renamed" })).workspace
		.name,
	"Renamed",
);
await api(
	"switch",
	{ assistantId: one.assistantId, workspaceId: third.workspaceId },
	404,
);
const back = await api("switch", {
	assistantId: one.assistantId,
	workspaceId: one.workspaceId,
});
assert.equal(back.workspace.name, profile.name);
assert.equal(back.live.digest, test.digest);
await live("/withdraw", { sessionId: question.sessionId });
assert.deepEqual((await api("state")).contacts, []);
await live("/contact", nextRequest, 403);
await live("/withdraw", { sessionId: question.sessionId });
await live("/turn", { ...question, requestId: randomUUID() }, 403);
assert.deepEqual((await api("state")).conversations[0].messages, []);
const changed = { ...draft, faqs: [{ ...draft.faqs[0], answer: "Noon." }] };
await api("draft", { revision: 1, draft: changed });
await api("publish", { testId: test.id, activation: one.activation }, 409);
await api("preview", { ...preview, requestId: randomUUID() }, 409);
assert.equal(
	(
		await live("/turn", {
			...question,
			sessionId: randomUUID(),
			requestId: randomUUID(),
			message: preview.message,
		})
	).text,
	"Saturday at 10 am.",
);
const two = (await api("test", { revision: 2 })).test;
const secondLive = await api("publish", {
	testId: two.id,
	activation: pub.activation,
});
await api("disable", { activation: pub.activation }, 409);
await live("/turn", { ...question, sessionId: randomUUID() }, 409);
const rolled = await api("rollback", {
	versionId: pub.live.id,
	activation: secondLive.activation,
});
assert.equal(rolled.live.digest, pub.live.digest);
assert.notEqual((await live("", null)).versionId, versionId);
const old = cookie;
await api("logout", {});
await api("state");
await api("login", { password: "a wrong password" }, 401);
await api("login", { password });
assert.equal(
	(await api("state", null, 200, { cookie: old })).authenticated,
	false,
);
await api("state");
const freshQuestion = {
	...question,
	versionId: rolled.activation,
	sessionId: randomUUID(),
	requestId: randomUUID(),
};
await live("/turn", freshQuestion);
await api("disable", { activation: rolled.activation });
await api("publish", { testId: two.id, activation: rolled.activation }, 409);
await live("/withdraw", { sessionId: freshQuestion.sessionId });
await live("", null, 404);
// A fresh, unauthenticated browser must possess the invitation and exact email.
const address = "alex@example.org";
const invitation = (await api("team/invite", { email: address })).invitation;
const ownerBrowser = { cookie, csrf, scope };
cookie = csrf = scope = "";
await api("state");
const accept = { email: address, password: randomUUID(), invitation };
await api("team/accept", { ...accept, email: "someone@example.org" }, 403);
const member = await api("team/accept", accept);
assert.equal(member.account.owner, false);
await api("contact/delete", { id: randomUUID() }, 403);
assert.equal(member.workspaces.length, 1);
assert.equal(member.workspaceId, one.workspaceId);
await api("team/accept", accept, 403);
await api(
	"switch",
	{ workspaceId: third.workspaceId, assistantId: third.assistantId },
	404,
);
await api("workspace/create", { ...profile, draft }, 403);
await api("team/invite", { email: "third@example.org" }, 403);
await api("logout", {});
await api("state");
const signedIn = await api("login", {
	email: address,
	password: accept.password,
});
assert.equal(signedIn.assistantId, one.assistantId);
const memberSession = cookie;
({ cookie, csrf, scope } = ownerBrowser);
await api("team/remove", { id: member.account.id });
assert.equal(
	(await api("state", null, 200, { cookie: memberSession })).authenticated,
	false,
);
await api("state");
const invited = await api("team/invite", { email: address });
await api("team/revoke", { id: invited.pending[0].id });
await api("team/accept", { ...accept, invitation: invited.invitation }, 403);
const beforePassword = cookie;
await api("login", { password });
const newPassword = randomUUID();
await api(
	"password",
	{ currentPassword: randomUUID(), password: newPassword },
	401,
);
await api("password", { currentPassword: password, password: newPassword });
assert.equal(
	(await api("state", null, 200, { cookie: beforePassword })).authenticated,
	false,
);
await api("state");
await api("logout", {});
await api("state");
await api("login", { password }, 401);
assert.equal(
	(await api("login", { password: newPassword })).workspaces.length,
	2,
);
console.log(
	"Passed contact requests, duplicate handling, deletion, invitations, workspace permissions and revocation, setup, history erasure, workspace and assistant isolation, password rotation, owner, CSRF, conflicts, private Test, publication, FAQ, source evidence, origin, duplicate, withdrawal, stale grant, rollback, logout and disable checks.",
);
