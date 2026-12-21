import * as oauth from "oauth4webapi";
import nodemailer from "nodemailer";
import type { PoolClient } from "pg";
import type { ServerResponse } from "node:http";
import {
	check,
	digest,
	equal,
	id,
	mac,
	origin,
	password,
	Problem,
	random,
	text,
} from "./contracts.ts";
import { email, identify, newSession, authorize } from "./team.ts";
import { transaction, limit, type Workspace } from "./db.ts";

const site = () => origin(process.env.PUBLIC_ORIGIN ?? "http://localhost:4180");
const callback = () => site() + "/auth/callback";
function https(value: unknown) {
	try {
		const u = new URL(text(value, 2048));
		check(u.protocol === "https:" && !u.username && !u.password && !u.hash);
		return u;
	} catch {
		throw new Problem(503, "Check the identity provider configuration.");
	}
}
function oidc() {
	const {
		UNO_OIDC_ISSUER: issuer,
		UNO_OIDC_CLIENT_ID: client_id,
		UNO_OIDC_CLIENT_SECRET: secret,
	} = process.env;
	if (!issuer || !client_id || !secret) return;
	const url = https(issuer);
	check(!url.search);
	return {
		url,
		client: { client_id, id_token_signed_response_alg: "RS256" },
		secret,
		binding: digest(JSON.stringify([issuer, client_id, callback()])),
	};
}
function mail() {
	const {
		UNO_SMTP_HOST: host,
		UNO_SMTP_USER: user,
		UNO_SMTP_PASSWORD: pass,
		UNO_SMTP_FROM: from,
	} = process.env;
	const port = Number(process.env.UNO_SMTP_PORT || 465);
	if (
		!host ||
		!user ||
		!pass ||
		!from ||
		!Number.isInteger(port) ||
		port < 1 ||
		port > 65535
	)
		return;
	return { host, port, auth: { user, pass }, from: email(from) };
}
export function signInOptions() {
	let provider = false,
		delivery = false;
	try {
		provider = !!oidc();
	} catch {}
	try {
		delivery = !!mail();
	} catch {}
	return { provider, delivery };
}
async function discovery(url: URL) {
	const as = await oauth.processDiscoveryResponse(
		url,
		await oauth.discoveryRequest(url, { signal: AbortSignal.timeout(6000) }),
	);
	https(as.authorization_endpoint);
	https(as.token_endpoint);
	https(as.jwks_uri);
	return as;
}
const sessionCookie = (proof: string) =>
	"uno_oidc=" +
	proof +
	"; Path=/auth/callback; HttpOnly; SameSite=Lax; Max-Age=" +
	(proof ? "600" : "0") +
	(site().startsWith("https:") ? "; Secure" : "");
export async function startIdentity(
	raw: string,
	input: Record<string, unknown>,
	res: ServerResponse,
) {
	const config = oidc();
	check(config, "The identity provider is unavailable.", 503);
	await limit("oidc:" + mac(raw), 10, 300);
	const link = input.link === true;
	check(
		!(link && input.invitation),
		"Choose an invitation or an account connection.",
	);
	const invite = input.invitation ? digest(text(input.invitation, 128)) : null;
	const state = oauth.generateRandomState(),
		browser = random(),
		proof = mac("signin:" + browser + ":" + state);
	const nonce = mac("nonce:" + proof),
		verifier = mac("verifier:" + proof);
	const as = await discovery(config.url).catch(() => {
		throw new Problem(503, "The identity provider is unavailable.");
	});
	const target = https(as.authorization_endpoint);
	for (const [name, value] of Object.entries({
		client_id: config.client.client_id,
		redirect_uri: callback(),
		response_type: "code",
		scope: "openid email",
		code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
		code_challenge_method: "S256",
		state,
		nonce,
		prompt: "select_account",
	}))
		target.searchParams.set(name, value);
	await transaction(async (c) => {
		if (link) {
			const user = await identify(c, raw);
			check(
				user.id,
				"The installation administrator uses a local password.",
				403,
			);
			const stored = (
				await c.query("select password_hash from uno.members where id=$1", [
					user.id,
				])
			).rows[0].password_hash;
			check(
				equal(
					stored,
					await password(input.currentPassword, stored.split(":")[0]),
				),
				"Check your current password.",
				401,
			);
		}
		if (invite)
			check(
				(
					await c.query(
						"select 1 from uno.invites where secret=$1 and expires_at>now()",
						[invite],
					)
				).rowCount,
				"Check the invitation or request a new link.",
				403,
			);
		await c.query(
			"insert into uno.signin_attempts(proof,binding,invite_secret,link_session) values($1,$2,$3,$4)",
			[proof, config.binding, invite, link ? digest(raw) : null],
		);
	});
	res.setHeader("Set-Cookie", sessionCookie(browser));
	return { redirect: target.href };
}
export async function completeIdentity(
	params: URLSearchParams,
	cookies: string,
) {
	const browser = /(?:^|;\s*)uno_oidc=([A-Za-z0-9_-]{43})(?:;|$)/.exec(
		cookies,
	)?.[1];
	const config = oidc();
	check(
		browser && config && params.getAll("state").length === 1,
		"Start a new sign-in.",
		403,
	);
	const state = text(params.get("state"), 256);
	const proof = mac("signin:" + browser + ":" + state);
	const flow = await transaction(
		async (c) =>
			(
				await c.query(
					"delete from uno.signin_attempts where proof=$1 and binding=$2 and expires_at>now() returning invite_secret,link_session",
					[proof, config.binding],
				)
			).rows[0],
	);
	check(flow, "Sign-in expired. Start again.", 403);
	const as = await discovery(config.url);
	const grant = oauth.validateAuthResponse(as, config.client, params, state);
	const tokens = await oauth.authorizationCodeGrantRequest(
		as,
		config.client,
		oauth.ClientSecretBasic(config.secret),
		grant,
		callback(),
		mac("verifier:" + proof),
		{ signal: AbortSignal.timeout(7000) },
	);
	const verified = await oauth.processAuthorizationCodeResponse(
		as,
		config.client,
		tokens,
		{ expectedNonce: mac("nonce:" + proof), requireIdToken: true },
	);
	await oauth.validateApplicationLevelSignature(as, tokens, {
		signal: AbortSignal.timeout(6000),
	});
	const claims = oauth.getValidatedIdTokenClaims(verified);
	check(
		claims?.email_verified === true &&
			typeof claims.sub === "string" &&
			claims.sub.length > 0 &&
			claims.sub.length <= 255 &&
			claims.iss === as.issuer,
	);
	const address = email(claims.email),
		token = random();
	await transaction(async (c) => {
		const invite = flow.invite_secret
			? await consumeInvitation(c, flow.invite_secret, address)
			: null;
		await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
			address,
		]);
		const bound = (
			await c.query(
				"select m.email,m.id from uno.member_identities i join uno.members m on m.id=i.member_id where i.issuer=$1 and i.subject=$2",
				[as.issuer, claims.sub],
			)
		).rows[0];
		if (bound) check(bound.email === address);
		let member = bound?.id;
		if (flow.link_session) {
			const existing = (
				await c.query(
					"select m.id from uno.sessions s join uno.members m on m.id=s.member_id where s.token=$1 and s.expires_at>now() and m.email=$2 for update of s",
					[flow.link_session, address],
				)
			).rows[0];
			check(existing && (!member || existing.id === member));
			member = existing.id;
		} else if (!bound) {
			check(invite);
			// New identities require an invitation. Never auto-link a local account by email.
			const created = await c.query(
				"insert into uno.members(email,password_hash) values($1,$2) on conflict do nothing returning id",
				[address, await password(random())],
			);
			check(created.rowCount);
			member = created.rows[0].id;
		}
		if (!bound)
			await c.query(
				"insert into uno.member_identities(issuer,subject,member_id) values($1,$2,$3)",
				[as.issuer, claims.sub, member],
			);
		if (invite) await grantAccess(c, member, invite);
		await newSession(c, token, member, invite?.space_id);
	});
	return { token, clear: sessionCookie("") };
}
import { consumeInvitation, grantAccess } from "./team.ts";

export async function claimMail(
	c: PoolClient,
	w: Workspace,
	raw: string,
	input: Record<string, unknown>,
) {
	const config = mail();
	check(config, "Email delivery is unavailable.", 503);
	const actor = await authorize(c, w, raw, "invite");
	const invitation = text(input.invitation, 128);
	check(input.approved === true, "Confirm sending this invitation first.", 403);
	const result = await c.query(
		`update uno.invites set delivery_attempted_at=now()
  where secret=$1 and space_id=$2 and expires_at>now() and delivery_attempted_at is null
   and ($3 or inviter is not distinct from $4) returning email`,
		[digest(invitation), w.workspaceId, actor.permissions.manage, actor.id],
	);
	check(
		result.rowCount,
		"This link is expired or already attempted. Check delivery before creating another link.",
		409,
	);
	return { config, to: email(result.rows[0].email), invitation };
}
export async function deliverMail({
	config,
	to,
	invitation,
}: Awaited<ReturnType<typeof claimMail>>) {
	const { from, ...server } = config;
	const mailer = nodemailer.createTransport({
		...server,
		secure: true,
		connectionTimeout: 8000,
		greetingTimeout: 8000,
		socketTimeout: 10000,
		disableFileAccess: true,
		disableUrlAccess: true,
	});
	try {
		const receipt = await mailer.sendMail({
			from: { address: from, name: "Uno" },
			to: [{ address: to, name: "" }],
			subject: "Workspace invitation",
			text:
				"You have been invited to an Uno workspace. Open this private link within 48 hours.\n\n" +
				site() +
				"/people#invite=" +
				encodeURIComponent(invitation) +
				"\n\nIf you did not expect this invitation, ignore this message.",
		});
		check(receipt.accepted.length === 1);
		return { accepted: true };
	} catch {
		throw new Problem(
			502,
			"Email delivery is unconfirmed. Check the mail service before issuing a new link.",
		);
	} finally {
		mailer.close();
	}
}
