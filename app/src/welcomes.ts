import { invitation } from "./appearance.ts";
import { check, type Snapshot } from "./contracts.ts";
import { limit } from "./db.ts";
import { knowledgeProviders, remote } from "./runtime.ts";

// Only the lines already shown to visitors are eligible for inference.
function copy(s: Snapshot) {
	return [s.greeting, ...s.suggestions].filter(
		(x) => x.trim() && x.length <= 120,
	);
}
export async function approveWelcome(
	next: Snapshot,
	prior: Snapshot,
	owner: boolean,
	approved: unknown,
) {
	const a = next.appearance;
	if (!a) return;
	a.welcomeScope = "";
	const provider = a.welcomeProvider;
	if (!a.invitations || provider === "local") return;
	const was = prior.appearance;
	if (
		was?.invitations &&
		was.welcomeScope &&
		was.welcomeProvider === provider &&
		JSON.stringify(copy(prior)) === JSON.stringify(copy(next)) &&
		approved !== true
	) {
		a.welcomeScope = was.welcomeScope;
		return;
	}
	check(
		owner && approved === true,
		"The owner must approve new model welcome settings and public copy. Choose local welcomes to continue without a model.",
		403,
	);
	check(
		(provider === "openai" || provider === "ollama") &&
			knowledgeProviders()[provider],
		"Configure the welcome provider on your server.",
		409,
	);
	check(
		copy(next).length > 0,
		"Add a greeting or starter of up to 120 characters.",
	);
	const { scope } = await remote({ op: "welcome-scope", provider }, 4500);
	check(
		typeof scope === "string" && /^[a-f0-9]{64}$/.test(scope),
		"Welcome provider unavailable.",
		502,
	);
	a.welcomeScope = scope;
}
type Pair = ReturnType<typeof invitation>;
// A retry of the same mount can join the pending request. Never use an answer
// from a different render, site, release or assistant.
const pending = new Map<string, { until: number; task: Promise<Pair> }>();
export async function welcomeFor(
	s: Snapshot,
	embed: string,
	activation: string,
	renderId: string,
) {
	const fallback = invitation(s, renderId),
		a = s.appearance,
		provider = a?.welcomeProvider;
	if (
		!a?.invitations ||
		!a.welcomeScope ||
		!(provider === "openai" || provider === "ollama") ||
		!knowledgeProviders()[provider]
	)
		return fallback;
	const key = embed + ":" + activation + ":" + renderId;
	const now = Date.now();
	for (const [id, p] of pending) if (p.until <= now) pending.delete(id);
	const existing = pending.get(key);
	if (existing) return existing.task;
	if (pending.size >= 128) return fallback;
	const task = (async () => {
		try {
			await limit("welcome:" + embed, 20, 300);
			const { welcome, followUp } = await remote(
				{ op: "welcome", provider, scope: a.welcomeScope, passages: copy(s) },
				4500,
			);
			if (
				typeof welcome === "string" &&
				typeof followUp === "string" &&
				welcome.length <= 160 &&
				followUp.length <= 100 &&
				welcome.trim() &&
				followUp.trim()
			)
				return { welcome, followUp };
		} catch {
			/* Honor the published local copy on timeout, quota or provider drift. */
		}
		return fallback;
	})();
	pending.set(key, { until: now + 60000, task });
	return task;
}
