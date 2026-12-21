import {
	startIdentity,
	signInOptions,
	claimMail,
	deliverMail,
} from "./identity.ts";
import {
	whatsappAction,
	whatsappState,
	approvePhone,
	checkPhone,
} from "./channel.ts";
import { alerts, badge } from "./alerts.ts";
import { reporting } from "./reporting.ts";
import { manageMcp } from "./public-mcp.ts";
import { reviewAction, saveCorrection } from "./conversations.ts";
import { setupEvidence, suggestSetup } from "./setup-assist.ts";
import { prepare } from "./knowledge/prepare.ts";
import {
	loadTrial,
	stageKnowledge,
	publishKnowledge,
	material,
} from "./knowledge/trials.ts";
import { scheduleAction, currentRefresh } from "./knowledge/refresh.ts";
import { unpack } from "./knowledge/storage.ts";
import { crawlAction, extract } from "./knowledge/imports.ts";
import {
	knowledgeState,
	checkIndex,
	startIndex,
	removeIndexes,
	removeFailed,
} from "./knowledge/indexes.ts";
import { questions, blank } from "./contracts.ts";
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { PoolClient } from "pg";
import { workspace, save, transaction, limit, type Workspace } from "./db.ts";
import {
	digest,
	hash,
	check,
	mac,
	random,
	equal,
	password,
	secret,
	parseDraft,
	validate,
	text,
	id,
	type Release,
} from "./contracts.ts";
import { binding, permitted, ready, reply } from "./runtime.ts";
import { configured } from "./connectors/index.ts";
import { shopFeatures } from "./connectors/shopify.ts";
import { previewShop } from "./shop.ts";

import { profileActions, directory, manage } from "./profile.ts";
import { contacts, decide, reviewFields } from "./contacts.ts";
import { insights } from "./insights.ts";
import { importSite } from "./import-site.ts";
import {
	changeAccess,
	accessFor,
	authorize,
	type Permission,
	people,
	memberLogin,
	newSession,
	identify,
} from "./team.ts";
async function scoped(
	c: PoolClient,
	raw: string,
	scope: unknown,
	lock = false,
) {
	const session = await c.query(
		"select assistant_id from uno.sessions where token=$1 and expires_at>now()" +
			(lock ? " for update" : ""),
		[digest(raw)],
	);
	check(session.rowCount, "Please sign in again.", 401);
	check(
		session.rows[0].assistant_id === scope,
		"The current assistant changed. Refresh and try again.",
		409,
	);
	const w = await workspace(c, lock, raw);
	check(
		w.assistantId === scope,
		"The current assistant changed. Refresh and try again.",
		409,
	);
	return w;
}
async function editable(
	c: PoolClient,
	raw: string,
	scope: unknown,
	lock = false,
) {
	const w = await scoped(c, raw, scope, lock);
	await authorize(c, w, raw, "edit");
	return w;
}
function permissionFor(
	path: string,
	input: Record<string, unknown>,
): Permission {
	if (path === "/api/whatsapp") return "review";
	if (
		[
			"/api/publish",
			"/api/disable",
			"/api/rollback",
			"/api/knowledge/publish",
		].includes(path)
	)
		return "publish";
	if (path === "/api/password" || path === "/api/switch") return "view";
	if (path === "/api/conversation" && input.kind !== "correction")
		return "review";
	if (
		[
			"/api/conversation",
			"/api/preview/correction",
			"/api/workspace/update",
			"/api/contact/handle",
			"/api/contact/delete",
		].includes(path)
	)
		return "manage";
	return "edit";
}
export const csrf = (raw: string) => mac("browser:" + raw);
async function authenticated(c: PoolClient, raw: string) {
	return (
		!!raw &&
		(
			await c.query(
				"select 1 from uno.sessions where token=$1 and expires_at>now()",
				[digest(raw)],
			)
		).rowCount === 1
	);
}
async function requireOwner(c: PoolClient, raw: string) {
	check(await authenticated(c, raw), "Please sign in again.", 401);
}
export function cookie(res: ServerResponse, token: string) {
	res.setHeader(
		"Set-Cookie",
		"uno=" +
			token +
			"; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
			(token ? "43200" : "0") +
			(process.env.PUBLIC_ORIGIN?.startsWith("https://") ? "; Secure" : ""),
	);
}
import { approveWelcome } from "./welcomes.ts";
function exposed(r: Release | null) {
	if (!r) return null;
	const { binding: _, index: _index, ...version } = r;
	version.snapshot = {
		...r.snapshot,
		sources: r.snapshot.sources.map((source) => ({
			title: source.title,
			text: "",
			kind: source.kind,
			...(source.url ? { url: source.url } : {}),
		})),
	};
	return version;
}
export async function signedIn(raw: string) {
	await transaction((c) => requireOwner(c, raw));
}
export async function state(raw: string) {
	return transaction(async (c) => {
		await c.query("set transaction isolation level repeatable read");
		const auth = await authenticated(c, raw);
		const guest = {
			setup: !(
				await c.query(
					"select password_hash is not null as active from uno.workspace where singleton",
				)
			).rows[0].active,
			authenticated: auth,
			identity: signInOptions(),
			csrf: csrf(raw),
		};
		if (!auth) return guest;
		const w = await workspace(c, false, raw);
		const account = await accessFor(c, w, raw);
		const { edit, review } = account.permissions;
		const profile = await directory(c, w, account);
		const events = review
			? await c.query(
					"select created_at as at,state as detail from uno.inbox where embed_id=$1 order by created_at desc limit 20",
					[w.embedId],
				)
			: { rows: [] };
		const activity = [
			...w.activity,
			...events.rows.map((row) => ({
				at: row.at.toISOString(),
				kind: "WhatsApp",
				detail: String(row.detail),
			})),
		]
			.sort((a, b) => b.at.localeCompare(a.at))
			.slice(0, 80);
		return {
			...guest,
			...w,
			notifications: await badge(c, w, account),
			liveFlags: {
				history: !!w.live?.snapshot.retainConversations,
				forms: !!(
					w.live?.snapshot.contact ||
					w.live?.snapshot.powers?.forms.some((f) => f.enabled)
				),
			},
			account,
			...(await people(c, w, account)),
			whatsapp: await whatsappState(c, w, account),
			...profile,
			...(edit
				? await knowledgeState(c, w)
				: {
						draft: {
							...blank(process.env.PUBLIC_ORIGIN ?? "http://localhost"),
							name: w.draft.name,
						},
						onboarding: false,
						setupProgress: null,
						workspace: {
							id: w.workspaceId,
							name: profile.workspace.name,
							website: "",
							goal: "",
							task: "knowledge",
						},
					}),
			...(await insights(c, w.embedId, account, w.activation, review)),
			contacts: review ? await contacts(c, w.embedId) : [],
			activity: edit ? activity : [],
			test: edit ? exposed(w.test) : null,
			live: edit ? exposed(w.live) : null,
			versions: edit ? w.versions.map(exposed) : [],
			integrations: edit
				? { ...configured(), shopify: !!shopFeatures(w.workspaceId) }
				: { shopify: false, whatsapp: false },
			shop: edit ? shopFeatures(w.workspaceId) : null,
		};
	});
}
async function login(
	setup: boolean,
	input: Record<string, unknown>,
	res: ServerResponse,
	accept = false,
) {
	await limit("signin", 20, 300);
	if (setup)
		check(
			equal(input.setupToken, secret("UNO_SETUP_TOKEN")),
			"The setup token is invalid.",
			403,
		);
	const token = random();
	await transaction(async (c) => {
		if (!setup && (accept || input.email))
			return memberLogin(c, input, token, accept);
		const stored = (
			await c.query(
				"select password_hash from uno.workspace where singleton for update",
			)
		).rows[0].password_hash as string | null;
		if (setup) {
			check(!stored, "The owner is already configured.", 409);
			await c.query(
				"update uno.workspace set password_hash=$1 where singleton",
				[await password(input.password)],
			);
		} else {
			check(
				stored &&
					equal(stored, await password(input.password, stored.split(":")[0])),
				"Check your password.",
				401,
			);
		}
		await newSession(c, token, null);
	});
	cookie(res, token);
	return state(token);
}
async function preview(raw: string, input: Record<string, unknown>) {
	const target = id(input.testId),
		request = id(input.requestId),
		message = text(input.message, 2000);
	const key = mac("test:" + target + ":" + request);
	const load = (first = false) =>
		transaction(async (c) => {
			await requireOwner(c, raw);
			const current = await editable(c, raw, input.scope);
			if (input.knowledgeOnly === true) {
				const release = await loadTrial(c, current, target);
				if (first)
					await reserve(c, key, digest(raw), target, current.assistantId);
				return release;
			}
			const { test, revision, assistantId } = current;
			check(
				test && test.id === target && test.revision === revision,
				"Build the current draft in Test first.",
				409,
			);
			if (first)
				await reserve(c, key, digest(raw), target, current.assistantId);
			return unpack(c, assistantId, test);
		});
	const test = await load(true);
	return finishTurn(key, async () => {
		const response = await reply(
			test,
			message,
			async () => {
				await load();
			},
			undefined,
			questions(input.history),
		);
		if (input.knowledgeOnly === true)
			await transaction(async (c) => {
				const current = await editable(c, raw, input.scope, true);
				await loadTrial(c, current, target, true);
			});
		return response;
	});
}
export async function reserve(
	c: PoolClient,
	key: string,
	sid: string,
	activation: string,
	testAssistant?: string,
) {
	const claim = await c.query(
		"insert into uno.turns(request_key,sid,activation,state,test_assistant) values($1,$2,$3,'started',$4) on conflict do nothing",
		[key, sid, activation, testAssistant ?? null],
	);
	check(
		claim.rowCount === 1,
		"This request has already been received. It will not be sent twice.",
		409,
	);
}
export async function finishTurn<T>(key: string, work: () => Promise<T>) {
	let result = "unknown";
	let outcome: string | null = null;
	try {
		const value = await work();
		if (
			value &&
			typeof value === "object" &&
			"sources" in value &&
			Array.isArray(value.sources)
		) {
			outcome =
				"coverage" in value &&
				typeof value.coverage === "string" &&
				["answered", "conflict", "missing", "partial"].includes(value.coverage)
					? value.coverage
					: value.sources.length
						? "answered"
						: "actions" in value && value.actions
							? "action"
							: "unknown_evidence";
		}
		result = "completed";
		return value;
	} finally {
		await transaction(async (c) => {
			await c.query(
				"update uno.turns set state=$2,outcome=$3 where request_key=$1",
				[key, result, outcome],
			);
		});
	}
}
function select(w: Workspace, release: Release | null) {
	if (release) permitted(release);
	w.live = release;
	// A new activation makes existing sessions invalid even on rollback to identical content.
	w.activation = randomUUID();
}
export async function mutate(
	path: string,
	raw: string,
	input: Record<string, unknown>,
	res: ServerResponse,
) {
	if (path === "/api/team/identity") return startIdentity(raw, input, res);
	if (path === "/api/team/email") {
		await limit("mail:" + mac(raw), 10, 300);
		const message = await transaction(async (c) =>
			claimMail(c, await scoped(c, raw, input.scope, true), raw, input),
		);
		return deliverMail(message);
	}
	if (path === "/api/team/accept") return login(false, input, res, true);
	if (path === "/api/setup" || path === "/api/login")
		return login(path === "/api/setup", input, res);
	if (path === "/api/logout") {
		await transaction(async (c) => {
			await c.query("delete from uno.sessions where token=$1", [digest(raw)]);
		});
		cookie(res, "");
		return state("");
	}
	if (path.startsWith("/api/alerts/"))
		return transaction(async (c) =>
			alerts(
				c,
				await scoped(
					c,
					raw,
					input.scope,
					!["/api/alerts/list", "/api/alerts/count"].includes(path),
				),
				raw,
				path,
				input,
			),
		);
	if (path.startsWith("/api/insights/"))
		return transaction(async (c) => {
			await c.query("set transaction isolation level repeatable read");
			return reporting(c, await scoped(c, raw, input.scope), raw, path, input);
		});
	if (path.startsWith("/api/mcp/"))
		return transaction(async (c) =>
			manageMcp(c, await scoped(c, raw, input.scope, true), raw, path, input),
		);
	if (path.startsWith("/api/team/")) {
		const result = await transaction(async (c) => {
			const w = await scoped(c, raw, input.scope, true);
			return changeAccess(c, w, raw, path, input);
		});
		return { ...(await state(raw)), ...result };
	}
	if (path === "/api/knowledge/material")
		return transaction(async (c) => {
			const w = await editable(c, raw, input.scope);
			return material(c, w, input, (await identify(c, raw)).owner);
		});
	if (path === "/api/knowledge/refresh-check")
		return transaction(async (c) => {
			const w = await editable(c, raw, input.scope, true);
			const compared = await currentRefresh(c, w, input.id);
			check(
				input.baseline === compared.baseline && w.revision === input.revision,
				"The draft has changed since review. Check the current sources again.",
				409,
			);
			return { ok: true };
		});
	if (path === "/api/knowledge/schedule") {
		await transaction((c) => editable(c, raw, input.scope));
		await limit("refresh:" + input.scope, 12, 300);
	}
	if (path === "/api/knowledge/prepare") {
		const { draft, owner } = await transaction(async (c) => {
			const w = await editable(c, raw, input.scope);
			check(
				input.revision === w.revision,
				"Save the latest revision before preparing knowledge.",
				409,
			);
			return { draft: w.draft, owner: (await identify(c, raw)).owner };
		});
		await limit("prepare:" + input.scope, 40, 300);
		const result = await prepare(draft, input, owner);
		await transaction(async (c) => {
			const w = await editable(c, raw, input.scope);
			check(
				w.revision === input.revision,
				"The draft changed. Prepare it again.",
				409,
			);
		});
		return result;
	}
	if (path === "/api/setup-assist" || path === "/api/setup-check") {
		const read = () =>
			transaction(async (c) =>
				setupEvidence(c, await editable(c, raw, input.scope), raw, input),
			);
		const data = await read();
		if (path === "/api/setup-check") return { ok: true };
		await limit("setup-assist:" + input.scope, 20, 300);
		const suggestion = await suggestSetup(data, input.provider);
		await read();
		return suggestion;
	}
	if (path === "/api/extract-document") {
		await transaction((c) => editable(c, raw, input.scope));
		await limit("document-import", 120, 300);
		return extract(input);
	}
	if (["/api/crawl", "/api/crawl/status", "/api/crawl/cancel"].includes(path)) {
		if (path === "/api/crawl") {
			await transaction((c) => editable(c, raw, input.scope));
			await limit("website-crawl", 10, 300);
		}
		return transaction(async (c) => {
			const w = await editable(c, raw, input.scope, true);
			return crawlAction(c, w, path, input);
		});
	}
	if (path === "/api/import-site") {
		await transaction((c) => editable(c, raw, input.scope));
		await limit("site-import", 20, 300);
		return importSite(text(input.url, 2048));
	}
	if (path === "/api/password") {
		await transaction((c) => requireOwner(c, raw));
		await limit("password", 10, 300);
	}
	if (path === "/api/preview/shop") {
		const loadShopTest = () =>
			transaction(async (c) => {
				const w = await editable(c, raw, input.scope);
				check(
					w.test &&
						w.test.id === id(input.testId) &&
						w.test.revision === w.revision,
					"Create a fresh Test.",
					409,
				);
				return unpack(c, w.assistantId, w.test);
			});
		const rel = await loadShopTest();
		await limit("shop-preview:" + input.scope, 60, 300);
		const result = await previewShop(rel, input);
		await loadShopTest();
		return result;
	}
	if (path === "/api/preview/form")
		return transaction(async (c) => {
			const w = await editable(c, raw, input.scope);
			check(
				w.test &&
					w.test.id === id(input.testId) &&
					w.test.revision === w.revision,
				"Create a new Test first.",
				409,
			);
			check(
				input.operation === "review",
				"Test cannot submit a Live request.",
				403,
			);
			return { stage: "preview", ...reviewFields(w.test.snapshot, input) };
		});
	if (path === "/api/preview") return preview(raw, input);
	if (path === "/api/test" || path === "/api/publish") {
		await transaction((c) => requireOwner(c, raw));
		await ready();
	}
	await transaction(async (c) => {
		const w = await scoped(c, raw, input.scope, true);
		const caller = await authorize(c, w, raw, permissionFor(path, input));
		if (path === "/api/whatsapp") return whatsappAction(c, w, raw, input);
		if (path === "/api/preview/correction") {
			check(
				caller.permissions.manage,
				"Only the owner can approve knowledge corrections.",
				403,
			);
			const target = id(input.testId),
				request = id(input.turn);
			check(
				w.test?.id === target && w.test.revision === w.revision,
				"Rebuild Test before correcting this answer.",
				409,
			);
			const result = await c.query(
				"select 1 from uno.turns where request_key=$1 and sid=$2 and activation=$3 and state='completed' and embed_id is null",
				[mac("test:" + target + ":" + request), digest(raw), target],
			);
			check(
				result.rowCount,
				"Choose a completed response from this Test.",
				409,
			);
			return saveCorrection(c, w, input, "Test");
		}
		if (path === "/api/conversation") return reviewAction(c, w, caller, input);
		if (path === "/api/contact/handle" || path === "/api/contact/delete") {
			check(
				caller.permissions.manage,
				"Only the workspace owner can update requests.",
				403,
			);
			return decide(c, w.embedId, path, input.id);
		}
		if (path === "/api/knowledge/remove-failed") {
			check(
				(await identify(c, raw)).owner,
				"Only the installation owner can remove failed uploads.",
				403,
			);
			return removeFailed(c, w, id(input.job));
		}
		if (path === "/api/knowledge/remove") {
			check(
				(await identify(c, raw)).owner,
				"Only the installation owner can remove remote indexes.",
				403,
			);
			return removeIndexes(c, w, input.revision);
		}
		if (profileActions.includes(path)) {
			if (
				[
					"/api/workspace/create",
					"/api/assistant/create",
					"/api/onboarding",
				].includes(path)
			) {
				const initial = parseDraft(input.draft);
				if (initial.shopify)
					check(
						path === "/api/workspace/create"
							? caller.owner
							: caller.permissions.manage,
						"Only the workspace owner can enable Shopify.",
						403,
					);
				if (initial.whatsapp) {
					check(
						path === "/api/workspace/create"
							? caller.owner
							: caller.permissions.manage,
						"Only the workspace owner can enable WhatsApp.",
						403,
					);
					checkPhone(
						initial,
						path === "/api/workspace/create" ? "" : w.workspaceId,
					);
				}
			}
			return manage(c, w, path, input, raw);
		}
		if (path === "/api/password") {
			const user = await identify(c, raw);
			if (!user.owner) {
				const record = (
					await c.query(
						"select password_hash from uno.members where id=$1 for update",
						[user.id],
					)
				).rows[0];
				check(
					record &&
						equal(
							record.password_hash,
							await password(
								input.currentPassword,
								record.password_hash.split(":")[0],
							),
						),
					"Check your current password.",
					401,
				);
				await c.query("update uno.members set password_hash=$1 where id=$2", [
					await password(input.password),
					user.id,
				]);
				await c.query(
					"delete from uno.sessions where token<>$1 and member_id=$2",
					[digest(raw), user.id],
				);
				return;
			}
			const stored = (
				await c.query(
					"select password_hash from uno.workspace where singleton for update",
				)
			).rows[0].password_hash;
			check(
				stored &&
					equal(
						stored,
						await password(input.currentPassword, stored.split(":")[0]),
					),
				"Check your current password.",
				401,
			);
			await c.query(
				"update uno.workspace set password_hash=$1 where singleton",
				[await password(input.password)],
			);
			await c.query(
				"delete from uno.sessions where token<>$1 and member_id is null",
				[digest(raw)],
			);
			return;
		}
		const setup = await c.query(
			"select onboarded from uno.spaces where id=$1",
			[w.workspaceId],
		);
		check(
			setup.rows[0].onboarded,
			"Finish setting up your workspace first.",
			409,
		);
		if (path === "/api/knowledge/schedule")
			return scheduleAction(c, w, input, (await identify(c, raw)).owner);
		if (path === "/api/knowledge/stage")
			return stageKnowledge(c, w, input, (await identify(c, raw)).owner);
		if (path === "/api/knowledge/publish") return publishKnowledge(c, w, input);
		if (path === "/api/draft") {
			check(
				input.revision === w.revision,
				"Another edit changed this draft. Refresh before saving.",
				409,
			);
			const next = parseDraft(input.draft);
			if (next.shopify !== w.draft.shopify)
				check(
					caller.permissions.manage,
					"Only the workspace owner can change Shopify access.",
					403,
				);
			await approvePhone(c, w, raw, next);
			await approveWelcome(
				next,
				w.draft,
				(await identify(c, raw)).owner,
				input.welcomeApproved,
			);
			if (hash(next) === hash(w.draft)) return;
			w.draft = next;
			w.revision++;
			w.test = null;
			await save(c, w, "Draft", "Saved revision " + w.revision);
		} else if (path === "/api/test") {
			check(input.revision === w.revision, "Test the latest saved draft.", 409);
			validate(w.draft);
			checkPhone(w.draft, w.workspaceId);
			const candidate: Release = {
				id: randomUUID(),
				at: new Date().toISOString(),
				number: (w.versions[0]?.number ?? 0) + 1,
				revision: w.revision,
				snapshot: w.draft,
				digest: hash(w.draft),
				...(w.draft.shopify ? { shopWorkspace: w.workspaceId } : {}),
				binding: binding(w.draft, w.workspaceId),
			};
			if (
				w.test?.revision === w.revision &&
				w.test.binding === candidate.binding
			)
				return;
			if (w.draft.knowledgeProvider === "openai") {
				check(
					(await identify(c, raw)).owner,
					"Only the installation owner can approve remote file uploads.",
					403,
				);
				return startIndex(c, w, candidate, input.uploadApproved);
			}
			permitted(candidate);
			w.test = candidate;
			await save(c, w, "Test", "Built private revision " + w.revision);
		} else if (path === "/api/publish") {
			const test = w.test;
			check(
				test &&
					test.id === id(input.testId) &&
					test.revision === w.revision &&
					test.digest === hash(w.draft),
				"Test the saved revision before publishing.",
				409,
			);
			await checkIndex(c, w, test);
			if (w.live?.id === test.id) return;
			check(
				input.activation === w.activation,
				"Live changed in another session. Refresh before continuing.",
				409,
			);
			const prior = w.versions.find((v) => v.id === test.id);
			if (prior) {
				select(w, await unpack(c, w.assistantId, prior));
			} else {
				const live = {
					...(await unpack(c, w.assistantId, test)),
					at: new Date().toISOString(),
				};
				select(w, live);
				w.versions.unshift(live);
				w.versions = w.versions.slice(0, 40);
			}
			await save(c, w, "Published", "Version " + test.number + " is live");
		} else if (path === "/api/rollback") {
			const previous = w.versions.find((v) => v.id === input.versionId);
			check(previous, "This version is unavailable.", 404);
			if (previous.id === w.live?.id) return;
			check(
				input.activation === w.activation,
				"Live changed in another session. Refresh before continuing.",
				409,
			);
			await checkIndex(c, w, previous);
			select(w, await unpack(c, w.assistantId, previous));
			await save(c, w, "Restored", "Version " + previous.number + " is live");
		} else if (path === "/api/disable") {
			if (!w.live) return;
			check(
				input.activation === w.activation,
				"Live changed in another session. Refresh before continuing.",
				409,
			);
			select(w, null);
			await save(c, w, "Disabled", "The website and channel are offline");
		} else check(false, "Route not found.", 404);
	});
	return state(raw);
}
