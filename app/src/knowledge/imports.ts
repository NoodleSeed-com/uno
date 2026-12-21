import { enqueueDue, currentRefresh } from "./refresh.ts";
import type { Workspace } from "../db.ts";
import type { PoolClient } from "pg";
import { check, id, text, Problem } from "../contracts.ts";
import { transaction } from "../db.ts";
import { crawlSite } from "../crawl.ts";
import { target } from "../import-site.ts";
import { extractDocument, MAX_UPLOAD_BYTES } from "../documents/extract.ts";

export async function extract(input: Record<string, unknown>) {
	const data = input.base64;
	check(
		typeof data === "string" &&
			data.length > 0 &&
			data.length <= 4 * Math.ceil(MAX_UPLOAD_BYTES / 3),
		"Choose a file up to 2 MiB.",
		413,
	);
	const file = Buffer.from(data, "base64");
	check(file.toString("base64") === data, "Invalid file encoding.");
	return extractDocument(text(input.filename, 400), file);
}
const active = new Map<string, AbortController>();
export async function crawlAction(
	c: PoolClient,
	w: Workspace,
	path: string,
	input: Record<string, unknown>,
) {
	const assistant = w.assistantId;
	if (path === "/api/crawl") {
		const url = text(input.url, 4096),
			limit = Number(input.limit ?? 10);
		target(url);
		check(
			Number.isInteger(limit) && limit > 0 && limit <= 100,
			"Choose between 1 and 100 pages.",
		);
		const result = await c.query(
			"insert into uno.crawls(assistant_id,url,page_limit) values($1,$2,$3) on conflict do nothing returning id,state",
			[assistant, url, limit],
		);
		check(result.rowCount, "A website import is already running.", 409);
		return result.rows[0];
	}
	const job = id(input.id);
	if (path === "/api/crawl/cancel") {
		const change = await c.query(
			"update uno.crawls set state='cancelled',report=null where id=$1 and assistant_id=$2 and state in ('queued','running','ready')",
			[job, assistant],
		);
		if (change.rowCount) active.get(job)?.abort();
	}
	const row = (
		await c.query(
			"select id,state,report,refresh_generation from uno.crawls where id=$1 and assistant_id=$2",
			[job, assistant],
		)
	).rows[0];
	check(row, "Website import unavailable.", 404);
	return {
		id: row.id,
		...(row.refresh_generation && row.state === "ready"
			? await currentRefresh(c, w, row.id)
			: {}),
		state: row.state,
		pages: row.report?.pages ?? [],
		issues: row.report?.issues ?? [],
	};
}
export async function crawlWork() {
	const job = await transaction(async (c) => {
		await enqueueDue(c);
		await c.query(
			"update uno.crawls set state='failed',report=$1 where state='running' and started_at<now()-interval '5 minutes'",
			[
				{
					issues: [
						{ url: "", message: "Interrupted import. Start a new import." },
					],
				},
			],
		);
		return (
			await c.query(
				"update uno.crawls set state='running',started_at=now() where id=(select id from uno.crawls where state='queued' order by created_at for update skip locked limit 1) returning *",
			)
		).rows[0];
	});
	if (!job) return;
	const controller = new AbortController();
	active.set(job.id, controller);
	const watcher = setInterval(() => {
		void transaction((c) =>
			c.query("select 1 from uno.crawls where id=$1 and state='running'", [
				job.id,
			]),
		).then(
			(r) => {
				if (!r.rowCount) controller.abort();
			},
			() => controller.abort(),
		);
	}, 1500);
	try {
		const report = await crawlSite(
			job.url,
			job.page_limit,
			controller.signal,
			job.scope ?? undefined,
		);
		if (job.scope && !report.pages.length)
			throw new Problem(
				422,
				report.issues[0]?.message ??
					"No pages could be checked. The draft is unchanged.",
			);
		await transaction((c) =>
			c.query(
				"update uno.crawls set state='ready',report=$2 where id=$1 and state='running'",
				[job.id, report],
			),
		);
	} catch (e) {
		const message =
			e instanceof Problem
				? e.message
				: "The import stopped. Check the URL and try again.";
		await transaction((c) =>
			c.query(
				"update uno.crawls set state='failed',report=$2 where id=$1 and state='running'",
				[job.id, { issues: [{ url: job.url, message }] }],
			),
		);
	} finally {
		clearInterval(watcher);
		active.delete(job.id);
	}
}
