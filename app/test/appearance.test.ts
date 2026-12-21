import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { appearance, invitation } from "../src/appearance.ts";
import { Problem, blank } from "../src/contracts.ts";
import { approveWelcome } from "../src/welcomes.ts";
import { suggestSetup } from "../src/setup-assist.ts";

const a = {
	theme: "auto",
	material: "glass",
	label: "Ask Willow",
	launcher: "compact",
	position: "left",
	invitations: true,
	logo: "",
};
function part(name: string, content: Buffer) {
	const data = Buffer.concat([
		Buffer.alloc(4),
		Buffer.from(name),
		content,
		Buffer.alloc(4),
	]);
	data.writeUInt32BE(content.length);
	data.writeUInt32BE(crc32(data.subarray(4, -4)), data.length - 4);
	return data;
}
function png(width = 1, filter = 0) {
	const header = Buffer.from("00000001000000010806000000", "hex");
	header.writeUInt32BE(width);
	const raster = deflateSync(Buffer.from([filter, 192, 32, 64, 255]));
	return Buffer.concat([
		Buffer.from("89504e470d0a1a0a", "hex"),
		part("IHDR", header),
		part("tEXt", Buffer.from("Internal fixture metadata")),
		part("IDAT", raster),
		part("IEND", Buffer.alloc(0)),
	]);
}
const data = (b: Buffer) => "data:image/png;base64," + b.toString("base64");
test("static logo storage normalizes the raster and strips metadata", () => {
	const saved = appearance({ ...a, logo: data(png()) });
	assert.doesNotMatch(
		Buffer.from(saved.logo.split(",")[1]!, "base64").toString(),
		/Internal fixture/,
	);
	assert.deepEqual(appearance(saved), saved);
	const corrupt = png();
	corrupt[31] = corrupt[31]! ^ 1;
	for (const logo of [
		data(png(3000)),
		data(png(1, 5)),
		data(corrupt),
		data(Buffer.concat([png(), Buffer.from("unexpected")])),
		data(png().subarray(0, 39)),
		"https://outside.example/logo.png",
		"data:image/svg+xml;base64,PHN2Zz4=",
	]) {
		assert.throws(() => appearance({ ...a, logo }), Problem);
	}
	assert.throws(() => appearance({ ...a, theme: "unknown" }), Problem);
	assert.throws(() => appearance({ ...a, invitations: "false" }), Problem);
});
test("contextual launcher copy is selected from public content without a provider", (t) => {
	const network = t.mock.method(globalThis, "fetch", async () => {
		throw Error("Unexpected request");
	});
	const draft = {
		...blank("http://localhost:4180"),
		businessProfile: "private brief",
		instructions: "private guidance",
		greeting: "Welcome to the studio",
		suggestions: ["When do you open?", "Where can I visit?"],
	};
	assert.match(invitation(draft, "00000001").welcome, /Where can I visit/);
	assert.match(invitation(draft, "00000002").welcome, /When do you open/);
	assert.equal(
		invitation({ ...draft, suggestions: [] }, "00000003").welcome,
		draft.greeting,
	);
	assert.doesNotMatch(JSON.stringify(invitation(draft, "00000001")), /private/);
	assert.equal(network.mock.callCount(), 0);
});
test("local assistance requires reviewed evidence and only suggests connections named in the brief", async (t) => {
	const network = t.mock.method(globalThis, "fetch", async () => {
		throw Error("Unexpected request");
	});
	const d = {
		business: "Willow",
		text: "This shop sells pottery.",
		title: "Our studio",
		imported: "https://studio.example/",
	};
	await assert.rejects(suggestSetup(d, "local"), Problem);
	const local = await suggestSetup({ ...d, approved: true }, "local");
	assert.equal(local.source, "Our studio");
	assert.deepEqual(local.connections, []);
	assert(local.evidence && d.text.includes(local.evidence));
	const named = await suggestSetup(
		{
			business: "Willow",
			goal: "Find a Shopify product or reach us on WhatsApp.",
		},
		"local",
	);
	assert.deepEqual(named.connections, ["Shopify", "WhatsApp"]);
	assert.equal(network.mock.callCount(), 0);
});
test("an owner must reapprove changed public copy or a new welcome provider", async (t) => {
	const network = t.mock.method(globalThis, "fetch", async () => {
		throw Error("No request expected");
	});
	const prior = {
		...blank("http://localhost:4180"),
		greeting: "Hello there",
		suggestions: ["Where can I go?"],
		appearance: appearance({
			...a,
			welcomeProvider: "openai",
			welcomeScope: "a".repeat(64),
		}),
	};
	for (const next of [
		{ ...structuredClone(prior), greeting: "New material" },
		{ ...structuredClone(prior), suggestions: ["Another question?"] },
		{
			...structuredClone(prior),
			appearance: appearance({
				...a,
				welcomeProvider: "ollama",
				welcomeScope: "a".repeat(64),
			}),
		},
	]) {
		await assert.rejects(
			approveWelcome(structuredClone(next), prior, false, true),
			Problem,
		);
		await assert.rejects(
			approveWelcome(structuredClone(next), prior, false, false),
			Problem,
		);
		await assert.rejects(
			approveWelcome(structuredClone(next), prior, true, false),
			Problem,
		);
	}
	const edited = structuredClone(prior);
	edited.appearance.welcomeScope = "f".repeat(64);
	edited.appearance.theme = "light";
	await approveWelcome(edited, prior, false, false);
	assert.equal(edited.appearance.welcomeScope, prior.appearance.welcomeScope);
	const disabled = structuredClone(prior);
	disabled.appearance.welcomeProvider = "local";
	await approveWelcome(disabled, prior, false, false);
	assert.equal(disabled.appearance.welcomeScope, "");
	assert.equal(appearance(a).welcomeProvider, "local");
	assert.equal(network.mock.callCount(), 0);
});
