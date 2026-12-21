// Shared by private Test and the standalone / embedded website assistant.
// Answers are kept in this form's memory. They never become model history.
const element = (type, cls, content = "") => {
	const el = document.createElement(type);
	el.className = cls;
	el.textContent = content;
	return el;
};
function button(label, click, primary = false) {
	const b = element(
		"button",
		"btn " + (primary ? "primary contact-next" : "secondary contact-toggle"),
		label,
	);
	b.type = click ? "button" : "submit";
	if (click) b.onclick = click;
	return b;
}
function link(label, value) {
	const a = element("a", "power-link", label);
	const url = new URL(value);
	if (url.protocol === "https:" && !url.username && !url.password) {
		a.href = url.href;
		a.target = "_blank";
		a.rel = "noopener noreferrer";
		a.referrerPolicy = "no-referrer";
	}
	return a;
}
function inputFor(question, saved) {
	const key = question.key,
		t = question.type,
		choice = t === "select" || t === "multi_select";
	const section = element("div", "power-answer");
	const optional = question.required ? "" : " (optional)";
	const caption = element("label", "contact-label", question.label + optional);
	const control = element(
		t === "long_text" ? "textarea" : choice ? "select" : "input",
		"contact-field",
	);
	const id = "field-" + question.id;
	control.id = id;
	control.name = key;
	caption.htmlFor = id;
	control.autocomplete = "off";
	control.required = question.required;
	if (question.helpText) {
		const help = element("p", "power-detail", question.helpText);
		help.id = id + "-help";
		control.setAttribute("aria-describedby", help.id);
		section.append(help);
	}
	if (t === "checkbox") {
		control.type = "checkbox";
		control.checked = saved === true;
		control.className = "contact-permit";
		caption.className = "contact-consent";
		caption.prepend(control);
		section.prepend(caption);
	} else {
		if (choice) {
			control.multiple = t === "multi_select";
			if (!control.multiple) control.add(new Option("Select a choice", ""));
			for (const option of question.options) {
				const selected = Array.isArray(saved)
					? saved.includes(option.value)
					: saved === option.value;
				control.add(new Option(option.label, option.value, false, selected));
			}
		} else {
			if (t !== "long_text")
				control.type = { phone: "tel", short_text: "text" }[t] || t;
			if (t === "number") control.step = "any";
			if (t === "phone") control.pattern = "[+0-9() .\\-]+";
			if (["phone", "long_text", "email", "short_text"].includes(t))
				control.maxLength = {
					phone: 40,
					long_text: 4000,
					email: 254,
					short_text: 500,
				}[t];
			control.value = saved ?? "";
		}
		section.prepend(caption);
		section.append(control);
	}
	control.oninput = () => control.setCustomValidity("");
	function get() {
		if (t === "checkbox") return control.checked;
		if (t === "multi_select") {
			const list = Array.from(control.selectedOptions, (x) => x.value);
			return list.length ? list : undefined;
		}
		const v = control.value.trim();
		if ((!v && question.required) || (t === "phone" && v && !/[0-9]/.test(v))) {
			control.setCustomValidity("Enter a valid answer.");
			control.reportValidity();
			throw new Error("Check the highlighted field.");
		}
		if (!v) return undefined;
		return t === "number" ? Number(v) : v;
	}
	return { section, get, control, key };
}
export function requestFlow(
	panel,
	data,
	send,
	{ preview = false, onExit = () => {} } = {},
) {
	let active = true,
		busy = false,
		uncertain = false;
	const heading = element("h2", "contact-heading");
	heading.tabIndex = -1;
	const body = element("div", "power-body");
	const note = element("p", "contact-feedback");
	note.setAttribute("role", "status");
	note.tabIndex = -1;
	const controls = element("div", "contact-controls");
	const form = element("form", "power-form");
	form.append(heading, body, note, controls);
	panel.replaceChildren(form);
	const focus = () => {
		panel.scrollTop = 0;
		heading.focus({ preventScroll: true });
	};
	let submit;
	form.onsubmit = async (e) => {
		e.preventDefault();
		e.stopPropagation();
		if (!active || !submit || busy) return;
		busy = true;
		note.textContent = "";
		note.removeAttribute("data-error");
		const was = submit;
		try {
			await was();
		} catch (error) {
			if (!active) return;
			note.textContent = error.message || "Check your answers.";
			note.setAttribute("data-error", "");
		} finally {
			busy = false;
		}
	};
	function page(title) {
		body.inert = false;
		heading.textContent = title;
		body.replaceChildren();
		controls.replaceChildren();
		submit = null;
		note.textContent = "";
		note.removeAttribute("data-error");
		focus();
	}
	function menu() {
		page("Explore");
		if (data.offerings.length) {
			body.append(element("h3", "power-kicker", "Offerings"));
			for (const item of data.offerings) {
				const choice = button(item.title, () => detail(item));
				const row = element("div", "power-item");
				row.append(choice);
				const sub = [item.subtitle, item.priceDetails]
					.filter(Boolean)
					.join(" · ");
				if (sub) row.append(element("p", "power-detail", sub));
				body.append(row);
			}
		}
		if (data.forms.length) {
			body.append(element("h3", "power-kicker", "Requests"));
			for (const f of data.forms)
				body.append(button(f.title, () => collect(f)));
		}
		controls.append(button("Close", onExit));
	}
	function detail(item) {
		page(item.title);
		if (item.subtitle)
			body.append(element("strong", "power-detail", item.subtitle));
		if (item.description)
			body.append(element("p", "contact-answer", item.description));
		for (const badge of item.badges)
			body.append(element("span", "power-badge", badge));
		if (item.details.length) {
			const list = element("ul", "power-details");
			for (const value of item.details) list.append(element("li", "", value));
			body.append(list);
		}
		if (item.priceDetails)
			body.append(
				element(
					"strong",
					"power-detail",
					[item.currency, item.priceDetails].filter(Boolean).join(" · "),
				),
			);
		if (item.image)
			body.append(link("View photo · " + item.image.alt, item.image.url));
		controls.append(button("All options", menu));
		const action = item.action;
		if (action.kind === "website")
			controls.append(link(action.label, action.url));
		if (action.kind === "form") {
			const target = data.forms.find((f) => f.id === action.formId);
			if (target)
				controls.append(
					button(action.label, () => collect(target, item), true),
				);
		}
	}
	function collect(def, offering) {
		const answers = Object.create(null);
		const conversational = def.captureMode === "conversation";
		const fields = def.fields;
		const leave = () => (offering ? detail(offering) : menu());
		function edit(i = 0) {
			page(def.title);
			if (offering) body.append(element("p", "power-detail", offering.title));
			if (preview)
				body.append(
					element(
						"p",
						"power-detail",
						"Use fictional details. Test does not save requests.",
					),
				);
			if (conversational) {
				body.append(
					element(
						"p",
						"power-kicker",
						"Question " + (i + 1) + " of " + fields.length,
					),
				);
				if (i) {
					const prior = fields[i - 1];
					const value = answers[prior.key];
					if (value !== undefined) {
						const recap = element("div", "contact-summary");
						recap.append(
							element("strong", "contact-label", prior.label),
							element("p", "contact-answer", String(value)),
						);
						body.append(recap);
					}
				}
			}
			const list = (conversational ? [fields[i]] : fields).map((field) =>
				inputFor(field, answers[field.key]),
			);
			for (const entry of list) body.append(entry.section);
			const last = !conversational || i === fields.length - 1;
			const next = button(
				last ? def.reviewButtonLabel || "Review answers" : "Continue",
				null,
				true,
			);
			const back = button(i ? "Previous" : "Cancel request", () => {
				if (busy) return;
				if (i) {
					try {
						save();
					} catch {}
					edit(i - 1);
				} else leave();
			});
			controls.append(back, next);
			function save() {
				for (const v of list) {
					const value = v.get();
					if (value === undefined) delete answers[v.key];
					else answers[v.key] = value;
				}
			}
			submit = async () => {
				save();
				if (!last) return edit(i + 1);
				const base = {
					formId: def.id,
					...(offering ? { offeringId: offering.id } : {}),
					values: { ...answers },
					requestId: crypto.randomUUID(),
				};
				note.textContent = "Checking your answers…";
				next.disabled = back.disabled = true;
				body.inert = true;
				try {
					const response = await send({ ...base, operation: "review" });
					if (!active) return;
					if (
						response?.stage !== (preview ? "preview" : "review") ||
						(!preview && !response.reviewToken)
					)
						throw Error();
					review(base, response);
				} catch (e) {
					if (!active) return;
					next.disabled = back.disabled = body.inert = false;
					throw new Error(
						[403, 409].includes(e.status)
							? "This version is no longer available. Reopen the assistant."
							: "Could not review these answers. Check the fields and try again.",
					);
				}
			};
		}
		function review(base, result) {
			page("Review your answers");
			body.append(
				element(
					"strong",
					"power-detail",
					[result.title, result.offering].filter(Boolean).join(" · "),
				),
			);
			const dl = element("dl", "contact-summary power-review-list");
			for (const a of result.answers)
				dl.append(
					element("dt", "contact-label", a.label),
					element("dd", "contact-answer", a.answer),
				);
			body.append(dl);
			const editBtn = button("Edit answers", () => {
				if (!busy && !uncertain) edit();
			});
			controls.append(editBtn);
			if (preview) {
				note.textContent = "Test complete. No request was saved or sent.";
				controls.append(button("Done", onExit, true));
				return;
			}
			const permission = element(
				"label",
				"contact-consent",
				"I agree to share these answers with the team and retain them for 30 days.",
			);
			const confirm = element("input", "contact-permit");
			confirm.type = "checkbox";
			confirm.required = true;
			permission.prepend(confirm);
			body.append(permission);
			const next = button("Submit request", null, true);
			controls.append(next);
			const approved = {
				...base,
				operation: "confirm",
				reviewToken: result.reviewToken,
				expires: result.expires,
				contactConsent: true,
			};
			submit = async () => {
				if (!confirm.checked) return;
				editBtn.hidden = true;
				next.disabled = confirm.disabled = true;
				note.textContent = "Submitting your request…";
				try {
					const answer = await send(approved);
					if (!active) return;
					if (!answer?.ok || !answer.receipt) throw new Error();
					uncertain = false;
					page("Request received");
					note.textContent = answer.duplicate
						? "Your request was already received. No duplicate was created."
						: "Your request was saved for the team to review.";
					body.append(
						element("p", "contact-answer", "Reference " + answer.receipt),
					);
					controls.append(
						button("All options", menu),
						button("Done", onExit, true),
					);
				} catch (e) {
					if (!active) return;
					if ([400, 403, 404, 409].includes(e.status)) {
						page("Submission not confirmed");
						controls.append(button("Close", onExit));
						throw new Error(
							"This request can no longer be submitted. Please check with the team before starting again.",
						);
					}
					uncertain = true;
					next.disabled = false;
					next.textContent = "Retry submission";
					throw new Error(
						"Receipt unknown. Retry the same request to check for a receipt without creating a duplicate.",
					);
				}
			};
		}
		edit();
	}
	return {
		open(action) {
			if (uncertain || busy) return focus();
			const chosen = data.offerings.find((o) => o.id === action?.id);
			const target = data.forms.find((f) => f.id === action?.id);
			if (chosen) return detail(chosen);
			if (target)
				return collect(
					target,
					data.offerings.find((o) => o.id === action.offeringId),
				);
			menu();
		},
		focus,
		get uncertain() {
			return uncertain;
		},
		clear() {
			active = false;
			panel.replaceChildren();
		},
	};
}
