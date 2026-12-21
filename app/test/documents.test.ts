import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { Problem } from "../src/contracts.ts";
import {
	extractDocument,
	MAX_UPLOAD_BYTES,
	MAX_EXTRACTED_BYTES,
} from "../src/documents/extract.ts";

// Build a small, independent PDF with a real cross-reference table. Use compressed
// page streams to exercise decompression and output bounds separately from input size.
function pdf(pages: string[], protectedDocument = false) {
	const font = 3;
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Count " +
			pages.length +
			" /Kids [" +
			pages.map((_, i) => 4 + i * 2 + " 0 R").join(" ") +
			"] >>",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	for (const text of pages) {
		const lines = text.match(/.{1,60}/g) ?? [];
		const content = text
			? "BT /F1 9 Tf 40 750 Td 11 TL (" + lines.join(") Tj T* (") + ") Tj ET"
			: "";
		const compressed = deflateSync(Buffer.from(content)).toString("latin1");
		objects.push(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 620 820] /Resources << /Font << /F1 " +
				font +
				" 0 R >> >> /Contents " +
				(objects.length + 2) +
				" 0 R >>",
			"<< /Length " +
				compressed.length +
				" /Filter /FlateDecode >>\nstream\n" +
				compressed +
				"\nendstream",
		);
	}
	let extra = "";
	if (protectedDocument) {
		const marker = "00".repeat(32);
		objects.push(
			"<< /Filter /Standard /V 1 /R 2 /Length 40 /O <" +
				marker +
				"> /U <" +
				marker +
				"> /P -4 >>",
		);
		extra =
			" /Encrypt " +
			objects.length +
			" 0 R /ID [<" +
			marker +
			"><" +
			marker +
			">]";
	}
	let body = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
	const offsets: string[] = [];
	for (const [i, object] of objects.entries()) {
		offsets.push(String(body.length).padStart(10, "0") + " 00000 n \n");
		body += i + 1 + " 0 obj\n" + object + "\nendobj\n";
	}
	const pos = body.length;
	body +=
		"xref\n0 " +
		(objects.length + 1) +
		"\n0000000000 65535 f \n" +
		offsets.join("");
	body +=
		"trailer\n<< /Root 1 0 R /Size " +
		(objects.length + 1) +
		extra +
		" >>\nstartxref\n" +
		pos +
		"\n%%EOF\n";
	return Buffer.from(body, "latin1");
}

async function rejects(
	name: string,
	bytes: Buffer,
	status: number,
	pattern?: RegExp,
) {
	await assert.rejects(extractDocument(name, bytes), (error: unknown) => {
		assert(error instanceof Problem);
		assert.equal(error.status, status);
		if (pattern) assert.match(error.message, pattern);
		return true;
	});
}
test("document review preserves UTF-8 and Markdown, including whitespace and mixed scripts", async () => {
	const original = "# Studio policy\n\n\tHello, مرحبا!  \n";
	for (const [title, kind] of [
		["Guide.TXT", "txt"],
		["دليل.md", "markdown"],
		["GUIDE.Markdown", "markdown"],
	]) {
		assert.deepEqual(
			await extractDocument(title, Buffer.from("\ufeff" + original)),
			{ title, kind, text: original },
		);
	}
	const exact = Buffer.from("é".repeat(MAX_EXTRACTED_BYTES / 2));
	assert.equal(
		Buffer.byteLength((await extractDocument("a.txt", exact)).text),
		MAX_EXTRACTED_BYTES,
	);
	await rejects("a.txt", Buffer.concat([exact, Buffer.from("x")]), 413);
});
test("rejects paths, unsupported files, null bytes, malformed UTF-8 and oversized inputs", async () => {
	for (const file of [
		"../secret.txt",
		"a\\path.pdf",
		"x\0.md",
		"x\u202e.txt",
		"a".repeat(198) + ".md",
		"empty.",
		"test.docx",
		"md",
		".md",
		"name.exe",
		"scan.png",
	]) {
		await rejects(file, Buffer.from("not a path"), 400);
	}
	for (const bytes of [
		Buffer.alloc(0),
		Buffer.from(" \n\t"),
		Buffer.from([0xff]),
		Buffer.from("bad\0data"),
		Buffer.from([0x01, 0x61]),
	]) {
		await rejects("policy.txt", bytes, 400);
	}
	await rejects("large.pdf", Buffer.alloc(MAX_UPLOAD_BYTES + 1), 413);
	await rejects("wrong.txt", pdf(["Document text"]), 400);
	await rejects("wrong.pdf", Buffer.from("no header"), 400);
});
test("extracts text in page order from compressed PDF page streams", async () => {
	const bytes = pdf([
		"The wheel course starts on Thursday.",
		"Class fee: USD 34.",
	]);
	const result = await extractDocument("Workshop.PDF", bytes);
	assert.equal(result.kind, "pdf");
	assert.equal(result.title, "Workshop.PDF");
	assert.equal(
		result.text,
		"The wheel course starts on Thursday.\n\nClass fee: USD 34.",
	);
	assert.equal(bytes.toString("ascii", 0, 5), "%PDF-");
});
test("corrupt, password-protected and textless PDFs return safe feedback", async () => {
	await rejects(
		"No.pdf",
		Buffer.from("%PDF-1.7\nprivate test content\n"),
		400,
		/could not be read/,
	);
	await rejects("Blank.pdf", pdf([""]), 400, /OCR/);
	await rejects("Locked.pdf", pdf(["Hidden"], true), 400, /password/);
});
test("rejects excessive page counts and expanded text without truncating", async () => {
	await rejects("Pages.pdf", pdf(Array(101).fill("Page")), 413, /100 pages/);
	const compressed = pdf(Array(90).fill("Studio ".repeat(450)));
	assert(compressed.length < MAX_UPLOAD_BYTES);
	await rejects("Long.pdf", compressed, 413, /256 KiB/);
});
test("parallel PDF admission is bounded and slots are returned even on failure", async () => {
	const bytes = pdf(["Friday"]);
	const first = extractDocument("A.pdf", bytes);
	const second = rejects("B.pdf", Buffer.from("%PDF-damaged"), 400);
	await rejects("Busy.pdf", bytes, 429);
	await Promise.all([first, second]);
	assert.equal((await extractDocument("Ready.pdf", bytes)).text, "Friday");
});
