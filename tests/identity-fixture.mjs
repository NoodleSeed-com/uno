// Synthetic operator services. Only the disposable browser suite loads this module.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
const { default: mail } = await import(
	"../app/node_modules/nodemailer/dist/esm/nodemailer.js"
);
const issuer = "https://identity.example.org";
assert.equal(process.env.UNO_OIDC_ISSUER, issuer);
assert.equal(new URL(process.env.PUBLIC_ORIGIN).hostname, "127.0.0.1");
assert.equal(process.env.UNO_SMTP_HOST, "127.0.0.1");
mail.createTransport = (config) => {
	assert.equal(config.host, "127.0.0.1");
	assert.equal(config.secure, true);
	return {
		async sendMail(message) {
			assert.equal(message.to.length, 1);
			assert.equal(message.to[0].address, "alex@example.org");
			assert.match(
				message.text,
				/http:\/\/127\.0\.0\.1:\d+\/people#invite=[a-zA-Z0-9_-]{43}/,
			);
			return { accepted: ["alex@example.org"] };
		},
		close() {},
	};
};
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
	modulusLength: 2048,
});
const key = {
	...publicKey.export({ format: "jwk" }),
	alg: "RS256",
	kid: "demo",
	use: "sig",
};
const json = (value) =>
	Buffer.from(JSON.stringify(value)).toString("base64url");
const actual = globalThis.fetch;
globalThis.fetch = async (request, init) => {
	const endpoint = new URL(request.url ?? String(request));
	if (endpoint.hostname === "127.0.0.1") return actual(request, init);
	assert.equal(endpoint.origin, issuer);
	if (endpoint.pathname === "/.well-known/openid-configuration")
		return Response.json({
			issuer,
			authorization_endpoint: issuer + "/authorize",
			token_endpoint: issuer + "/token",
			jwks_uri: issuer + "/keys",
			id_token_signing_alg_values_supported: ["RS256"],
			response_types_supported: ["code"],
			subject_types_supported: ["public"],
		});
	if (endpoint.pathname === "/keys") return Response.json({ keys: [key] });
	assert.equal(endpoint.pathname, "/token");
	const params = new URLSearchParams(init.body);
	const input = JSON.parse(
		Buffer.from(params.get("code"), "base64url").toString(),
	);
	assert.equal(
		params.get("redirect_uri"),
		process.env.PUBLIC_ORIGIN + "/auth/callback",
	);
	assert.equal(
		createHash("sha256")
			.update(params.get("code_verifier"))
			.digest("base64url"),
		input.challenge,
	);
	const now = Math.floor(Date.now() / 1000);
	const claims = {
		iss: issuer,
		sub: input.sub,
		aud: "synthetic",
		iat: now,
		exp: now + 300,
		email: input.email,
		email_verified: input.verified,
		nonce: input.nonce,
	};
	const data = json({ alg: "RS256", kid: key.kid }) + "." + json(claims);
	const signature = sign("sha256", Buffer.from(data), privateKey).toString(
		"base64url",
	);
	return Response.json({
		token_type: "Bearer",
		expires_in: 300,
		access_token: "example",
		id_token: data + "." + (input.tamper ? "bad" : signature),
	});
};
