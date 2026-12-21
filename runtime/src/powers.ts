// Read-only assistant tool selection. The authenticated edge binds an approved
// release to this request. A suggested form never authorizes a submission.
export type Tool = {
	tool: "show_offerings" | "show_contact_form" | "collect_contact_details";
	id: string;
	title: string;
	summary: string;
	nextFormId?: string;
};
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const isText = (v: unknown, max: number): v is string =>
	typeof v === "string" && v.length <= max && v.isWellFormed();
export function validTools(items: unknown): items is Tool[] {
	if (
		!Array.isArray(items) ||
		items.length > 33 ||
		!items.every(
			(v) =>
				v &&
				typeof v === "object" &&
				isText(v.id, 36) &&
				uuid.test(v.id) &&
				isText(v.tool, 32) &&
				[
					"show_offerings",
					"show_contact_form",
					"collect_contact_details",
				].includes(v.tool) &&
				isText(v.title, 240) &&
				v.title.trim() &&
				isText(v.summary, 1000),
		)
	)
		return false;
	return (
		new Set(items.map((i) => i.id)).size === items.length &&
		items.every(
			(item) =>
				item.nextFormId === undefined ||
				(item.tool === "show_offerings" &&
					items.some(
						(v) => v.id === item.nextFormId && v.tool !== "show_offerings",
					)),
		)
	);
}
const words = (text: string) =>
	text
		.toLowerCase()
		.normalize("NFKC")
		.match(/[\p{L}\p{N}]+/gu) ?? [];
const normal = (text: string) => words(text).join(" ");
export function suggestPowers(tools: Tool[] | undefined, message: string) {
	if (!tools?.length) return;
	const q = " " + normal(message) + " ";
	const terms = new Set(
		words(q).filter(
			(w) =>
				w.length > 2 &&
				!/^(can|you|for|the|any|have|what|your|please|how|this|want|would|like|show|with|about|need|are|and|our|help)$/.test(
					w,
				),
		),
	);
	const forms =
		/\b(contact|enquir\w*|inquir\w*|request|quote|callback|call me|reach out|sign up|book|booking|register|apply|submit|form|speak to|join|feedback)\b/.test(
			q,
		);
	const offers =
		/\b(offer|offers|offering|offerings|services|products|programs|packages|catalog|catalogue|menu|classes)\b/.test(
			q,
		);
	const candidates = tools
		.map((item, order) => {
			const offering = item.tool === "show_offerings";
			const full = q.includes(" " + normal(item.title) + " ");
			const title = words(item.title).filter((w) => terms.has(w)).length;
			const brief = words(item.summary).filter((w) => terms.has(w)).length;
			const score =
				(full ? 30 : 0) +
				title * 5 +
				Math.min(brief, 3) +
				(offering ? (offers ? 4 : 0) : forms ? 4 : 0);
			return { item, order, score, offering, full, title };
		})
		.filter((c) => c.full || c.title > 0 || (c.offering ? offers : forms))
		.sort((a, b) => b.score - a.score || a.order - b.order);
	if (!candidates.length) return;
	// Resolve a linked offering to its configured next form. Offer an explicit
	// choice when the visitor did not identify the desired request.
	const first = candidates[0]!;
	const matched = candidates
		.filter((c) =>
			first.full
				? c.full
				: c.offering === first.offering && c.score >= first.score - 3,
		)
		.slice(0, 6);
	const actions: { tool: string; id: string; offeringId?: string }[] =
		matched.map(({ item }) => ({ tool: item.tool, id: item.id }));
	if (first.offering && forms && first.item.nextFormId && actions.length < 6) {
		const next = tools.find((t) => t.id === first.item.nextFormId)!;
		if (!actions.some((a) => a.id === next.id))
			actions.push({ id: next.id, tool: next.tool, offeringId: first.item.id });
	}
	return {
		text: first.offering
			? "Here are the matching offerings. Choose one to see the details and available next steps."
			: "Choose a request below. You can check your answers before you submit.",
		sources: [] as string[],
		actions,
	};
}
