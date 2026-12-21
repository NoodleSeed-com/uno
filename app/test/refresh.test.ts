import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client, Pool } from "pg";
import { blank, Problem } from "../src/contracts.ts";
import { empty } from "../src/db.ts";
import { inScope } from "../src/crawl.ts";
import {
	parsePlan,
	comparePages,
	scheduleAction,
	enqueueDue,
	currentRefresh,
	scheduleState,
} from "../src/knowledge/refresh.ts";

const url = "https://studio.example.org";
const input = {
	url: url + "/faq",
	include: ["/faq", "/help"],
	exclude: ["/faq/old"],
	limit: 7,
	refreshMinutes: 15,
	automaticRefresh: true,
};
const plan = parsePlan(input);
test("schedule path boundaries, exclusions, origin and cadence are validated", () => {
	for (const ok of ["/faq", "/faq/", "/faq/new", "/help/start"])
		assert(inScope(new URL(url + ok), plan));
	for (const bad of ["/", "/faqs", "/faq/old", "/faq/old/page", "/unrelated"])
		assert(!inScope(new URL(url + bad), plan));
	assert(!inScope(new URL("https://www.studio.example.org/faq"), plan));
	for (const invalid of [
		{ refreshMinutes: 14 },
		{ refreshMinutes: 10081 },
		{ automaticRefresh: "yes" },
		{ limit: 0 },
		{ include: [] },
		{ include: ["/faq/../"] },
		{ include: ["//external.example"] },
		{ include: ["/faq%2fmore"] },
		{ exclude: ["/faq"] },
		{ url: "https://127.0.0.1/faq" },
		{ url: url + "/other" },
	])
		assert.throws(() => parsePlan({ ...input, ...invalid }), Problem);
});
test("review distinguishes added, changed, unchanged and absent scoped pages without altering approved sources", () => {
	const page = (path: string, text: string) => ({
		title: "Page",
		text,
		url: url + path,
		kind: "website" as const,
		description: "",
	});
	const d = blank(url);
	d.sources = [
		page("/faq", "One"),
		page("/help", "Two"),
		page("/help/lost", "Three"),
		page("/elsewhere", "Other"),
		page("/faq/old", "Ignore"),
	];
	const compare = comparePages(
		d,
		[page("/faq", "Changed"), page("/help", "Two"), page("/faq/extra", "New")],
		plan,
	);
	assert.deepEqual(compare.changes, ["Changed", "Unchanged", "Added"]);
	assert.deepEqual(compare.missing, [url + "/help/lost"]);
	assert.equal(d.sources[0].text, "One");
	assert.equal(d.sources.length, 5);
});
const database = process.env.UNO_TEST_DATABASE_URL;
test("a due schedule creates one private job and can be paused without stale reviews", {
	skip: !database,
}, async (t) => {
	const adminUrl = new URL(database!);
	assert(
		["127.0.0.1", "localhost", "[::1]"].includes(adminUrl.hostname) &&
			!adminUrl.search &&
			!adminUrl.hash &&
			["postgresql:", "postgres:"].includes(adminUrl.protocol),
	);
	const admin = new Client({ connectionString: database });
	await admin.connect();
	const name = "uno_refresh_" + randomUUID().replaceAll("-", "");
	await admin.query("create database " + name);
	adminUrl.pathname = "/" + name;
	const pool = new Pool({ connectionString: adminUrl.href });
	t.after(async () => {
		try {
			await pool.end();
			await admin.query("drop database " + name);
		} finally {
			await admin.end();
		}
	});
	const c = await pool.connect();
	try {
		await c.query(
			await readFile(new URL("../schema.sql", import.meta.url), "utf8"),
		);
		const w = {
			...empty(blank(url)),
			assistantId: randomUUID(),
			workspaceId: randomUUID(),
		};
		await c.query("insert into uno.spaces (id,profile) values ($1,'{}')", [
			w.workspaceId,
		]);
		await c.query(
			"insert into uno.assistants(id,space_id,data) values($1,$2,$3)",
			[w.assistantId, w.workspaceId, w],
		);
		const save = { ...input, expectedGeneration: null, operation: "save" };
		await assert.rejects(scheduleAction(c, w, save, false), Problem);
		await scheduleAction(c, w, save, true);
		await assert.rejects(scheduleAction(c, w, save, true), Problem);
		await enqueueDue(c);
		assert.equal((await scheduleState(c, w))?.lastJob, null);
		await c.query(
			"update uno.refresh_plans set next_at=now()-interval '1 hour'",
		);
		await enqueueDue(c);
		const job = (await scheduleState(c, w))?.lastJob;
		assert(job);
		await enqueueDue(c);
		assert.equal((await c.query("select id from uno.crawls")).rowCount, 1);
		await c.query("update uno.crawls set state='ready',report=$1 where id=$2", [
			{ pages: [{ url: url + "/faq", title: "Hours", text: "Open daily." }] },
			job,
		]);
		assert.deepEqual((await currentRefresh(c, w, job)).changes, ["Added"]);
		await assert.rejects(
			currentRefresh(c, { ...w, assistantId: randomUUID() }, job),
			Problem,
		);
		await scheduleAction(
			c,
			w,
			{ ...save, expectedGeneration: 1, automaticRefresh: false },
			true,
		);
		assert.equal((await scheduleState(c, w))?.nextAt, null);
		await assert.rejects(currentRefresh(c, w, job), Problem);
		assert.equal(
			(await c.query("select data->'draft' as draft from uno.assistants"))
				.rows[0].draft.sources.length,
			0,
		);
	} finally {
		c.release();
	}
});
