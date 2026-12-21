import { icon } from "./icons.js";

const colors = {
	rose: ["Rose", "#F44867"],
	peach: ["Peach", "#FF9B54"],
	emerald: ["Emerald", "#00875D"],
	cobalt: ["Cobalt", "#2455E8"],
	ink: ["Ink", "#0D0D0D"],
};
const intentions = {
	knowledge: [
		"Answer questions",
		"Explain your business, products and policies using the information you provide.",
	],
	lookup: [
		"Find a product",
		"Help customers explore your catalog and find a product that fits.",
	],
	action: [
		"Guide a next step",
		"Show someone how to book, place an order or contact your team using your published instructions.",
	],
};
const stages = {
	workspace: [
		"Your workspace",
		"What’s your business called?",
		"This workspace will hold your assistants, their knowledge and connections.",
	],
	purpose: [
		"Customer goal",
		"What should your assistant help with?",
		"Choose a starting point. You can change how it responds as you test it.",
	],
	experience: [
		"Experience",
		"How should your assistant sound?",
		"Choose what people see when they open a conversation.",
	],
	knowledge: [
		"Knowledge",
		"What should your assistant know?",
		"Give it an answer you trust. You can add more information later.",
	],
	manual: [
		"Manual setup",
		"Your assistant brief",
		"Fill in what you know now. You can make changes before sharing.",
	],
	review: [
		"Review",
		"Your assistant brief",
		"Check the details before creating your draft. It will stay private until you publish.",
	],
};
const esc = (value) =>
	String(value ?? "").replace(
		/[&<>"']/g,
		(ch) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				ch
			],
	);
const button = (action, text, kind = "ghost", symbol = "") =>
	`<button type="button" class="btn ${kind}" data-do="${action}">${symbol ? icon(symbol) : ""}${esc(text)}</button>`;
const checked = (active) => (active ? "checked" : "");
const notice =
	"Your messages are processed to answer your questions. You can withdraw consent at any time.";
const defaultInstructions =
	"Be warm, clear and concise. Use the information provided. If you don’t have an answer, say so and suggest a way to contact the team.";

function siteUrl(value) {
	const raw = value.trim();
	if (!raw) return "";
	const url = new URL(
		/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : "https://" + raw,
	);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		!url.hostname.includes(".") ||
		url.href.length > 2048
	)
		throw new Error("Use a public HTTPS website.");
	url.hash = "";
	return url.href;
}

function choice() {
	return `<div class="setup-choices">
    <section class="setup-choice">
      <div class="setup-art paper" aria-hidden="true"><span class="setup-tile">${icon("Sparkles")}</span><span class="setup-tile">${icon("ChatBubbleOvalLeftEllipsis")}</span></div>
      <div class="setup-card-body"><h2>Guide me through setup</h2>
        <p>Answer a few questions, one step at a time.</p>${button("guided", "Get started", "primary", "Sparkles")}</div>
    </section>
    <section class="setup-choice">
      <div class="setup-art setup-quiet paper" aria-hidden="true"><span class="setup-tile">${icon("BookOpen")}</span></div>
      <div class="setup-card-body"><h2>Set it up myself</h2>
        <p>Edit the full assistant brief at your own pace.</p>${button("manual", "Set up manually", "secondary")}</div>
    </section>
  </div>`;
}

export function mountSetup({
	root,
	state,
	mode,
	api,
	onComplete,
	onCancel,
	onLogout,
}) {
	const adding = mode === "assistant";
	const initial = state.onboarding;
	const steps = [
		...(adding ? [] : ["workspace"]),
		"purpose",
		"experience",
		"knowledge",
		"review",
	];
	const fresh = {
		business: adding ? state.workspace.name : "",
		profile: "",
		website: adding ? state.workspace.website || "" : "",
		task: "knowledge",
		goal: "",
		name: "",
		greeting: "Hi! How can I help you today?",
		instructions: defaultInstructions,
		suggestions: "",
		tone: "rose",
		question: "",
		answer: "",
		title: "",
		text: "",
		imported: "",
		approved: false,
		shopify: false,
		whatsapp: false,
	};
	const previous = state.setupProgress;
	const resume =
		previous &&
		previous.version === 1 &&
		previous.mode === mode &&
		previous.workspaceId === state.workspaceId &&
		previous.assistantId === state.assistantId;
	const data = { ...fresh };
	if (resume) {
		// A saved brief is untrusted input, including data from older clients.
		for (const key of Object.keys(fresh)) {
			if (typeof previous.fields?.[key] === typeof fresh[key])
				data[key] = previous.fields[key];
		}
		if (!Object.hasOwn(colors, data.tone)) data.tone = fresh.tone;
		if (!Object.hasOwn(intentions, data.task)) data.task = fresh.task;
	}
	for (const id of ["shopify", "whatsapp"]) {
		if (!state.integrations?.[id]) data[id] = false;
	}
	let stage =
		resume && [...steps, "manual"].includes(previous.stage)
			? previous.stage
			: "choice";
	let manual = Boolean(resume && previous.manual);
	let latest = state;
	let dirty = false,
		busy = false,
		closed = false;
	const events = new AbortController();
	const listen = (target, name, callback) =>
		target.addEventListener(name, callback, { signal: events.signal });
	const get = (key) => root.querySelector(`[name="${key}"]`);
	const field = (
		key,
		label,
		max,
		{ rows, placeholder = "", hint = "", required = false } = {},
	) => {
		const attrs = `id="setup-${key}" name="${key}" maxlength="${max}" ${required ? "required" : ""} placeholder="${esc(placeholder)}" ${hint ? `aria-describedby="setup-${key}-hint"` : ""}`;
		return `<div class="setup-field">
      <label for="setup-${key}">${esc(label)}</label>
      ${
				rows
					? `<textarea rows="${rows}" ${attrs}>${esc(data[key])}</textarea>`
					: `<input type="text" ${attrs} value="${esc(data[key])}" ${key === "website" ? 'inputmode="url" autocapitalize="none" spellcheck="false"' : ""}>`
			}
      ${hint ? `<small id="setup-${key}-hint">${esc(hint)}</small>` : ""}
    </div>`;
	};

	function website() {
		return `<div class="setup-site">
      ${field("website", "Website (optional)", 2048, { placeholder: "yourbusiness.com", hint: "Import a public page to review it before adding it to Knowledge." })}
      ${button("import", "Import page", "secondary", "GlobeAlt")}
    </div>
    ${
			data.imported
				? `<div class="setup-import">
      <div class="setup-line"><h3>Review imported page</h3>${button("remove", "Remove", "ghost", "Trash")}</div>
      <small>${esc(data.imported)}</small>
      ${field("title", "Page title", 120, { required: true })}
      ${field("text", "Page content", 16000, { required: true, rows: 6, hint: "Remove private, inaccurate or irrelevant text before approving." })}
      <label class="setup-check"><input type="checkbox" name="approved" ${checked(data.approved)} required> I’ve reviewed this page and want to add it to Knowledge.</label>
    </div>`
				: ""
		}`;
	}

	function connection(id, name, description) {
		const available = state.integrations?.[id];
		return `<label class="setup-option"><input type="checkbox" name="${id}" ${checked(data[id])} ${available ? "" : "disabled"}>
      <span><strong>${name}</strong><small>${available ? description : "Configure the connection on your server to use it."}</small></span></label>`;
	}
	let proposal = null,
		assistProvider = "local";
	function guidance() {
		const configured = state.knowledgeProviders || {};
		const enabled = (key) => !!state.account?.owner && configured[key];
		const providers = [
			["local", "Use my brief on this server"],
			["openai", "OpenAI Responses"],
			["ollama", "Private Ollama"],
		];
		const item = (key, label, value) =>
			'<label class="setup-option"><input type="checkbox" data-apply="' +
			key +
			'" checked><span><strong>' +
			esc(label) +
			'</strong><small class="setup-proposed">' +
			esc(value) +
			"</small></span></label>";
		const recommendations = proposal
			? '<section class="setup-proposal" aria-labelledby="setup-proposal-heading"><span class="setup-badge">' +
				icon("Sparkles") +
				(assistProvider === "openai"
					? "OpenAI Responses"
					: assistProvider === "ollama"
						? "Private Ollama"
						: "Local suggestions") +
				'</span><h3 id="setup-proposal-heading" tabindex="-1">Review suggested changes</h3><p>' +
				esc(proposal.reason) +
				"</p><blockquote>“" +
				esc(proposal.evidence) +
				"”<br><small>" +
				esc(proposal.source) +
				"</small></blockquote><div class='proposal-choices'>" +
				item("profile", "Business profile", proposal.profile) +
				item("task", "First task", intentions[proposal.task][0]) +
				item("goal", "Customer goal", proposal.goal) +
				item("greeting", "Welcome message", proposal.greeting) +
				item(
					"questions",
					"Suggested questions",
					proposal.questions.join("\n"),
				) +
				"</div>" +
				(proposal.contact
					? "<p>For follow-up requests, enable a contact form in Super powers.</p>"
					: "") +
				proposal.connections
					.map(
						(k) =>
							"<p><strong>" +
							esc(k) +
							"</strong> · " +
							(state.integrations?.[k.toLowerCase()]
								? "Configured. Select the connection below to enable it."
								: "Configure it on the server before enabling it.") +
							"</p>",
					)
					.join("") +
				'<small>Choose which fields to replace. Review the wording before creating the draft. This will not enable connections or publish changes.</small><div class="setup-line">' +
				button("apply-setup", "Apply selected", "primary") +
				button("skip-setup", "Dismiss") +
				"</div></section>"
			: "";
		return (
			'<section class="setup-coach"><div class="setup-generator"><h3>Help me plan this assistant</h3><p>Use your goal, a reviewed website or an FAQ to draft a profile and likely customer questions.</p>' +
			'<div class="setup-field"><label for="setup-provider">Suggestion provider</label><select id="setup-provider">' +
			providers
				.map(
					([k, label]) =>
						'<option value="' +
						k +
						'" ' +
						(k === assistProvider ? "selected" : "") +
						" " +
						(k !== "local" && !enabled(k) ? "disabled" : "") +
						">" +
						label +
						(k !== "local" && !enabled(k) ? " · unavailable" : "") +
						"</option>",
				)
				.join("") +
			"</select></div>" +
			'<p class="setup-disclosure">' +
			(assistProvider === "local"
				? "Local rules keep your information on this server. Configure a model for AI suggestions."
				: "Only the listed information goes to the selected provider. No visitor messages or account credentials are included.") +
			"</p>" +
			(assistProvider === "local"
				? ""
				: '<label class="setup-check"><input id="approve-setup" type="checkbox">Send the business name, customer goal, FAQ and first 6,000 characters of reviewed website text to ' +
					(assistProvider === "openai"
						? "OpenAI"
						: "the configured Ollama server") +
					" for this request.</label>") +
			button("suggest-setup", "Suggest a brief", "secondary", "Sparkles") +
			'</div><div id="setup-proposals">' +
			recommendations +
			"</div></section>"
		);
	}
	function invalidateProposal() {
		proposal = null;
		const panel = root.querySelector("#setup-proposals");
		if (panel) panel.replaceChildren();
		const approve = root.querySelector("#approve-setup");
		if (approve) approve.checked = false;
	}
	async function assist(action) {
		if (action === "skip-setup") {
			invalidateProposal();
			root.querySelector('[data-do="suggest-setup"]').focus();
			return;
		}
		if (action === "suggest-setup") {
			if (data.imported && !data.approved)
				throw Error("Review and approve the website text first.");
			if (
				!data.business.trim() ||
				!(
					data.goal.trim() ||
					data.approved ||
					data.question.trim() ||
					data.answer.trim()
				)
			)
				throw Error(
					"Add your business name and a customer goal, reviewed page or FAQ first.",
				);
			const approved = root.querySelector("#approve-setup")?.checked === true;
			if (assistProvider !== "local" && !approved)
				throw Error(
					"Review and approve what you want to share with the model.",
				);
			invalidateProposal();
			await save(stage);
			const saved = JSON.stringify(data);
			const result = await request("setup-assist", {
				revision: state.revision,
				fields: data,
				provider: assistProvider,
				approved,
			});
			if (closed || saved !== JSON.stringify(data)) return;
			proposal = result;
			render("#setup-proposal-heading");
			return;
		}
		if (action === "apply-setup" && proposal) {
			const selected = new Set(
				[...root.querySelectorAll("[data-apply]:checked")].map(
					(node) => node.dataset.apply,
				),
			);
			if (!selected.size)
				throw Error("Choose at least one suggestion or dismiss the list.");
			const current = proposal;
			await request("setup-check", {
				revision: state.revision,
				fields: data,
				provider: "local",
			});
			if (closed || current !== proposal) return;
			if (selected.has("profile")) data.profile = current.profile;
			if (selected.has("task")) data.task = current.task;
			if (selected.has("goal")) data.goal = current.goal;
			if (selected.has("greeting")) data.greeting = current.greeting;
			if (selected.has("questions"))
				data.suggestions = current.questions.join("\n");
			dirty = true;
			invalidateProposal();
			render("#setup-profile");
			root.querySelector(".setup-status").textContent =
				"Selected suggestions applied. Review and edit the brief before continuing.";
		}
	}

	const sections = {
		workspace: () =>
			`${field("business", "Business name", 80, { required: true, placeholder: "Your business" })}${website()}`,
		purpose: () => `<fieldset class="setup-group"><legend>First task</legend>
      ${Object.entries(intentions)
				.map(
					([id, [name, details]]) =>
						`<label class="setup-option"><input type="radio" name="task" value="${id}" ${checked(data.task === id)}><span><strong>${esc(name)}</strong><small>${esc(details)}</small></span></label>`,
				)
				.join("")}
      </fieldset>
      ${field("goal", "Customer goal (optional)", 1000, { rows: 3, placeholder: "For example, help customers choose the right size and explain our returns policy." })}
      ${guidance()}
      ${field("profile", "Business profile (optional)", 600, { rows: 3, hint: "Private planning notes for this assistant. Add approved facts to Knowledge for visitors." })}
      <fieldset class="setup-group"><legend>Connections (optional)</legend>
      ${connection("shopify", "Shopify", "Use your connected store’s product catalog.")}
      ${connection("whatsapp", "WhatsApp", "Prepare this assistant for WhatsApp. Review delivery settings before publishing.")}
      </fieldset>`,
		experience:
			() => `${field("name", "Assistant name", 80, { required: true, placeholder: "Your assistant’s name" })}
      ${field("greeting", "Welcome message", 300, { rows: 2, required: true })}
      <fieldset class="setup-group"><legend>Assistant color</legend>
      <div class="setup-tones">${Object.entries(colors)
				.map(
					([key, [label]]) =>
						`<label class="setup-tone" data-tone="${key}" title="${label}"><input type="radio" name="tone" value="${key}" aria-label="${label}" ${checked(data.tone === key)}><span>${icon("Check")}</span></label>`,
				)
				.join(
					"",
				)}<span class="setup-color-label">${colors[data.tone][0]}</span></div>
      </fieldset>
      ${field("instructions", "Assistant instructions", 4000, { rows: 4, hint: "A configured model can use these instructions to select or write a reply. Local answers use your original wording." })}
      ${field("suggestions", "Suggested questions (optional)", 610, { rows: 3, hint: "One per line, up to five. Each can have up to 120 characters.", placeholder: "What are your opening hours?\nHow do I get in touch?" })}`,
		knowledge: () => `${adding ? website() : ""}
      ${field("question", "Frequently asked question (optional)", 256, { placeholder: "How do I contact you?" })}
      ${field("answer", "Answer", 4000, { rows: 4, placeholder: "Write the answer as you’d like a customer to see it." })}
      <small>You can add more FAQs, pages and documents in Knowledge.</small>`,
	};
	const tasks = () =>
		data.suggestions
			.split(/\r?\n/)
			.map((s) => s.trim())
			.filter(Boolean);
	const label = (key, value) =>
		`<div class="setup-datum"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`;
	function review() {
		const group = (id, title, content) => `<section class="setup-review">
      <div class="setup-line"><h2>${esc(title)}</h2><button type="button" class="btn ghost" data-do="edit-${id}" aria-label="Edit ${esc(title)}">Edit</button></div>
      <dl>${content}</dl></section>`;
		return `${adding ? "" : group("workspace", "Workspace", label("Business name", data.business) + label("Website", data.website || "No website added"))}
      ${group(
				"purpose",
				"Customer goal",
				label("First task", intentions[data.task][0]) +
					(data.profile ? label("Business profile", data.profile) : "") +
					(data.goal.trim()
						? label("Goal", data.goal)
						: label("Goal", intentions[data.task][1])) +
					label(
						"Connections",
						[data.shopify && "Shopify", data.whatsapp && "WhatsApp"]
							.filter(Boolean)
							.join(", ") || "None selected",
					),
			)}
      ${group(
				"experience",
				"Experience",
				label("Assistant name", data.name) +
					label("Color", colors[data.tone][0]) +
					label("Welcome message", data.greeting) +
					(data.instructions.trim()
						? label("Instructions", data.instructions)
						: "") +
					(tasks().length
						? label("Suggested questions", tasks().join("\n"))
						: ""),
			)}
      ${group(
				"knowledge",
				"Knowledge",
				(data.imported ? label("Imported page", data.title) : "") +
					(data.question.trim() ? label(data.question, data.answer) : "") +
					(!data.imported && !data.question.trim()
						? label("Sources", "Add knowledge before testing your assistant.")
						: ""),
			)}
      <p class="setup-private">${icon("LockClosed")}<span>Conversation history is off. You can review privacy and website access before publishing.</span></p>`;
	}

	function render(focus) {
		if (closed) return;
		const choose = stage === "choice";
		const last = stage === "review";
		const all = stage === "manual";
		const [section, heading, description] = stages[stage] || [];
		const title = choose
			? initial
				? "Let’s finish your setup"
				: adding
					? "Create an assistant"
					: "Create a workspace"
			: heading;
		const brand =
			'<div class="brand"><img class="wordmark" alt="Noodle Seed" src="/assets/noodle-seed-black.svg" width="250" height="39"><span class="divider"></span><strong>Uno</strong></div>';
		const back = button("back", "Back", "ghost");
		const position = manual ? (last ? 2 : 1) : steps.indexOf(stage) + 1;
		const total = manual ? 2 : steps.length;
		const isReviewNext = all || stage === "knowledge";
		const submit = last
			? initial || adding
				? "Create assistant"
				: "Create workspace"
			: isReviewNext
				? "Review brief"
				: "Continue";
		const exitLabel = initial
			? choose
				? "Sign out"
				: "Save & sign out"
			: choose
				? "Cancel"
				: "Save & exit";
		document.title = title + " · Uno";
		root.innerHTML = `<div class="setup">
      <div role="banner" class="setup-header">${brand}${button("exit", exitLabel, "ghost")}</div>
      <div role="main" class="setup-main ${choose ? "setup-start" : ""}" id="main">
        ${
					choose
						? ""
						: `<div class="setup-progress">
          <div class="setup-line"><span>${adding ? esc(state.workspace.name) : section}</span><span>Step ${position} of ${total}</span></div>
          <div class="setup-steps" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<span class="${i < position ? "setup-completed" : ""}"></span>`).join("")}</div>
        </div>`
				}
        <h1 tabindex="-1">${esc(title)}</h1>
        ${
					choose
						? choice()
						: `<p class="setup-subtitle">${esc(description)}</p>
          <form id="setup-brief">
            ${
							all
								? steps
										.filter((id) => id !== "review")
										.map(
											(id) =>
												`<section class="setup-section"><h2 id="setup-section-${id}" tabindex="-1">${stages[id][0]}</h2>${sections[id]()}</section>`,
										)
										.join("")
								: last
									? review()
									: sections[stage]()
						}
            <div class="setup-controls">${back}
              <button type="submit" class="btn primary">${submit} ${icon("ArrowRight")}</button>
            </div>
          </form>
          <div class="setup-footer">
            ${last ? button("manual", "Edit full brief") : button(all ? "guided" : "manual", all ? "Switch to guided setup" : "Edit full brief")}
            ${button("restart", "Start over")}
          </div>`
				}
        <p class="setup-status" role="status" aria-live="polite"></p>
        <p class="setup-alert" role="alert" tabindex="-1"></p>
      </div>
    </div>`;
		let target = focus ? root.querySelector(focus) : null;
		if (!target) {
			window.scrollTo(0, 0);
			target = root.querySelector("h1");
			target.focus({ preventScroll: true });
		} else {
			target.focus({ preventScroll: true });
			target.scrollIntoView({ block: "center" });
		}
	}

	function invalid(key, explanation) {
		const input = get(key);
		if (!input) return false;
		input.setCustomValidity(explanation);
		input.reportValidity();
		return false;
	}
	function validate() {
		const contains = (id) => stage === id || stage === "manual";
		if (!adding && contains("workspace") && !data.business.trim())
			return invalid("business", "Enter a business name.");
		if (get("website")) {
			try {
				data.website = siteUrl(data.website);
			} catch {
				return invalid(
					"website",
					"Enter a public HTTPS address such as example.com, or leave this blank.",
				);
			}
			if (data.imported) {
				if (!data.title.trim())
					return invalid("title", "Give the page a title.");
				if (!data.text.trim())
					return invalid("text", "Add some text or remove this page.");
				if (!data.approved)
					return invalid(
						"approved",
						"Review and approve the page or remove it.",
					);
			}
		}
		if (contains("experience")) {
			if (!data.name.trim()) return invalid("name", "Enter an assistant name.");
			if (!data.greeting.trim())
				return invalid("greeting", "Enter a welcome message.");
			if (
				tasks().length > 5 ||
				tasks().some((question) => question.length > 120)
			)
				return invalid(
					"suggestions",
					"Enter up to five questions of 120 characters each, one per line.",
				);
		}
		if (contains("knowledge")) {
			if (data.question.trim() && !data.answer.trim())
				return invalid("answer", "Add an answer or clear the question.");
			if (data.answer.trim() && !data.question.trim())
				return invalid("question", "Add a question or clear the answer.");
		}
		return true;
	}

	async function request(path, payload) {
		const controls = root.querySelectorAll(
			".setup-header, .setup-choices, #setup-brief, .setup-footer",
		);
		for (const control of controls) control.inert = true;
		try {
			return await api(path, payload);
		} finally {
			for (const control of controls) control.inert = false;
		}
	}

	async function save(next, asManual = manual) {
		if (data.website.includes("@")) {
			try {
				siteUrl(data.website);
			} catch {
				throw new Error(
					"Remove sign-in details from the website before saving.",
				);
			}
		}
		const progress = {
			version: 1,
			mode,
			workspaceId: state.workspaceId,
			assistantId: state.assistantId,
			stage: next,
			manual: asManual,
			fields: { ...data },
		};
		latest = await request("setup-progress", { progress });
		dirty = false;
	}

	async function move(next, asManual = manual, focus) {
		if (!adding && !data.name && data.business.trim())
			data.name = (data.business.trim() + " assistant").slice(0, 80);
		await save(next, asManual);
		stage = next;
		manual = asManual;
		render(focus);
	}

	async function create() {
		// Recheck a resumed review before creating anything from it.
		let website;
		try {
			website = siteUrl(data.website);
		} catch {
			return move("manual", true, "#setup-website");
		}
		if (
			!data.business.trim() ||
			!data.name.trim() ||
			!data.greeting.trim() ||
			Boolean(data.question.trim()) !== Boolean(data.answer.trim()) ||
			(data.imported &&
				(!data.approved || !data.title.trim() || !data.text.trim())) ||
			tasks().length > 5 ||
			tasks().some((question) => question.length > 120)
		)
			return move("manual", true);
		const origins = new Set([location.origin]);
		if (website) origins.add(new URL(website).origin);
		const draft = {
			...(data.profile.trim() ? { businessProfile: data.profile.trim() } : {}),
			name: data.name.trim(),
			greeting: data.greeting.trim(),
			instructions: data.instructions.trim(),
			goal: data.goal.trim() || intentions[data.task][1],
			idleColor: colors[data.tone][1],
			suggestions: tasks(),
			faqs: data.question.trim()
				? [{ question: data.question.trim(), answer: data.answer.trim() }]
				: [],
			sources: data.imported
				? [
						{
							title: data.title.trim(),
							text: data.text.trim(),
							kind: "website",
							url: data.imported,
							importedAt: new Date().toISOString(),
						},
					]
				: [],
			origins: [...origins],
			notice,
			shopify: data.shopify,
			whatsapp: data.whatsapp,
			retainConversations: false,
		};
		const path = initial
			? "onboarding"
			: adding
				? "assistant/create"
				: "workspace/create";
		const payload = adding
			? { draft }
			: {
					name: data.business.trim(),
					website,
					goal: draft.goal,
					task: data.task,
					draft,
				};
		const result = await request(path, payload);
		dirty = false;
		if (!closed) onComplete(result, "overview");
	}

	async function act(action) {
		if (["suggest-setup", "apply-setup", "skip-setup"].includes(action))
			return assist(action);
		invalidateProposal();
		if (action === "exit") {
			if (stage !== "choice" || dirty) await save(stage);
			if (closed) return;
			if (initial) await onLogout();
			else onCancel(latest);
		} else if (action === "restart") {
			if (
				!window.confirm(
					"Discard this setup and start over? Your existing assistants won’t change.",
				)
			)
				return;
			latest = await request("setup-progress", { progress: null });
			Object.assign(data, fresh);
			manual = false;
			dirty = false;
			stage = "choice";
			render();
		} else if (action === "import") {
			let url;
			try {
				url = siteUrl(data.website);
			} catch {
				url = "";
			}
			if (!url)
				return invalid("website", "Enter a public HTTPS page to import.");
			if (new URL(url).search)
				return invalid(
					"website",
					"Remove query parameters before importing a page.",
				);
			if (
				data.imported &&
				!window.confirm("Replace the current imported page and its edits?")
			)
				return;
			const source = await request("import-site", { url });
			if (closed) return;
			data.website = url;
			data.imported = source.url;
			data.title = source.title || new URL(source.url).hostname;
			data.text = source.text;
			data.approved = false;
			dirty = true;
			render("#setup-title");
		} else if (action === "remove") {
			if (!window.confirm("Remove this imported page and its edits?")) return;
			Object.assign(data, {
				imported: "",
				title: "",
				text: "",
				approved: false,
			});
			dirty = true;
			render("#setup-website");
		} else if (action === "back") {
			const index = steps.indexOf(stage);
			await move(
				manual && stage === "review" ? "manual" : steps[index - 1] || "choice",
			);
		} else if (action === "guided") {
			await move(steps[0], false);
		} else if (action === "manual") {
			await move("manual", true);
		} else if (action.startsWith("edit-")) {
			const id = action.slice(5);
			if (manual) await move("manual", true, "#setup-section-" + id);
			else await move(id);
		} else if (action === "next") {
			if (stage === "review") await create();
			else if (validate())
				await move(manual ? "review" : steps[steps.indexOf(stage) + 1]);
		}
	}

	async function run(action) {
		if (busy || closed) return;
		busy = true;
		const error = root.querySelector(".setup-alert");
		const status = root.querySelector(".setup-status");
		error.textContent = "";
		status.textContent =
			action === "suggest-setup"
				? "Preparing your suggestions…"
				: action === "import"
					? "Reading the public page…"
					: action === "next" && stage === "review"
						? "Creating your draft…"
						: "Saving…";
		try {
			await act(action);
		} catch (failure) {
			if (closed) return;
			root.inert = false;
			error.textContent =
				failure.message ||
				"We couldn’t save that change. Your entries are still here.";
			error.focus();
		} finally {
			status.textContent = "";
			busy = false;
		}
	}
	listen(root, "submit", (event) => {
		if (event.target.id !== "setup-brief") return;
		event.preventDefault();
		event.stopPropagation();
		void run("next");
	});
	listen(root, "click", (event) => {
		const target = event.target.closest("button[data-do]");
		if (!target) return;
		event.preventDefault();
		event.stopPropagation();
		void run(target.dataset.do);
	});
	listen(root, "input", (event) => {
		const input = event.target;
		if (input.id === "setup-provider") {
			assistProvider = input.value;
			invalidateProposal();
			render("#setup-provider");
			return;
		}
		const key = input.name;
		if (!Object.hasOwn(data, key)) return;
		invalidateProposal();
		input.setCustomValidity("");
		data[key] = input.type === "checkbox" ? input.checked : input.value;
		dirty = true;
		if (key === "question" || key === "answer") {
			get("answer").setCustomValidity("");
			get("question").setCustomValidity("");
		}
		if (key === "tone")
			root.querySelector(".setup-color-label").textContent =
				colors[data.tone][0];
		if (key === "title" || key === "text") {
			data.approved = false;
			get("approved").checked = false;
		}
	});
	listen(window, "beforeunload", (event) => {
		if (!dirty) return;
		event.preventDefault();
		event.returnValue = true;
	});
	render();
	return () => {
		closed = true;
		events.abort();
	};
}
