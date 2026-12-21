// Inspect committed objects, including deleted files and the detached PR merge commit.
// Gitleaks separately checks credentials. These policy checks run entirely offline.
import { execFileSync } from "node:child_process";

const noReply = /^(?:noreply@github\.com|(?:\d+\+)?[a-z0-9-]+(?:\[bot\])?@users\.noreply\.github\.com)$/i;
const privatePath = /(?:^|\/)(?:\.env(?:\..*)?|[^/]+\.env|\.npmrc|\.netrc|\.gitmodules|credentials\.json|service[-_]?account[^/]*\.json|[^/]+\.(?:dump|pem|key|p12|pfx|sqlite3?|har|tfstate)|\.aws|\.ssh|\.local|\.operators|\.uno|node_modules|company|research)(?:\/|$)/i;
const rules = [
	["workstation path", /(?:\/Users\/|\/home\/|[A-Z]:\\Users\\|\/private\/tmp\/)[\w.-]+\//i],
	["managed dependency", /@noodle(?:[-_]?seed)?\/[a-z0-9-]+|(?:github\.com[/:]|github:|ghcr\.io\/)noodleseed-com\/(?!uno(?:\.git)?(?:[/?#\s"'@]|$))[\w.-]+/i],
	["managed service", /\b(?!www\.)[\w-]+(?:\.[\w-]+)*\.noodleseed\.com\b/i],
	["managed configuration", /\b(?:NOODLE(?:_?SEED)?|MANAGED|CLOUD)_(?:\w+_)?(?:API_KEY|CREDENTIALS|TOKEN|CLIENT_SECRET|SERVICE_ACCOUNT|TENANT_ID)\b/i],
	["commercial policy", /(?:credit|usage)[._-]?(?:ledger|wallet|balance|pool|rating)|(?:plan|seat|paid|billing|subscription)[._-]?(?:entitlement|eligibility|paywall|ledger|quota)|(?:subscription|billing)[._-]?(?:planId|portal|customerId)|(?:billing|credit)[._-]?meter/i],
];

function git(args, input) {
	return execFileSync("git", ["--no-replace-objects", ...args], {
		input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
		env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
		stdio: ["pipe", "pipe", "pipe"],
	});
}

// Log only fixed labels and Git object IDs, never a matched string, message or path.
function reject(label, hash) {
	console.error("Release check failed (%s) in %s", label, hash.slice(0, 12));
	process.exitCode = 1;
}

function inspect(hash, text) {
	for (const [label, pattern] of rules) {
		if (pattern.test(text)) reject(label, hash);
	}
}

function history() {
	const fields = git([
		"log", "--all", "HEAD", "-z", "--no-show-signature", "--format=%H%x00%ae%x00%ce%x00%B",
	]).split("\0");
	if (fields.pop() !== "" || !fields.length || fields.length % 4) throw Error();
	const ids = [];
	for (let i = 0; i < fields.length; i += 4) {
		const [hash, author, committer, message] = fields.slice(i, i + 4);
		if (!/^[0-9a-f]{40,64}$/.test(hash)) throw Error();
		ids.push(hash);
		if (!noReply.test(author)) reject("author email", hash);
		if (!noReply.test(committer)) reject("committer email", hash);
		for (const line of message.split(/\r?\n/)) {
			if (!/^\s*(?:co-authored-by|signed-off-by|reviewed-by|acked-by)\s*:/i.test(line)) continue;
			const match = line.match(/^[^<>]*<([^<>]+)>\s*$/);
			if (!match || !noReply.test(match[1])) reject("trailer email", hash);
		}
		inspect(hash, message);
	}
	return ids;
}

function check() {
	if (git(["rev-parse", "--is-shallow-repository"]).trim() !== "false") {
		console.error("Full history required. Set fetch-depth to 0.");
		process.exitCode = 1;
		return;
	}
	const ids = history();
	// Keep every path, even when a rename reuses a previously checked blob.
	const changes = git([
		"diff-tree", "--stdin", "--root", "-r", "-m", "--raw", "--no-abbrev",
		"--no-commit-id", "-z", "--no-renames",
	], ids.join("\n") + "\n").split("\0");
	if (changes.pop() !== "" || changes.length % 2) throw Error();
	const blobs = new Set();
	for (let i = 0; i < changes.length; i += 2) {
		const [, mode, , hash, status] = changes[i].split(" ");
		if (status === "D") continue;
		if (!/^[0-9a-f]{40,64}$/.test(hash)) throw Error();
		const path = changes[i + 1];
		if (mode !== "100644" && mode !== "100755") reject("link or submodule", hash);
		else blobs.add(hash);
		if (path !== ".env.example" && privatePath.test(path)) reject("private path", hash);
		inspect(hash, path);
	}
	for (const hash of blobs) inspect(hash, git(["cat-file", "blob", hash]));
	console.log("Checked %d commits and %d distinct file versions.", ids.length, blobs.size);
}

try {
	check();
} catch {
	console.error("Release check incomplete. Verify the full local checkout and Git objects.");
	process.exitCode = 1;
}

