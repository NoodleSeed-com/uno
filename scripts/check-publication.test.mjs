import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const check = fileURLToPath(new URL("./check-publication.mjs", import.meta.url));
const author = "1234+example@users.noreply.github.com";
const personal = "private@example.invalid";

function repo(t) {
	const cwd = mkdtempSync(join(tmpdir(), "uno-release-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const env = {
		PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1",
		GIT_AUTHOR_NAME: "Example", GIT_COMMITTER_NAME: "Example",
		GIT_AUTHOR_EMAIL: author, GIT_COMMITTER_EMAIL: "noreply@github.com",
	};
	const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
	git("init", "-q", "-b", "main");
	const write = (name, text) => writeFileSync(join(cwd, name), text);
	const commit = (message = "Update") => {
		git("add", "-f", "--all");
		git("commit", "-qm", message);
	};
	const run = () => {
		const { status, stdout, stderr } = spawnSync(process.execPath, [check], { cwd, env, encoding: "utf8" });
		assert.doesNotMatch(stdout + stderr, /private@example|sensitive-fixture/);
		return { status, stdout, stderr };
	};
	return { cwd, git, env, write, commit, run };
}

test("allows merchant commerce, role checks and GitHub bot attribution", (t) => {
	const { write, commit, run } = repo(t);
	write(".env.example", "PUBLIC_ORIGIN=http://localhost\n");
	write("shop.ts", "const cart = { price: 100, checkoutUrl: '/checkout', owner: true };");
	commit("Review\n\nCo-authored-by: Bot <100+sample[bot]@users.noreply.github.com>");
	const result = run();
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /1 commits and 2 distinct file versions/);
});

test("checks raw author and committer, trailers, and files removed in a later commit", (t) => {
	const { env, git, write, commit, run } = repo(t);
	env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = personal;
	write("sensitive-fixture.env", "removed");
	commit("Update\n\nCo-authored-by: Guest <" + personal + ">");
	env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = author;
	git("rm", "-q", "sensitive-fixture.env");
	write(".mailmap", "Example <" + author + "> <" + personal + ">");
	commit();
	const { status, stderr } = run();
	assert.equal(status, 1);
	for (const issue of ["author email", "committer email", "trailer email", "private path"]) {
		assert.ok(stderr.includes(issue), stderr);
	}
});

test("catches managed imports, endpoints and commercial markers on a detached checkout", (t) => {
	const { write, git, commit, run } = repo(t);
	write("readme", "Public examples");
	commit();
	git("checkout", "-q", "--detach");
	write("sensitive-fixture.ts", [
		"credit" + "_ledger", "CLOUD_" + "CLIENT_SECRET",
		"@noodle" + "seed/sdk", "https://sensitive-fixture." + "noodleseed.com",
	].join("\n"));
	commit();
	const { status, stderr } = run();
	assert.equal(status, 1);
	for (const issue of ["managed dependency", "managed service", "managed configuration", "commercial policy"]) {
		assert.ok(stderr.includes(issue), stderr);
	}
});

test("checks renamed paths even with identical contents and refuses shallow history", (t) => {
	const { cwd, write, git, commit, run } = repo(t);
	write("sample.txt", "sample");
	commit();
	renameSync(join(cwd, "sample.txt"), join(cwd, ".npmrc"));
	commit();
	assert.match(run().stderr, /private path/);
	write(".git/shallow", git("rev-parse", "HEAD"));
	const { status, stderr } = run();
	assert.equal(status, 1);
	assert.match(stderr, /Full history required/);
});

