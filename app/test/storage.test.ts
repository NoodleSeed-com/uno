import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client, Pool, type PoolClient } from "pg";
import {
	blank,
	digest,
	hash,
	Problem,
	type Release,
	type Snapshot,
} from "../src/contracts.ts";
import { pack, unpack } from "../src/knowledge/storage.ts";

function release(n: number, texts: string[]): Release {
	const snapshot = blank("https://studio.example");
	snapshot.sources = texts.map(
		(text, i) =>
			({
				title: "Page " + (i + 1),
				text,
				kind: "markdown",
				path: "knowledge/" + i + ".md",
				privateSelection: { sourceId: randomUUID(), revision: n },
			}) as Snapshot["sources"][number],
	);
	return {
		id: randomUUID(),
		at: new Date().toISOString(),
		number: n,
		revision: n,
		digest: hash(snapshot),
		binding: "fixture",
		snapshot,
	};
}

function history() {
	const common = "  Full-width and UTF-8 • 伝統工芸\n".repeat(2500);
	const published = release(1, [common, "Available every Monday."]);
	const current = release(2, [common, common, "Available every Friday."]);
	const draft = release(3, ["Private draft"]).snapshot;
	return {
		draft,
		live: published,
		test: current,
		versions: [current, published],
		revision: 3,
	};
}

// In-memory rows make the packing and corruption checks available without a database.
// An optional PostgreSQL test below executes the actual statements and JSONB round trip.
function fixture() {
	const rows = new Map<string, string>();
	const reads: string[][] = [];
	const writes: string[][] = [];
	const client = {
		query: async (
			sql: string,
			[id, keys, contents]: [string, string[], string[]],
		) => {
			if (sql.startsWith("insert")) {
				writes.push(keys);
				for (const [i, key] of keys.entries()) {
					assert.equal(digest(contents[i]), key);
					if (!rows.has(id + key)) rows.set(id + key, contents[i]);
				}
				return {};
			}
			assert.match(sql, /where assistant_id=\$1 and digest=any/);
			reads.push(keys);
			return {
				rows: keys.flatMap((key) =>
					rows.has(id + key)
						? [{ digest: key, content: rows.get(id + key) }]
						: [],
				),
			};
		},
	} as unknown as PoolClient;
	return { client, rows, reads, writes };
}

test("release packing leaves the draft alone, deduplicates text and survives repeated saves", async () => {
	const { client, rows, reads, writes } = fixture();
	const id = randomUUID(),
		data = history();
	const before = structuredClone(data);
	const packed = await pack(client, id, data);
	assert.deepEqual(data, before);
	assert.deepEqual(packed.draft, before.draft);
	assert.equal(packed.revision, before.revision);
	assert.equal(rows.size, 3);
	assert(!JSON.stringify(packed).includes("Available every"));
	assert.equal(writes.flat().length, 3);
	assert.equal(reads.length, 0);
	const second: typeof packed = await pack(
		client,
		id,
		JSON.parse(JSON.stringify(packed)) as typeof packed,
	);
	assert.deepEqual(second, packed);
	assert.equal(writes.flat().length, 3);
	assert.deepEqual(await unpack(client, id, second.test), before.test);
	assert.equal(reads.length, 1);
	assert.equal(reads[0].length, 2);
	assert(!reads[0].includes(digest("Available every Monday.")));
	for (const [index, prior] of before.versions.entries()) {
		const hydrated = await unpack(client, id, second.versions[index]);
		assert.deepEqual(hydrated, prior);
		const rolled = await pack(client, id, { ...second, live: hydrated });
		assert.deepEqual(await unpack(client, id, rolled.live), prior);
		assert.deepEqual(rolled.versions, packed.versions);
	}
	assert.equal(rows.size, 3);
	assert.deepEqual(await unpack(client, id, before.live), before.live);
});

test("literal source text resembling a handle cannot access another assistant's saved content", async () => {
	const { client, rows } = fixture();
	const one = randomUUID(),
		two = randomUUID(),
		data = history();
	const packed = await pack(client, one, data);
	await assert.rejects(unpack(client, two, packed.live), Problem);
	const literal = release(9, [
		digest("Available every Monday."),
		'{"knowledgeBlob":"123"}',
	]);
	const saved = await pack(client, two, {
		draft: data.draft,
		live: literal,
		test: null,
		versions: [],
	});
	assert.deepEqual(await unpack(client, two, saved.live), literal);
	assert.equal(rows.size, 5);
	await pack(client, two, data);
	assert.equal(rows.size, 8);
	assert.deepEqual(await unpack(client, two, packed.live), data.live);
});

test("missing, corrupted, malformed and swapped knowledge fails closed", async () => {
	const { client, rows } = fixture();
	const id = randomUUID(),
		data = history();
	const packed = await pack(client, id, data);
	const invalid = (value: unknown) =>
		value instanceof Problem && value.status === 503;
	const tampered = structuredClone(packed.live);
	tampered.snapshot.sources[0].title = "Another title";
	await assert.rejects(unpack(client, id, tampered), invalid);
	const broken = structuredClone(packed.live);
	Object.assign(broken.snapshot.sources[0], { knowledgeBlob: "invalid" });
	await assert.rejects(unpack(client, id, broken), invalid);
	await assert.rejects(pack(client, id, { ...packed, live: broken }), invalid);
	const swapped = structuredClone(packed.live);
	swapped.snapshot.sources.reverse();
	await assert.rejects(unpack(client, id, swapped), invalid);
	const key = id + digest("Available every Monday.");
	rows.set(key, "Changed content");
	await assert.rejects(unpack(client, id, packed.live), invalid);
	rows.delete(key);
	await assert.rejects(unpack(client, id, packed.live), invalid);
	assert.deepEqual(await unpack(client, id, packed.test), data.test);
});

test("large legacy versions migrate in bounded batches without pruning historical selections", async () => {
	const { client, writes, rows } = fixture();
	const id = randomUUID();
	const versions = Array.from({ length: 10 }, (_, i) =>
		release(i, ["x".repeat(200_000) + i]),
	);
	const data = {
		versions,
		draft: blank("https://studio.example"),
		live: null,
		test: null,
	};
	const packed = await pack(client, id, data);
	assert(writes.length > 1);
	for (const keys of writes)
		assert(
			keys.reduce((n, key) => n + Buffer.byteLength(rows.get(id + key)!), 0) <=
				1024 * 1024,
		);
	assert(JSON.stringify(packed).length < 20_000);
	await pack(client, id, { ...data, versions: [] });
	assert.deepEqual(await unpack(client, id, packed.versions[0]), versions[0]);
});

const adminUrl = process.env.UNO_TEST_DATABASE_URL;
test("PostgreSQL stores immutable release text once per assistant and restores JSONB metadata", {
	skip: !adminUrl,
}, async (t) => {
	const url = new URL(adminUrl!);
	assert(["postgres:", "postgresql:"].includes(url.protocol));
	assert(
		["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
			!url.search &&
			!url.hash,
	);
	const admin = new Client({ connectionString: url.href });
	await admin.connect();
	const name = "uno_storage_" + randomUUID().replaceAll("-", "");
	await admin.query("create database " + name);
	url.pathname = "/" + name;
	const pool = new Pool({ connectionString: url.href });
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
			"create schema uno; create table uno.knowledge_blobs(assistant_id uuid not null,digest text not null,content text not null,primary key(assistant_id,digest))",
		);
		const id = randomUUID(),
			data = history();
		const packed = await pack(c, id, data);
		await pack(c, id, data);
		const stored = (await c.query("select $1::jsonb as value", [packed]))
			.rows[0].value;
		assert.deepEqual(await unpack(c, id, stored.live), data.live);
		assert.deepEqual(await unpack(c, id, stored.versions[0]), data.versions[0]);
		await assert.rejects(unpack(c, randomUUID(), stored.live), Problem);
		assert.equal(
			(await c.query("select count(*)::int as n from uno.knowledge_blobs"))
				.rows[0].n,
			3,
		);
	} finally {
		c.release();
	}
});
