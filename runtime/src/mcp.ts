import { assertSnapshot, search, type Snapshot } from "./engine.ts";

const field = (maxLength: number) => ({
	type: "string",
	minLength: 1,
	maxLength,
});
function isRecord(item: unknown): item is Record<string, unknown> {
	return typeof item === "object" && item !== null && !Array.isArray(item);
}
const schema = {
	type: "object",
	properties: {
		name: field(80),
		instructions: { type: "string", maxLength: 4000 },
		faqs: {
			type: "array",
			maxItems: 60,
			items: {
				type: "object",
				properties: { question: field(256), answer: field(4000) },
				required: ["question", "answer"],
			},
		},
		sources: {
			type: "array",
			maxItems: 100,
			items: {
				type: "object",
				properties: {
					title: field(300),
					text: field(262144),
					url: { type: "string", format: "uri", maxLength: 4096 },
				},
				required: ["title", "text"],
			},
		},
	},
	required: ["name", "instructions", "faqs", "sources"],
};
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];

/** Stateless, read-only retrieval. When an edge provides the snapshot it cannot be overridden. */
export function mcp(input: unknown, snapshot?: Snapshot) {
	const error = (id: unknown, code: number, message: string) => ({
		jsonrpc: "2.0",
		id,
		error: { code, message },
	});
	if (
		!isRecord(input) ||
		input.jsonrpc !== "2.0" ||
		typeof input.method !== "string"
	) {
		return error(null, -32600, "Invalid JSON-RPC request");
	}
	const { id, method, params } = input;
	if (id === undefined) return null;
	if (typeof id !== "string" && !Number.isSafeInteger(id))
		return error(null, -32600, "Invalid id");
	const result = (result: unknown) => ({ jsonrpc: "2.0", id, result });
	const invalid = () => error(id, -32602, "Invalid tool parameters");
	switch (method) {
		case "initialize": {
			if (!isRecord(params) || typeof params.protocolVersion !== "string")
				return invalid();
			const protocolVersion = versions.includes(params.protocolVersion)
				? params.protocolVersion
				: versions[0];
			return result({
				protocolVersion,
				capabilities: { tools: {} },
				serverInfo: { name: "uno-runtime", version: "0.1.0" },
			});
		}
		case "ping":
			return result({});
		case "tools/list":
			return result({
				tools: [
					{
						name: "search_knowledge",
						description:
							"Search the approved FAQ and text passages for this assistant.",
						annotations: {
							readOnlyHint: true,
							destructiveHint: false,
							openWorldHint: false,
						},
						inputSchema: {
							type: "object",
							additionalProperties: false,
							properties: {
								query: field(2000),
								...(snapshot ? {} : { snapshot: schema }),
							},
							required: snapshot ? ["query"] : ["query", "snapshot"],
						},
					},
				],
			});
		case "tools/call": {
			if (
				!isRecord(params) ||
				params.name !== "search_knowledge" ||
				!isRecord(params.arguments)
			)
				return invalid();
			const args = params.arguments;
			const allowed = snapshot ? ["query"] : ["query", "snapshot"];
			if (Object.keys(args).some((key) => !allowed.includes(key)))
				return invalid();
			if (
				typeof args.query !== "string" ||
				!args.query.trim() ||
				args.query.length > 2000
			)
				return invalid();
			const input = snapshot ?? args.snapshot;
			try {
				assertSnapshot(input);
			} catch {
				return invalid();
			}
			const hits = search(input, args.query);
			return result({
				content: [{ type: "text", text: JSON.stringify(hits) }],
				structuredContent: { hits },
			});
		}
		default:
			return error(id, -32601, "Method not found");
	}
}
