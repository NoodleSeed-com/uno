import { requestFlow } from "./power-flow.js";
const labels = {
	short_text: "Short answer",
	long_text: "Detailed answer",
	email: "Email address",
	phone: "Phone number",
	number: "Number",
	date: "Date",
	checkbox: "Yes or no",
	select: "Choose one",
	multi_select: "Choose several",
};
const kinds = {
	product: "Product",
	service: "Service",
	class: "Class",
	event: "Event",
	experience: "Experience",
	system: "Package",
	custom: "Other",
};
const blank = () => ({ forms: [], offerings: { enabled: true, items: [] } });
const field = (label = "", type = "short_text") => {
	const id = crypto.randomUUID();
	return {
		id,
		key: "q_" + id.replaceAll("-", ""),
		label,
		type,
		required: true,
		helpText: "",
	};
};
function card(s) {
	const p = s?.powers;
	const forms = p?.forms.filter((x) => x.enabled) || [];
	const offerings = p?.offerings.enabled
		? p.offerings.items.filter((x) => x.enabled)
		: [];
	return { forms, offerings };
}
export function powersEnabled(s) {
	const data = card(s);
	return data.forms.length + data.offerings.length > 0;
}
export function acceptsRequests(s) {
	return !!(s?.contact || card(s).forms.length);
}
export function createPowers({
	esc,
	button,
	tag,
	review,
	showDialog,
	confirmAction,
	context,
	paint,
	message,
	api,
}) {
	const attrs = (kind, index) =>
		'data-power="' + kind + '" data-index="' + index + '"';
	const options = (choices, selected) =>
		Object.entries(choices)
			.map(
				([k, v]) =>
					'<option value="' +
					esc(k) +
					'" ' +
					(k === selected ? "selected" : "") +
					">" +
					esc(v) +
					"</option>",
			)
			.join("");
	function render() {
		const { draft } = context();
		const p = draft.powers || blank();
		function row(x, i, group) {
			return (
				'<div class="power-row"><div class="power-copy"><strong>' +
				esc(x.title) +
				'</strong><p class="note">' +
				esc(
					group === "forms"
						? (x.captureMode === "conversation" ? "Conversation" : "Form") +
								" · " +
								x.fields.length +
								" questions"
						: kinds[x.kind],
				) +
				" · " +
				(x.enabled ? "On" : "Off") +
				"</p></div>" +
				button(
					"power-edit",
					"Edit",
					null,
					"secondary",
					attrs(group, i) + ' aria-label="Edit ' + esc(x.title) + '"',
				) +
				"</div>"
			);
		}
		const formCap = p.forms.length + Number(!!draft.contact) >= 3;
		return (
			'<section class="record"><div class="row"><h2>Custom requests</h2>' +
			tag(p.forms.length + Number(!!draft.contact) + " of 3 forms") +
			"</div><p>Collect details in one form or ask one question at a time. Visitors review their answers before submitting. Results keeps requests for 30 days.</p>" +
			p.forms.map((f, i) => row(f, i, "forms")).join("") +
			'<div class="power-tools">' +
			button(
				"power-add",
				"Add form",
				"Plus",
				"secondary",
				attrs("forms", -1) + (formCap ? " disabled" : ""),
			) +
			"</div>" +
			(formCap
				? '<p class="note">The standard contact form also counts toward this limit.</p>'
				: "") +
			'</section><section class="record"><div class="row"><h2>Offerings</h2>' +
			tag(
				card(draft).offerings.length + " active",
				!!card(draft).offerings.length,
			) +
			"</div><p>Show products, services and classes. Link to a website or open a request form. An enquiry does not confirm a booking or payment.</p>" +
			p.offerings.items.map((o, i) => row(o, i, "offerings")).join("") +
			'<div class="power-tools">' +
			button(
				"power-add",
				"Add offering",
				"Plus",
				"secondary",
				attrs("offerings", -1) +
					(p.offerings.items.length >= 30 ? " disabled" : ""),
			) +
			"</div></section>"
		);
	}
	const input = (label, key, value, max, extra = "", multiline = false) =>
		'<div><label for="power-' +
		key +
		'">' +
		esc(label) +
		"</label>" +
		(multiline ? '<textarea rows="3"' : '<input value="' + esc(value) + '"') +
		' id="power-' +
		key +
		'" name="' +
		key +
		'" maxlength="' +
		max +
		'" ' +
		extra +
		">" +
		(multiline ? esc(value) + "</textarea>" : "") +
		"</div>";
	const select = (label, key, choices, current) =>
		'<div><label for="power-' +
		key +
		'">' +
		label +
		'</label><select class="power-select" id="power-' +
		key +
		'" name="' +
		key +
		'">' +
		options(choices, current) +
		"</select></div>";
	const flag = (label, key, value) =>
		'<label class="power-flag"><input type="checkbox" name="' +
		key +
		'" ' +
		(value ? "checked" : "") +
		">" +
		esc(label) +
		"</label>";
	function editor(group, index) {
		const { draft, state } = context(),
			p = structuredClone(draft.powers || blank()),
			isForm = group === "forms",
			list = isForm ? p.forms : p.offerings.items;
		const item =
			list[index] ||
			(isForm
				? {
						id: crypto.randomUUID(),
						enabled: true,
						title: "",
						purpose: "",
						captureMode: "form",
						fields: [
							field("Name"),
							field("Email", "email"),
							field("Message", "long_text"),
						],
					}
				: {
						id: crypto.randomUUID(),
						enabled: true,
						title: "",
						kind: "service",
						subtitle: "",
						description: "",
						priceDetails: "",
						badges: [],
						details: [],
						action: { kind: "none" },
					});
		const kind = isForm ? "form" : "offering";
		const title = (index < 0 ? "Add " : "Edit ") + kind;
		const formId = "power-edit";
		const checkScope = () => {
			if (
				context().draft !== draft ||
				context().state.assistantId !== state.assistantId
			)
				throw new Error("This assistant changed. Reopen the editor.");
		};
		function apply(remove = false) {
			checkScope();
			if (remove) list.splice(index, 1);
			else if (index < 0) list.push(item);
			else list[index] = item;
			draft.powers = p;
			review.close();
			paint();
			message(
				remove
					? "Removed from draft. Save when ready."
					: "Added your changes to the draft. Save and test before publishing.",
			);
		}
		const links = () =>
			p.offerings.items.some(
				(o) => o.action.kind === "form" && o.action.formId === item.id,
			);
		function builder(f, i) {
			return (
				'<fieldset class="power-question"><legend>Question ' +
				(i + 1) +
				"</legend>" +
				input("Question label", "label" + i, f.label, 100, "required") +
				select("Answer type", "type" + i, labels, f.type) +
				'<div data-choice="' +
				i +
				'" ' +
				(!["select", "multi_select"].includes(f.type) ? "hidden" : "") +
				">" +
				input(
					"Choices, one per line",
					"choices" + i,
					f.options?.map((o) => o.label).join("\n") || "",
					3100,
					"",
					true,
				) +
				"</div>" +
				input("Help text (optional)", "help" + i, f.helpText, 300) +
				flag(
					f.type === "checkbox" ? "Must be checked" : "Required",
					"required" + i,
					f.required,
				) +
				'<div class="power-tools">' +
				(i
					? '<button type="button" class="btn secondary" data-move="' +
						i +
						'">Move up</button>'
					: "") +
				(item.fields.length > 1
					? '<button type="button" class="btn secondary" data-remove="' +
						i +
						'">Remove question</button>'
					: "") +
				"</div></fieldset>"
			);
		}
		const lines = (v) =>
			v
				.split(/\r?\n/)
				.map((x) => x.trim())
				.filter(Boolean);
		function draw(focus) {
			const def = isForm
				? input(
						"When to offer this form",
						"purpose",
						item.purpose,
						500,
						"required",
						true,
					) +
					select(
						"How to collect answers",
						"mode",
						{ form: "One form", conversation: "One question at a time" },
						item.captureMode,
					) +
					input(
						"Review button text",
						"reviewLabel",
						item.reviewButtonLabel || "Review answers",
						60,
						"required",
					) +
					'<p class="note">Request only necessary information. Avoid passwords, card details and sensitive personal data.</p>' +
					item.fields.map(builder).join("") +
					(item.fields.length < 20
						? '<button type="button" class="btn secondary" data-add-question>Add question</button>'
						: "")
				: select("Type", "kind", kinds, item.kind) +
					input("Subtitle (optional)", "subtitle", item.subtitle, 180) +
					input(
						"Description",
						"description",
						item.description,
						2000,
						"",
						true,
					) +
					input(
						"Price details (optional)",
						"priceDetails",
						item.priceDetails,
						120,
					) +
					input(
						"Currency code (optional)",
						"currency",
						item.currency || "",
						3,
						'placeholder="USD"',
					) +
					input(
						"Badges, one per line (up to 5)",
						"badges",
						item.badges.join("\n"),
						210,
						"",
						true,
					) +
					input(
						"Details, one per line (up to 12)",
						"details",
						item.details.join("\n"),
						2180,
						"",
						true,
					) +
					input(
						"Photo URL (optional)",
						"photo",
						item.image?.url || "",
						2048,
						'type="url" placeholder="https://"',
					) +
					input("Photo description", "alt", item.image?.alt || "", 160) +
					select(
						"Next step",
						"action",
						{ none: "No action", website: "Website link", form: "Open a form" },
						item.action.kind,
					) +
					'<div data-action-type="website">' +
					input(
						"Destination URL",
						"url",
						item.action.url || "",
						2048,
						'type="url" placeholder="https://"',
					) +
					"</div>" +
					'<div data-action-type="form">' +
					select(
						"Request form",
						"formId",
						{
							"": "Select a form",
							...Object.fromEntries(
								p.forms.filter((f) => f.enabled).map((f) => [f.id, f.title]),
							),
						},
						item.action.formId,
					) +
					(!p.forms.some((f) => f.enabled)
						? '<p class="note">Add an enabled custom form first.</p>'
						: "") +
					"</div>" +
					'<div data-action-type="label">' +
					input("Action label", "label", item.action.label || "", 60) +
					"</div>";
			showDialog(
				title,
				'<form id="' +
					formId +
					'" class="power-editor">' +
					input(
						isForm ? "Form title" : "Offering title",
						"title",
						item.title,
						100 + (isForm ? 0 : 20),
						"required autofocus",
					) +
					flag("Enabled", "enabled", item.enabled) +
					def +
					'<p role="alert" class="power-error" tabindex="-1"></p><footer>' +
					(index >= 0
						? '<button type="button" class="btn danger" data-delete-power>Remove ' +
							kind +
							"</button>"
						: "") +
					'<button type="submit" class="btn primary">Apply to draft</button></footer></form>',
			);
			const form = review.querySelector("#" + formId);
			const get = (k) => form.elements.namedItem(k);
			const value = (k) => get(k).value.trim();
			const problem = (msg) => {
				const el = form.querySelector(".power-error");
				el.textContent = msg;
				el.focus();
			};
			function read() {
				item.title = value("title");
				item.enabled = get("enabled").checked;
				if (isForm) {
					item.captureMode = value("mode");
					item.purpose = value("purpose");
					item.reviewButtonLabel = value("reviewLabel");
					item.fields = item.fields.map((f, i) => {
						const { options, ...base } = f;
						const type = value("type" + i);
						const choices = lines(value("choices" + i));
						return {
							...base,
							label: value("label" + i),
							type,
							required: get("required" + i).checked,
							helpText: value("help" + i),
							...(["select", "multi_select"].includes(type)
								? {
										options: choices.map((x) => ({
											value: options?.find((o) => o.label === x)?.value || x,
											label: x,
										})),
									}
								: {}),
						};
					});
				} else {
					for (const k of ["kind", "subtitle", "description", "priceDetails"])
						item[k] = value(k);
					for (const k of ["badges", "details"]) item[k] = lines(value(k));
					if (value("currency"))
						item.currency = value("currency").toUpperCase();
					else delete item.currency;
					if (value("photo"))
						item.image = { url: value("photo"), alt: value("alt") };
					else delete item.image;
					const step = value("action");
					item.action =
						step === "none"
							? { kind: step }
							: {
									kind: step,
									label: value("label"),
									...(step === "form"
										? { formId: value("formId") }
										: { url: value("url") }),
								};
				}
			}
			function change() {
				if (isForm) {
					item.fields.forEach((_, i) => {
						const choice = ["select", "multi_select"].includes(
							get("type" + i).value,
						);
						form.querySelector('[data-choice="' + i + '"]').hidden = !choice;
						get("choices" + i).required = choice;
						get("required" + i).parentElement.lastChild.textContent =
							get("type" + i).value === "checkbox"
								? "Must be checked"
								: "Required";
					});
				} else {
					const kind = value("action");
					for (const section of form.querySelectorAll("[data-action-type]")) {
						section.hidden =
							section.dataset.actionType === "label"
								? kind === "none"
								: kind !== section.dataset.actionType;
						const control = section.querySelector("input,select");
						control.required = !section.hidden;
						control.disabled = section.hidden;
					}
					get("alt").required = !!value("photo");
				}
			}
			change();
			form.oninput = change;
			form.onchange = change;
			form.addEventListener("click", (e) => {
				const x = e.target.closest("button");
				if (!x || x.type === "submit") return;
				if (x.hasAttribute("data-delete-power")) {
					if (isForm && links())
						return problem("Disconnect this form from its offerings first.");
					review.close();
					confirmAction(
						"Remove " + kind + "?",
						"<p>" +
							esc(item.title) +
							" will be removed from the draft. The current Live version will stay available.</p>",
						"Remove",
						() => apply(true),
					);
					return;
				}
				read();
				if (x.hasAttribute("data-add-question")) {
					item.fields.push(field());
					draw(item.fields.length - 1);
				} else if (x.hasAttribute("data-remove")) {
					const i = Number(x.dataset.remove);
					item.fields.splice(i, 1);
					draw(Math.min(i, item.fields.length - 1));
				} else if (x.hasAttribute("data-move")) {
					const i = Number(x.dataset.move);
					item.fields.splice(i - 1, 0, item.fields.splice(i, 1)[0]);
					draw(i - 1);
				}
			});
			form.onsubmit = (e) => {
				e.stopPropagation();
				e.preventDefault();
				try {
					read();
					if (!item.title) throw Error("Enter a title.");
					if (isForm) {
						if (!item.purpose || !item.reviewButtonLabel)
							throw Error("Add a purpose and review button text.");
						if (!item.enabled && links())
							throw Error("Disconnect this form from its offerings first.");
						for (const f of item.fields) {
							if (!f.label) throw Error("Every question needs a label.");
							if (
								f.options &&
								(!f.options.length ||
									f.options.length > 30 ||
									f.options.some((x) => x.label.length > 100) ||
									new Set(f.options.map((x) => x.value)).size !==
										f.options.length)
							)
								throw Error(
									"Use 1–30 distinct choices, each up to 100 characters.",
								);
						}
					} else {
						if (
							item.currency &&
							!Intl.supportedValuesOf("currency").includes(item.currency)
						)
							throw Error("Use a three-letter currency code.");
						if (
							item.badges.length > 5 ||
							item.badges.some((v) => v.length > 40) ||
							item.details.length > 12 ||
							item.details.some((v) => v.length > 180)
						)
							throw Error(
								"Use up to 5 short badges (40 characters) and 12 details (180 characters).",
							);
						for (const url of [item.image?.url, item.action.url].filter(
							Boolean,
						)) {
							const u = new URL(url);
							if (
								u.protocol !== "https:" ||
								u.username ||
								u.password ||
								!u.hostname.includes(".")
							)
								throw Error("Use a public HTTPS link without account details.");
						}
					}
					apply();
				} catch (error) {
					problem(error.message);
				}
			};
			if (Number.isInteger(focus)) get("label" + focus)?.focus();
		}
		draw();
	}
	function testButtons(test, actions) {
		if (!test || !powersEnabled(test.snapshot)) return "";
		const data = card(test.snapshot),
			all = [...data.forms, ...data.offerings];
		const options = (actions || [{}])
			.map((a) => {
				const item = all.find((x) => x.id === a.id);
				if (a.id && !item) return "";
				return button(
					"power-test",
					item?.title || "Explore offerings and forms",
					null,
					"suggest",
					'data-id="' +
						esc(a.id) +
						'" data-offering="' +
						esc(a.offeringId) +
						'" data-test="' +
						test.id +
						'"',
				);
			})
			.join("");
		return options ? '<div class="power-tools">' + options + "</div>" : "";
	}
	function act(btn) {
		const { state } = context();
		const d = btn.dataset;
		if (d.action === "power-test") {
			const test = state.test;
			if (!test || test.id !== d.test || test.revision !== state.revision)
				throw Error("Test this revision first.");
			showDialog("Private Test", '<div class="power-test"></div>');
			const helper = requestFlow(
				review.querySelector(".power-test"),
				card(test.snapshot),
				(payload) => api("preview/form", { testId: test.id, ...payload }),
				{ preview: true, onExit: () => review.close() },
			);
			review.addEventListener("close", () => helper.clear(), { once: true });
			helper.open({ id: d.id, offeringId: d.offering });
			return;
		}
		editor(d.power, Number(d.index));
	}
	function request(item, controls) {
		return (
			'<details class="request"><summary><span class="request-copy"><strong>' +
			esc(item.title) +
			'</strong><time datetime="' +
			esc(item.at) +
			'">' +
			esc(new Date(item.at).toLocaleString()) +
			"</time></span>" +
			tag(
				item.status === "handled" ? "Handled" : "New",
				item.status !== "handled",
			) +
			'</summary><dl class="request-fields">' +
			(item.offering
				? "<dt>Offering</dt><dd>" + esc(item.offering) + "</dd>"
				: "") +
			item.answers
				.map(
					(a) => "<dt>" + esc(a.label) + "</dt><dd>" + esc(a.answer) + "</dd>",
				)
				.join("") +
			"<dt>Reference</dt><dd>" +
			esc(item.id) +
			"</dd></dl>" +
			controls +
			"</details>"
		);
	}
	function summary(s) {
		const data = card(s);
		return (
			"<dt>Custom forms</dt><dd>" +
			(data.forms.map((f) => esc(f.title)).join(", ") || "None") +
			"</dd><dt>Offerings</dt><dd>" +
			(data.offerings.map((o) => esc(o.title)).join(", ") || "None") +
			"</dd>"
		);
	}
	return { render, act, testButtons, request, summary };
}
