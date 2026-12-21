import { crc32, inflateSync, deflateSync } from "node:zlib";
import { check, object, text, type Snapshot } from "./contracts.ts";
const prefix = "data:image/png;base64,";
const invalid =
	"Choose a static PNG logo up to 1 MiB. Resize it and try again.";
function chunk(name: string, data: Buffer) {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length);
	out.write(name, 4, "ascii");
	data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, -4)), 8 + data.length);
	return out;
}
// The browser decodes and reduces artwork on a canvas. Retain only the bounded
// pixel stream. Never redistribute ancillary metadata, filenames or URLs.
function logo(input: unknown) {
	if (!input) return "";
	const encoded = text(input, 1401200);
	check(encoded.startsWith(prefix), invalid);
	const bytes = Buffer.from(encoded.slice(prefix.length), "base64");
	check(
		bytes.length <= 1048576 &&
			bytes.toString("base64") === encoded.slice(prefix.length) &&
			bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a",
		invalid,
	);
	let header: Buffer | undefined,
		ended = false;
	const parts: Buffer[] = [];
	for (let pos = 8; pos < bytes.length; ) {
		check(!ended && pos + 12 <= bytes.length, invalid);
		const size = bytes.readUInt32BE(pos),
			end = pos + size + 12;
		check(
			end <= bytes.length &&
				crc32(bytes.subarray(pos + 4, end - 4)) === bytes.readUInt32BE(end - 4),
			invalid,
		);
		const name = bytes.subarray(pos + 4, pos + 8).toString("latin1"),
			data = bytes.subarray(pos + 8, end - 4);
		if (name === "IHDR") {
			check(!header && size === 13, invalid);
			header = data;
		} else {
			check(header, invalid);
			if (name === "IDAT") parts.push(data);
			else if (name === "IEND") {
				check(!size, invalid);
				ended = true;
			} else
				check(
					/^[a-z][a-zA-Z]{3}$/.test(name) &&
						!["acTL", "fcTL", "fdAT"].includes(name),
					invalid,
				);
		}
		pos = end;
	}
	check(header && ended && parts.length, invalid);
	const w = header.readUInt32BE(0),
		h = header.readUInt32BE(4);
	check(
		w > 0 &&
			h > 0 &&
			w <= 160 &&
			h <= 160 &&
			header[8] === 8 &&
			[2, 6].includes(header[9]!) &&
			header.readUIntBE(10, 3) === 0,
		invalid,
	);
	const stride = 1 + w * (header[9] === 2 ? 3 : 4);
	let raster: Buffer;
	try {
		raster = inflateSync(Buffer.concat(parts), { maxOutputLength: h * stride });
	} catch {
		check(false, invalid);
	}
	check(raster.length === stride * h, invalid);
	for (let pos = 0; pos < raster.length; pos += stride)
		check(raster[pos]! <= 4, invalid);
	return (
		prefix +
		Buffer.concat([
			bytes.subarray(0, 8),
			chunk("IHDR", header),
			chunk("IDAT", deflateSync(raster)),
			chunk("IEND", Buffer.alloc(0)),
		]).toString("base64")
	);
}
function choice(v: unknown, values: string[]) {
	check(
		typeof v === "string" && values.includes(v),
		"Check the appearance settings.",
	);
	return v;
}
export function appearance(v: unknown) {
	const a = object(v);
	check(
		typeof a.invitations === "boolean",
		"Choose whether to show a welcome.",
	);
	return {
		theme: choice(a.theme, ["light", "dark", "auto"]),
		material: choice(a.material, ["solid", "paper", "glass"]),
		position: choice(a.position, ["left", "right"]),
		launcher: choice(a.launcher, ["pill", "compact"]),
		logo: logo(a.logo),
		invitations: a.invitations,
		welcomeProvider: a.invitations
			? choice(a.welcomeProvider ?? "local", ["local", "openai", "ollama"])
			: "local",
		welcomeScope:
			typeof a.welcomeScope === "string" &&
			/^[a-f0-9]{64}$/.test(a.welcomeScope)
				? a.welcomeScope
				: "",
		label: text(a.label, 48),
	};
}
// Only suggest a public, author-approved starter. Never derive an invitation
// from private instructions, visitor input, drafts or profile notes.
export function invitation(s: Snapshot, renderId: string) {
	const candidates = s.suggestions.filter((q) => q.length <= 100);
	const selected = candidates.length
		? candidates[Number.parseInt(renderId.slice(0, 8), 16) % candidates.length]
		: undefined;
	const greeting = s.greeting.trim().length <= 130 ? s.greeting.trim() : "";
	const welcome = selected
		? "Try asking “" + selected + "”"
		: greeting ||
			(s.contact
				? "Have a question for the team?"
				: "What would you like to know about " + s.name + "?");
	return {
		welcome,
		followUp: s.contact
			? "I can also help you reach the team."
			: "I’m here if you have another question.",
	};
}
