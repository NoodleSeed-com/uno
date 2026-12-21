import { createRevisions } from "./revisions.js";
const providers = {
	local: [
		"Local search",
		"Find matching FAQs and source passages on this installation. No content is sent to a model service.",
	],
	rank: [
		"OpenAI ranking",
		"When multiple passages match, send the question, instructions and selected excerpts to OpenAI to choose the best passage.",
	],
	compose: [
		"OpenAI answers",
		"Send the question, instructions and selected excerpts to OpenAI to write an answer with sources.",
	],
	openai: [
		"OpenAI File Search",
		"When you approve a Test, upload the saved knowledge to OpenAI for indexing. OpenAI receives your question and up to three earlier questions when searching the hosted index.",
	],
	ollama: [
		"Ollama",
		"Use your configured Ollama server to answer from matching passages. That server receives the question, up to three earlier questions and supporting text.",
	],
};
const groups = { website: "Website", document: "Documents", answer: "FAQs" };
const labels = {
	website: "Website",
	txt: "Text file",
	markdown: "Markdown",
	pdf: "PDF",
	note: "Note",
};
const queued = (state) => ["queued", "running", "deleting"].includes(state);
const safeLink = (value) => {
	try {
		const url = new URL(value);
		if (url.protocol === "https:" && !url.username && !url.password)
			return url.href;
	} catch {}
	return "";
};
const bytes = (text) => new TextEncoder().encode(text).length;
const maxSource = 256 * 1024;
const websiteSource = (item) => item.kind === "website" || !!safeLink(item.url);
const groupFor = (item) => (websiteSource(item) ? "website" : "document");
const fromPage = (item) => ({
	title: item.title,
	text: item.text,
	kind: "website",
	url: item.url,
	importedAt: new Date().toISOString(),
});
const fromDocument = (item) => ({
	title: item.title,
	text: item.text,
	kind: item.kind,
	importedAt: new Date().toISOString(),
});

export function createLibrary(ui) {
	let scope,
		tab = "website",
		term = "",
		status = "",
		editor = null,
		uploadTarget = null;
	let crawl = null,
		selected = new Set(),
		crawlError = "",
		indexError = "",
		pollTimer,
		generation = 0;
	const {
		context,
		esc,
		root,
		review,
		icon,
		button,
		iconButton,
		tag,
		showDialog,
		confirmAction,
		api,
		paint,
		message,
		commit,
		date,
	} = ui;
	const providerName = (key) => providers[key]?.[0] || providers.local[0];
	const revisions = createRevisions(ui, providerName, privateSources);
	const navigateTab = (key) => {
		tab = key;
		term = "";
		status = "";
		paint();
		root
			.querySelector("[role=tab][aria-selected=true]")
			?.focus({ preventScroll: true });
	};
	function reset() {
		clearTimeout(pollTimer);
		generation++;
		scope = null;
		tab = "website";
		term = "";
		status = "";
		editor = null;
		uploadTarget = null;
		crawl = null;
		selected.clear();
		crawlError = "";
		indexError = "";
	}
	function prepare() {
		const { state } = context();
		if (state?.assistantId !== scope) {
			reset();
			scope = state?.assistantId;
		}
	}
	function canonicalSource(source) {
		return [
			source.kind || "note",
			source.url,
			source.title,
			source.text,
			source.importedAt,
		].join("\0");
	}
	function items() {
		const { draft, state } = context();
		const faq = tab === "answer";
		const key = faq ? "faqs" : "sources";
		const previous = state.draft[key];
		return draft[key].flatMap((item, index) => {
			if (!faq && groupFor(item) !== tab) return [];
			const same = previous.some((old) =>
				faq
					? old.question === item.question && old.answer === item.answer
					: old.title === item.title &&
						old.text === item.text &&
						canonicalSource(old) === canonicalSource(item),
			);
			const existing = previous.some((old) =>
				faq
					? old.question === item.question
					: old.title === item.title || (item.url && item.url === old.url),
			);
			return [
				{
					item,
					index,
					key,
					faq,
					state: same ? "Saved" : existing ? "Edited" : "New",
				},
			];
		});
	}
	function sourceLink(url, title) {
		const href = safeLink(url);
		return href
			? `<a class="source-link" href="${esc(href)}" rel="noopener noreferrer" referrerpolicy="no-referrer" target="_blank">${esc(title || href)}${icon("ArrowTopRightOnSquare")}</a>`
			: esc(title);
	}
	function privateSources(turn) {
		const refs = turn.citations;
		if (!Array.isArray(refs) || !refs.length)
			return turn.sources?.length
				? `<small>${turn.sources.length === 1 ? "Source" : "Sources"} · ${turn.sources.map(esc).join(", ")}</small>`
				: "";
		return `<div class="reference-list">${refs.map((ref) => `<div><small>Source · ${sourceLink(ref.url, ref.title || ref.url || "Approved text")}</small>${ref.quote ? `<details class="cited-quote"><summary>See excerpt</summary><blockquote>${esc(ref.quote)}</blockquote></details>` : ""}</div>`).join("")}</div>`;
	}
	function provider() {
		const { draft, state } = context();
		const value = draft.knowledgeProvider || "local";
		const options = Object.entries(providers)
			.map(([key, [label]]) => {
				const available =
					key === "local" ||
					(!!state.knowledgeProviders?.[key] &&
						(key !== "openai" || state.account?.owner === true));
				return `<option value="${key}"${value === key ? " selected" : ""}${available ? "" : " disabled"}>${esc(label)}${available ? "" : key === "openai" && !state.account?.owner ? " · Owner only" : " · Not configured"}</option>`;
			})
			.join("");
		return `<div class="provider-picker"><label for="provider">Answer provider</label><select id="provider" data-field="knowledgeProvider" aria-describedby="provider-help">${options}</select>
 <p class="note" id="provider-help">${esc(providers[value]?.[1])}</p></div>`;
	}
	function providerDisclosure(key) {
		return `<dt>Answer provider</dt><dd>${esc(providerName(key))} · ${esc(providers[key]?.[1] || providers.local[1])}</dd>`;
	}
	function indexPanel() {
		const { state } = context(),
			index = state.knowledgeIndex;
		const older =
			index &&
			Number.isInteger(index.revision) &&
			index.revision !== state.revision;
		if (!index && !indexError && !state.remoteIndexes) return "";
		const title = {
			queued: "Waiting to upload",
			running: "Indexing knowledge",
			ready: "Index ready",
			failed: "Indexing failed",
			deleting: "Removing index",
			removed: "Index removed",
		};
		const canRemove =
			state.account?.owner &&
			state.remoteIndexes > 0 &&
			index?.state !== "deleting";
		const active = state.live?.snapshot?.knowledgeProvider === "openai";
		return `<section class="index-progress"><h3>OpenAI File Search</h3>
 ${
		index
			? `<p role="status">${esc(title[index.state] || "Index status unavailable")}${older ? " · revision " + Number(index.revision) : ""}</p>
 ${older && index.state === "ready" ? '<p class="note">This index belongs to an earlier revision. Test the current draft before publishing it.</p>' : ""}
 ${index.state === "running" || index.state === "queued" ? `<progress aria-label="Indexed sources" ${index.total ? `max="${Number(index.total)}" value="${Number(index.indexed)}"` : ""}></progress><p class="note">${Number(index.indexed)} of ${Number(index.total)} sources indexed.</p>` : ""}
 ${index.message ? `<p class="note">${esc(index.message)}</p>` : ""}
 ${index.state === "failed" && state.account?.owner ? `<div class="library-actions">${!index.independent && !index.purge && !older && state.draft.knowledgeProvider === "openai" ? button("lib-retry-index", "Retry Test index", "ArrowPath") : ""}${index.id ? button("lib-remove-failed", "Clean up failed upload", "Trash", "ghost", 'data-job="' + esc(index.id) + '"') : ""}</div>` : ""}`
			: ""
 }
 ${state.remoteIndexes > 0 ? `<p class="note">${state.remoteIndexes} hosted ${state.remoteIndexes === 1 ? "index" : "indexes"} retained for this assistant.</p>` : ""}
 ${indexError ? `<p class="note" role="alert">${esc(indexError)}</p>${button("lib-check-index", "Check progress", "ArrowPath")}` : ""}
 ${canRemove ? (active ? '<p class="note">Disable Live or publish a different provider before removing the hosted index.</p>' : button("lib-remove-index", "Remove hosted index", "Trash", "danger")) : ""}</section>`;
	}
	function sourceRow({ item, index, key, faq, state }) {
		const attrs = `data-index="${index}" data-group="${key}"`;
		const title = faq ? item.question : item.title;
		const original = safeLink(item.url);
		const origin = original
			? new URL(original).hostname
			: labels[item.kind] || "Note";
		return `<article class="source-record">
 <div class="source-line"><span class="source-kind">${icon(faq ? "ChatBubbleLeftRight" : original ? "GlobeAlt" : "DocumentText")}</span>
 <div class="source-copy"><h3>${esc(title || "Untitled")}</h3>
 <small>${faq ? "Question and answer" : esc(origin)}${item.importedAt ? ` · Imported ${date(item.importedAt)}` : ""}</small></div>
 ${tag(state, state === "Saved")}</div>
 <p class="source-excerpt">${esc((faq ? item.answer : item.text).slice(0, 260))}</p>
 ${original ? `<div class="source-location">${sourceLink(original, original)}</div>` : ""}
 <div class="source-controls">${button("lib-edit", "Review and edit", null, "secondary", attrs)}
 ${original ? button("lib-refresh", "Refresh page", "ArrowPath", "ghost", attrs) : !faq && item.kind && item.kind !== "note" ? button("lib-replace", "Replace file", "ArrowUpTray", "ghost", attrs) : ""}
 ${iconButton("lib-remove", "Remove " + (title || "entry"), "Trash", attrs)}</div></article>`;
	}
	function matches(list) {
		const q = term.toLocaleLowerCase().trim();
		const filtered = list.filter(
			({ item, state }) =>
				(!status || status === state) &&
				(!q ||
					[item.title, item.text, item.url, item.question, item.answer].some(
						(value) => value?.toLocaleLowerCase().includes(q),
					)),
		);
		return (
			`<p class="note match-count" role="status">${filtered.length} of ${list.length} ${tab === "answer" ? "answers" : tab === "website" ? "pages" : "documents"}</p>` +
			(filtered.length
				? filtered.map(sourceRow).join("")
				: `<div class="library-empty"><h3>No matches</h3><p class="note">Try a different search or clear the filters.</p>${button("lib-clear", "Clear filters", null, "secondary")}</div>`)
		);
	}
	function listView() {
		const list = items();
		if (!list.length) {
			const [symbol, title, detail] = {
				website: [
					"GlobeAlt",
					"Bring in pages from your website",
					"Import a single page or discover related pages. Review each selection before adding it to the draft.",
				],
				document: [
					"DocumentText",
					"Add a document",
					"Upload a text, Markdown or PDF file up to 2 MiB. You can also paste a note.",
				],
				answer: [
					"ChatBubbleLeftRight",
					"Write an answer",
					"Start with a question customers often ask and give the exact answer you want them to see.",
				],
			}[tab];
			return `<div class="library-empty"><span class="item-icon">${icon(symbol)}</span><h2>${title}</h2><p class="note">${detail}</p>${addButtons()}${tab !== "answer" ? preparationAction() : ""}</div>`;
		}
		return `<div class="library-toolbar">${addButtons()}${tab !== "answer" ? preparationAction() : ""}</div>
 <div class="library-filters">
 <label class="sr-only" for="library-search">Search ${groups[tab]}</label><input type="search" id="library-search" value="${esc(term)}" placeholder="Search ${tab === "website" ? "pages" : groups[tab].toLowerCase()}…">
 <label class="sr-only" for="library-status">Filter by draft status</label><select id="library-status">${["", "New", "Edited", "Saved"].map((key) => `<option value="${key}" ${status === key ? "selected" : ""}>${key || "All statuses"}</option>`).join("")}</select></div>
 <div id="library-results">${matches(list)}</div>`;
	}
	function addButtons() {
		const { draft } = context();
		const full = draft.sources.length >= 100;
		if (tab === "answer")
			return draft.faqs.length < 60
				? button("lib-add-faq", "Add question", "Plus", "primary")
				: '<p class="note">All 60 FAQ slots are in use.</p>';
		if (tab === "website")
			return button(
				"lib-import",
				"Import website",
				"GlobeAlt",
				"primary",
				queued(crawl?.state || context().state.crawl?.state) ? "disabled" : "",
			);
		if (full)
			return '<p class="note">All 100 source slots are in use. Replace a file or remove a source first.</p>';
		return `<div class="library-actions">${button("lib-file", "Upload file", "ArrowUpTray", "primary")}${button("lib-note", "Add source", "Plus")}</div>`;
	}
	function render() {
		const { draft } = context();
		const counts = {
			website: draft.sources.filter(websiteSource).length,
			document: draft.sources.filter((item) => !websiteSource(item)).length,
			answer: draft.faqs.length,
		};
		return `<div class="knowledge-tabs"><div role="tablist" aria-label="Knowledge sources" class="knowledge-types">${Object.entries(
			groups,
		)
			.map(
				([key, label]) =>
					`<button type="button" role="tab" data-action="lib-tab" data-tab="${key}" id="tab-${key}" aria-label="${label}" aria-controls="knowledge-panel" aria-selected="${tab === key}" tabindex="${tab === key ? 0 : -1}">${label}<span>${counts[key]}</span></button>`,
			)
			.join("")}</div>
 <div id="knowledge-panel" role="tabpanel" aria-labelledby="tab-${tab}">
 ${tab === "website" ? `<div id="crawl-status">${crawlPanel()}</div>` : ""}${listView()}
 <input id="source-file" type="file" accept=".pdf,.txt,.md,.markdown,text/plain,text/markdown,application/pdf" aria-label="Upload document" hidden>
 </div></div>
 ${tab === "website" ? revisions.refreshControl() : ""}
 <div id="knowledge-releases">${revisions.trialPanel()}</div>
 <div class="library-settings">${provider()}<div id="library-index">${indexPanel()}</div></div>`;
	}

	function prepareAvailability() {
		const { draft } = context();
		if (!draft.sources.length)
			return "Save a page or document to prepare knowledge.";
		if (draft.sources.length >= 100)
			return "Remove a source first to make space for a new note.";
		if (ui.dirty()) return "Save your draft before preparing knowledge.";
		return "";
	}
	function preparationAction() {
		const reason = prepareAvailability();
		return `<div class="prepare-entry">${button("lib-prepare", "Prepare knowledge", "Sparkles", "secondary", reason ? 'disabled aria-describedby="prepare-hint"' : "")}${reason ? `<p class="note" id="prepare-hint">${esc(reason)}</p>` : ""}</div>`;
	}
	function prepareDialog() {
		const { state } = context();
		const reason = prepareAvailability();
		if (reason) throw Error(reason);
		const sites = state.draft.sources;
		const choices = [
			["local", "Local grouping"],
			["openai", "OpenAI"],
			["ollama", "Ollama"],
		];
		showDialog(
			"Prepare knowledge",
			`<form id="library-prepare" class="library-form">
 <p>Group sentences from up to 12 saved pages or documents into one editable note. The original sources stay in place. Passages longer than 2,000 characters are skipped.</p>
 <fieldset class="prepare-sources"><legend>Choose sources</legend>${sites.map((item, i) => `<label class="prepare-source"><input type="checkbox" name="source" value="${i}"><span>${esc(item.title)}<small>${esc(item.url || labels[item.kind] || "Note")}</small></span></label>`).join("")}</fieldset>
 <p class="note" role="status" id="prepare-count">0 of 12 selected</p>
 <label for="prepare-mode">Group with</label><select id="prepare-mode" name="provider">${choices
		.map(([key, name]) => {
			const canUse =
				key === "local" ||
				(state.account?.owner && state.knowledgeProviders?.[key]);
			return `<option value="${key}" ${canUse ? "" : "disabled"}>${name}${canUse ? "" : !state.account?.owner ? " · Owner only" : " · Not configured"}</option>`;
		})
		.join("")}</select>
 <p id="prepare-disclosure" class="note"></p><label class="prepare-source" id="prepare-permission" hidden><input type="checkbox" name="approval"><span></span></label>
 <p id="form-error" role="alert"></p>
 <footer>${button("cancel", "Cancel", null, "secondary")}<button class="btn primary" type="submit" disabled>Prepare note</button></footer></form>`,
		);
		refreshPrepareForm(review.querySelector("form"));
	}
	function refreshPrepareForm(form, changed) {
		const count = form.querySelectorAll("[name=source]:checked").length;
		for (const control of form.querySelectorAll("[name=source]"))
			control.disabled = !control.checked && count >= 12;
		form.querySelector("#prepare-count").textContent =
			`${count} of 12 selected`;
		const mode = form.elements.provider.value;
		const remote = mode !== "local";
		const name = mode === "openai" ? "OpenAI" : "the configured Ollama server";
		const permission = form.querySelector("#prepare-permission");
		permission.hidden = !remote;
		if (changed !== "approval") form.elements.approval.checked = false;
		permission.querySelector("span").textContent =
			`I approve sending excerpts from the selected sources to ${name}.`;
		form.querySelector("#prepare-disclosure").textContent = remote
			? `Send up to 40 excerpts (24 KB) to ${name} for grouping by topic. Check the material before sharing it.`
			: "Group up to 100 original passages and remove duplicates on this installation. No content goes to a model provider.";
		form.querySelector("button[type=submit]").disabled =
			!count || (remote && !form.elements.approval.checked);
	}
	async function prepareNote(form, data) {
		const { state } = context(),
			sourceIndexes = data.getAll("source").map(Number),
			provider = String(data.get("provider"));
		const reason = prepareAvailability();
		if (reason) throw Error(reason);
		if (!sourceIndexes.length || sourceIndexes.length > 12)
			throw Error("Choose between one and twelve saved sources.");
		if (
			provider !== "local" &&
			(!state.account?.owner || !data.has("approval"))
		)
			throw Error(
				"Owner approval is required before sharing material with a model.",
			);
		const trigger = form.querySelector("button[type=submit]");
		trigger.disabled = true;
		trigger.textContent = "Preparing…";
		for (const control of form.querySelectorAll("input,select"))
			control.disabled = true;
		form.querySelector("#form-error").textContent = "";
		try {
			const result = await api("knowledge/prepare", {
				revision: state.revision,
				sourceIndexes,
				provider,
				approved: true,
			});
			if (!form.isConnected || !review.open) return;
			editSource(
				{ kind: "note", title: result.title, text: result.text },
				null,
				null,
				`${result.count} ${result.count === 1 ? "passage" : "passages"} from ${sourceIndexes.length} saved ${sourceIndexes.length === 1 ? "source" : "sources"}. ${result.duplicates} ${result.duplicates === 1 ? "duplicate" : "duplicates"} removed.${result.omitted ? ` ${result.omitted} more omitted due to size limits.` : ""} Review each passage before adding the note to Documents.`,
			);
		} finally {
			if (form.isConnected) {
				trigger.textContent = "Prepare note";
				for (const control of form.querySelectorAll("input,select"))
					control.disabled = false;
				refreshPrepareForm(form);
			}
		}
	}

	function websiteDialog() {
		const { state } = context();
		showDialog(
			"Import website",
			`<form id="library-website" class="library-form">
 <p>Enter a public page. Add it on its own or find more pages from the same site.</p>
 <label for="url">Website URL</label><input id="url" required type="text" inputmode="url" maxlength="2048" name="url" value="${esc(state.workspace.website)}" placeholder="https://example.com/help">
 <p class="note">Use HTTPS without a query string or login.</p>
 <label for="crawl-limit">Maximum pages to discover</label><input name="limit" id="crawl-limit" type="number" min="1" max="100" step="1" required value="10">
 <p class="note">Review the imported text before adding it to this assistant.</p>
 <p id="form-error" role="alert"></p>
 <footer><button class="btn secondary" type="submit" name="mode" value="page">Import page</button>
 <button class="btn primary" type="submit" name="mode" value="crawl">Discover pages</button></footer></form>`,
		);
		review.querySelector("#url").focus();
	}
	function editSource(item, index = null, pageIndex = null, reviewNote = "") {
		const faq = Object.hasOwn(item, "question");
		editor = { item, index, pageIndex, faq };
		const reviewing = pageIndex !== null;
		const heading = reviewNote
			? "Review prepared note"
			: faq
				? index === null
					? "Write an answer"
					: "Edit answer"
				: reviewing
					? "Review page"
					: index === null
						? "Review source"
						: "Review changes";
		const description = reviewing
			? "Changes here stay in the review list until you add the selected pages."
			: index === null
				? "Review what the assistant can use. You’ll save your draft separately."
				: "Saving replaces this entry in your draft. Your Live version stays unchanged.";
		showDialog(
			heading,
			`<form id="library-editor" class="library-form">
 <p>${esc(reviewNote || description)}</p>
 ${reviewing && crawl?.changes?.[pageIndex] === "Changed" ? `<details><summary>Compare saved text</summary><textarea readonly aria-label="Saved page text" rows="6">${esc(context().state.draft.sources.find((s) => s.url === item.url)?.text)}</textarea></details>` : ""}
 ${item.url ? `<p class="source-location">${sourceLink(item.url, item.url)}</p>` : ""}
 ${item.importedAt ? `<p class="note">Imported ${date(item.importedAt)} · ${esc(labels[item.kind])}</p>` : ""}
 <label for="source-title">${faq ? "Question" : "Title"}</label><input required id="source-title" name="title" maxlength="${faq ? 256 : 300}" value="${esc(faq ? item.question : item.title)}">
 <label for="source-text">${faq ? "Answer" : "Source text"}</label><textarea id="source-text" name="text" required rows="${faq ? 6 : 11}" maxlength="${faq ? 4000 : maxSource}">${esc(faq ? item.answer : item.text)}</textarea>
 <p class="note" id="source-size">${faq ? "Up to 4,000 characters." : "Up to 256 KiB of text. Only the reviewed text is added."}</p>
 <p id="form-error" role="alert"></p>
 <footer>${button("cancel", "Cancel", null, "secondary")}<button type="submit" class="btn primary">${reviewing ? "Keep changes" : index === null ? "Add to draft" : "Update draft"}</button></footer></form>`,
		);
		review.querySelector("#source-title").focus({ preventScroll: true });
	}
	function validateSources(sources) {
		if (sources.length > 100)
			throw Error(
				"You can keep up to 100 pages and documents. Remove an entry or select fewer pages.",
			);
		let size = 0;
		for (const item of sources) {
			const length = bytes(item.text);
			if (
				!length ||
				length > maxSource ||
				!item.title.trim() ||
				item.title.length > 300
			)
				throw Error(
					"Each source needs a title of up to 300 characters and up to 256 KiB of text.",
				);
			size += length;
		}
		if (size > 25 * 1024 * 1024)
			throw Error(
				"The selected text exceeds 25 MiB. Remove an entry or shorten the text.",
			);
	}
	function existingPage(item) {
		const url = safeLink(item.url);
		return url
			? context().draft.sources.findIndex((s) => safeLink(s.url) === url)
			: -1;
	}
	function applySourceForm(data) {
		const { draft } = context();
		const { item, index, pageIndex, faq } = editor;
		const title = String(data.get("title")).trim(),
			text = String(data.get("text")).trim();
		if (!title || !text)
			throw Error(
				faq ? "Enter a question and answer." : "Enter a title and source text.",
			);
		const value = faq
			? { question: title, answer: text }
			: { ...item, title, text };
		if (pageIndex !== null) {
			validateSources([value]);
			crawl.pages[pageIndex] = value;
			selected.add(pageIndex);
			review.close();
			refreshCrawl();
			root
				.querySelector(
					`[data-action=lib-review-page][data-index="${pageIndex}"]`,
				)
				?.focus();
			return;
		}
		const key = faq ? "faqs" : "sources";
		const entries = draft[key].slice();
		if (index !== null) entries[index] = value;
		else entries.push(value);
		if (faq && entries.length > 60)
			throw Error(
				"Remove a question first. This assistant can have up to 60 FAQs.",
			);
		if (!faq) validateSources(entries);
		draft[key] = entries;
		editor = null;
		tab = faq ? "answer" : groupFor(value);
		term = "";
		status = "";
		review.close();
		paint();
		root
			.querySelector(
				`[data-action=lib-edit][data-index="${index ?? entries.length - 1}"]`,
			)
			?.focus();
		message(index === null ? "Added to your draft." : "Draft updated.");
	}
	async function readFile(file) {
		if (!file) return;
		const index = uploadTarget;
		uploadTarget = null;
		if (
			!/\.(pdf|txt|md|markdown)$/i.test(file.name) ||
			file.size > 2 * 1024 * 1024 ||
			!file.size
		)
			throw Error("Choose a non-empty PDF, text or Markdown file up to 2 MiB.");
		showDialog(
			"Read document",
			`<div class="library-form" id="extracting"><p>${esc(file.name)}</p><p class="note" role="status">Extracting text on your server…</p><p id="form-error" role="alert"></p><footer>${button("cancel", "Cancel", null, "secondary")}</footer></div>`,
		);
		const modal = review.querySelector("#extracting");
		const base64 = await new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result).split(",")[1]);
			reader.onerror = () => reject(Error("Unable to read the selected file."));
			reader.readAsDataURL(file);
		});
		if (!modal.isConnected || !review.open) return;
		try {
			const doc = await api("extract-document", {
				filename: file.name,
				base64,
			});
			if (modal.isConnected && review.open)
				editSource(fromDocument(doc), index);
		} catch (error) {
			modal.querySelector(".note").textContent =
				"No text was added to your draft. You can also paste a text version.";
			throw error;
		}
	}
	function crawlPanel() {
		const latest = context().state.crawl;
		const current = crawl?.id === latest?.id ? crawl : latest;
		if (!current && !crawlError) return "";
		const state = current?.state;
		const pages = current?.pages || [],
			issues = current?.issues || [];
		const active = queued(state);
		const ready = state === "ready";
		const label = {
			queued: "Website import queued",
			running: "Reading website pages",
			ready: "Review website pages",
			failed: "Website import failed",
			cancelled: "Website import cancelled",
		};
		const selectedCount = selected.size;
		const readyRows = pages
			.map(
				(item, index) => `<div class="crawl-page">
 <label><input type="checkbox" data-select-page="${index}" ${selected.has(index) ? "checked" : ""}><span>${esc(item.title)}<small>${esc(item.url)}</small>
 ${current.changes ? `<small>${esc(current.changes[index])} since the saved draft</small>` : existingPage(item) >= 0 ? "<small>Replaces a page in your draft</small>" : ""}</span></label>
 ${button("lib-review-page", "Review", null, "secondary", `data-index="${index}"`)}</div>`,
			)
			.join("");
		return `<section class="crawl-panel">
 <div class="row"><h3>${esc(label[state] || "Website import")}</h3>
 ${active ? button("lib-stop", "Cancel import", null, "secondary") : iconButton("lib-reload", "Refresh import status", "ArrowPath")}</div>
 <p class="note" role="status">${active ? `${pages.length} pages available. You can leave this section and return later.` : ready ? `${pages.length} pages found. Select the text you want your assistant to use.` : "The import did not change your draft."}</p>
 ${crawlError ? `<p class="library-error" role="alert">${esc(crawlError)}</p>${button("lib-reload", "Retry status", "ArrowPath")}` : ""}
 ${current?.missing?.length ? `<details class="crawl-issues"><summary>${current.missing.length} saved pages absent from this check</summary><p>Limits, access rules or missing links may have excluded these pages. No sources were removed.</p>${current.missing.map((url) => `<p>${esc(url)}</p>`).join("")}</details>` : ""}
 ${issues.length ? `<details class="crawl-issues"><summary>${issues.length} ${issues.length === 1 ? "page needs" : "pages need"} attention</summary>${issues.map((issue) => `<p>${esc(issue.url)}<br>${esc(issue.message)}</p>`).join("")}</details>` : ""}
 ${
		ready && pages.length
			? `<div class="row crawl-choices"><button type="button" class="text-action" data-action="lib-select-pages">${selectedCount === pages.length ? "Clear selection" : "Select all"}</button><span class="note" id="selected-count">${selectedCount} selected</span></div>
 <div class="crawl-pages">${readyRows}</div>${button("lib-apply-pages", "Add selected pages", "Plus", "primary", selectedCount ? "" : "disabled")}`
			: ""
 }
 ${ready && !pages.length ? '<p class="note">No readable pages were found. You can try a different URL or paste a note in Documents.</p>' : ""}
 </section>`;
	}
	function refreshCrawl() {
		const panel = root.querySelector("#crawl-status");
		if (!panel) return;
		panel.innerHTML = crawlPanel();
		const trigger = root.querySelector("[data-action=lib-import]");
		if (trigger)
			trigger.disabled = queued(crawl?.state || context().state.crawl?.state);
	}
	function showSelectedCount() {
		const count = selected.size;
		root.querySelector("#selected-count").textContent = `${count} selected`;
		root.querySelector("[data-action=lib-select-pages]").textContent =
			count === crawl.pages.length ? "Clear selection" : "Select all";
		root.querySelector("[data-action=lib-apply-pages]").disabled = !count;
	}
	function importSelected() {
		const draft = context().draft;
		if (!selected.size) return;
		const entries = draft.sources.slice();
		let replaced = 0;
		for (const index of selected) {
			const item = crawl.pages[index];
			const url = safeLink(item.url);
			if (!url)
				throw Error(
					"A selected page has an invalid address. Deselect it and try again.",
				);
			const match = entries.findIndex((s) => safeLink(s.url) === url);
			if (match === -1) entries.push(fromPage(item));
			else {
				entries[match] = fromPage(item);
				replaced++;
			}
		}
		validateSources(entries);
		const count = selected.size;
		confirmAction(
			"Add pages to your draft?",
			`<p>${count} ${count === 1 ? "page" : "pages"} selected. ${replaced ? `${replaced} existing ${replaced === 1 ? "page will" : "pages will"} be replaced, including any manual edits.` : ""} Your Live version will stay the same.</p>`,
			"Add to draft",
			async () => {
				if (crawl?.baseline)
					await api("knowledge/refresh-check", {
						id: crawl.id,
						baseline: crawl.baseline,
						revision: context().state.revision,
					});
				draft.sources = entries;
				selected.clear();
				status = "";
				term = "";
				paint();
				message(
					`${count} ${count === 1 ? "page" : "pages"} added to your draft.`,
				);
				root.querySelector("#library-search")?.focus();
			},
		);
	}
	async function submitWebsite(form, submitter, data) {
		const url = String(data.get("url")).trim();
		const discover = submitter?.value === "crawl";
		const control = submitter || form.querySelector("button[type=submit]");
		const original = control.textContent;
		form.querySelector("#form-error").textContent = "";
		control.textContent = discover ? "Starting…" : "Importing…";
		control.disabled = true;
		try {
			if (discover) {
				const job = await api("crawl", {
					url,
					limit: Number(data.get("limit")),
				});
				context().state.crawl = job;
				crawl = job;
				crawlError = "";
				selected.clear();
				if (form.isConnected) review.close();
				paint();
			} else {
				const page = fromPage(await api("import-site", { url }));
				const index = existingPage(page);
				if (review.open && form.isConnected)
					editSource(page, index < 0 ? null : index);
			}
		} finally {
			control.disabled = false;
			control.textContent = original;
		}
	}

	function pollPlanned() {
		const { state, page, active } = context();
		if (!active || !state?.authenticated) return false;
		const job = state.crawl;
		return (
			(page === "knowledge" &&
				tab === "website" &&
				job &&
				!crawlError &&
				(!crawl ||
					crawl.id !== job.id ||
					crawl.state !== job.state ||
					queued(crawl.state) ||
					!crawl.pages)) ||
			(queued(state.knowledgeIndex?.state) && !indexError)
		);
	}
	function schedule(immediate = false) {
		clearTimeout(pollTimer);
		if (!pollPlanned()) return;
		const current = generation;
		pollTimer = setTimeout(
			async () => {
				if (current !== generation || !pollPlanned()) return;
				const { state, busy, page } = context();
				if (busy || document.hidden || review.open) {
					schedule();
					return;
				}
				if (
					page === "knowledge" &&
					tab === "website" &&
					state.crawl &&
					!crawlError &&
					(state.crawl.id !== crawl?.id ||
						queued(crawl?.state) ||
						!crawl?.pages ||
						state.crawl.state !== crawl?.state)
				) {
					try {
						const latest = await api(
							"crawl/status",
							{ id: state.crawl.id },
							{ background: true },
						);
						if (current !== generation || context().state !== state) return;
						if (crawl?.id !== latest.id) selected.clear();
						crawl = latest;
						state.crawl = { id: latest.id, state: latest.state };
						refreshCrawl();
					} catch (error) {
						if (current !== generation) return;
						crawlError = error.message;
						refreshCrawl();
					}
				}
				if (queued(state.knowledgeIndex?.state) && !indexError) {
					try {
						const latest = await api("state", undefined, { background: true });
						if (current !== generation || context().state !== state) return;
						if (
							!latest.authenticated ||
							latest.assistantId !== scope ||
							latest.revision !== state.revision
						)
							throw Error(
								"This workspace has changed. Reload to check the latest status.",
							);
						state.knowledgeTrial = latest.knowledgeTrial;
						ui.receiveIndex(latest);
						const box = root.querySelector("#knowledge-releases");
						if (box) box.innerHTML = revisions.trialPanel();
					} catch (error) {
						if (current !== generation) return;
						indexError = error.message;
						message(
							"Unable to confirm indexing progress. Check Knowledge.",
							true,
						);
					}
					for (const panel of root.querySelectorAll(
						"[data-index-panel],#library-index",
					))
						panel.innerHTML = indexPanel();
				}
				if (current === generation) schedule();
			},
			immediate ? 20 : 1800,
		);
	}
	function afterPaint() {
		generation++;
		const job = context().state.crawl;
		if (job?.id !== crawl?.id) {
			crawl = null;
			selected.clear();
			crawlError = "";
		}
		if (!queued(context().state.knowledgeIndex?.state)) indexError = "";
		schedule(job && !crawl?.pages);
	}
	async function act(btn) {
		const { action, group, index: raw } = btn.dataset;
		const { draft, state } = context(),
			index = Number(raw);
		if (action === "lib-k-status") {
			const latest = await api("state");
			if (
				state.assistantId !== latest.assistantId ||
				state.revision !== latest.revision ||
				state.activation !== latest.activation
			)
				throw Error(
					"The workspace has changed. Refresh to view the current schedule.",
				);
			state.crawl = latest.crawl;
			state.refreshSchedule = latest.refreshSchedule;
			state.knowledgeTrial = latest.knowledgeTrial;
			crawl = null;
			crawlError = "";
			selected.clear();
			paint();
			return;
		}
		if (action.startsWith("lib-k-")) return revisions.act(btn);
		switch (action) {
			case "lib-tab":
				navigateTab(btn.dataset.tab);
				break;
			case "lib-clear":
				term = "";
				status = "";
				root.querySelector("#library-search").value = "";
				root.querySelector("#library-status").value = "";
				root.querySelector("#library-results").innerHTML = matches(items());
				root.querySelector("#library-search").focus();
				break;
			case "lib-prepare":
				prepareDialog();
				break;
			case "lib-import":
				websiteDialog();
				break;
			case "lib-note":
				editSource({ kind: "note", title: "", text: "" });
				break;
			case "lib-add-faq":
				editSource({ question: "", answer: "" });
				break;
			case "lib-file":
			case "lib-replace":
				uploadTarget = action === "lib-file" ? null : index;
				root.querySelector("#source-file").click();
				break;
			case "lib-edit":
				editSource(draft[group][index], index);
				break;
			case "lib-remove": {
				const title = draft[group][index].title || draft[group][index].question;
				confirmAction(
					"Remove from this draft?",
					`<p>${esc(title)} will be removed from the draft. Existing published versions will keep their copy.</p>`,
					"Remove",
					() => {
						draft[group].splice(index, 1);
						paint();
						(
							root.querySelector("#library-search") ||
							root.querySelector("[role=tab][aria-selected=true]")
						)?.focus();
					},
				);
				break;
			}
			case "lib-refresh": {
				const item = draft.sources[index];
				const fresh = await api("import-site", { url: item.url });
				editSource(fromPage(fresh), index);
				break;
			}
			case "lib-stop": {
				const latest = await api("crawl/cancel", { id: state.crawl.id });
				crawl = latest;
				state.crawl = { id: latest.id, state: latest.state };
				crawlError = "";
				refreshCrawl();
				schedule();
				break;
			}
			case "lib-reload":
				crawlError = "";
				crawl = null;
				selected.clear();
				schedule(true);
				break;
			case "lib-review-page":
				editSource(fromPage(crawl.pages[index]), null, index);
				break;
			case "lib-select-pages": {
				const all = selected.size === crawl.pages.length;
				selected.clear();
				for (const box of root.querySelectorAll("[data-select-page]")) {
					box.checked = !all;
					if (!all) selected.add(Number(box.dataset.selectPage));
				}
				showSelectedCount();
				break;
			}
			case "lib-apply-pages":
				importSelected();
				break;
			case "lib-check-index":
				indexError = "";
				schedule(true);
				break;
			case "lib-retry-index":
				if (ui.dirty())
					throw Error("Save or discard changes before retrying the Test.");
				return confirmTest((approved) =>
					commit(
						"test",
						{ revision: state.revision, uploadApproved: approved },
						"Test index retry requested.",
					),
				);
			case "lib-remove-failed":
				return confirmAction(
					"Clean up this failed upload?",
					"<p>Remove this attempt’s recorded files and index from the provider. Confirm missing or unrecorded resources in the original project. The working Live and Test versions will remain in place.</p>",
					"Request cleanup",
					() =>
						commit(
							"knowledge/remove-failed",
							{ job: btn.dataset.job },
							"Cleanup requested.",
						),
				);
			case "lib-remove-index":
				if (!state.account?.owner) return;
				confirmAction(
					"Remove all hosted indexes?",
					"<p>This requests removal of all uploaded files and indexes for this assistant from OpenAI. Previous File Search versions will no longer be available for rollback. Your local draft stays intact.</p>",
					"Request removal",
					() =>
						commit(
							"knowledge/remove",
							{ revision: state.revision },
							"Removal requested.",
						),
				);
				break;
		}
	}
	function submit(form, submitter) {
		const data = new FormData(form);
		if (
			["library-schedule", "library-stage", "library-probe"].includes(form.id)
		)
			return revisions.submit(form, data);
		if (form.id === "library-prepare") return prepareNote(form, data);
		if (form.id === "library-editor") return applySourceForm(data);
		if (form.id === "library-website")
			return submitWebsite(form, submitter, data);
	}
	function input(control) {
		if (control.form?.id === "library-prepare") {
			refreshPrepareForm(control.form, control.name);
			return;
		}
		if (control.id === "library-search" || control.id === "library-status") {
			if (control.id === "library-search") term = control.value;
			else status = control.value;
			root.querySelector("#library-results").innerHTML = matches(items());
			return;
		}
		if (control.id === "provider") {
			root.querySelector("#provider-help").textContent =
				providers[control.value][1];
			queueMicrotask(() => {
				const entry = root.querySelector(".prepare-entry");
				if (entry) entry.outerHTML = preparationAction();
			});
			return;
		}
		if (control.hasAttribute("data-select-page")) {
			const index = Number(control.dataset.selectPage);
			if (control.checked) selected.add(index);
			else selected.delete(index);
			showSelectedCount();
		}
	}
	function keydown(event) {
		if (!event.target.matches('.knowledge-types [role="tab"]')) return;
		const order = Object.keys(groups);
		const keys = {
			ArrowRight: (order.indexOf(tab) + 1) % 3,
			ArrowLeft: (order.indexOf(tab) + 2) % 3,
			Home: 0,
			End: 2,
		};
		if (!Object.hasOwn(keys, event.key)) return;
		event.preventDefault();
		navigateTab(order[keys[event.key]]);
	}
	function confirmTest(build) {
		const { draft, state } = context();
		const key = draft.knowledgeProvider || "local";
		if (key !== "local" && !state.knowledgeProviders?.[key])
			throw Error("Select an available answer provider in Knowledge.");
		if (key !== "openai") return build(false);
		if (!state.account?.owner)
			throw Error(
				"Only the installation owner can upload knowledge for File Search.",
			);
		if (!draft.sources.length && !draft.faqs.length)
			throw Error("Add at least one source or FAQ before testing File Search.");
		confirmAction(
			"Upload knowledge to OpenAI?",
			`<p>Testing this draft uploads ${draft.faqs.length} FAQs and ${draft.sources.length} sources to OpenAI File Search. Check the content and remove sensitive material first.</p><p>OpenAI stores the index until you request its removal. The current question and up to three earlier questions may be sent to OpenAI. No changes go Live until you publish.</p>`,
			"Upload and test",
			() => {
				indexError = "";
				return build(true);
			},
		);
	}
	return {
		prepare,
		reset,
		render,
		provider,
		providerDisclosure,
		privateSources,
		act,
		input,
		keydown,
		submit,
		readFile,
		confirmTest,
		afterPaint,
		indexPanel,
	};
}
