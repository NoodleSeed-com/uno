import { array, check, hash, object, text } from "./contracts.ts";
import { remote, knowledgeProviders } from "./runtime.ts";
import type { PoolClient } from "pg";
import type { Workspace } from "./db.ts";
import { identify } from "./team.ts";

export async function setupEvidence(
	c: PoolClient,
	w: Workspace,
	raw: string,
	input: Record<string, unknown>,
) {
	const result = await c.query(
		"select progress from uno.setup_progress where assistant_id=$1",
		[w.assistantId],
	);
	const p = object(result.rows[0]?.progress);
	check(
		p.assistantId === w.assistantId &&
			p.workspaceId === w.workspaceId &&
			w.revision === input.revision &&
			hash(p.fields) === hash(object(input.fields)),
		"Your saved brief changed. Review it and try again.",
		409,
	);
	const owner = (await identify(c, raw)).owner;
	check(
		input.provider === "local" || (owner && input.approved === true),
		"Only the owner can approve sending the brief to a provider.",
		403,
	);
	return object(p.fields);
}
function field(v: unknown, n: number) {
	return text(v ?? "", n, 0);
}
export async function suggestSetup(
	d: Record<string, unknown>,
	provider: unknown,
) {
	check(
		provider === "local" || provider === "openai" || provider === "ollama",
		"Choose a setup provider.",
	);
	check(
		knowledgeProviders()[provider],
		"Configure the selected model on the server.",
		409,
	);
	const business = text(d.business, 80),
		goal = field(d.goal, 1000),
		title = field(d.title, 120);
	const page =
		d.imported && d.approved === true ? text(d.text, 16000).slice(0, 6000) : "";
	const faq = field(d.question, 256),
		answer = field(d.answer, 4000);
	check(
		!d.imported || d.approved === true,
		"Approve the imported page before using it.",
		409,
	);
	const passages = [business, goal, faq, answer, page]
		.map((x) => x.toWellFormed())
		.filter(Boolean);
	check(
		passages.length > 1,
		"Add a customer goal, reviewed page or FAQ first.",
	);
	const all = passages.join(" ");
	const commerce =
		/\b(products?|store|catalog|shopify|shop|sizes?|inventory)\b/i.test(all);
	const contacts =
		/\b(book|schedule|quote|enquir\w+|contact|appointment|call|request|lead|support)\b/i.test(
			all,
		);
	const task = contacts ? "action" : commerce ? "lookup" : "knowledge";
	const excerpt =
		(page || goal || answer || faq)
			.split(/\n|(?<=[.?!])\s/u)
			.find((v) => v.trim().length >= 5)
			?.trim()
			.slice(0, 180)
			.toWellFormed() || business;
	const starter =
		task === "lookup"
			? "Which products are available?"
			: task === "action"
				? "How can I contact the team?"
				: "What does " + business + " offer?";
	const suggestion: Record<string, unknown> =
		provider === "local"
			? {
					profile: page ? excerpt : business + " · " + excerpt,
					evidence: excerpt,
					task,
					reason:
						task === "lookup"
							? "Your brief mentions products or a store."
							: task === "action"
								? "The brief suggests that visitors may want to reach your team."
								: "Start with questions based on the information you reviewed.",
					goal:
						goal ||
						(task === "lookup"
							? "Help visitors explore the catalog."
							: task === "action"
								? "Help visitors ask the team for a next step."
								: "Answer questions about " + business + "."),
					greeting: "Welcome to " + business + "! How can I help?",
					questions: [
						...new Set([faq, starter].filter((x) => x && x.length <= 120)),
					],
				}
			: await remote({ op: "setup", provider, passages });
	const evidence = text(suggestion.evidence, 240);
	check(
		passages.some((x) => x.includes(evidence)),
		"The proposed evidence did not match your brief. Review the source or try again.",
		502,
	);
	const recommended = text(suggestion.task, 16);
	check(
		["lookup", "action", "knowledge"].includes(recommended),
		"Invalid suggestion.",
		502,
	);
	const questions = [
		...new Set(array(suggestion.questions, 5).map((x) => text(x, 120))),
	];
	check(questions.length, "The suggestion needs a test question.", 502);
	const source = page.includes(evidence)
		? title || "Reviewed website"
		: goal.includes(evidence)
			? "Customer goal"
			: (faq + answer).includes(evidence)
				? "Your FAQ"
				: "Business name";
	const connections = [
		...(/\bshopify\b/i.test(all) ? ["Shopify"] : []),
		...(/\bwhatsapp\b/i.test(all) ? ["WhatsApp"] : []),
	];
	return {
		provider,
		source,
		evidence,
		task: recommended,
		profile: text(suggestion.profile, 600),
		reason: text(suggestion.reason, 300),
		goal: text(suggestion.goal, 1000),
		greeting: text(suggestion.greeting, 300),
		questions,
		connections,
		contact: recommended === "action" && contacts,
	};
}
