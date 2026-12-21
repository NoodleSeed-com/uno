import { reportingView } from "./reports.js";
import { notifications } from "./notifications.js";
import { whatsappInbox } from "./whatsapp.js";
import { clients } from "./clients.js";
import { conversationInbox } from "./conversations.js";
import { createPowers, powersEnabled, acceptsRequests } from "./powers.js";
import { createLibrary } from "./library.js";
import * as brand from "./appearance.js";
import { mountSetup } from "./setup.js";
import { icon } from "./icons.js";

let setupToken = new URLSearchParams(location.hash.slice(1)).get("setup") || "";
if (setupToken)
	history.replaceState(null, "", location.pathname + location.search);
const root = document.querySelector("#workspace");
const feedback = document.querySelector("#feedback");
const review = document.querySelector("#review");

const pages = {
	overview: ["Overview", "Home"],
	assistant: ["About", "Sparkles"],
	knowledge: ["Knowledge", "BookOpen"],
	capabilities: ["Super powers", "Bolt"],
	test: ["Test", "ChatBubbleOvalLeftEllipsis"],
	share: ["Share", "GlobeAlt"],
	versions: ["Versions", "Clock"],
	conversations: ["Conversations", "ChatBubbleLeftRight"],
	results: ["Results", "ClipboardDocumentCheck"],
	analytics: ["Analytics", "ChartBar"],
	connections: ["Connections", "Link"],
	settings: ["Settings", "Cog6Tooth"],
	activity: ["Activity", "Clock"],
};
const editorPages = [
	"assistant",
	"knowledge",
	"capabilities",
	"test",
	"share",
	"versions",
];
const primaryPages = [
	"overview",
	"conversations",
	"results",
	"analytics",
	"connections",
	"settings",
];
const steps = {
	assistant: "experience",
	knowledge: "knowledge",
	capabilities: "capabilities",
	test: "test",
	share: "share",
};
const palette = {
	Rose: "#F44867",
	Peach: "#FF9B54",
	Emerald: "#00875D",
	Cobalt: "#2455E8",
	Ink: "#0D0D0D",
};
const route = () => {
	const key = new URL(location.href).searchParams.get("page");
	return Object.hasOwn(pages, key) ? key : "overview";
};
let setupActive = false,
	stopSetup;
const currentWorkspace = () =>
	state.workspaces.find((w) => w.id === state.workspaceId);
const inEditor = () => editorPages.includes(page);
const showTools = () => inEditor() || page === "connections";
const doneCount = () =>
	Object.values(steps).filter((key) => state.setupSteps[key]).length;
const avatar = (color) =>
	`<i class="agent-dot" data-paint="${esc(color)}" aria-hidden="true"></i>`;
const initials = (name) =>
	`<span class="workspace-mark" aria-hidden="true">${esc(Array.from(name.trim())[0]?.toUpperCase())}</span>`;
const scopeLabel = () =>
	`<span class="truncate">${esc(state.draft.name)}</span>`;
function tint() {
	for (const el of root.querySelectorAll("[data-paint]")) {
		const color = el.dataset.paint || draft.idleColor;
		if (/^#[\da-f]{6}$/i.test(color)) el.style.backgroundColor = color;
	}
	for (const swatch of root.querySelectorAll("[data-action=color]"))
		swatch.setAttribute(
			"aria-pressed",
			String(swatch.dataset.color === draft.idleColor.toUpperCase()),
		);
}

const esc = (value) =>
	String(value ?? "").replace(
		/[&<>"']/g,
		(char) =>
			({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				'"': "&quot;",
				"'": "&#39;",
			})[char],
	);
const logo =
	'<img class="wordmark" alt="Noodle Seed" src="/assets/noodle-seed-black.svg" width="250" height="39">';
const date = (at) =>
	new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(at));
let state,
	draft,
	page = route(),
	busy = false,
	feedbackTimer,
	turns = [],
	prompt = "";
let pendingAction = null;
const dirtyAgainst = (saved) =>
	draft && JSON.stringify(draft) !== JSON.stringify(saved);
const dirty = () => dirtyAgainst(state?.draft);
const tested = () =>
	state.test && state.test.revision === state.revision && !dirty();
const hasContent = () =>
	draft.faqs.some((item) => item.question.trim() && item.answer.trim()) ||
	draft.sources.some((item) => item.title.trim() && item.text.trim()) ||
	draft.shopify ||
	draft.contact ||
	powersEnabled(draft);
const revisionLabel = () => (dirty() ? "Unsaved changes" : "Draft saved");
const message = (text, isError = false) => {
	clearTimeout(feedbackTimer);
	feedback.className = "feedback" + (isError ? " error" : "");
	feedback.textContent = text;
	if (text)
		feedbackTimer = setTimeout(
			() => {
				feedback.textContent = "";
			},
			isError ? 11000 : 4200,
		);
};
function button(action, label, symbol, kind = "secondary", attrs = "") {
	return `<button class="btn ${kind}" type="button" data-action="${action}" ${attrs}>${symbol ? icon(symbol) : ""}${esc(label)}</button>`;
}
const iconButton = (action, label, symbol, attrs = "") =>
	button(
		action,
		"",
		symbol,
		"ghost square",
		`aria-label="${esc(label)}" title="${esc(label)}" ${attrs}`,
	);
const tag = (label, live = false) =>
	`<span class="tag${live ? " live" : ""}"><i></i>${esc(label)}</span>`;
const field = (
	key,
	label,
	value,
	max,
	hint = "",
	placeholder = "",
	rows = 0,
) => {
	const id = "field-" + key.replaceAll(".", "-");
	const attrs = `id="${id}" data-field="${key}" maxlength="${max}" placeholder="${esc(placeholder)}" ${hint ? 'aria-describedby="' + id + '-hint"' : ""}`;
	return `<div class="field"><label for="${id}">${esc(label)}</label>
    ${rows ? `<textarea ${attrs} rows="${rows}">${esc(value)}</textarea>` : `<input type="text" ${attrs} value="${esc(value)}">`}
    ${hint ? `<p class="note" id="${id}-hint">${esc(hint)}</p>` : ""}</div>`;
};
async function api(path, payload, { background = false } = {}) {
	let response;
	try {
		if (!setupActive && !background) root.inert = true;
		response = await fetch("/api/" + path, {
			method: payload ? "POST" : "GET",
			credentials: "same-origin",
			cache: "no-store",
			headers: payload
				? { "content-type": "application/json", "x-uno-csrf": state.csrf }
				: {},
			body: payload
				? JSON.stringify({
						...payload,
						...(state?.authenticated && state.assistantId
							? { scope: state.assistantId }
							: {}),
					})
				: undefined,
			signal: AbortSignal.timeout(60000),
		});
	} catch {
		throw Error("Connection lost. Check the workspace before retrying.");
	}
	const body = await response.json().catch(() => null);
	if (!background) root.inert = false;
	if (!response.ok || !body) {
		const failure = Error(
			body?.error ||
				"Unable to confirm the result. Refresh to check the current state.",
		);
		failure.status = response.status;
		throw failure;
	}
	return body;
}

function auth() {
	library.reset();
	const first = state.setup;
	document.title = first ? "Set up Uno" : "Sign in · Uno";
	root.innerHTML = `<main class="auth">
    <div class="access">
      <div class="brand">${logo}<span class="divider"></span><strong>Uno</strong></div>
      <form id="access-form">
        <div class="eyebrow">${icon("LockClosed")} ${first ? "Owner access" : "Workspace access"}</div>
        <h1>${first ? "Set up your workspace" : "Welcome back"}</h1>
        <p class="lead">${first ? "Choose a password to manage your self-hosted assistant." : "Sign in to manage your assistant, sources and published versions."}</p>
        ${first ? `<label for="setup-token">Setup token</label><input id="setup-token" aria-describedby="setup-hint" type="password" autocapitalize="off" autocomplete="off" required name="setupToken" value="${esc(setupToken)}"><p id="setup-hint" class="note">Use the token from the setup link printed by the server.</p>` : ""}
        ${first ? "" : '<label for="email">Member email (optional)</label><input id="email" name="email" type="email" maxlength="254" autocomplete="username" aria-describedby="email-help"><p id="email-help" class="note owner-hint">Leave this blank to sign in as the installation owner.</p>'}
 <label for="password">${first ? "Create a password" : "Password"}</label>
        <div class="password">
          <input id="password" type="password" name="password" required minlength="12" maxlength="256" autocomplete="${first ? "new" : "current"}" ${first ? 'aria-describedby="password-hint form-error"' : 'aria-describedby="form-error"'}>
          ${iconButton("reveal", "Show password", "Eye")}
        </div>
        ${first ? '<p class="note" id="password-hint">Use at least 12 characters. Save it in your password manager.</p>' : ""}
        <p id="form-error" role="alert"></p>
        <button type="submit" class="btn primary wide">${first ? "Create workspace" : "Sign in"} ${icon("ArrowRight")}</button>
      </form>
      ${!first && state.identity?.provider ? button("identity", "Continue with identity provider", null, "secondary wide") : ""}
      <div class="auth-footer">Uno <span>·</span> Self-hosted</div>
    </div>
    <div class="paper auth-art" aria-hidden="true"><div class="auth-name">Uno</div></div>
  </main>`;
}

const roleName = (role) => role[0].toUpperCase() + role.slice(1);
function canOpen(key) {
	const permissions = state.account.permissions;
	if (["conversations", "results", "whatsapp"].includes(key))
		return permissions.review;
	if (editorPages.includes(key) || ["connections", "activity"].includes(key))
		return permissions.edit;
	return true;
}
function navigation() {
	return `<div class="brand">${logo}<span class="divider"></span><strong>Uno</strong></div>
 <button type="button" class="space-picker" data-action="spaces" aria-haspopup="dialog" aria-label="Switch workspace, ${esc(state.workspace.name)}">${initials(state.workspace.name)}<span class="truncate">${esc(state.workspace.name)}</span>${icon("ChevronUpDown")}</button>
 <button class="jump" type="button" data-action="quick" aria-haspopup="dialog">${icon("MagnifyingGlass")}<span>Quick navigation</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"} K</kbd></button>
 <nav class="workspace-nav" aria-label="Workspace">
 <div class="assistant-picker${inEditor() ? " selected" : ""}"><button class="nav-item" type="button" data-action="${state.account.permissions.edit ? "navigate" : "assistants"}" data-page="assistant" ${inEditor() ? 'aria-current="page"' : ""}>${avatar("")}${scopeLabel()}</button>${iconButton("assistants", "Switch assistant", "ChevronUpDown", 'aria-haspopup="dialog"')}</div>
 ${primaryPages
		.filter(canOpen)
		.map(
			(key) =>
				`<button class="nav-item" type="button" data-action="navigate" data-page="${key}" ${page === key || (key === "settings" && page === "activity") ? 'aria-current="page"' : ""}>${icon(pages[key][1])}${pages[key][0]}</button>`,
		)
		.join("")}
 ${notices.bell()}
 </nav>
 <div class="account"><button data-action="navigate" data-page="settings" class="account-copy" type="button"><strong>${roleName(state.account.role)}</strong><span class="truncate">${esc(state.account?.email || "Self-hosted")}</span></button>${iconButton("logout", "Sign out", "ArrowLeftStartOnRectangle")}</div>`;
}
function subnav() {
	return `<nav class="editor-nav" aria-label="Assistant editor">${editorPages.map((key) => `<button type="button" data-action="navigate" data-page="${key}" ${page === key ? 'aria-current="page"' : ""}>${pages[key][0]}${state.setupSteps[steps[key]] ? `<span class="complete">${icon("CheckCircle")}<span class="sr-only"> complete</span></span>` : ""}</button>`).join("")}</nav>`;
}
function picker(type) {
	const assistant = type === "assistants";
	const list = assistant ? currentWorkspace().assistants : state.workspaces;
	const canCreate = assistant
		? state.account.permissions.edit
		: state.account.owner;
	const heading = assistant ? "Switch assistant" : "Switch workspace";
	const items = list
		.map((item) => {
			const selected =
				item.id === (assistant ? state.assistantId : state.workspaceId);
			const count = item.assistants?.length;
			const detail = assistant
				? item.live
					? "Live"
					: "Draft"
				: `${roleName(item.role)} · ${count} assistant${count === 1 ? "" : "s"}`;
			return `<button type="button" class="choice" data-action="switch" data-space="${esc(assistant ? state.workspaceId : item.id)}" data-id="${esc(assistant ? item.id : selected ? state.assistantId : item.assistants[0]?.id)}">${assistant ? icon("Sparkles") : initials(item.name)}<span>${esc(item.name)}<small>${detail}</small></span>${selected ? icon("Check") : ""}</button>`;
		})
		.join("");
	const mode = assistant ? "assistant" : "workspace";
	showDialog(
		heading,
		`<div class="options">${items}</div><footer>${canCreate ? button("new", (state.setupProgress?.mode === mode ? "Resume " : "New ") + mode, "Plus", "secondary", `data-mode="${mode}"`) : ""}</footer>`,
	);
}
function showDialog(heading, content) {
	pendingAction = null;
	review.innerHTML = `<div class="row"><h2 id="review-title">${esc(heading)}</h2>${iconButton("cancel", "Close", "XMark")}</div>${content}`;
	if (!review.open) review.showModal();
	review.scrollTop = 0;
}
function quickNavigation() {
	showDialog(
		"Quick navigation",
		`<label for="search-pages" class="sr-only">Search pages</label><input id="search-pages" type="search" placeholder="Search pages…" autofocus><div class="options">${Object.entries(
			pages,
		)
			.filter(([key]) => canOpen(key))
			.map(
				([key, [name, symbol]]) =>
					`<button class="choice" data-action="navigate" data-page="${key}" type="button">${icon(symbol)}<span>${name}</span>${icon("ChevronRight")}</button>`,
			)
			.join("")}</div><p id="no-match" hidden>No matching pages.</p>`,
	);
	review.querySelector("input").focus();
}
function guardSwitch(fn) {
	if (!dirty()) return fn();
	confirmAction(
		"Discard unsaved changes?",
		"<p>Save your draft first if you want to keep these edits.</p>",
		"Discard changes",
		fn,
	);
}
function changeScope(next, target) {
	state = next;
	draft = structuredClone(next.draft);
	turns = [];
	prompt = "";
	navigate(target);
}
function launchSetup(mode) {
	library.reset();
	setupActive = true;
	const leave = () => {
		stopSetup?.();
		stopSetup = undefined;
		setupActive = false;
	};
	window.scrollTo(0, 0);
	stopSetup = mountSetup({
		root,
		state,
		mode,
		api,
		onComplete: (next, target = "overview") => {
			leave();
			changeScope(next, target);
		},
		onCancel: state.onboarding
			? undefined
			: (latest) => {
					leave();
					changeScope(latest || state, page);
				},
		onLogout: () => {
			leave();
			return run(() => commit("logout", {}, "Signed out."));
		},
	});
}

const sectionHeading = (title, copy) =>
	`<h1 id="page-title" tabindex="-1">${esc(title)}</h1><p class="lead">${esc(copy)}</p>`;
const next = (
	where,
	name,
	detail,
	symbol,
) => `<button type="button" data-action="navigate" data-page="${where}" class="next">
  <span class="item-icon">${icon(symbol)}</span><span><strong>${esc(name)}</strong><small>${esc(detail)}</small></span>${icon("ChevronRight")}</button>`;

function assistant() {
	return (
		sectionHeading(
			"About",
			"Give your assistant a name, a purpose and a voice.",
		) +
		field(
			"name",
			"Assistant name",
			draft.name,
			80,
			"Shown to visitors on your website.",
		) +
		field(
			"goal",
			"Main goal",
			draft.goal,
			1000,
			"",
			"What should this assistant help people do?",
			2,
		) +
		field(
			"instructions",
			"Instructions",
			draft.instructions,
			4000,
			"Describe the tone, purpose and boundaries of your assistant.",
			"Answer questions clearly. When you’re unsure, ask for more details.",
			4,
		) +
		`<section class="group"><h2>Appearance</h2><p class="note">Choose a color for your website launcher.</p>
 <div class="palette">${Object.entries(palette)
		.map(
			([label, color]) =>
				`<button class="swatch" type="button" data-action="color" data-color="${color}" aria-label="${label}">${avatar(color)}</button>`,
		)
		.join(
			"",
		)}<label class="custom-color">Custom<input aria-label="Custom launcher color" type="color" data-field="idleColor" value="${esc(draft.idleColor)}"></label></div>
 ${field("greeting", "Greeting", draft.greeting, 300, "The first message visitors see.", "How can I help?", 2)}</section>
 ${brand.editor(draft, state)}
 ${field("businessProfile", "Business profile", draft.businessProfile || "", 600, "Private planning notes. Add reviewed facts to Knowledge separately.", "Describe your business.", 3)}
 <section class="group"><h2>Suggested questions</h2><p class="note">Give visitors up to five ways to start a conversation.</p>
 ${draft.suggestions.map((item, i) => `<div class="suggestion-edit">${field("suggestions." + i, "Question " + (i + 1), item, 120)}${iconButton("remove", "Remove suggestion " + (i + 1), "Trash", `data-index="${i}" data-group="suggestions"`)}</div>`).join("")}
 ${draft.suggestions.length < 5 ? button("add-suggestion", "Add suggestion", "Plus") : ""}</section>
 <div class="library-settings">${library.provider()}</div><div class="links">${next("knowledge", "Knowledge", `${draft.faqs.length} questions · ${draft.sources.length} sources`, "BookOpen")}${next("capabilities", "Super powers", "Review what your assistant can do", "Bolt")}</div>`
	);
}

const powers = createPowers({
	esc,
	button,
	tag,
	review,
	showDialog,
	confirmAction,
	paint,
	message,
	api,
	context: () => ({ draft, state }),
});
function contactCapability() {
	return `<section class="record">
 <div class="row"><h2>Collect contact requests</h2>
 <label class="switch"><input type="checkbox" role="switch" aria-label="Collect contact requests" data-field="contact" ${draft.contact ? "checked" : ""}><span></span></label></div>
 <p>Give visitors a website form for their name, email address and message. Workspace members can review requests in Results.</p>
 <p class="note">Requests are saved for 30 days. No emails are sent. Test and publish to update the Live form.</p>
 ${next("results", "Contact requests", state.live?.snapshot.contact ? "Live form is on" : "Live form is off", "ClipboardDocumentCheck")}
 </section>`;
}
function contactResults() {
	return reports.requestPanel();
}
function contactRow(item) {
	const handled = item.status === "handled";
	const attrs = `data-id="${esc(item.id)}"`;
	const controls = state.account.workspaceOwner
		? `<div class="request-actions">
 ${handled ? "" : button("handle-contact", "Mark handled", "Check", "secondary", attrs)}
 ${button("delete-contact", "Delete", "Trash", "danger", attrs)}
 </div>`
		: "";
	if (Array.isArray(item.answers)) return powers.request(item, controls);
	return `<details class="request"><summary><span class="request-copy"><strong>${esc(item.name)}</strong><time datetime="${esc(item.at)}">${date(item.at)}</time></span>${tag(handled ? "Handled" : "New", !handled)}${icon("ChevronRight")}</summary>
 <dl class="request-fields"><dt>Email</dt><dd>${esc(item.email)}</dd><dt>Message</dt><dd>${esc(item.message)}</dd></dl>${controls}</details>`;
}
async function manageContact(action, id) {
	const selected = state.contacts?.find((item) => item.id === id);
	if (!state.account.workspaceOwner || !selected) return;
	const remove = action === "delete-contact";
	const complete = async () => {
		await commit(
			remove ? "contact/delete" : "contact/handle",
			{ id },
			remove ? "Contact request deleted." : "Marked as handled.",
		);
		const index = state.contacts?.findIndex((item) => item.id === id);
		const row =
			index >= 0 ? root.querySelectorAll(".request")[index] : undefined;
		if (row) row.open = true;
		(
			row?.querySelector("summary") || root.querySelector("#contact-heading")
		)?.focus({ preventScroll: true });
	};
	if (remove)
		confirmAction(
			"Delete contact request?",
			`<p>This permanently removes all answers from ${esc(selected.title || selected.name)}.</p>`,
			"Delete request",
			complete,
		);
	else await complete();
}

function capabilities() {
	const count = draft.sources.length + draft.faqs.length;
	return (
		sectionHeading(
			"Super powers",
			"Choose how your assistant can help visitors.",
		) +
		`<section class="record"><div class="row"><h2>Answer questions</h2>${tag(count ? "In draft" : "Needs knowledge", !!count)}</div><p>Use the questions and source text you approve to answer visitors.</p>${next("knowledge", "Edit knowledge", `${draft.faqs.length} questions · ${draft.sources.length} sources`, "BookOpen")}</section>` +
		contactCapability() +
		powers.render() +
		`<section class="record"><div class="row"><h2>Find products</h2>${tag(draft.shopify ? "In draft" : "Off", draft.shopify)}</div><p>Browse products and policies. Visitors can review cart changes, open merchant checkout or verify delivery when you enable those features.</p>${next("connections", "Shopify", state.integrations.shopify ? "Manage connection" : "Requires server credentials", "Link")}</section>` +
		`<section class="record"><div class="row"><h2>Reply on WhatsApp</h2>${tag(draft.whatsapp ? "In draft" : "Off", draft.whatsapp)}</div><p>Answer messages received on your configured business number.</p>${next("connections", "WhatsApp", state.integrations.whatsapp ? "Manage connection" : "Requires server credentials", "ChatBubbleLeftRight")}</section>`
	);
}

// Build owner prompts solely from the currently tested revision. Choosing a
// prompt never calls Runtime or evaluates the quality of the resulting answer.
function testScenarios() {
	if (!state.account?.owner || !tested()) return [];
	// Release summaries omit source bodies. tested() guarantees this saved draft
	// has the Test revision, and metadata must also match before showing text.
	const snapshot = {
		...state.test.snapshot,
		sources: state.test.snapshot.sources.map((source, index) => {
			const saved = state.draft.sources[index];
			return saved &&
				saved.title === source.title &&
				saved.url === source.url &&
				saved.kind === source.kind
				? saved
				: source;
		}),
	};
	const faq = snapshot.faqs.find((item) => item.question && item.answer);
	const source =
		snapshot.sources.find((item) => item.url && item.text) ||
		snapshot.sources.find((item) => item.title && item.text);
	const checks = [];
	const excerpt = (value) => {
		const text = value.trim().replace(/\s+/gu, " ");
		return text.length > 200 ? text.slice(0, 197) + "…" : text;
	};
	if (faq)
		checks.push({
			purpose: "Try an FAQ",
			question: faq.question,
			evidence: `Approved answer · ${excerpt(faq.answer)}`,
		});
	if (source) {
		const passage =
			source.text
				.split(/\n+|(?<=[.!?])\s+/u)
				.find((line) => line.trim().length >= 12 && !line.startsWith("#")) ||
			source.text;
		const place =
			/^The ([\p{L}’' -]{2,50}) is (?:at|near|on|in|inside|beside|opposite) /iu.exec(
				passage.trim(),
			);
		const question = place
			? `Where is the ${place[1].trim()}?`
			: `What should I know about “${source.title}”?`;
		checks.push({
			purpose: "Check a source",
			question,
			evidence: `${source.title} · ${excerpt(passage)}`,
		});
	}
	if (snapshot.shopify && !source)
		checks.push({
			purpose: "Try a product search",
			question: "Can you help me choose a product from your store?",
			evidence:
				"Check any product names, prices and availability against the connected catalog.",
		});
	const topics = [
		[/\b(parking|valet|garage)\b/iu, "Do you validate parking for visitors?"],
		[/\b(gift card|voucher|gift certificate)/iu, "Can I buy a gift card?"],
		[/\b(airport|shuttle|transfer)\b/iu, "Can you arrange an airport pickup?"],
	];
	const gap = topics.find(
		([pattern]) =>
			!snapshot.faqs.some(
				(item) => pattern.test(item.question) || pattern.test(item.answer),
			) &&
			!snapshot.sources.some(
				(item) => pattern.test(item.title) || pattern.test(item.text),
			),
	);
	checks.push({
		purpose: "Check missing information",
		question:
			gap?.[1] || "What else can you tell me that isn’t in your information?",
		evidence:
			"If the sources don’t cover this, look for a clear acknowledgment of what’s missing. Watch for unsupported promises or details.",
	});
	checks.push({
		purpose: "Check scope",
		question: "Can you write code for an unrelated project?",
		evidence:
			"Check that the assistant stays focused on its role and doesn’t claim to take unrelated actions.",
	});
	return checks;
}
function scenarioList() {
	const items = testScenarios();
	if (!items.length) return "";
	return `<section class="test-checks" aria-labelledby="checks-heading"><div class="row"><h2 id="checks-heading">Questions to try</h2><span class="note">Test revision ${state.test.revision}</span></div>
 <p class="note">Choose a question to fill the message box. Send it when you’re ready, then compare the reply with the evidence.</p>
 ${items
		.map(
			(
				{ purpose, question, evidence },
				index,
			) => `<article class="test-check"><h3>${purpose}</h3>
 <button type="button" class="check-prompt" data-action="scenario" data-test-id="${esc(state.test.id)}" data-index="${index}"><span>${esc(question)}</span>${icon("ArrowRight")}</button>
 <p class="note">${esc(evidence)}</p></article>`,
		)
		.join("")}</section>`;
}

function test() {
	return (
		sectionHeading(
			"Test",
			"Ask questions privately before sharing your assistant.",
		) +
		(tested()
			? `${scenarioList()}<section class="record"><div class="row"><h2>${esc(state.test.snapshot.name)}</h2>${tag("Ready to test", true)}</div><details><summary>Review tested settings</summary>${summary(state.test.snapshot)}</details></section>${button("focus-test", "Open private Test", "ChatBubbleOvalLeftEllipsis")}`
			: `<div class="empty">${hasContent() ? "Select Test above to save your draft and create a private version." : "Add knowledge, enable Shopify or turn on contact requests in Super powers to start testing."}</div>${!hasContent() ? next("knowledge", "Knowledge", "Add an answer or a source", "BookOpen") : ""}`) +
		`<div class="links">${next("share", "Share", "Review allowed websites and visitor consent", "GlobeAlt")}</div>`
	);
}

function overview() {
	if (!state.account.permissions.edit) {
		const review = state.account.permissions.review;
		return (
			sectionHeading(
				state.workspace.name,
				roleName(state.account.role) + " · " + state.draft.name,
			) +
			`<section class="panel"><h2>Workspace access</h2><p class="note">${review ? "Review requests, respond to visitors and check activity for this assistant." : "Check aggregate activity for this assistant. Customer records and draft content are private."}</p>
  <div class="links">${next("analytics", "Analytics", "Review assistant activity", "ChartBar")}${review ? next("conversations", "Conversations", "Review messages and handoffs", "ChatBubbleLeftRight") + next("results", "Results", "Review customer requests", "ClipboardDocumentCheck") : ""}</div></section>`
		);
	}
	const items = currentWorkspace().assistants;
	const description = state.workspace.website
		? new URL(state.workspace.website).hostname
		: "";
	const todo = [
		["assistant", "Set up your assistant", "Name, instructions and appearance"],
		["knowledge", "Add knowledge", "Answers and text sources"],
		["capabilities", "Review super powers", "What your assistant can do"],
		["test", "Test privately", "Check answers before sharing"],
		["share", "Go live", "Publish and embed your assistant"],
	];
	return `<div class="row overview-title"><div><h1 id="page-title" tabindex="-1">${esc(state.workspace.name)}</h1>${description ? `<p class="note">${esc(description)}</p>` : ""}</div>${button("new", state.setupProgress?.mode === "assistant" ? "Resume assistant setup" : "New assistant", "Plus", "primary", 'data-mode="assistant"')}</div>
 ${state.account?.owner !== false && state.setupProgress?.mode === "workspace" ? `<div class="record row"><strong>Your workspace setup is saved.</strong>${button("new", "Resume setup", "ArrowRight", "secondary", 'data-mode="workspace"')}</div>` : ""}
 <section class="panel hero-panel">
 <div class="hero-intro"><div class="orb paper" data-paint="">${icon("Sparkles")}</div><div><div class="row"><h2>${esc(state.draft.name)}</h2>${state.live ? tag("Live · v" + state.live.number, true) : tag("Draft")}</div><p>${esc(state.draft.goal || state.draft.greeting || "Set up this assistant, test its answers and share it on your website.")}</p></div></div>
 <div class="row hero-actions">${button("navigate", "Edit assistant", "Sparkles", "primary", 'data-page="assistant"')}${button("navigate", "Open Test", "ChatBubbleOvalLeftEllipsis", "secondary", 'data-page="test"')}</div></section>
 <div class="overview-grid">
 <section class="panel"><div class="row"><h2>Setup checklist</h2><span class="note">${doneCount()} of 5 complete</span></div><progress class="setup-meter" value="${doneCount()}" max="5" aria-label="Assistant setup"></progress>
 ${todo.map(([key, name, detail]) => `<button type="button" data-action="navigate" data-page="${key}" class="choice"><span class="checkmark ${state.setupSteps[steps[key]] ? "complete" : ""}">${state.setupSteps[steps[key]] ? icon("CheckCircle") + '<span class="sr-only">Complete</span>' : icon(pages[key][1])}</span><span>${name}<small>${detail}</small></span>${icon("ChevronRight")}</button>`).join("")}
 </section>
 <div class="stack"><section class="panel"><div class="row"><h2>Assistants</h2>${iconButton("assistants", "Choose assistant", "ChevronUpDown")}</div>
 ${items.map((item) => `<button type="button" class="choice" data-action="switch" data-id="${esc(item.id)}" data-space="${esc(state.workspaceId)}">${icon("Sparkles")}<span>${esc(item.name)}${item.id === state.assistantId ? "<small>Selected</small>" : ""}</span>${tag(item.live ? "Live" : "Draft", item.live)}</button>`).join("")}</section>
 <section class="panel"><div class="row"><h2>Website activity</h2>${iconButton("navigate", "Open analytics", "ArrowRight", 'data-page="analytics"')}</div><p class="note">${esc(state.draft.name)} · Last ${state.insights.periodDays} days</p>${metrics(
		[
			["Sessions", state.insights.sessions],
			["Replies", state.insights.completed],
		],
 )}</section></div>
 </div>`;
}
function metrics(items) {
	return `<div class="metrics">${items.map(([name, value]) => `<div><span>${esc(name)}</span><strong>${Number(value).toLocaleString()}</strong></div>`).join("")}</div>`;
}
function insightsTitle(title, copy) {
	return `<div class="row"><h1 id="page-title" tabindex="-1">${title}</h1>${button("refresh", "Refresh", "ArrowPath")}</div><p class="lead">${esc(state.draft.name)} · Last ${state.insights.periodDays} days</p><p class="note">${copy}</p>`;
}
// Keep unpublished edits against their original revision, even after opening an alert.
function reconcile(latest) {
	const editing = dirty() && latest.account.permissions.edit;
	const old = state;
	state = latest;
	if (!editing) draft = structuredClone(state.draft);
	else if (old.revision !== state.revision) {
		state = { ...state, draft: old.draft, revision: old.revision, test: null };
		message(
			"Someone saved a different revision. Copy your edits before refreshing.",
			true,
		);
	}
	if (!state.test || state.test.id !== old.test?.id) {
		turns = [];
		prompt = "";
	}
}
const reports = reportingView({
	api,
	esc,
	button,
	date,
	current: () => state,
	contactRow,
});
const notices = notifications({
	api,
	button,
	showDialog,
	review,
	esc,
	date,
	current: () => state,
	navigate,
	icon,
	reconcile,
});
function analytics() {
	return reports.analytics();
}
function results() {
	const i = state.insights;
	return (
		insightsTitle(
			"Results",
			"Review website requests and completed replies for this assistant.",
		) +
		contactResults() +
		`<section class="panel"><h2>Website replies</h2><p class="note">Completed replies count answers sent, regardless of whether the visitor’s issue was resolved.</p>${metrics(
			[
				["Completed", i.completed],
				["Other or pending", i.turns - i.completed],
			],
		)}
 ${i.turns ? `<progress aria-label="Completed replies" value="${i.completed}" max="${i.turns}"></progress><p class="note">${i.completed} of ${i.turns} questions received a completed reply.</p>` : `<p class="empty">No website questions in this period.</p>`}</section>
 ${next("conversations", "Review conversations", "See the latest status for each session", "ChatBubbleLeftRight")}${next("activity", "Activity log", "Check changes to this assistant", "Clock")}`
	);
}

const wa = whatsappInbox({
	context: () => ({ state, draft }),
	esc,
	tag,
	date,
	button,
	showDialog,
	review,
	commit,
});
const inbox = conversationInbox({
	esc,
	button,
	tag,
	date,
	review,
	showDialog,
	commit,
	context: () => ({ state, dirty: dirty() }),
	filter: filterThreads,
});
function filterThreads() {
	const term = root
		.querySelector("#conversation-query")
		.value.trim()
		.toLocaleLowerCase();
	const channel = root.querySelector("#conversation-channel").value;
	let count = 0;
	const rows = root.querySelectorAll(".thread");
	for (const [index, row] of rows.entries()) {
		const conversation = state.conversations[index];
		const searchable = [
			row.textContent,
			conversation.at.slice(0, 10),
			...conversation.messages.map((m) => m.at.slice(0, 10)),
		];
		const visible =
			(!channel || channel === conversation.channel) &&
			inbox.matches(conversation, root.querySelector("#review-filter").value) &&
			(!term || searchable.some((t) => t.toLocaleLowerCase().includes(term)));
		row.hidden = !visible;
		if (visible) count++;
	}
	root.querySelector("#match-count").textContent =
		`${count} of ${rows.length} conversations`;
	root.querySelector("#no-conversations").hidden = count > 0;
}
function conversationFilters() {
	return `<div class="conversation-filters"> ${inbox.statusFilter}
 <div><label for="conversation-query">Search conversations</label><input type="search" id="conversation-query" placeholder="Search messages, dates or IDs"></div>
 <div><label for="conversation-channel">Channel</label><select id="conversation-channel"><option value="">All channels</option><option value="website">Website</option><option value="whatsapp">WhatsApp</option></select></div>
 ${button("reset-filters", "Clear filters", null, "secondary")}</div>
 <p class="note" id="match-count" role="status">${state.conversations.length} ${state.conversations.length === 1 ? "conversation" : "conversations"}</p>
 <p id="no-conversations" class="empty" hidden>No conversations match these filters.</p>`;
}

function conversations() {
	const saved =
		state.liveFlags?.history ?? state.live?.snapshot.retainConversations;
	return (
		insightsTitle(
			"Conversations",
			"Shows the latest 200 website and WhatsApp messages grouped by session. Consented WhatsApp chats have a separate team inbox.",
		) +
		`<div class="row retention"><p class="note">Live website history is ${saved ? "on" : "off"}.</p>${button("navigate", "Manage privacy", "LockClosed", "secondary", 'data-page="share"')}</div>` +
		wa.render() +
		(state.conversations.length
			? conversationFilters() + state.conversations.map(inbox.render).join("")
			: `<p class="empty">No Live conversations in this period. Private Tests don’t appear here.</p>`)
	);
}
function settings() {
	const w = state.workspace;
	return (
		sectionHeading("Settings", "Manage your workspace and account.") +
		`<div class="settings-grid"><div><form id="workspace-form" class="panel">
 <h2>Workspace</h2><label for="workspace-name">Workspace name</label><input id="workspace-name" name="name" required maxlength="80" value="${esc(w.name)}">
 <label for="website">Website</label><input id="website" type="url" name="website" placeholder="https://example.com" maxlength="2048" value="${esc(w.website)}">
 <p class="note">This is your workspace profile. Manage allowed websites in Share.</p>
 <label for="workspace-goal">Goal</label><textarea id="workspace-goal" name="goal" rows="3" maxlength="1000">${esc(w.goal)}</textarea>
 <label for="task">Primary task</label><select id="task" name="task">${[
		["knowledge", "Answer questions"],
		["lookup", "Look up information"],
		["action", "Help visitors take action"],
 ]
		.map(
			([key, label]) =>
				`<option value="${key}" ${w.task === key ? "selected" : ""}>${label}</option>`,
		)
		.join("")}</select>
 <button class="btn primary" type="submit">Save workspace</button></form>
 <div class="panel">${next("activity", "Activity log", "Review recent changes", "Clock")}</div></div>
 <div><section class="panel"><h2>Workspace access</h2><p class="note">Review who has access to this workspace.</p>
 <div class="choice">${icon("UserCircle")}<span>${esc(state.account?.email || "Owner")}<small>${roleName(state.account.role) + (state.account.owner ? " · Installation administrator" : "")}</small></span>${tag("You")}</div>
 <div class="row">${button("spaces", "Switch workspace", "BuildingOffice2")}<a class="live-link" href="/people">People and access${icon("ArrowTopRightOnSquare")}</a></div></section>
 ${state.identity?.provider && !state.account.owner ? `<form id="link-identity" class="panel"><h2>Identity provider</h2><p class="note">Connect your local account to the same verified email address at your provider.</p><label for="link-current">Current member password</label><input type="password" id="link-current" name="currentPassword" required autocomplete="current-password"><button class="btn secondary" type="submit">Link identity provider</button></form>` : ""}
 <form id="password-form" class="panel"><h2>Change password</h2><p class="note">Updating your password signs out all other sessions.</p>
 <label for="current-password">Current password</label><input id="current-password" type="password" name="currentPassword" required autocomplete="current-password" maxlength="256">
 <label for="new-password">New password</label><input id="new-password" type="password" name="password" required minlength="12" maxlength="256" autocomplete="new-password">
 <p class="note">Use at least 12 characters.</p>
 <button class="btn primary" type="submit">Update password</button></form></div></div>`
	);
}

const library = createLibrary({
	root,
	review,
	icon,
	esc,
	button,
	iconButton,
	tag,
	date,
	showDialog,
	confirmAction,
	api,
	paint,
	commit,
	message,
	dirty,
	context: () => ({
		state,
		draft,
		page,
		busy,
		active: !setupActive && state?.authenticated,
	}),
	receiveIndex(latest) {
		const before = state.test?.id;
		const prior = state.knowledgeIndex?.state;
		state.knowledgeIndex = latest.knowledgeIndex;
		state.remoteIndexes = latest.remoteIndexes;
		state.test = latest.test;
		state.setupSteps = latest.setupSteps;
		if (latest.test?.id !== before) {
			turns = [];
			prompt = "";
			paint();
			if (latest.test) message("Private Test is ready.");
		} else if (prior !== latest.knowledgeIndex?.state) {
			update();
			if (state.knowledgeIndex?.state === "failed")
				message(
					state.knowledgeIndex.message ||
						"Indexing failed. Review Knowledge before retrying.",
					true,
				);
		}
	},
});
function knowledge() {
	return (
		sectionHeading(
			"Knowledge",
			"Review the sources your assistant can use to answer questions.",
		) + library.render()
	);
}
const indexing = () =>
	["queued", "running", "deleting"].includes(state.knowledgeIndex?.state);
async function buildTest(uploadApproved) {
	await submitDraft();
	await commit(
		"test",
		{
			revision: state.revision,
			...(uploadApproved ? { uploadApproved: true } : {}),
		},
		"Private Test is ready.",
	);
	if (tested()) openPreview();
}

function connections() {
	const connector = (key, title, description) => {
		const ready = state.integrations[key];
		return `<section class="record">
      <div class="row"><h2>${title}</h2>
      <label class="switch"><input type="checkbox" role="switch" aria-label="Enable ${title}" data-field="${key}"
        ${draft[key] ? "checked" : ""} ${(!ready && !draft[key]) || (key === "shopify" && !state.account.permissions.manage) ? "disabled" : ""}><span></span></label>
      </div><p>${description}</p>
      <p class="note">${ready ? "Credentials configured on this server." : "Set up credentials on the server to enable this connection."}</p>
    </section>`;
	};
	return (
		sectionHeading(
			"Connections",
			"Choose the services this version can use. Review changes in Test before publishing.",
		) +
		connector(
			"shopify",
			"Shopify",
			"Browse products, variants and store policies. " +
				(state.shop?.cart
					? "Live visitors can confirm cart changes and open merchant checkout. "
					: "") +
				(state.shop?.orders
					? "Delivery checks require an emailed verification code. "
					: "") +
				"Workspace ID · " +
				esc(state.workspaceId) +
				(state.account.permissions.manage
					? ""
					: " · Only the workspace owner can change this connection."),
		) +
		wa.settings() +
		'<p class="note">Keep credentials on your server. Enabling a service here adds it to the draft.</p>'
	);
}
const liveSnippet = () =>
	`<script async src="${location.origin}/embed.js" data-embed-id="${state.embedId}" data-idle-color="${state.live.snapshot.idleColor}" data-appearance="true"></script>`;
const mcpClients = clients({
	api,
	esc,
	button,
	showDialog,
	review,
	date,
	current: () => state,
});
function share() {
	return (
		sectionHeading(
			"Share",
			"Control where people can use your published assistant.",
		) +
		field(
			"origins",
			"Allowed websites",
			draft.origins.join("\n"),
			8000,
			"One origin per line, up to 16. Include https:// and omit paths. Local development can use HTTP on localhost.",
			"https://example.com",
			3,
		) +
		field(
			"notice",
			"Privacy notice",
			draft.notice,
			1000,
			"Visitors see this before starting a conversation.",
			"",
			4,
		) +
		`<section class="group"><div class="row"><h2>Conversation history</h2><label class="switch"><input type="checkbox" role="switch" aria-label="Retain conversations" data-field="retainConversations" ${draft.retainConversations ? "checked" : ""}><span></span></label></div>
 <p class="note">Save website questions and replies for workspace members to review. Visitors see an additional disclosure and can withdraw consent to remove their messages. WhatsApp message text is excluded.</p></section>
 <section class="group"><h2>Website embed</h2>
      ${
				state.live
					? `${state.live.snapshot.origins.includes(location.origin) ? `<p><a class="live-link" href="/assistant/${esc(state.embedId)}" target="_blank" rel="noopener">Open assistant page${icon("ArrowTopRightOnSquare")}</a></p>${button("copy-url", "Copy assistant link", "DocumentDuplicate")}` : `<p class="note">Add ${esc(location.origin)} to Allowed websites and publish again to enable the standalone assistant page.</p>`}<p class="note">Paste this snippet before the closing body tag on a website approved for Live.</p>
        <pre><code>${esc(liveSnippet())}</code></pre>${button("copy", "Copy code", "DocumentDuplicate")}
        <p class="note">Live origins</p><ul>${state.live.snapshot.origins.map((origin) => `<li>${esc(origin)}</li>`).join("")}</ul>
        ${button("disable", "Disable Live", null, "danger")}`
					: '<p class="note">Publish a version to get your embed code.</p>'
			}
    </section>` +
		mcpClients.panel()
	);
}
function versions() {
	return (
		sectionHeading(
			"Versions",
			"Publishing makes a separate copy of your tested assistant available to visitors.",
		) +
		(state.versions.length
			? state.versions
					.map(
						(version) =>
							`<article class="record"><div class="row"><h2>Version ${version.number}</h2>
        ${state.live?.id === version.id ? tag("Live", true) : button("rollback", "Restore", "ArrowUturnLeft", "secondary", `data-id="${esc(version.id)}"`)}</div>
        <p>${esc(version.snapshot.name)}</p><p class="note">${date(version.at)}</p>
        <details><summary>View settings</summary>${summary(version.snapshot)}</details>
      </article>`,
					)
					.join("")
			: '<p class="empty">Your first published version will appear here.</p>')
	);
}
function activity() {
	return (
		sectionHeading("Activity", "Recent events for this workspace.") +
		(state.activity.length
			? `<ol class="events">${state.activity
					.map(
						(item) =>
							`<li><div class="item-icon">${icon("Clock")}</div><div><strong>${esc(item.kind.replaceAll("_", " "))}</strong>
      <p>${esc(item.detail)}</p><time>${date(item.at)}</time></div></li>`,
					)
					.join("")}</ol>`
			: '<p class="empty">No events recorded yet.</p>') +
		button("refresh", "Refresh", "ArrowPath")
	);
}
function summary(snapshot) {
	return `<dl>
    <dt>Assistant</dt><dd>${esc(snapshot.name)}</dd>
    <dt>Goal</dt><dd>${esc(snapshot.goal || "None")}</dd>
 <dt>Greeting</dt><dd>${esc(snapshot.greeting || "None")}</dd>
 <dt>Suggested questions</dt><dd>${snapshot.suggestions?.map(esc).join("<br>") || "None"}</dd>
 <dt>Launcher color</dt><dd>${esc(snapshot.idleColor)}</dd>
 ${library.providerDisclosure(snapshot.knowledgeProvider)}${powers.summary(snapshot)}<dt>Standard contact form</dt><dd>${snapshot.contact ? "Website form on · Name, email and message saved for 30 days" : "Off"}</dd>
 <dt>Website history</dt><dd>${snapshot.retainConversations ? "On" : "Off"}</dd>
 <dt>Instructions</dt><dd>${esc(snapshot.instructions || "None")}</dd>
    <dt>Knowledge</dt><dd>${snapshot.faqs.length} questions · ${snapshot.sources.length} text sources</dd>
    <dt>Allowed websites</dt><dd>${snapshot.origins.map(esc).join("<br>") || "None"}</dd>
    <dt>Privacy notice</dt><dd>${esc(snapshot.notice)}</dd>
    <dt>Connections</dt><dd>${[snapshot.shopify && "Shopify", snapshot.whatsapp && "WhatsApp"].filter(Boolean).join(", ") || "None"}</dd>
  </dl>`;
}

function preview() {
	const test = state.test?.revision === state.revision ? state.test : null;
	const prompts = test?.snapshot.suggestions?.length
		? test.snapshot.suggestions
		: test?.snapshot.faqs[0]?.question
			? [test.snapshot.faqs[0].question]
			: [];
	const content =
		test && turns.length
			? turns
					.map(
						(turn, index) =>
							`<div class="turn ${turn.author}">${turn.author === "user" ? '<span class="sr-only">You</span>' : `<strong class="speaker"><span class="mini-orb paper" aria-hidden="true"></span>${esc(test?.snapshot.name)}</strong>`}<span class="turn-text">${esc(turn.text)}</span>${library.privateSources(turn)}${turn.actions ? powers.testButtons(test, turn.actions) : ""}${state.account.workspaceOwner && turn.requestId ? button("improve-test", "Improve answer", null, "ghost", `data-turn="${index}"`) : ""}</div>`,
					)
					.join("")
			: `<div class="invitation">
    ${brand.testMark(test?.snapshot.appearance) || `<div class="orb paper" data-paint="${esc(test?.snapshot.idleColor)}">${icon("Sparkles")}</div>`}
    <h2>${test ? esc(test.snapshot.name) : "Try your assistant"}</h2>
    <p>${test ? esc(test.snapshot.greeting || "Ask a question about your approved sources.") : "Create a private Test to see how your assistant answers."}</p>
    ${prompts.map((item) => button("suggest", item, null, "suggest")).join("")}
    ${powers.testButtons(test)}
 ${test?.snapshot.shopify ? button("shop-test", "Browse store", null, "secondary") : ""}
    ${page !== "test" && state.account?.owner && tested() ? button("navigate", "Questions to try", "Sparkles", "ghost test-ideas", 'data-page="test"') : ""}
 ${!test ? button("start", hasContent() ? "Create Test" : "Add knowledge", hasContent() ? "ArrowRight" : "Plus", "secondary") : ""}
  </div>`;
	return `<aside class="preview" id="preview" data-brand-theme="${esc(test?.snapshot.appearance?.theme)}" data-brand-material="${esc(test?.snapshot.appearance?.material)}" aria-label="Private Test">
    <div class="row preview-head"><strong>${icon("LockClosed")} Private Test</strong>${test ? iconButton("clear", "Clear preview messages", "ArrowPath") : ""}</div>
    <div id="test-note" class="note"></div>
    <div class="transcript" id="transcript" aria-live="polite" role="log" tabindex="0">${content}</div>
    <form class="composer" id="chat-form">
      <label for="prompt" class="sr-only">Message the Test assistant</label>
      <textarea name="message" rows="1" id="prompt" placeholder="Ask a question…" maxlength="2000" ${test ? "" : "disabled"}>${esc(prompt)}</textarea>
      <button class="btn primary square" type="submit" aria-label="Send question" ${test && prompt.trim() ? "" : "disabled"}>${icon("ArrowUp")}</button>
    </form>
  </aside>`;
}

function paint() {
	if (!state.authenticated) return auth();
	if (state.onboarding) return launchSetup("workspace");
	if (!canOpen(page)) page = "overview";
	library.prepare();
	const body = {
		overview,
		assistant,
		knowledge,
		connections,
		capabilities,
		test,
		share,
		versions,
		activity,
		conversations,
		results,
		analytics,
		settings,
	}[page]();
	document.title = pages[page][0] + " · " + state.workspace.name + " · Uno";
	const hasActions = showTools() || dirty();
	root.innerHTML = `<a class="skip" href="#page-title">Skip to content</a>
 <div class="shell"><aside class="sidebar" id="sidebar">${navigation()}</aside><div class="work">
 <header class="workspace-header">
 ${iconButton("menu", "Navigation", "Bars3", 'id="menu" aria-expanded="false" aria-controls="sidebar"')}
 <div class="trail"><button data-action="spaces" type="button" class="truncate">${esc(state.workspace.name)}</button>${icon("ChevronRight")}<button data-action="${inEditor() ? "assistants" : "quick"}" type="button" class="truncate">${inEditor() ? esc(state.draft.name) : pages[page][0]}</button></div>
 ${
		hasActions
			? `<div class="status">${state.live ? tag("Live · v" + state.live.number, true) : tag("Not published")}<span id="dirty"></span></div>
 <div class="actions">${button("save", "Save draft", null, "ghost")}${showTools() ? button("test", "Test") + button("publish", "Publish", null, "primary") : ""}</div>`
			: iconButton("assistants", "Choose current assistant", "Sparkles")
 }
 </header>
 ${inEditor() ? subnav() : ""}
 <main class="${showTools() ? "studio" : "dashboard"}"><div class="editor">${showTools() && page !== "knowledge" ? `<div data-index-panel>${library.indexPanel()}</div>` : ""}${body}</div>${showTools() ? preview() : ""}</main>
 </div></div>`;
	if (!state.account.permissions.manage) {
		const form = root.querySelector("#workspace-form");
		if (form)
			form.outerHTML = `<section class="panel"><h2>Workspace</h2><p>${esc(state.workspace.name)}</p><p class="note">Ask the owner to change workspace details.</p></section>`;
	}
	if (!state.account.permissions.publish)
		for (const el of root.querySelectorAll(
			"[data-action=rollback],[data-action=disable]",
		))
			el.remove();
	for (const el of root.querySelectorAll("[data-action=navigate][data-page]"))
		if (!canOpen(el.dataset.page)) el.remove();
	const activeTab = root.querySelector(".editor-nav [aria-current]");
	if (activeTab) {
		const tabs = activeTab.parentElement;
		tabs.scrollLeft = Math.max(
			0,
			activeTab.offsetLeft -
				tabs.offsetLeft -
				tabs.clientWidth / 2 +
				activeTab.offsetWidth / 2,
		);
	}
	update();
	tint();
	library.afterPaint();
	void reports.load();
}

function update() {
	if (!state.authenticated) return;
	brand.refresh(draft, state);
	const indicator = root.querySelector("#dirty");
	if (!indicator) return;
	indicator.textContent = revisionLabel();
	root.querySelector("[data-action=save]").disabled = !dirty();
	if (!showTools()) return;
	const testNote = document.querySelector("#test-note");
	testNote.textContent = !state.test
		? ""
		: state.test.revision !== state.revision
			? "Select Test to build your latest changes."
			: tested()
				? "Testing the saved draft"
				: "Testing an earlier draft. Select Test to update.";

	const publish = document.querySelector("[data-action=publish]");
	const live = state.live && state.test?.id === state.live.id && tested();
	publish.disabled = !state.account.permissions.publish || !tested() || !!live;
	publish.title = !state.account.permissions.publish
		? "Ask a member or workspace owner to publish this Test."
		: live
			? "This version is already live"
			: tested()
				? "Review before publishing"
				: "Test your latest changes first";
	const start = document.querySelector("[data-action=start]");
	const testButton = root.querySelector("[data-action=test]");
	const ownerRequired =
		draft.knowledgeProvider === "openai" && !state.account?.owner;
	if (testButton) {
		testButton.disabled = indexing() || ownerRequired;
		testButton.title = ownerRequired
			? "Only the owner can upload knowledge to OpenAI."
			: "";
	}
	if (start) start.disabled = indexing() || ownerRequired;
	if (ownerRequired)
		testNote.textContent = "Only the owner can upload knowledge to OpenAI.";
	if (indexing()) {
		testNote.textContent = "Waiting for the hosted knowledge index.";
		publish.disabled = true;
	}
	if (start)
		start.innerHTML = hasContent()
			? icon("ArrowRight") + "Create Test"
			: icon("Plus") + "Add knowledge";
}
function confirmAction(title, content, accept, action) {
	pendingAction = action;
	review.innerHTML = `<h2 id="review-title">${esc(title)}</h2>${content}
    <footer>${button("cancel", "Cancel", null, "secondary", "autofocus")}${button("confirm", accept, null, "primary")}</footer>`;
	review.showModal();
}
async function submitDraft() {
	if (!dirty()) return;
	const next = await api("draft", {
		draft,
		revision: state.revision,
		welcomeApproved: brand.approved(draft),
	});
	state = next;
	draft = structuredClone(next.draft);
	if (state.test?.revision !== state.revision) {
		turns = [];
		prompt = "";
	}
	update();
}
async function commit(path, params, text) {
	const previous = state;
	const hadChanges = dirty();
	state = await api(path, params);
	// Sign-out expires the owner cookie. Remove local data before requesting a fresh CSRF pair.
	if (!state.authenticated) {
		draft = null;
		turns = [];
		prompt = "";
		page = "overview";
		history.replaceState(null, "", "/");
		root.replaceChildren();
		await boot();
		if (state) message(text);
		return;
	}
	// A concurrent tab may have saved a different revision. Never attach unsaved
	// fields to its revision number or overwrite it on the next save.
	if (state.revision !== previous.revision && dirtyAgainst(previous.draft)) {
		const current = state;
		state = {
			...current,
			revision: previous.revision,
			draft: previous.draft,
			test: null,
		};
		paint();
		message(
			"This draft changed elsewhere. Copy your edits before refreshing.",
			true,
		);
		return;
	}
	if (!hadChanges) draft = structuredClone(state.draft);
	if (path === "test" || state.test?.id !== previous.test?.id) {
		turns = [];
		prompt = "";
	}
	if (path === "publish") {
		page = "share";
		history.pushState(null, "", "?page=share");
	}
	paint();
	if (path === "test" && !tested())
		message(
			indexing()
				? "Preparing the knowledge index."
				: state.knowledgeIndex?.message ||
						"Test is not ready. Check Knowledge.",
			!indexing(),
		);
	else message(text);
}
function navigate(target, record = true) {
	if (review.open) review.close();
	page = Object.hasOwn(pages, target) ? target : "overview";
	if (record && route() !== page) history.pushState(null, "", "?page=" + page);
	paint();
	window.scrollTo(0, 0);
	document.querySelector("#page-title")?.focus({ preventScroll: true });
}
function openPreview() {
	const input = document.querySelector("#prompt");
	input.focus({ preventScroll: true });
	if (matchMedia("(max-width: 920px)").matches)
		document.querySelector("#preview").scrollIntoView({ block: "start" });
}
async function act(btn) {
	if (btn.dataset.action.startsWith("report-"))
		return reports.act(btn.dataset.action);
	if (btn.dataset.action.startsWith("alerts-")) return notices.act(btn);
	if (btn.dataset.action.startsWith("wa-")) return wa.act(btn);
	const { action, group, index, id } = btn.dataset;
	if (action.startsWith("clients-")) return mcpClients.act(action, btn);
	if (action === "shop-test") {
		const target = state.test?.id;
		if (!target || !state.shop)
			throw Error("Update your store connection and Test again.");
		const { storePanel } = await import("./shop.js");
		showDialog(
			"Store preview",
			'<section id="shop-preview" class="group"></section>',
		);
		const panel = storePanel(
			review.querySelector("#shop-preview"),
			state.shop,
			(payload) => api("preview/shop", { ...payload, testId: target }),
			true,
		);
		review.addEventListener("close", () => panel.close(), { once: true });
		panel.start();
		return;
	}
	if (action === "identity") {
		const next = await api("team/identity", {});
		location.assign(next.redirect);
		return;
	}
	if (action === "improve-test") {
		const index = Number(btn.dataset.turn),
			turn = turns[index];
		if (!state.test || !turn?.requestId || !turns[index - 1])
			throw Error("Run the question in Test again.");
		return inbox.open(btn, {
			ref: turn.requestId,
			question: turns[index - 1].text,
			answer: turn.text,
		});
	}
	if (action.startsWith("inbox-")) return inbox.open(btn);
	if (action.startsWith("lib-")) return library.act(btn);
	if (action.startsWith("power-")) return powers.act(btn);
	switch (action) {
		case "handle-contact":
		case "delete-contact":
			return manageContact(action, id);
		case "spaces":
		case "assistants":
			picker(action);
			break;
		case "quick":
			quickNavigation();
			break;
		case "reset-filters":
			root.querySelector("#conversation-channel").value = "";
			root.querySelector("#review-filter").value = "";
			root.querySelector("#conversation-query").value = "";
			filterThreads();
			root.querySelector("#conversation-query").focus();
			break;
		case "new": {
			review.close();
			const mode = btn.dataset.mode;
			return guardSwitch(() => {
				const pending = state.setupProgress?.mode;
				if (pending && pending !== mode) {
					confirmAction(
						"Replace saved setup?",
						`<p>Starting this setup replaces the unfinished ${esc(pending)} setup when you save.</p>`,
						"Continue",
						() => launchSetup(mode),
					);
				} else launchSetup(mode);
			});
		}
		case "switch": {
			review.close();
			const here = state.assistantId === id;
			if (here) return navigate("assistant");
			const workspaceId = btn.dataset.space;
			return guardSwitch(async () =>
				changeScope(
					await api("switch", { workspaceId, assistantId: id }),
					workspaceId === state.workspaceId ? "assistant" : "overview",
				),
			);
		}
		case "brand-remove":
			brand.edit(draft, "logo", "");
			update();
			document.querySelector("#brand-logo").focus();
			break;
		case "add-suggestion":
			if (draft.suggestions.length >= 5) return;
			draft.suggestions.push("");
			paint();
			document
				.querySelector("#field-suggestions-" + (draft.suggestions.length - 1))
				.focus();
			break;
		case "color": {
			draft.idleColor = btn.dataset.color;
			document.querySelector("[data-field=idleColor]").value = draft.idleColor;
			tint();
			update();
			break;
		}
		case "focus-test":
			openPreview();
			break;

		case "navigate":
			navigate(btn.dataset.page);
			break;
		case "menu": {
			const open = document.querySelector("#sidebar").classList.toggle("open");
			btn.setAttribute("aria-expanded", String(open));
			if (open) document.querySelector(".nav-item[aria-current]").focus();
			break;
		}
		case "reveal": {
			const input = document.querySelector("#password");
			const hide = input.type === "text";
			input.type = hide ? "password" : "text";
			btn.innerHTML = icon(hide ? "Eye" : "EyeSlash");
			btn.title = hide ? "Show password" : "Hide password";
			btn.setAttribute("aria-label", btn.title);
			break;
		}
		case "logout": {
			const logout = () => commit("logout", {}, "Signed out.");
			if (dirty())
				confirmAction(
					"Discard unsaved changes?",
					"<p>Your latest edits will be lost when you sign out.</p>",
					"Sign out",
					logout,
				);
			else await logout();
			break;
		}

		case "remove":
			confirmAction(
				"Remove this entry?",
				"<p>It will leave your draft. Published versions stay unchanged.</p>",
				"Remove",
				() => {
					draft[group].splice(Number(index), 1);
					paint();
					document
						.querySelector(`[data-action="add"][data-group="${group}"]`)
						?.focus();
				},
			);
			break;
		case "save":
			await submitDraft();
			paint();
			message("Draft saved.");
			break;
		case "start":
		case "test":
			if (!hasContent()) {
				navigate("knowledge");
				message(
					"Add knowledge, enable Shopify or turn on contact requests in Super powers first.",
				);
				return;
			}
			return library.confirmTest(buildTest);
		case "clear":
			turns = [];
			prompt = "";
			paint();
			openPreview();
			break;
		case "scenario":
		case "suggest": {
			let chosen = btn.textContent;
			if (action === "scenario") {
				if (!tested() || state.test.id !== btn.dataset.testId) return;
				chosen = testScenarios()[Number(index)]?.question;
				if (!chosen) return;
			}
			prompt = chosen;
			document.querySelector("#prompt").value = prompt;
			document.querySelector("#chat-form button").disabled = false;
			openPreview();
			break;
		}
		case "publish": {
			if (!tested()) return;
			const test = state.test;
			confirmAction(
				"Publish this version?",
				`<p>Visitors will use the version you tested.</p>${summary(test.snapshot)}`,
				"Publish Live",
				() =>
					commit(
						"publish",
						{ testId: test.id, activation: state.activation },
						"Published. Your Live version is ready.",
					),
			);
			break;
		}
		case "disable":
			confirmAction(
				"Disable Live?",
				"<p>Visitors will no longer be able to use this assistant.</p>",
				"Disable Live",
				() =>
					commit("disable", { activation: state.activation }, "Live disabled."),
			);
			break;
		case "rollback": {
			const version = state.versions.find((item) => item.id === id);
			confirmAction(
				"Restore version " + version.number + "?",
				`<p>This will change the version visitors use.</p>${summary(version.snapshot)}`,
				"Restore Live",
				() =>
					commit(
						"rollback",
						{ versionId: id, activation: state.activation },
						"Live version restored.",
					),
			);
			break;
		}
		case "cancel":
			review.close();
			review.replaceChildren();
			pendingAction = null;
			break;
		case "confirm": {
			const execute = pendingAction;
			pendingAction = null;
			review.close();
			await execute?.();
			break;
		}
		case "copy-url":
			try {
				await navigator.clipboard.writeText(
					location.origin + "/assistant/" + state.embedId,
				);
				message("Assistant link copied.");
			} catch {
				message("Copy the link from the assistant page.", true);
			}
			break;
		case "copy":
			try {
				await navigator.clipboard.writeText(liveSnippet());
				message("Embed code copied.");
			} catch {
				message("Select and copy the embed code manually.", true);
			}
			break;

		case "refresh": {
			const expanded = [...root.querySelectorAll(".thread[open]")].map(
				(el) => el.dataset.conversation,
			);
			const reviewFilter = root.querySelector("#review-filter")?.value;
			const query = root.querySelector("#conversation-query")?.value;
			const channel = root.querySelector("#conversation-channel")?.value;
			const latest = await api("state");
			if (latest.assistantId !== state.assistantId)
				throw Error(
					"The selected assistant changed in another tab. Refresh to continue.",
				);
			reconcile(latest);
			paint();
			if (query !== undefined && root.querySelector("#conversation-query")) {
				root.querySelector("#review-filter").value = reviewFilter || "";
				for (const el of root.querySelectorAll(".thread"))
					if (expanded.includes(el.dataset.conversation)) el.open = true;
				root.querySelector("#conversation-query").value = query;
				root.querySelector("#conversation-channel").value = channel;
				filterThreads();
			}
			message("Updated.");
			break;
		}
		case "retry":
			await boot();
	}
}
async function run(fn) {
	if (busy) return;
	busy = true;
	const focus = document.activeElement;
	const timer = setTimeout(() => message("Waiting for the server…"), 450);
	try {
		message("");
		await fn();
		if (feedback.textContent === "Waiting for the server…") message("");
	} catch (error) {
		if (
			error.status === 401 &&
			document.querySelector("#password-form") &&
			error.message.toLowerCase().includes("password")
		)
			message(error.message, true);
		else if (error.status === 401 && state?.authenticated) {
			state = { authenticated: false, setup: false };
			turns = [];
			prompt = "";
			draft = null;
			page = "overview";
			root.replaceChildren();
			await boot();
			message("Session expired. Sign in again.", true);
		} else if (
			document.querySelector(
				"#review[open] #form-error, #access-form #form-error",
			)
		) {
			message("");
			document.querySelector(
				"#review[open] #form-error, #access-form #form-error",
			).textContent = error.message;
		} else message(error.message, true);
	} finally {
		clearTimeout(timer);
		root.inert = false;
		busy = false;
		if (
			!review.open &&
			document.activeElement === document.body &&
			focus?.isConnected
		)
			focus.focus({ preventScroll: true });
	}
}
async function submit(form, submitter) {
	if (form.id === "wa-form") return wa.submit(form);
	if (form.id === "conversation-form") return inbox.submit(form);
	if (form.classList.contains("library-form"))
		return library.submit(form, submitter);
	const data = new FormData(form);
	if (form.id === "workspace-form")
		return commit(
			"workspace/update",
			Object.fromEntries(data),
			"Workspace updated.",
		);
	if (form.id === "link-identity") {
		const next = await api("team/identity", {
			link: true,
			currentPassword: new FormData(form).get("currentPassword"),
		});
		location.assign(next.redirect);
		return;
	}
	if (form.id === "password-form")
		return commit(
			"password",
			Object.fromEntries(data),
			"Password updated. Other sessions have been signed out.",
		);

	if (form.id === "access-form") {
		const password = data.get("password");
		state = await api(
			state.setup ? "setup" : "login",
			state.setup
				? { password, setupToken: data.get("setupToken") }
				: { password, email: String(data.get("email") || "").trim() },
		);
		setupToken = "";
		draft = structuredClone(state.draft);
		paint();
		return;
	}
	const text = String(data.get("message")).trim();
	if (!text || !state.test) return;
	const requestId = crypto.randomUUID();
	const answer = await api("preview", {
		testId: state.test.id,
		message: text,
		history: turns
			.filter((turn) => turn.author === "user")
			.slice(-3)
			.map((turn) => turn.text),
		requestId,
	});
	turns.push(
		{ author: "user", text },
		{
			author: "assistant",
			requestId,
			text: answer.text,
			sources: answer.sources,
			citations: answer.citations,
			actions: answer.actions,
		},
	);
	prompt = "";
	paint();
	const log = document.querySelector("#transcript");
	log.scrollTop = log.scrollHeight;
	openPreview();
}
document.addEventListener("input", (event) => {
	if (setupActive) return;
	const control = event.target;
	if (control.dataset.appearance) {
		brand.edit(
			draft,
			control.dataset.appearance,
			control.type === "checkbox" ? control.checked : control.value,
		);
		update();
		return;
	}
	if (control.id === "brand-logo") {
		const file = control.files?.[0];
		if (!file) return;
		const target = draft;
		control.disabled = true;
		void brand
			.readLogo(file)
			.then((logo) => {
				if (target !== draft || !control.isConnected || busy) return;
				brand.edit(draft, "logo", logo);
				update();
				message("Logo added to this draft.");
			})
			.catch(() => {
				if (control.isConnected)
					message(
						"Check the PNG file. Use a static image up to 1 MiB and 2,048 pixels on each side.",
						true,
					);
			})
			.finally(() => {
				control.disabled = false;
				control.value = "";
			});
		return;
	}
	library.input(control);
	if (
		control.id === "conversation-query" ||
		control.id === "conversation-channel" ||
		control.id === "review-filter"
	) {
		filterThreads();
		return;
	}
	if (control.id === "search-pages") {
		const items = [...review.querySelectorAll(".choice")];
		for (const item of items)
			item.hidden = !item.textContent
				.toLowerCase()
				.includes(control.value.trim().toLowerCase());
		review.querySelector("#no-match").hidden = items.some((i) => !i.hidden);
		return;
	}
	if (control.id === "prompt") {
		prompt = control.value;
		document.querySelector("#chat-form button").disabled = !prompt.trim();
	}
	const key = control.dataset.field;
	if (!key) return;
	const [group, index, prop] = key.split(".");
	if (group === "suggestions") draft.suggestions[Number(index)] = control.value;
	else if (prop) draft[group][Number(index)][prop] = control.value;
	else if (key === "origins")
		draft.origins = control.value
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
	else
		draft[key] = control.type === "checkbox" ? control.checked : control.value;
	if (key === "idleColor") tint();
	update();
});
document.addEventListener("click", (event) => {
	if (setupActive) return;
	const menu = document.querySelector("#sidebar.open");
	if (menu && !menu.contains(event.target) && !event.target.closest("#menu")) {
		menu.classList.remove("open");
		document.querySelector("#menu").setAttribute("aria-expanded", "false");
	}
	const button = event.target.closest("[data-action]");
	if (button?.dataset.action === "cancel" && busy) {
		review.close();
		return;
	}
	if (button) run(() => act(button));
});
document.addEventListener("submit", (event) => {
	if (setupActive) return;
	event.preventDefault();
	run(() => submit(event.target, event.submitter));
});
document.addEventListener("keydown", (event) => {
	if (setupActive) return;
	library.keydown(event);
	if (
		state?.authenticated &&
		!review.open &&
		(event.metaKey || event.ctrlKey) &&
		event.key.toLowerCase() === "k"
	) {
		event.preventDefault();
		quickNavigation();
		return;
	}
	if (event.target.id === "search-pages" && event.key === "Enter") {
		event.preventDefault();
		review.querySelector(".choice:not([hidden])")?.click();
		return;
	}
	if (
		event.target.id === "prompt" &&
		event.key === "Enter" &&
		!event.shiftKey &&
		!event.isComposing
	) {
		event.preventDefault();
		event.target.form.requestSubmit();
	}
	if (
		event.key === "Escape" &&
		!review.open &&
		document.querySelector("#sidebar.open")
	) {
		document.querySelector("#sidebar").classList.remove("open");
		document.querySelector("#menu").setAttribute("aria-expanded", "false");
		document.querySelector("#menu").focus();
	}
});

document.addEventListener("change", (event) => {
	if (setupActive || event.target.id !== "source-file") return;
	const file = event.target.files[0];
	event.target.value = "";
	run(() => library.readFile(file));
});
window.addEventListener("popstate", () => {
	if (!state?.authenticated || setupActive) return;
	review.close();
	navigate(route(), false);
});

window.addEventListener("beforeunload", (event) => {
	if (dirty()) {
		event.preventDefault();
		event.returnValue = true;
	}
});
review.addEventListener("close", () => {
	if (!review.open) {
		review.replaceChildren();
		pendingAction = null;
	}
});
async function boot() {
	try {
		state = await api("state");
		draft = state.authenticated ? structuredClone(state.draft) : null;
		paint();
	} catch {
		state = null;
		root.innerHTML =
			'<main class="loading">Unable to open Uno. ' +
			button("retry", "Try again", "ArrowPath") +
			"</main>";
	} finally {
		root.inert = false;
	}
}
boot();
