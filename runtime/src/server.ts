import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { answer, assertTurn, InvalidInput } from "./engine.ts";
import { indexOperation, openAIAvailable } from "./knowledge/openai.ts";
import { ollamaAvailable } from "./knowledge/ollama.ts";
import { mcp } from "./mcp.ts";

const digest = (token: string) => createHash("sha256").update(token).digest();
const maxBytes = 56 * 1024 * 1024;

class InvalidJson extends Error {}

async function jsonBody(req: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let length = 0;
	for await (const chunk of req) {
		length += chunk.length;
		if (length > maxBytes) throw new InvalidInput("Request is too large");
		chunks.push(chunk);
	}
	try {
		return JSON.parse(
			new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
		);
	} catch {
		throw new InvalidJson();
	}
}

function send(res: ServerResponse, status: number, body?: unknown) {
	if (res.destroyed || res.writableEnded) return;
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
	});
	res.end(JSON.stringify(body));
}

/** Private transport. Only an authenticated application can supply an authorized snapshot. */
export function runtimeServer(token: string) {
	if (!token || token.trim().length < 32 || /[\s\x00-\x1f]/.test(token)) {
		throw new Error(
			"UNO_SERVICE_TOKEN requires at least 32 non-whitespace characters",
		);
	}
	const expected = digest("Bearer " + token);
	const server = createServer(async (req, res) => {
		const endpoint = req.url;
		if (endpoint === "/readyz" && req.method === "GET")
			return send(res, 200, { ok: true });
		if (
			endpoint !== "/answer" &&
			endpoint !== "/knowledge" &&
			endpoint !== "/mcp"
		)
			return send(res, 404, { error: "Not found" });
		// Neither endpoint is for cross-origin browser access.
		if (req.headers.origin !== undefined)
			return send(res, 403, { error: "Origin not allowed" });
		if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) {
			res.setHeader("www-authenticate", "Bearer");
			return send(res, 401, { error: "Authentication required" });
		}
		if (req.method !== "POST") {
			res.setHeader("allow", "POST");
			return send(res, 405, { error: "Use POST" });
		}
		if (
			req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
			"application/json"
		) {
			return send(res, 415, { error: "Use application/json" });
		}
		if (Number(req.headers["content-length"]) > maxBytes) {
			return send(res, 413, { error: "Request is too large" });
		}
		const disconnected = new AbortController();
		res.once("close", () => disconnected.abort());
		try {
			const body = await jsonBody(req);
			if (endpoint === "/knowledge")
				return send(res, 200, await indexOperation(body, disconnected.signal));
			if (endpoint === "/mcp") {
				const version = req.headers["mcp-protocol-version"];
				if (
					version !== undefined &&
					!["2025-03-26", "2025-06-18", "2025-11-25"].includes(String(version))
				) {
					return send(res, 400, { error: "Unsupported MCP protocol version" });
				}
				const reply = mcp(body);
				return reply === null ? send(res, 202) : send(res, 200, reply);
			}
			const expectedMode = req.headers["x-uno-provider"];
			assertTurn(body);
			const chosen =
				body.snapshot.knowledgeProvider ??
				(openAIAvailable() ? process.env.UNO_ANSWER_MODE || "rank" : "local");
			if (expectedMode !== undefined && chosen !== expectedMode)
				return send(res, 409, { error: "Provider mode mismatch" });
			if (
				(chosen === "ollama" && !ollamaAvailable()) ||
				(["openai", "rank", "compose"].includes(chosen) && !openAIAvailable())
			)
				return send(res, 409, { error: "Provider is unavailable" });
			const reply = await answer({
				snapshot: body.snapshot,
				history: body.history,
				index: body.index,
				message: body.message,
				products: body.products,
				signal: disconnected.signal,
			});
			return send(res, 200, reply);
		} catch (error) {
			if (error instanceof InvalidJson && endpoint === "/mcp") {
				return send(res, 400, {
					jsonrpc: "2.0",
					id: null,
					error: { code: -32700, message: "Invalid JSON" },
				});
			}
			if (error instanceof InvalidInput || error instanceof InvalidJson)
				return send(res, 400, { error: "Invalid request" });
			return send(res, 500, { error: "Unable to answer" });
		}
	});
	server.requestTimeout = 20_000;
	server.headersTimeout = 10_000;
	return server;
}

if (import.meta.main) {
	const host = process.env.UNO_RUNTIME_HOST || "127.0.0.1";
	const port = Number(process.env.UNO_RUNTIME_PORT || "8787");
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		throw new Error("Invalid UNO_RUNTIME_PORT");
	const service = runtimeServer(process.env.UNO_SERVICE_TOKEN ?? "");
	service.listen(port, host, () =>
		console.info("Uno Runtime is listening on", host, port),
	);
	for (const signal of ["SIGTERM", "SIGINT"])
		process.once(signal, () => service.close());
}
