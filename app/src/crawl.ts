// Adapted from Noodle Seed Runtime's first-party discovery, sitemap and
// robots rules, and Duo's page/exclusion contract. Copyright 2026
// TheNoodleSeed Corporation. Apache-2.0.
import { setTimeout as wait } from "node:timers/promises";
import { check, Problem } from "./contracts.ts";
import {
	parseBounded,
	readResource,
	target,
	type ResourceKind,
	type Page,
} from "./import-site.ts";

type Report = { pages: Page[]; issues: { url: string; message: string }[] };
type Rule = { path: string; allow: boolean; weight: number };
type Policy = {
	allowed: (path: string) => boolean;
	maps: string[];
	delay: number;
};
const agent = "uno-page-importer";
const maxCandidates = 1000;
const maxIssues = 50;
const maxMaps = 4;
const totalBytes = 25 * 1024 * 1024;
const normalize = (s: string) =>
	s
		.replace(/%[0-9a-f]{2}/gi, (escape) => {
			const c = String.fromCharCode(Number.parseInt(escape.slice(1), 16));
			return /^[\w.~\-]$/.test(c) ? c : escape.toUpperCase();
		})
		.replace(/[^\x00-\x7F]+/g, (chunk) => encodeURIComponent(chunk));

// Match literal segments in order without evaluating server-supplied regular
// expressions. The initial segment is anchored; '$' additionally anchors the end.
function matches(path: string, pattern: string) {
	const exact = pattern.endsWith("$");
	const parts = (exact ? pattern.slice(0, -1) : pattern).split("*");
	if (!path.startsWith(parts[0])) return false;
	let at = parts[0].length;
	if (parts.length === 1) return !exact || at === path.length;
	for (let i = 1; i < parts.length; i++) {
		const part = parts[i];
		if (exact && i === parts.length - 1)
			return at + part.length <= path.length && path.endsWith(part);
		const next = path.indexOf(part, at);
		if (next < 0) return false;
		at = next + part.length;
	}
	return true;
}

function robots(text: string): Policy {
	const maps: string[] = [];
	const groups: { agents: string[]; rules: Rule[]; delay: number }[] = [];
	let group = { agents: [] as string[], rules: [] as Rule[], delay: 0 };
	let rulesStarted = false,
		count = 0;
	for (const line of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
		const content = line.split("#", 1)[0];
		const sep = content.indexOf(":");
		if (sep < 0) continue;
		const field = content.slice(0, sep).trim().toLowerCase(),
			value = content.slice(sep + 1).trim();
		if (field === "sitemap" && value && maps.length < maxMaps) maps.push(value);
		if (field === "user-agent") {
			if (!group.agents.length || rulesStarted) {
				group = { agents: [], rules: [], delay: 0 };
				groups.push(group);
				rulesStarted = false;
			}
			group.agents.push(value.toLowerCase());
			continue;
		}
		if (!group.agents.length) continue;
		if (field === "crawl-delay") {
			rulesStarted = true;
			if (/^\d+(?:\.\d+)?$/.test(value))
				group.delay = Math.max(group.delay, Number(value) * 1000);
			continue;
		}
		if (field !== "allow" && field !== "disallow") continue;
		rulesStarted = true;
		if (!value) continue;
		check(
			++count <= 2048 && value.length <= 2048,
			"Too many robots rules.",
			422,
		);
		const path = normalize(value);
		group.rules.push({
			path,
			allow: field === "allow",
			weight: path.replace(/[*$]/g, "").length,
		});
	}
	const exact = groups.some((g) => g.agents.includes(agent));
	const applicable = groups.filter((g) =>
		g.agents.includes(exact ? agent : "*"),
	);
	const rules = applicable
		.flatMap((g) => g.rules)
		.sort((a, b) => b.weight - a.weight || Number(b.allow) - Number(a.allow));
	const delay = applicable.reduce((n, g) => Math.max(n, g.delay), 100);
	check(
		delay <= 30000,
		"The requested crawl delay is too long for this job.",
		422,
	);
	return {
		maps,
		delay,
		allowed: (raw: string) => {
			const path = normalize(raw);
			return rules.find((rule) => matches(path, rule.path))?.allow ?? true;
		},
	};
}

export type CrawlScope = {
	origin: string;
	include: string[];
	exclude: string[];
};
export function inScope(url: URL, scope: CrawlScope) {
	const matches = (path: string) =>
		path === "/" ||
		url.pathname === path ||
		url.pathname.startsWith(path.endsWith("/") ? path : path + "/");
	return (
		url.origin === scope.origin &&
		scope.include.some(matches) &&
		!scope.exclude.some(matches)
	);
}
export const validateCrawlUrl = (raw: string) => validate(raw);
function validate(raw: string, from?: URL) {
	const url = target(raw, from);
	check(
		!/%(?:2f|5c|25|0[0-9a-f]|1[0-9a-f]|7f)|%(?![a-f0-9]{2})|\/\//i.test(
			url.pathname,
		),
		"Ambiguous URL path skipped.",
		422,
	);
	url.pathname = normalize(url.pathname);
	check(
		!/(?:^|\/)(?:admin|account|checkout|cart|signout|log[io]n|logout|wp-admin|wp-login\.php)(?:\/|$)/i.test(
			url.pathname,
		),
		"Account or checkout page skipped.",
		422,
	);
	return url;
}
function parseMap(xml: string) {
	check(!/<!DOCTYPE|<!ENTITY/i.test(xml), "Unsafe sitemap format.", 422);
	const body = xml.replace(/<!--[\s\S]*?-->/g, "");
	const index = /<sitemapindex(?:\s|>)/i.test(body);
	check(
		index || /<urlset(?:\s|>)/i.test(body),
		"Unsupported sitemap format.",
		422,
	);
	const locations: string[] = [];
	for (const match of body.matchAll(/<loc\s*>([^<]{1,2100})<\/loc\s*>/gi)) {
		const value = match[1].trim().replace(/&amp;/g, "&");
		if (value && value.length <= 2048) locations.push(value);
		if (locations.length >= maxCandidates) break;
	}
	return { index, locations };
}

export async function crawlSite(
	raw: string,
	limit: number,
	signal?: AbortSignal,
	scope?: CrawlScope,
): Promise<Report> {
	check(
		Number.isInteger(limit) && limit >= 1 && limit <= 100,
		"Choose a page limit between 1 and 100.",
	);
	signal?.throwIfAborted();
	const start = validate(raw);
	check(
		!scope || inScope(start, scope),
		"Starting page outside the configured website paths.",
	);
	const deadline = AbortSignal.timeout(180000);
	const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
	const report: Report = { pages: [], issues: [] };
	const issue = (url: URL, message: string) => {
		if (report.issues.length < maxIssues)
			report.issues.push({ url: url.href, message });
	};
	const policies = new Map<string, Policy | null>();
	const queued = new Set<string>(),
		visited = new Set<string>();
	const pages: URL[] = [start],
		maps: URL[] = [];
	const seenMaps = new Set<string>();
	const last = new Map<string, number>();
	let knownMaps = false,
		bytes = 0,
		attempts = 0;
	queued.add(start.href);
	if (scope) for (const path of scope.include) enqueue(path, start, "page");
	function enqueue(value: string, base: URL, kind: "page" | "sitemap") {
		if (
			kind === "page" ? queued.size >= maxCandidates : seenMaps.size >= maxMaps
		)
			return;
		try {
			const url = validate(value, base);
			if (
				scope &&
				(url.origin !== scope.origin ||
					(kind === "page" && !inScope(url, scope)))
			)
				return;
			if (kind === "page") {
				if (
					queued.has(url.href) ||
					visited.has(url.href) ||
					/\.(?:css|js|xml|gz|zip|pdf|woff2?|mp[34]|jpe?g|png|gif|webp|svg|ico|json|txt)$/i.test(
						url.pathname,
					)
				)
					return;
				queued.add(url.href);
				pages.push(url);
			} else if (!seenMaps.has(url.href)) {
				seenMaps.add(url.href);
				maps.push(url);
			}
		} catch {
			/* Do not echo external URLs, credentials or query parameters. */
		}
	}
	async function policy(url: URL): Promise<Policy | null> {
		const cached = policies.get(url.origin);
		if (cached !== undefined) return cached;
		const location = new URL("/robots.txt", url);
		try {
			const result = await fetchOne(location, "robots");
			check(result, "No robots response.", 422);
			const parsed = robots(result.resource.html);
			policies.set(url.origin, parsed);
			for (const map of parsed.maps) enqueue(map, result.url, "sitemap");
			return parsed;
		} catch {
			stop.throwIfAborted();
			policies.set(url.origin, null);
			issue(location, "Cannot verify robots.txt. This origin was skipped.");
			return null;
		}
	}
	async function fetchOne(
		first: URL,
		kind: ResourceKind,
	): Promise<
		| {
				url: URL;
				resource: { html: string; robots: string; status: number };
				timeout: AbortSignal;
		  }
		| undefined
	> {
		let url = first;
		const loop = new Set<string>();
		for (let hop = 0; hop <= 3; hop++) {
			stop.throwIfAborted();
			if (scope)
				check(
					url.origin === scope.origin &&
						(kind !== "page" || inScope(url, scope)),
					"Redirect outside the configured website scope.",
					422,
				);
			check(!loop.has(url.href), "Redirect loop skipped.", 422);
			loop.add(url.href);
			if (kind === "page" && visited.has(url.href)) return;
			let delay = 100;
			if (kind !== "robots") {
				const rules = await policy(url);
				if (!rules) return;
				if (!rules.allowed(url.pathname)) {
					issue(url, "Blocked by robots.txt.");
					return;
				}
				delay = rules.delay;
			}
			const rest = (last.get(url.origin) ?? 0) + delay - Date.now();
			if (rest > 0) await wait(rest, undefined, { signal: stop });
			stop.throwIfAborted();
			last.set(url.origin, Date.now());
			if (kind === "page") visited.add(url.href);
			const timeout = AbortSignal.any([stop, AbortSignal.timeout(10000)]);
			const resource = await readResource(url, timeout, kind);
			if (!("location" in resource)) return { url, resource, timeout };
			check(hop < 3, "Too many redirects.", 422);
			url = validate(resource.location, url);
		}
	}
	let active = start;
	try {
		while (
			(pages.length || maps.length) &&
			report.pages.length < limit &&
			attempts < Math.min(200, limit * 2)
		) {
			stop.throwIfAborted();
			const isMap = knownMaps && maps.length > 0;
			const next = isMap ? maps.shift() : pages.shift();
			if (!next) break;
			active = next;
			if (!isMap && visited.has(next.href)) continue;
			try {
				if (!isMap) attempts++;
				const result = await fetchOne(next, isMap ? "sitemap" : "page");
				if (!result) continue;
				const { url, resource, timeout } = result;
				active = url;
				if (isMap) {
					if (resource.status === 200) {
						const { index, locations } = parseMap(resource.html);
						for (const link of locations)
							enqueue(link, url, index ? "sitemap" : "page");
					}
					continue;
				}
				if (!knownMaps) {
					knownMaps = true;
					if (!maps.length && limit > 1)
						enqueue("/sitemap.xml", url, "sitemap");
				}
				const parsed = await parseBounded(resource.html, url, timeout, true);
				const directives = (resource.robots + "," + parsed.directives)
					.toLowerCase()
					.split(/[\s,:]+/);
				if (!directives.includes("nofollow") && !directives.includes("none")) {
					for (const link of parsed.links) enqueue(link, url, "page");
				}
				if (directives.includes("noindex") || directives.includes("none"))
					issue(url, "Page marked noindex.");
				else if (parsed.oversized)
					issue(url, "Extracted text exceeds 256 KiB.");
				else if (!parsed.page.text) issue(url, "No readable page text found.");
				else {
					bytes += Buffer.byteLength(parsed.page.text);
					if (bytes > totalBytes) {
						issue(url, "The website import reached 25 MiB.");
						break;
					}
					report.pages.push(parsed.page);
				}
			} catch (error) {
				stop.throwIfAborted();
				const message =
					error instanceof Problem
						? error.message
						: "Could not read this resource within the time and network limits.";
				issue(
					active,
					isMap ? "Sitemap unavailable. Following page links only." : message,
				);
				if (message.endsWith("HTTP 429.")) break;
			}
		}
	} catch {
		signal?.throwIfAborted();
		issue(active, "The website import deadline was reached.");
	}
	signal?.throwIfAborted();
	return report;
}
