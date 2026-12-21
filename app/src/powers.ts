import { parseContactForms } from "./contact/definitions.ts";
import { parseOfferings } from "./contact/offerings.ts";
import { check, object, Problem } from "./contracts.ts";

export function parsePowers(raw: unknown, legacy = false) {
	const input = object(raw);
	check(
		Object.keys(input).every((k) => ["forms", "offerings"].includes(k)),
		"Unsupported power.",
	);
	check(
		Buffer.byteLength(JSON.stringify(input)) <= 512 * 1024,
		"Shorten your form or offering descriptions.",
		413,
	);
	try {
		const forms = parseContactForms(input.forms);
		const offerings = parseOfferings(input.offerings);
		check(
			forms.length + Number(legacy) <= 3,
			"You can have up to three forms, including the standard contact form.",
		);
		check(!forms.some((f) => f.id === "default"), "Choose a distinct form ID.");
		const chosen = new Set(forms.map((f) => f.id));
		for (const item of offerings.items) {
			check(
				!chosen.has(item.id),
				"A form and an offering cannot share the same ID.",
			);
			const a = item.action;
			if (a.kind === "form") {
				const form = forms.find((f) => f.id === a.formId);
				check(
					form && (!item.enabled || !offerings.enabled || form.enabled),
					"Select an enabled form for " + item.title + ".",
				);
			}
		}
		return { forms, offerings };
	} catch (e) {
		if (e instanceof Problem) throw e;
		throw new Problem(
			400,
			e instanceof Error ? e.message : "Check the super powers.",
		);
	}
}
type WithPowers = { powers?: ReturnType<typeof parsePowers> };
export function hasPowers(s: WithPowers) {
	const p = s.powers;
	return !!(
		p &&
		(p.forms.some((f) => f.enabled) ||
			(p.offerings.enabled && p.offerings.items.some((o) => o.enabled)))
	);
}
// Public controls contain only published definitions. Routing guidance stays in Runtime.
export function catalog(s: WithPowers) {
	const p = s.powers;
	if (!p || !hasPowers(s)) return;
	return {
		forms: p.forms
			.filter((f) => f.enabled)
			.map(({ purpose: _, ...form }) => form),
		offerings: p.offerings.enabled
			? p.offerings.items.filter((o) => o.enabled)
			: [],
	};
}
export function availableTools(s: WithPowers) {
	const p = s.powers;
	if (!p) return [];
	return [
		...p.forms
			.filter((f) => f.enabled)
			.map((f) => ({
				tool:
					f.captureMode === "conversation"
						? "collect_contact_details"
						: "show_contact_form",
				id: f.id,
				title: f.title,
				summary: f.purpose,
			})),
		...(p.offerings.enabled
			? p.offerings.items
					.filter((o) => o.enabled)
					.map((o) => ({
						tool: "show_offerings",
						id: o.id,
						title: o.title,
						...(o.action.kind === "form"
							? { nextFormId: o.action.formId }
							: {}),
						summary: [o.kind, o.subtitle, o.description]
							.join(" ")
							.slice(0, 500),
					}))
			: []),
	];
}
// Only identifiers selected from this exact revision can cross the edge.
// Labels and destinations come from authorized, versioned operator content.
export function checkedTools(s: WithPowers, input: unknown) {
	if (input === undefined) return {};
	const list = availableTools(s);
	check(
		Array.isArray(input) && input.length > 0 && input.length <= 6,
		"Invalid action list.",
		502,
	);
	const actions = input.map((item) => {
		const v = object(item),
			match = list.find((c) => c.id === v.id && c.tool === v.tool);
		check(match, "Action is not enabled.", 502);
		if (v.offeringId !== undefined)
			check(
				list.some(
					(x) =>
						x.id === v.offeringId &&
						"nextFormId" in x &&
						x.nextFormId === match.id,
				),
				"Invalid offering action.",
				502,
			);
		return {
			id: match.id,
			tool: match.tool,
			...(v.offeringId !== undefined ? { offeringId: v.offeringId } : {}),
		};
	});
	check(
		new Set(actions.map((x) => x.id)).size === actions.length,
		"Duplicate action.",
		502,
	);
	return { actions };
}
