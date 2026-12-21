import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
	check,
	hash,
	id,
	validate,
	type Snapshot,
	type Release,
} from "../contracts.ts";
import { save, type Workspace } from "../db.ts";
import { binding, permitted, providerMode } from "../runtime.ts";
import { pack, unpack } from "./storage.ts";
import { checkIndex, startIndex } from "./indexes.ts";

type Trial = {
	id: string;
	activation: string;
	mode: "draft" | "live" | "restore";
	knowledge_digest: string;
	source_number: number | null;
	candidate: Release;
	state: string;
	previewed: boolean;
};
const contentDigest = (snapshot: Snapshot) =>
	hash({ sources: snapshot.sources, faqs: snapshot.faqs });
const matches = (w: Workspace, t: Trial) =>
	!!w.live &&
	w.activation === t.activation &&
	(t.mode !== "draft" || t.knowledge_digest === contentDigest(w.draft));
async function trial(c: PoolClient, w: Workspace): Promise<Trial | undefined> {
	return (
		await c.query<Trial>(
			`select t.id,t.activation,t.mode,t.knowledge_digest,t.source_number,t.candidate,
 case when t.state='ready' then t.state else coalesce(i.state,t.state) end as state,t.previewed
 from uno.knowledge_trials t left join uno.knowledge_indexes i on i.id=t.id and i.assistant_id=t.assistant_id
 where t.assistant_id=$1`,
			[w.assistantId],
		)
	).rows[0];
}
export async function trialState(c: PoolClient, w: Workspace) {
	const row = await trial(c, w);
	if (!row || !w.live || row.activation !== w.activation) return null;
	return {
		id: row.id,
		mode: row.mode,
		state: matches(w, row) ? row.state : "stale",
		sourceNumber: row.source_number,
		sources: row.candidate.snapshot.sources.length,
		faqs: row.candidate.snapshot.faqs.length,
		previewed: row.previewed,
		provider: providerMode(row.candidate.snapshot),
	};
}
export async function trialForIndex(
	c: PoolClient,
	w: Workspace,
	jobId: string,
) {
	const t = await trial(c, w);
	if (!t || t.id !== jobId || !matches(w, t)) return null;
	return unpack(c, w.assistantId, t.candidate);
}
export async function indexedTrial(
	c: PoolClient,
	w: Workspace,
	release: Release,
) {
	const row = await c.query(
		"update uno.knowledge_trials set candidate=jsonb_set(candidate,'{index}',$3),state='ready' where assistant_id=$1 and id=$2",
		[w.assistantId, release.id, release.index],
	);
	check(row.rowCount, "The knowledge candidate changed.", 409);
}
export async function loadTrial(
	c: PoolClient,
	w: Workspace,
	target: string,
	mark = false,
) {
	const t = await trial(c, w);
	check(
		t && t.id === target && matches(w, t) && t.state === "ready",
		"Test this knowledge again. The candidate is unavailable or has changed.",
		409,
	);
	await checkIndex(c, w, t.candidate);
	const release = await unpack(c, w.assistantId, t.candidate);
	permitted(release);
	if (mark)
		await c.query(
			"update uno.knowledge_trials set previewed=true where id=$1 and assistant_id=$2",
			[target, w.assistantId],
		);
	return release;
}

async function resolveKnowledge(
	c: PoolClient,
	w: Workspace,
	input: Record<string, unknown>,
	owner: boolean,
	upload: boolean,
) {
	check(
		w.live && w.activation === input.activation,
		"Publish the assistant first or refresh after a Live change.",
		409,
	);
	const mode = input.mode;
	check(
		mode === "draft" || mode === "restore" || mode === "live",
		"Choose the knowledge to test.",
	);
	check(
		input.revision === w.revision,
		"Refresh to review the saved draft.",
		409,
	);
	const live = await unpack(c, w.assistantId, w.live);
	permitted(live);
	const hosted = providerMode(live.snapshot) === "openai";
	if (hosted)
		check(
			owner && (!upload || input.uploadApproved === true),
			"The installation owner must approve this upload.",
			403,
		);
	if (mode === "live") check(hosted, "Only a hosted index can be rebuilt.");
	let source = w.draft,
		sourceNumber: number | null = null;
	if (mode !== "draft") {
		const previous =
			mode === "live"
				? w.live
				: w.versions.find((v) => v.id === id(input.versionId));
		check(
			previous && (mode === "live" || previous.id !== w.live.id),
			"Choose an available earlier version.",
			409,
		);
		if (mode === "restore") await checkIndex(c, w, previous);
		source = (await unpack(c, w.assistantId, previous)).snapshot;
		sourceNumber = previous.number;
	}
	const combined: Snapshot = {
		...live.snapshot,
		sources: source.sources,
		faqs: source.faqs,
	};
	validate(combined);
	return { mode, combined, sourceNumber, hosted };
}
export async function material(
	c: PoolClient,
	w: Workspace,
	input: Record<string, unknown>,
	owner: boolean,
) {
	const { combined } = await resolveKnowledge(c, w, input, owner, false);
	return { sources: combined.sources, faqs: combined.faqs };
}
export async function stageKnowledge(
	c: PoolClient,
	w: Workspace,
	input: Record<string, unknown>,
	owner: boolean,
) {
	const { mode, combined, sourceNumber, hosted } = await resolveKnowledge(
		c,
		w,
		input,
		owner,
		true,
	);
	const candidate: Release = {
		id: randomUUID(),
		at: new Date().toISOString(),
		number: (w.versions[0]?.number ?? 0) + 1,
		revision: w.revision,
		snapshot: combined,
		digest: hash(combined),
		...(combined.shopify ? { shopWorkspace: w.workspaceId } : {}),
		binding: binding(combined, w.workspaceId),
	};
	const stored = await pack(c, w.assistantId, {
		draft: combined,
		test: candidate,
		live: null,
		versions: [],
	});
	if (hosted) await startIndex(c, w, candidate, input.uploadApproved, true);
	else permitted(candidate);
	await c.query(
		`insert into uno.knowledge_trials(assistant_id,id,activation,mode,knowledge_digest,source_number,candidate,state)
 values($1,$2,$3,$4,$5,$6,$7,$8)
 on conflict(assistant_id) do update set id=excluded.id,activation=excluded.activation,mode=excluded.mode,knowledge_digest=excluded.knowledge_digest,
 source_number=excluded.source_number,candidate=excluded.candidate,state=excluded.state,previewed=false`,
		[
			w.assistantId,
			candidate.id,
			w.activation,
			mode,
			contentDigest(combined),
			sourceNumber,
			stored.test,
			hosted ? "queued" : "ready",
		],
	);
	if (!hosted)
		await save(
			c,
			w,
			"Knowledge",
			"Prepared a private knowledge Test using the current Live settings.",
		);
}
export async function publishKnowledge(
	c: PoolClient,
	w: Workspace,
	input: Record<string, unknown>,
) {
	check(
		w.activation === input.activation,
		"Live changed. Review the latest assistant.",
		409,
	);
	const pending = await c.query(
		"select 1 from uno.knowledge_indexes where assistant_id=$1 and state in ('queued','running','deleting')",
		[w.assistantId],
	);
	check(!pending.rowCount, "Wait for the current indexing job to finish.", 409);
	const release = await loadTrial(c, w, id(input.testId));
	const current = await trial(c, w);
	check(
		current?.previewed,
		"Ask a question in the private knowledge Test before publishing.",
		409,
	);
	w.live = { ...release, at: new Date().toISOString() };
	w.versions.unshift(w.live);
	w.versions = w.versions.slice(0, 40);
	w.activation = randomUUID();
	// A previous full Test deliberately keeps its own draft. A fresh one is
	// required to avoid accidentally reverting a knowledge-only publication.
	w.test = null;
	await c.query("delete from uno.knowledge_trials where assistant_id=$1", [
		w.assistantId,
	]);
	await save(
		c,
		w,
		"Knowledge",
		"Published knowledge only as version " +
			w.live.number +
			". Live settings stayed in place.",
	);
}
