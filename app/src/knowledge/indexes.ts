import { trialState, trialForIndex, indexedTrial } from "./trials.ts";
import { scheduleState } from "./refresh.ts";
import type { PoolClient } from "pg";
import { check, hash, type Release } from "../contracts.ts";
import { transaction, save, type Workspace } from "../db.ts";
import { binding, permitted, knowledgeProviders, remote } from "../runtime.ts";
import { setTimeout as pause } from "node:timers/promises";

export async function knowledgeState(c: PoolClient, w: Workspace) {
	const crawl =
		(
			await c.query(
				"select id,state from uno.crawls where assistant_id=$1 order by created_at desc limit 1",
				[w.assistantId],
			)
		).rows[0] ?? null;
	const current = (
		await c.query(
			`select id,state,indexed,total,revision,message,purge,coalesce((candidate->>'independent')::boolean,false) as independent from uno.knowledge_indexes where assistant_id=$1
 order by (state='deleting') desc,(state in ('queued','running')) desc,
 (state='failed' and purge) desc,(revision=$2) desc,created_at desc limit 1`,
			[w.assistantId, w.revision],
		)
	).rows[0];
	const saved = (
		await c.query(
			"select count(*)::int as n from uno.knowledge_indexes where assistant_id=$1 and state<>'removed'",
			[w.assistantId],
		)
	).rows[0].n;
	return {
		knowledgeTrial: await trialState(c, w),
		refreshSchedule: await scheduleState(c, w),
		knowledgeProviders: knowledgeProviders(),
		knowledgeIndex: current ?? null,
		remoteIndexes: saved,
		crawl,
	};
}
export async function startIndex(
	c: PoolClient,
	w: Workspace,
	candidate: Release,
	approved: unknown,
	independent = false,
) {
	check(approved === true, "Review the upload to OpenAI before testing.", 403);
	check(
		knowledgeProviders().openai,
		"Configure OpenAI on the server first.",
		409,
	);
	const total =
		candidate.snapshot.sources.length + candidate.snapshot.faqs.length;
	check(total > 0, "Add a document or FAQ before building a search index.");
	const active = await c.query(
		"select 1 from uno.knowledge_indexes where assistant_id=$1 and state in ('queued','running','deleting')",
		[w.assistantId],
	);
	check(
		!active.rowCount,
		"Wait for the current knowledge operation to finish.",
		409,
	);
	const { snapshot: _, ...meta } = candidate;
	await c.query(
		"insert into uno.knowledge_indexes(id,assistant_id,revision,candidate,total) values($1,$2,$3,$4,$5)",
		[candidate.id, w.assistantId, w.revision, { ...meta, independent }, total],
	);
	if (!independent) w.test = null;
	await save(
		c,
		w,
		"Knowledge",
		"Queued OpenAI indexing for revision " + w.revision,
	);
}
export async function removeFailed(c: PoolClient, w: Workspace, job: string) {
	// Only a failed, never-published attempt is eligible. Recovery must not
	// disable an existing Test, a serving assistant or a rollback target.
	check(
		w.test?.id !== job &&
			w.live?.id !== job &&
			!w.versions.some((v) => v.id === job),
		"This version is still in use.",
		409,
	);
	const result = await c.query(
		"update uno.knowledge_indexes set purge=true,state='deleting',message=null where assistant_id=$1 and id=$2 and not claimed and state='failed'",
		[w.assistantId, job],
	);
	check(result.rowCount, "This upload is no longer awaiting cleanup.", 409);
	await c.query(
		"delete from uno.knowledge_trials where assistant_id=$1 and id=$2",
		[w.assistantId, job],
	);
	await save(
		c,
		w,
		"Knowledge",
		"Requested cleanup of the recorded files for a failed upload.",
	);
}
export async function removeIndexes(
	c: PoolClient,
	w: Workspace,
	revision: unknown,
) {
	check(
		revision === w.revision,
		"Refresh before removing remote knowledge.",
		409,
	);
	check(
		!w.live?.index,
		"Disable the Live OpenAI version or publish a local version first.",
		409,
	);
	await c.query(
		"update uno.knowledge_indexes set purge=true,state='deleting',message=null where assistant_id=$1 and state<>'removed'",
		[w.assistantId],
	);
	if (w.test?.index) w.test = null;
	await c.query(
		"delete from uno.knowledge_trials where assistant_id=$1 and candidate#>>'{snapshot,knowledgeProvider}'='openai'",
		[w.assistantId],
	);
	await save(
		c,
		w,
		"Knowledge",
		"Requested removal of all OpenAI indexes for this assistant",
	);
}
export async function checkIndex(c: PoolClient, w: Workspace, r: Release) {
	if (r.snapshot.knowledgeProvider !== "openai") return;
	const row = await c.query(
		"select 1 from uno.knowledge_indexes where id=$1 and assistant_id=$2 and state='ready' and not purge",
		[r.id, w.assistantId],
	);
	check(
		row.rowCount && r.index,
		"This remote index is unavailable. Test the knowledge again.",
		409,
	);
}
// Each worker records provider identities before the next operation. Unknown writes
// are held for review and are never automatically reissued after a crash.
type Resources = { store?: string; files: string[]; scope?: string };
type Job = {
	id: string;
	assistant_id: string;
	revision: number;
	total: number;
	resources: Resources;
	purge: boolean;
	candidate: Omit<Release, "snapshot"> & { independent?: boolean };
	failureAt?: string;
};
async function record(job: Job, indexed: number) {
	const row = await transaction((c) =>
		c.query(
			`update uno.knowledge_indexes j set resources=$2,indexed=$3,updated_at=now() where id=$1 and claimed
 returning purge,case when (j.candidate->>'independent')='true'
 then not exists(select 1 from uno.knowledge_trials t where t.id=j.id and t.assistant_id=j.assistant_id)
 else not exists(select 1 from uno.assistants a where a.id=j.assistant_id and (a.data->>'revision')::int=j.revision) end as stale`,
			[job.id, job.resources, indexed],
		),
	);
	check(row.rowCount, "Worker claim expired.", 409);
	job.purge = !!row.rows[0].purge;
	return job.purge || !!row.rows[0].stale;
}
async function erase(job: Job) {
	job.failureAt = "Removing hosted files";
	if (job.resources.store) {
		await remote({
			op: "deleteStore",
			scope: job.resources.scope,
			store: job.resources.store,
		});
		delete job.resources.store;
		await record(job, 0);
	}
	while (job.resources.files.length) {
		await remote({
			op: "deleteFile",
			scope: job.resources.scope,
			file: job.resources.files.at(-1),
		});
		job.resources.files.pop();
		await record(job, 0);
	}
	await transaction((c) =>
		c.query(
			"update uno.knowledge_indexes set state='removed',claimed=false,resources=$2,indexed=0,message=null,updated_at=now() where id=$1",
			[job.id, job.resources],
		),
	);
}
async function build(job: Job) {
	const snapshot = await transaction(async (c) => {
		const current = (
			await c.query("select data,space_id from uno.assistants where id=$1", [
				job.assistant_id,
			])
		).rows[0];
		const w: Workspace = {
			...current.data,
			assistantId: job.assistant_id,
			workspaceId: current.space_id,
		};
		if (job.candidate.independent)
			return (await trialForIndex(c, w, job.id))?.snapshot;
		return w.revision === job.revision ? w.draft : null;
	});
	if (!snapshot || hash(snapshot) !== job.candidate.digest) return erase(job);
	check(
		binding(snapshot, job.candidate.shopWorkspace) === job.candidate.binding,
		"Settings changed.",
		409,
	);
	const documents = [
		...snapshot.faqs.map((f) => f.question + "\n\n" + f.answer),
		...snapshot.sources.map((f) => f.title + "\n\n" + f.text),
	];
	const label = (position: number) =>
		position < snapshot.faqs.length
			? "FAQ " + (position + 1)
			: "Source " + (position - snapshot.faqs.length + 1);
	job.failureAt = "Creating the hosted index";
	const { store, scope } = await remote({ op: "create" });
	check(
		typeof store === "string" &&
			typeof scope === "string" &&
			/^[a-f0-9]{64}$/.test(scope),
	);
	job.resources.scope = scope;
	job.resources.store = store;
	if (await record(job, 0)) return erase(job);
	const pending = new Set<string>();
	let completed = 0;
	for (const [position, text] of documents.entries()) {
		job.failureAt = label(position) + " upload";
		const file = (await remote({ op: "upload", scope, position, text })).file;
		check(typeof file === "string" && !job.resources.files.includes(file));
		job.resources.files.push(file);
		if (await record(job, completed)) return erase(job);
		job.failureAt = label(position) + " attachment";
		const result = await remote({ op: "attach", scope, store, file });
		if (result.status === "completed") completed++;
		else if (result.status === "in_progress") pending.add(file);
		else throw Error("Index attachment failed");
		if (await record(job, completed)) return erase(job);
	}
	const until = Date.now() + 180000;
	while (pending.size) {
		if (Date.now() > until) throw Error("Indexing did not finish");
		await pause(1200);
		for (const file of pending) {
			if (await record(job, completed)) return erase(job);
			job.failureAt = label(job.resources.files.indexOf(file)) + " indexing";
			const result = await remote({ op: "status", scope, store, file });
			if (result.status === "completed") {
				pending.delete(file);
				completed++;
			} else if (result.status !== "in_progress")
				throw Error("Indexing failed");
		}
	}
	job.failureAt = "Final verification";
	const installed = await transaction(async (c) => {
		const locked = (
			await c.query(
				"select data,space_id from uno.assistants where id=$1 for update",
				[job.assistant_id],
			)
		).rows[0];
		const w: Workspace = {
			...locked.data,
			assistantId: job.assistant_id,
			workspaceId: locked.space_id,
		};
		const claim = await c.query(
			"select id from uno.knowledge_indexes where id=$1 and state='running' and claimed and not purge for update",
			[job.id],
		);
		const { independent, ...meta } = job.candidate;
		const source = independent
			? (await trialForIndex(c, w, job.id))?.snapshot
			: w.revision === job.revision
				? w.draft
				: null;
		if (!claim.rowCount || !source || hash(source) !== job.candidate.digest)
			return false;
		const test: Release = {
			...meta,
			snapshot: source,
			index: { store, scope, files: job.resources.files },
		};
		permitted(test);
		if (independent) await indexedTrial(c, w, test);
		else w.test = test;
		await save(
			c,
			w,
			"Test",
			"Indexed " + completed + " approved sources for revision " + w.revision,
		);
		await c.query(
			"update uno.knowledge_indexes set state='ready',claimed=false,indexed=total,updated_at=now() where id=$1",
			[job.id],
		);
		return true;
	});
	if (!installed) await erase(job);
}
export async function indexWork() {
	const job: Job | undefined = await transaction(async (c) => {
		await c.query(
			"update uno.knowledge_indexes set state='failed',claimed=false,message='Indexing was interrupted. Review provider files before retrying.' where claimed and updated_at<now()-interval '3 minutes'",
		);
		return (
			await c.query(`update uno.knowledge_indexes set claimed=true,state=case when purge then 'deleting' else 'running' end,updated_at=now()
    where id=(select id from uno.knowledge_indexes where not claimed and state in ('queued','deleting') order by purge desc,created_at for update skip locked limit 1) returning *`)
		).rows[0];
	});
	if (!job) return;
	try {
		if (job.purge) await erase(job);
		else await build(job);
	} catch {
		await transaction((c) =>
			c.query(
				`update uno.knowledge_indexes set state=case when purge and not $2 then 'deleting' else 'failed' end,claimed=false,
   message=$3,updated_at=now() where id=$1 and claimed`,
				[
					job.id,
					job.purge,
					(job.failureAt ?? "Provider operation") +
						" incomplete. Check the original project, credentials and remote files before retrying.",
				],
			),
		);
	}
}
