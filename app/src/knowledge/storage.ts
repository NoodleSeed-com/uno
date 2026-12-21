import type { PoolClient } from "pg";
import {
	check,
	digest,
	hash,
	type Release,
	type Snapshot,
} from "../contracts.ts";

type Source = Snapshot["sources"][number];
type StoredSource = Source & { knowledgeBlob?: string };
type Versions = {
	draft: Snapshot;
	test: Release | null;
	live: Release | null;
	versions: Release[];
};

const unavailable =
	"Saved knowledge could not be verified. Check the assistant and its document storage.";
function reference(source: StoredSource) {
	if (!Object.hasOwn(source, "knowledgeBlob")) return;
	check(
		source.text === "" &&
			typeof source.knowledgeBlob === "string" &&
			/^[a-f0-9]{64}$/.test(source.knowledgeBlob),
		unavailable,
		503,
	);
	return source.knowledgeBlob;
}

// This runs in the transaction that saves the assistant. The editor draft stays
// inline. Releases retain ordering, per-source metadata and their original digest.
export async function pack<T extends Versions>(
	c: PoolClient,
	assistantId: string,
	data: T,
): Promise<T> {
	const content = new Map<string, string>();
	function store(rel: Release): Release {
		const sources = rel.snapshot.sources.map((item): StoredSource => {
			if (reference(item)) return item;
			const key = digest(item.text);
			content.set(key, item.text);
			return { ...item, text: "", knowledgeBlob: key };
		});
		return { ...rel, snapshot: { ...rel.snapshot, sources } };
	}
	const result = {
		...data,
		test: data.test && store(data.test),
		live: data.live && store(data.live),
		versions: data.versions.map(store),
	};
	// Bound the size of each query, including the first save of older inline history.
	let keys: string[] = [],
		texts: string[] = [],
		bytes = 0;
	async function flush() {
		if (!keys.length) return;
		await c.query(
			"insert into uno.knowledge_blobs (assistant_id,digest,content) " +
				"select $1, blob.key, blob.body from unnest($2::text[], $3::text[]) as blob(key,body) " +
				"on conflict (assistant_id,digest) do nothing",
			[assistantId, keys, texts],
		);
		keys = [];
		texts = [];
		bytes = 0;
	}
	for (const [key, text] of content) {
		const size = Buffer.byteLength(text);
		if (bytes + size > 1024 * 1024 || keys.length >= 64) await flush();
		keys.push(key);
		texts.push(text);
		bytes += size;
	}
	await flush();
	// Retention belongs to a separate, lock-aware maintenance operation. A blob can
	// still be in use by a test, a live publication or a historical rollback target.
	return result;
}

// Load just the requested release. Never resolve a digest across assistant scopes.
// Accept inline sources from older releases without changing their hashed shape.
export async function unpack(
	c: PoolClient,
	assistantId: string,
	rel: Release,
): Promise<Release> {
	const documents: StoredSource[] = rel.snapshot.sources;
	const keys = new Set<string>();
	for (const item of documents) {
		const key = reference(item);
		if (key) keys.add(key);
	}
	const content = new Map<string, string>();
	if (keys.size) {
		const { rows } = await c.query<{ digest: string; content: string }>(
			"select digest,content from uno.knowledge_blobs where assistant_id=$1 and digest=any($2::text[])",
			[assistantId, [...keys]],
		);
		for (const row of rows) {
			check(
				keys.has(row.digest) &&
					typeof row.content === "string" &&
					digest(row.content) === row.digest,
				unavailable,
				503,
			);
			content.set(row.digest, row.content);
		}
		check(content.size === keys.size, unavailable, 503);
	}
	const sources = documents.map(({ knowledgeBlob, ...source }) => {
		if (knowledgeBlob === undefined) return source;
		const text = content.get(knowledgeBlob);
		check(text !== undefined, unavailable, 503);
		return { ...source, text };
	});
	const snapshot = { ...rel.snapshot, sources };
	check(hash(snapshot) === rel.digest, unavailable, 503);
	return { ...rel, snapshot };
}
