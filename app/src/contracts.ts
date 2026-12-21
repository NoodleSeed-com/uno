import {
	createHash,
	timingSafeEqual,
	randomBytes,
	scrypt,
	createHmac,
} from "node:crypto";
import { appearance } from "./appearance.ts";
import { parsePowers, hasPowers } from "./powers.ts";
import { canonicalJson } from "./canonical.ts";
import { parseWebsiteOrigin } from "./origin.ts";

export class Problem extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}
export function check(
	ok: unknown,
	message = "Invalid request",
	status = 400,
): asserts ok {
	if (!ok) throw new Problem(status, message);
}
export function object(v: unknown): Record<string, unknown> {
	check(v && typeof v === "object" && !Array.isArray(v));
	return v as Record<string, unknown>;
}
export function text(v: unknown, max: number, min = 1) {
	check(
		typeof v === "string" &&
			v.trim().length >= min &&
			v.length <= max &&
			!v.includes("\0"),
		"Check the required fields and their lengths.",
	);
	return v.trim();
}
export function id(v: unknown) {
	check(
		typeof v === "string" &&
			/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v),
		"Invalid identifier",
	);
	return v.toLowerCase();
}
export function array(v: unknown, max: number): unknown[] {
	check(Array.isArray(v) && v.length <= max, "Too many entries");
	return v;
}
export function origin(value: unknown) {
	try {
		return parseWebsiteOrigin(value);
	} catch {
		throw new Problem(
			400,
			"Use an exact HTTPS site origin, or HTTP on localhost.",
		);
	}
}
export type Provider = "local" | "rank" | "compose" | "openai" | "ollama";
const maxSource = 256 * 1024;
export function questions(v: unknown) {
	return v === undefined ? [] : array(v, 3).map((x) => text(x, 2000));
}
function documentSource(x: unknown) {
	const f = object(x);
	const kind = f.kind ?? (f.url ? "website" : "note");
	check(
		typeof kind === "string" &&
			["note", "website", "txt", "markdown", "pdf"].includes(kind),
		"Invalid source type.",
	);
	const value = text(f.text, maxSource, 0);
	check(
		value.isWellFormed() && Buffer.byteLength(value) <= maxSource,
		"Each source must be at most 256 KiB.",
		413,
	);
	let url: string | undefined, importedAt: string | undefined;
	if (kind === "website") {
		const input = text(f.url, 4096);
		check(URL.canParse(input), "Check the source URL.");
		const u = new URL(input);
		check(
			u.protocol === "https:" &&
				!u.username &&
				!u.password &&
				!u.hash &&
				!u.search &&
				!u.port,
			"Use a public HTTPS page without a query string.",
		);
		origin(u.origin);
		url = u.href;
	}
	if (f.importedAt !== undefined) {
		const date = text(f.importedAt, 48);
		check(Number.isFinite(Date.parse(date)), "Invalid import date.");
		importedAt = new Date(date).toISOString();
	}
	return {
		title: text(f.title, 300, 0),
		text: value,
		kind,
		...(url ? { url } : {}),
		...(importedAt ? { importedAt } : {}),
	};
}
export function parseDraft(value: unknown) {
	const d = object(value);
	const provider = d.knowledgeProvider ?? "local";
	check(
		typeof provider === "string" &&
			["local", "openai", "ollama", "rank", "compose"].includes(provider),
		"Choose a supported answer provider.",
	);
	const documents = array(d.sources, 100).map(documentSource);
	check(
		documents.reduce(
			(total, entry) => total + Buffer.byteLength(entry.text),
			0,
		) <=
			25 * 1024 * 1024,
		"Knowledge exceeds 25 MiB.",
		413,
	);
	check(typeof d.shopify === "boolean" && typeof d.whatsapp === "boolean");
	check(
		d.whatsappNumber === undefined ||
			(typeof d.whatsappNumber === "string" &&
				/^[a-z][a-z0-9_-]{0,29}$/.test(d.whatsappNumber)),
		"Choose a configured number.",
	);
	check(
		d.whatsappMedia === undefined ||
			d.whatsappMedia === "ignore" ||
			d.whatsappMedia === "handoff",
		"Choose a supported attachment policy.",
	);
	check(
		d.contact === undefined || typeof d.contact === "boolean",
		"Invalid contact setting.",
	);
	const idleColor = d.idleColor ?? "#ed285d";
	check(
		typeof idleColor === "string" && /^#[a-f0-9]{6}$/i.test(idleColor),
		"Choose a six-digit hex color.",
	);
	check(
		d.retainConversations === undefined ||
			typeof d.retainConversations === "boolean",
		"Invalid history setting.",
	);
	return {
		greeting: text(d.greeting ?? "", 300, 0),
		...(d.appearance !== undefined
			? { appearance: appearance(d.appearance) }
			: {}),
		...(d.businessProfile
			? { businessProfile: text(d.businessProfile, 600) }
			: {}),
		goal: text(d.goal ?? "", 1000, 0),
		idleColor,
		suggestions: array(d.suggestions ?? [], 5).map((x) => text(x, 120)),
		retainConversations: d.retainConversations === true,
		name: text(d.name, 80),
		instructions: text(d.instructions, 4000, 0),
		notice: text(d.notice, 1000),
		origins: [...new Set(array(d.origins, 16).map(origin))],
		contact: d.contact === true,
		...(d.powers === undefined
			? {}
			: { powers: parsePowers(d.powers, d.contact === true) }),
		shopify: d.shopify,
		whatsapp: d.whatsapp,
		...(d.whatsappNumber !== undefined
			? { whatsappNumber: text(d.whatsappNumber, 30) }
			: {}),
		...(d.whatsappMedia !== undefined
			? { whatsappMedia: text(d.whatsappMedia, 8) }
			: {}),
		faqs: array(d.faqs, 60).map((x) => {
			const f = object(x);
			return {
				question: text(f.question, 256, 0),
				answer: text(f.answer, 4000, 0),
			};
		}),
		knowledgeProvider: provider as Provider,
		sources: documents,
	};
}
export type Snapshot = ReturnType<typeof parseDraft>;
export type Release = {
	shopWorkspace?: string;
	id: string;
	number: number;
	at: string;
	snapshot: Snapshot;
	revision: number;
	digest: string;
	binding: string;
	index?: { store: string; files: string[]; scope: string };
};
export function blank(site: string): Snapshot {
	return {
		goal: "",
		greeting: "",
		idleColor: "#ed285d",
		suggestions: [],
		retainConversations: false,
		knowledgeProvider: "local",
		name: "My assistant",
		instructions: "",
		faqs: [],
		sources: [],
		origins: [site],
		notice:
			"Your messages are processed to answer your questions. You can withdraw consent at any time.",
		contact: false,
		shopify: false,
		whatsapp: false,
	};
}
export function validate(s: Snapshot) {
	check(s.origins.length > 0, "Add at least one website origin.");
	check(
		s.faqs.length || s.sources.length || s.shopify || s.contact || hasPowers(s),
		"Add knowledge, a contact form or a connected storefront first.",
	);
	check(
		s.faqs.every((f) => f.question && f.answer) &&
			s.sources.every((f) => f.title && f.text),
		"Complete each question and source before testing.",
	);
	check(
		Buffer.byteLength(JSON.stringify(s)) <= 55 * 1024 * 1024,
		"The published content must be smaller than 55 MiB encoded.",
	);
}
export const digest = (s: string) =>
	createHash("sha256").update(s).digest("hex");
export const hash = (v: unknown) => digest(canonicalJson(v));
export const random = () => randomBytes(32).toString("base64url");
export function equal(a: unknown, b: unknown) {
	return (
		typeof a === "string" &&
		typeof b === "string" &&
		timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)))
	);
}
export function secret(name: string) {
	const s = process.env[name];
	if (!s || s.length < 32)
		throw Error("Set a strong " + name + " before starting.");
	return s;
}
export const mac = (s: string) =>
	createHmac("sha256", secret("UNO_SESSION_KEY")).update(s).digest("hex");
export async function password(raw: unknown, salt = random()) {
	check(
		typeof raw === "string" && raw.length >= 12 && raw.length <= 256,
		"Use a password of 12 to 256 characters.",
	);
	const key = await new Promise<Buffer>((resolve, reject) =>
		scrypt(
			raw,
			salt,
			64,
			{ N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
			(e, k) => (e ? reject(e) : resolve(k)),
		),
	);
	return salt + ":" + key.toString("hex");
}
