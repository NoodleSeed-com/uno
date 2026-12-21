import { completeIdentity } from "./identity.ts";
import { cookie as identityCookie } from "./owner.ts";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { extname } from "node:path";
import {
	check,
	object,
	origin,
	Problem,
	secret,
	equal,
	random,
	mac,
} from "./contracts.ts";
import { deliverAlert } from "./alerts.ts";
import { publicMcp } from "./public-mcp.ts";
import { indexWork } from "./knowledge/indexes.ts";
import { crawlWork } from "./knowledge/imports.ts";
import { state, mutate, csrf, signedIn } from "./owner.ts";
import { canWithdraw, config, visit } from "./live.ts";
import { init, stop, cleanup, limit } from "./db.ts";
import { ready } from "./runtime.ts";
import { receive, processOne } from "./channel.ts";
import { configured, parseMeta, verifyChallenge } from "./connectors/index.ts";

const site = origin(process.env.PUBLIC_ORIGIN ?? "http://localhost:4180");
const secure = site.startsWith("https://");
const required = [
	"UNO_SETUP_TOKEN",
	"UNO_SESSION_KEY",
	"UNO_SERVICE_TOKEN",
].map(secret);
check(new Set(required).size === 3, "Use independent credentials.");
check(
	Number.isSafeInteger(Number(process.env.UNO_HOURLY_LIMIT || 120)) &&
		Number(process.env.UNO_HOURLY_LIMIT || 120) > 0,
	"Invalid hourly request limit",
);
const publicDir = new URL("../public/", import.meta.url);
const mime: Record<string, string> = {
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".html": "text/html; charset=utf-8",
	".woff2": "font/woff2",
	".svg": "image/svg+xml",
	".png": "image/png",
};
function json(res: ServerResponse, data: unknown, status = 200) {
	res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify(data));
}
async function bytes(req: IncomingMessage, maximum = 1048576) {
	const data: Buffer[] = [];
	let size = 0;
	for await (const buf of req) {
		size += buf.length;
		check(size <= maximum, "Content too large.", 413);
		data.push(buf);
	}
	return Buffer.concat(data);
}
async function body(req: IncomingMessage, maximum = 1048576) {
	check(
		req.headers["content-type"]?.split(";")[0]?.trim() === "application/json",
		"JSON required.",
		415,
	);
	const raw = await bytes(req, maximum);
	try {
		return object(JSON.parse(raw.toString("utf8")));
	} catch {
		throw new Problem(400, "Invalid JSON body.");
	}
}
function requestOrigin(req: IncomingMessage) {
	if (req.headers.origin) return req.headers.origin;
	try {
		if (
			req.headers["sec-fetch-site"] === "same-origin" ||
			new URL(req.headers.referer ?? "").origin === site
		)
			return site;
	} catch {}
	return "";
}
async function handle(req: IncomingMessage, res: ServerResponse) {
	const { pathname: path, searchParams } = new URL(req.url ?? "/", site);
	const method = req.method;
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.setHeader("Referrer-Policy", "no-referrer");
	res.setHeader("Cache-Control", "no-store");
	res.setHeader(
		"Content-Security-Policy",
		"default-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
	);
	if (path === "/auth/callback" && method === "GET") {
		try {
			const answer = await completeIdentity(
				searchParams,
				req.headers.cookie ?? "",
			);
			identityCookie(res, answer.token);
			res.appendHeader("Set-Cookie", answer.clear);
			res.writeHead(303, { Location: "/" });
			res.end();
		} catch {
			res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
			res.end(
				'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign-in incomplete</title><h1>Sign-in incomplete</h1><p>Use the same verified address as your invitation. If you already have a local account, sign in with your password first and link your identity in Settings.</p><a href="/">Back to Uno</a></html>',
			);
		}
		return;
	}
	if (path === "/readyz") {
		await ready();
		await state("");
		return json(res, { ok: true });
	}
	const published = /^\/mcp\/([a-f0-9-]{36})$/.exec(path);
	if (published) {
		check(
			!req.headers.origin || req.headers.origin === site,
			"Origin not allowed.",
			403,
		);
		check(!searchParams.size, "Use the Authorization header.", 400);
		if (method !== "POST") {
			res.setHeader("Allow", "POST");
			throw new Problem(405, "Use POST.");
		}
		const ip = req.headers["x-real-ip"];
		const address =
			process.env.UNO_TRUST_PROXY === "1" && typeof ip === "string" && isIP(ip)
				? ip
				: (req.socket.remoteAddress ?? "local");
		await limit("rpc:" + mac(address), 240, 60);
		try {
			const result = await publicMcp(
				published[1],
				req.headers.authorization ?? "",
				req.headers["mcp-protocol-version"] as string | undefined,
				await body(req, 32768),
			);
			if (result === null) {
				res.writeHead(202);
				res.end();
				return;
			}
			return json(res, result);
		} catch (e) {
			if (e instanceof Problem && e.status === 401)
				res.setHeader("WWW-Authenticate", 'Bearer realm="Uno"');
			throw e;
		}
	}
	if (path === "/v1/channels/whatsapp/meta") {
		check(configured().whatsapp, "Channel unavailable.", 404);
		if (method === "GET") {
			const ch = verifyChallenge(searchParams);
			check(ch, "Invalid verification.", 403);
			res.writeHead(200, { "Content-Type": "text/plain" });
			res.end(ch);
			return;
		}
		check(method === "POST", "Method not allowed.", 405);
		const raw = await bytes(req);
		let data;
		try {
			data = parseMeta(raw, String(req.headers["x-hub-signature-256"] ?? ""));
		} catch {
			throw new Problem(403, "Invalid callback.");
		}
		await receive(data);
		return json(res, { ok: true });
	}
	const live =
		/^\/api\/live\/([0-9a-f-]{36})(?:\/(turn|withdraw|contact|handoff|welcome|shop))?$/.exec(
			path,
		);
	if (live) {
		const from = requestOrigin(req);
		check(from && from !== "null", "Website origin required.", 403);
		const proxy = req.headers["x-real-ip"];
		const buyerIp =
			process.env.UNO_TRUST_PROXY === "1" &&
			typeof proxy === "string" &&
			isIP(proxy)
				? proxy
				: undefined;
		const addr = buyerIp || req.socket.remoteAddress || "local";
		const withdrawal = live[2] === "withdraw";
		if (withdrawal) {
			await limit("withdraw:" + mac(addr), 90, 60);
			await canWithdraw(live[1], from);
		}
		const meta = withdrawal ? null : await config(live[1], from);
		res.setHeader("Vary", "Origin");
		res.setHeader("Access-Control-Allow-Origin", from);
		res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
		res.setHeader("Access-Control-Allow-Headers", "Content-Type");
		if (method === "OPTIONS") {
			res.writeHead(204);
			res.end();
			return;
		}
		if (!live[2] && method === "GET") return json(res, meta);
		check(method === "POST" && live[2], "Method not allowed.", 405);
		if (live[2] === "handoff") await limit("updates:" + mac(addr), 240, 60);
		else if (!withdrawal) await limit("web:" + mac(addr), 40, 60);
		return json(
			res,
			await visit(live[1], from, live[2], await body(req), buyerIp),
		);
	}
	if (path.startsWith("/api/")) {
		let token =
			/(?:^|;\s*)uno=([A-Za-z0-9_-]{43})(?:;|$)/.exec(
				req.headers.cookie ?? "",
			)?.[1] ?? "";
		if (method === "GET" && path === "/api/state") {
			if (!token) {
				token = random();
				res.setHeader(
					"Set-Cookie",
					"uno=" +
						token +
						"; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800" +
						(secure ? "; Secure" : ""),
				);
			}
			return json(res, await state(token));
		}
		check(
			method === "POST" &&
				token &&
				req.headers.origin === site &&
				equal(req.headers["x-uno-csrf"], csrf(token)),
			"Refresh the workspace and try again.",
			403,
		);
		const maximum =
			path === "/api/extract-document"
				? 3 * 1024 * 1024
				: [
							"/api/draft",
							"/api/onboarding",
							"/api/workspace/create",
							"/api/assistant/create",
						].includes(path)
					? 56 * 1024 * 1024
					: 1048576;
		if (maximum > 1048576) await signedIn(token);
		return json(res, await mutate(path, token, await body(req, maximum), res));
	}
	check(method === "GET" || method === "HEAD", "Method not allowed.", 405);
	const visitor = /^\/assistant\/[0-9a-f-]{36}$/.test(path);
	if (visitor)
		res.setHeader(
			"Content-Security-Policy",
			"default-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
		);
	const file = visitor
		? "assistant.html"
		: path === "/people"
			? "people.html"
			: path === "/"
				? "index.html"
				: path.slice(1);
	check(
		/^(?:[a-zA-Z0-9_-]+\.(?:html|js|css)|assets\/[a-zA-Z0-9_-]+\.(?:png|woff2|svg))$/.test(
			file,
		),
		"Not found.",
		404,
	);
	const widget = file === "embed.js";
	const data = await readFile(
		widget
			? new URL("../../runtime/public/embed.js", import.meta.url)
			: new URL(file, publicDir),
	).catch(() => null);
	check(data, "Not found.", 404);
	if (widget || file === "power-flow.js" || file === "shop.js")
		res.setHeader("Access-Control-Allow-Origin", "*");
	res.writeHead(200, {
		"Content-Type": mime[extname(file)],
		"Content-Length": data.length,
	});
	res.end(method === "HEAD" ? undefined : data);
}
await init(site);
const server = createServer((req, res) => {
	handle(req, res).catch((e) => {
		if (res.headersSent) {
			res.destroy();
			return;
		}
		if (e instanceof Problem) return json(res, { error: e.message }, e.status);
		console.error("Request failed", e instanceof Error ? e.name : "unknown");
		json(
			res,
			{
				error:
					"The operation could not be confirmed. Check the service and refresh.",
			},
			503,
		);
	});
});
server.requestTimeout = 20000;
server.listen(
	Number(process.env.UNO_PORT || 4180),
	process.env.UNO_HOST || "127.0.0.1",
	() => console.log("Uno is listening at " + site),
);
let running = false;
const worker = setInterval(async () => {
	if (running || !configured().whatsapp) return;
	running = true;
	try {
		for (let i = 0; i < 10 && (await processOne()); i++) {}
	} catch {
		console.error("Channel queue unavailable.");
	} finally {
		running = false;
	}
}, 1000);
function background(work: () => Promise<void>) {
	let busy = false;
	return setInterval(async () => {
		if (busy) return;
		busy = true;
		try {
			await work();
		} catch {
			console.error("Background job unavailable.");
		} finally {
			busy = false;
		}
	}, 1200);
}
const websites = background(crawlWork),
	indexes = background(indexWork),
	notifications = background(deliverAlert);
const purge = setInterval(
	() => cleanup().catch(() => console.error("Retention job failed.")),
	3600000,
);
for (const sig of ["SIGTERM", "SIGINT"])
	process.once(sig, () => {
		clearInterval(worker);
		clearInterval(websites);
		clearInterval(indexes);
		clearInterval(notifications);
		clearInterval(purge);
		server.close(() => {
			void stop();
		});
	});
