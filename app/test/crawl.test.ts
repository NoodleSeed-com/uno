import assert from "node:assert/strict";
import dns, { type LookupAddress } from "node:dns";
import { EventEmitter } from "node:events";
import https from "node:https";
import { Readable } from "node:stream";
import test, { type TestContext } from "node:test";
import { crawlSite } from "../src/crawl.ts";

const origin = "https://bookshop.example";
const text = (body: string) => ({ body, type: "text/plain" });
const xml = (body: string) => ({ body, type: "application/xml" });
type Fixture = {
	status?: number;
	type?: string;
	body?: string;
	headers?: Record<string, string>;
	private?: boolean;
	abort?: () => void;
};
function site(t: TestContext, routes: Record<string, Fixture>) {
	const calls: string[] = [],
		connected: string[] = [];
	let fixture: Fixture = {};
	t.mock.method(
		dns,
		"lookup",
		(
			_host: string,
			_opts: unknown,
			cb: (error: null, addresses: LookupAddress[]) => void,
		) => {
			cb(null, [
				{
					family: 4,
					address: fixture.private ? "169.254.169.254" : "93.184.216.34",
				},
			]);
		},
	);
	t.mock.method(
		https,
		"request",
		(url: URL, opts: https.RequestOptions, send: (res: Readable) => void) => {
			const key = url.origin === origin ? url.pathname : url.href;
			calls.push(key);
			fixture = routes[key] ?? { status: 404 };
			const req = Object.assign(new EventEmitter(), {
				end() {
					assert.equal(opts.agent, false);
					assert.equal(opts.servername, url.hostname);
					assert.equal(opts.rejectUnauthorized, true);
					assert.equal(opts.auth, undefined);
					assert.equal(opts.method, "GET");
					assert.ok(opts.lookup);
					opts.lookup(url.hostname, { all: true }, (error) => {
						if (error) {
							req.emit("error", error);
							return;
						}
						connected.push(key);
						fixture.abort?.();
						if (opts.signal?.aborted) {
							req.emit("error", new Error("aborted"));
							return;
						}
						send(
							Object.assign(Readable.from([Buffer.from(fixture.body ?? "")]), {
								statusCode: fixture.status ?? 200,
								headers: {
									"content-type": fixture.type ?? "text/html",
									...fixture.headers,
								},
							}),
						);
					});
				},
			});
			return req;
		},
	);
	return { calls, connected };
}
test("site crawl respects robots and ordinary navigation without sending third-party, form or credentialed requests", async (t) => {
	const { calls } = site(t, {
		"/robots.txt": text(
			"User-agent: *\nDisallow: /private\nAllow: /private/open$\nDisallow: /items/*/edit$\n",
		),
		"/": {
			body: '<title>Books</title><nav><a href="/hours#top">Hours</a><a href="/hours">Duplicate</a><a href="/%68ours">Another spelling</a></nav><main>Welcome</main><a href="/private">private</a><a href="/private/open">public</a><a href="/items/1/edit">edit</a><a rel="nofollow" href="/no">skip</a><a href="/q?key=secret">query</a><a href="https://other.example/">external</a><a href="//127.0.0.1/">local</a><a href="/account">account</a><form><a href="/submit">Submit</a></form>',
		},
		"/hours": { body: '<h1>Hours</h1><p>Until 7pm</p><a href="/">Home</a>' },
		"/private/open": { body: "<main>Visits by appointment.</main>" },
	});
	const result = await crawlSite(origin, 10);
	assert.deepEqual(calls, [
		"/robots.txt",
		"/",
		"/sitemap.xml",
		"/hours",
		"/private/open",
	]);
	assert.deepEqual(
		result.pages.map((p) => p.url),
		[origin + "/", origin + "/hours", origin + "/private/open"],
	);
	assert.equal(result.pages[0].text, "Welcome");
	assert.equal(result.issues.length, 2);
	assert.ok(result.issues.every((i) => i.message.includes("robots.txt")));
});
test("specific agent rules take precedence, nested sitemap discovery is bounded and noindex/nofollow are honored", async (t) => {
	const { calls } = site(t, {
		"/robots.txt": text(
			"User-agent: *\nDisallow: /\nUser-agent: Uno-Page-Importer\nDisallow: /admin-section\nSitemap: " +
				origin +
				"/index.xml",
		),
		"/": { body: "<h1>Home</h1>" },
		"/index.xml": xml(
			"<sitemapindex><sitemap><loc>" +
				origin +
				"/map.xml</loc></sitemap><sitemap><loc>https://other.example/map.xml</loc></sitemap></sitemapindex>",
		),
		"/map.xml": xml(
			"<urlset><url><loc>" +
				origin +
				"/hidden</loc></url><url><loc>" +
				origin +
				"/robots-meta</loc></url><url><loc>" +
				origin +
				"/news</loc></url><url><loc>" +
				origin +
				"/admin-section</loc></url></urlset>",
		),
		"/hidden": {
			body: '<p>Not for indexing</p><a href="/news">More</a>',
			headers: { "x-robots-tag": "noindex" },
		},
		"/robots-meta": {
			body: '<meta name="robots" content="none"><a href="/no">Never</a>',
		},
		"/news": { body: "<main>Open now.</main><script>blocked()</script>" },
	});
	const result = await crawlSite(origin, 8);
	assert.deepEqual(calls, [
		"/robots.txt",
		"/",
		"/index.xml",
		"/map.xml",
		"/hidden",
		"/robots-meta",
		"/news",
	]);
	assert.deepEqual(
		result.pages.map((p) => p.text),
		["Home", "Open now."],
	);
	assert.equal(result.issues.length, 3);
});
test("robots failure blocks the origin; private address rebinding and blocked paths stop each redirect", async (t) => {
	const { calls, connected } = site(t, {
		"/robots.txt": text("User-agent: *\nDisallow: /blocked"),
		"/": {
			body: '<main>Shop</main><nav><a href="/redirect">A</a><a href="/private-ip">B</a><a href="/switch">C</a><a href="/offsite">D</a></nav>',
		},
		"/redirect": { status: 302, headers: { location: "/blocked" } },
		"/private-ip": { private: true },
		"/switch": {
			status: 301,
			headers: { location: "https://www.bookshop.example/landing" },
		},
		"https://www.bookshop.example/robots.txt": { status: 503 },
		"/offsite": { status: 302, headers: { location: "//other.example/" } },
	});
	const result = await crawlSite(origin, 9);
	assert.equal(result.pages.length, 1);
	assert.equal(result.issues.length, 4);
	assert.ok(!connected.includes("/private-ip"));
	assert.ok(calls.includes("https://www.bookshop.example/robots.txt"));
	assert.ok(!calls.includes("/blocked"));
	assert.ok(
		!calls.some((u) => u.includes("landing") || u.includes("other.example")),
	);
});
test("404 robots permits bounded reads, non-HTML and oversized UTF-8 are skipped, and a full page is larger than the preview", async (t) => {
	const { calls } = site(t, {
		"/": {
			body:
				"<main>" +
				"x".repeat(22000) +
				'</main><nav><a href="/big">Big</a><a href="/asset">Asset</a><a href="/next">Next</a><a href="/extra">Limit</a></nav>',
		},
		"/big": { body: "<main>" + "界".repeat(88000) + "</main>" },
		"/asset": { type: "application/json", body: '{"hidden":true}' },
		"/next": { body: "<p>Second valid page.</p>" },
	});
	const result = await crawlSite(origin, 2);
	assert.equal(result.pages.length, 2);
	assert.equal(result.pages[0].text.length, 22000);
	assert.match(result.issues[0].message, /256 KiB/);
	assert.match(result.issues[1].message, /HTML/);
	assert.ok(!calls.includes("/extra"));
});
test("deny unsafe inputs, reject caller cancellation, and never start another request after cancellation", async (t) => {
	const controller = new AbortController();
	const { calls } = site(t, {
		"/robots.txt": { abort: () => controller.abort() },
	});
	for (const limit of [0, -1, 101, 2.5, Number.NaN])
		await assert.rejects(crawlSite(origin, limit), /page limit/);
	for (const url of [
		"http://bookshop.example",
		"https://10.0.0.1",
		"https://bookshop.example/?q=private",
		"https://bookshop.example/a%2fb",
	])
		await assert.rejects(crawlSite(url, 1));
	await assert.rejects(crawlSite(origin, 2, AbortSignal.abort()), {
		name: "AbortError",
	});
	assert.equal(calls.length, 0);
	await assert.rejects(crawlSite(origin, 2, controller.signal), {
		name: "AbortError",
	});
	assert.deepEqual(calls, ["/robots.txt"]);
});
test("failed or oversized robots files fail closed and one-page limits skip sitemap discovery", async (t) => {
	const routes: Record<string, Fixture> = {
		"/robots.txt": { status: 503 },
		"/": { body: '<p>Available</p><a href="/next">More</a>' },
	};
	const { calls } = site(t, routes);
	for (const rule of [
		{ status: 503 },
		text("x".repeat(512 * 1024 + 1)),
		{ type: "text/html", body: "error" },
	]) {
		routes["/robots.txt"] = rule;
		const result = await crawlSite(origin, 3);
		assert.equal(result.pages.length, 0);
		assert.match(result.issues[0].message, /verify robots/);
	}
	routes["/robots.txt"] = text("User-agent: *\nAllow: /");
	assert.equal((await crawlSite(origin, 1)).pages.length, 1);
	assert.deepEqual(calls, [
		"/robots.txt",
		"/robots.txt",
		"/robots.txt",
		"/robots.txt",
		"/",
	]);
});

test("article evidence excludes global headers without losing same-site navigation links", async (t) => {
	const { calls } = site(t, {
		"/": {
			body: '<header><a href="/guide">Visit the guide</a></header><p>Sponsored</p><article><h1>Library</h1><p>Open daily.</p></article>',
		},
		"/guide": {
			body: '<article><header role="banner"><h1>Password safety</h1></header><p>Use a unique password.</p></article><div role="dialog">Sign in</div>',
		},
	});
	const { pages, issues } = await crawlSite(origin, 2);
	assert.deepEqual(issues, []);
	assert.deepEqual(calls, ["/robots.txt", "/", "/sitemap.xml", "/guide"]);
	assert.deepEqual(
		pages.map((p) => p.text),
		["Library\nOpen daily.", "Password safety\nUse a unique password."],
	);
	assert.equal(pages[1].title, "Password safety");
});
test("scheduled crawl refuses off-scope links, redirects and sitemap entries before fetching", async (t) => {
	const { calls } = site(t, {
		"/robots.txt": text("User-agent: *\nAllow: /"),
		"/sitemap.xml": xml(
			"<urlset><url><loc>" +
				origin +
				"/deals</loc></url><url><loc>" +
				origin +
				"/books/featured</loc></url></urlset>",
		),
		"/books": {
			body: '<main>Catalog <a href="/other">Other</a><a href="/books/hidden">Hidden</a><a href="/books/out">More</a></main>',
		},
		"/books/featured": { body: "<main>Featured.</main>" },
		"/other": { body: "Never read this" },
		"/books/hidden": { body: "Never read this" },
		"/books/out": { status: 302, headers: { location: "/other" } },
		"/classes": { body: "<main>Classes.</main>" },
	});
	const result = await crawlSite(origin + "/books", 10, undefined, {
		origin,
		include: ["/books", "/classes"],
		exclude: ["/books/hidden"],
	});
	assert.deepEqual(result.pages.map((p) => p.url).sort(), [
		origin + "/books",
		origin + "/books/featured",
		origin + "/classes",
	]);
	for (const path of ["/other", "/books/hidden", "/deals"])
		assert(!calls.includes(path));
	assert(result.issues.some((i) => i.message.includes("scope")));
});
