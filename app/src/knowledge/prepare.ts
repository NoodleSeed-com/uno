import { check, array, type Snapshot } from "../contracts.ts";
import { remote, knowledgeProviders } from "../runtime.ts";
const topics = [
	"Business",
	"Products and services",
	"Policies",
	"Common questions",
	"Contact",
] as const;
function topic(text: string) {
	if (/\b(contact|email|phone|call|address|whatsapp|reach us)\b|@/i.test(text))
		return 4;
	if (
		/\b(cancel|cancellations?|refunds?|returns?|exchanges?|shipping|delivery|privacy|policy|policies|guarantee|deadline|terms)\b/i.test(
			text,
		)
	)
		return 2;
	if (
		/\b(prices?|costs?|offers?|products?|services?|classes|class|sessions?|lessons?|sizes?|workshops?|model|color|plan|available|book|menu)\b|[$€£¥]/i.test(
			text,
		)
	)
		return 1;
	if (text.includes("?")) return 3;
	return 0;
}
type Fact = { value: string; source: string; topic: number };
export async function prepare(
	snapshot: Snapshot,
	input: Record<string, unknown>,
	owner: boolean,
) {
	const provider = input.provider;
	check(
		provider === "local" || provider === "openai" || provider === "ollama",
		"Choose an extraction provider.",
	);
	if (provider !== "local") {
		check(
			owner && input.approved === true,
			"Owner approval is required before sending excerpts to a model.",
			403,
		);
		check(
			knowledgeProviders()[provider],
			"Configure the selected model first.",
			409,
		);
	}
	const selected = array(input.sourceIndexes, 12);
	check(
		selected.length && selected.length === new Set(selected).size,
		"Select up to 12 distinct sources.",
	);
	let oversized = 0;
	const groups = selected.map((index) => {
		check(
			typeof index === "number" &&
				Number.isSafeInteger(index) &&
				index >= 0 &&
				index < snapshot.sources.length,
			"Check which sources are selected.",
		);
		const doc = snapshot.sources[index]!;
		const label = doc.title.replace(/[\n\r]+/g, " ");
		const blocks: Fact[] = [];
		for (const raw of doc.text.split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}\p{N}])/u)) {
			const value = raw.trim();
			if (
				value.length < 3 ||
				/^(skip to content|accept (all )?cookies|login|home|search|toggle navigation|cart|menu|log in)$/i.test(
					value,
				)
			)
				continue;
			if (value.length > 2000) {
				oversized++;
				continue;
			}
			blocks.push({ value, source: label, topic: topic(value) });
		}
		return blocks;
	});
	const seen = new Set<string>(),
		facts: Fact[] = [];
	let duplicates = 0,
		bytes = 0;
	const bound = provider === "local" ? 100 : 40;
	for (let i = 0; i < Math.max(...groups.map((g) => g.length)); i++)
		for (const group of groups) {
			const f = group[i];
			if (!f) continue;
			const key = f.value.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
			if (seen.has(key)) {
				duplicates++;
				continue;
			}
			seen.add(key);
			const size = Buffer.byteLength(f.value + f.source) + 12;
			if (
				facts.length >= bound ||
				bytes + size > (provider === "local" ? 240000 : 24000)
			)
				continue;
			facts.push(f);
			bytes += size;
		}
	check(
		facts.length,
		"No short passages found. Edit the source into shorter paragraphs and try again.",
	);
	if (provider !== "local") {
		const result = await remote({
			op: "classify",
			provider,
			passages: facts.map((f) => f.value),
		});
		const labels = array(result.labels, facts.length);
		check(
			labels.length === facts.length,
			"Check the model response and try again.",
			502,
		);
		for (const [i, label] of labels.entries()) {
			check(
				typeof label === "number" &&
					Number.isInteger(label) &&
					label >= 0 &&
					label < topics.length,
				"The model returned invalid topics.",
				502,
			);
			facts[i]!.topic = label;
		}
	}
	const sections = topics
		.map((name, i) => {
			const rows = facts
				.filter((f) => f.topic === i)
				.map((f) => "- " + f.value + " (" + f.source + ")");
			return rows.length ? "## " + name + "\n\n" + rows.join("\n") : "";
		})
		.filter(Boolean);
	return {
		title: "Prepared knowledge",
		text: sections.join("\n\n"),
		count: facts.length,
		duplicates,
		kind: "note",
		omitted: oversized + seen.size - facts.length,
	};
}
