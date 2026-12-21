import { Worker } from "node:worker_threads";
import { Problem } from "../contracts.ts";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_EXTRACTED_BYTES = 256 * 1024;
const kinds = new Map([
	["txt", "txt"],
	["md", "markdown"],
	["markdown", "markdown"],
	["pdf", "pdf"],
]);
const signature = Buffer.from("%PDF-");
const invalidPdf = () =>
	new Problem(400, "This PDF could not be read. Try exporting a new copy.");
const tooLarge = () =>
	new Problem(
		413,
		"The extracted text exceeds 256 KiB. Split the document into smaller files.",
	);
let active = 0;

function fileType(title: string) {
	if (
		typeof title !== "string" ||
		!title.isWellFormed() ||
		title.length > 400 ||
		Array.from(title).length > 200 ||
		/[\\/:]|\p{Cc}|[\u202a-\u202e\u2066-\u2069]/u.test(title)
	) {
		throw new Problem(
			400,
			"Use a filename of up to 200 characters without a path.",
		);
	}
	const dot = title.lastIndexOf(".");
	const kind = kinds.get(title.slice(dot + 1).toLowerCase());
	if (!kind || dot < 1 || !title.slice(0, dot).trim()) {
		throw new Problem(
			400,
			"Upload a PDF, plain text (.txt) or Markdown (.md or .markdown) file.",
		);
	}
	return kind;
}

function validate(text: string) {
	if (Buffer.byteLength(text) > MAX_EXTRACTED_BYTES) throw tooLarge();
	if (!text.isWellFormed() || /[^\P{Cc}\r\n\t]/u.test(text)) {
		throw new Problem(
			400,
			"The document contains unsupported characters. Export it as UTF-8 text.",
		);
	}
	if (!text.trim())
		throw new Problem(
			400,
			"No readable text found. For a scanned PDF, run OCR first.",
		);
	return text;
}

async function readPdf(bytes: Buffer) {
	if (active >= 2)
		throw new Problem(
			429,
			"Two PDFs are already being processed. Try again shortly.",
		);
	active++;
	let worker: Worker | undefined;
	let deadline: NodeJS.Timeout | undefined;
	try {
		// Transfer just the upload, never the rest of a pooled Node buffer or the app environment.
		const input = Uint8Array.from(bytes);
		const parser = new Worker(new URL("./pdf-reader.ts", import.meta.url), {
			workerData: { input, limit: MAX_EXTRACTED_BYTES },
			transferList: [input.buffer],
			env: {},
			execArgv: [],
			stdout: true,
			stderr: true,
			resourceLimits: {
				maxOldGenerationSizeMb: 128,
				maxYoungGenerationSizeMb: 16,
				stackSizeMb: 4,
			},
		});
		worker = parser;
		// Parser diagnostics can contain visitor-supplied data.
		parser.stdout.resume();
		parser.stderr.resume();
		return await new Promise<string>((resolve, reject) => {
			deadline = setTimeout(
				() =>
					reject(
						new Problem(408, "PDF processing timed out. Try a smaller file."),
					),
				8000,
			);
			parser.once("error", () => reject(invalidPdf()));
			parser.once("exit", () => reject(invalidPdf()));
			parser.once("message", (value: unknown) => {
				if (typeof value === "string") return resolve(value);
				if (value && typeof value === "object" && "error" in value) {
					if (value.error === "locked")
						return reject(
							new Problem(
								400,
								"Remove PDF password protection before uploading.",
							),
						);
					if (value.error === "pages")
						return reject(new Problem(413, "Upload a PDF of up to 100 pages."));
					if (value.error === "size") return reject(tooLarge());
				}
				reject(invalidPdf());
			});
		});
	} catch (error) {
		if (error instanceof Problem) throw error;
		throw invalidPdf();
	} finally {
		clearTimeout(deadline);
		try {
			await worker?.terminate();
		} finally {
			active--;
		}
	}
}

/** Decode an upload for review. The caller controls storage and publication. */
export async function extractDocument(
	fileName: string,
	bytes: Buffer,
): Promise<{ title: string; text: string; kind: string }> {
	const kind = fileType(fileName);
	if (!Buffer.isBuffer(bytes) || bytes.length === 0)
		throw new Problem(400, "Choose a non-empty file.");
	if (bytes.length > MAX_UPLOAD_BYTES)
		throw new Problem(413, "Upload a file no larger than 2 MiB.");
	const pdf = bytes.subarray(0, signature.length).equals(signature);
	if ((kind === "pdf") !== pdf)
		throw new Problem(400, "The file contents don’t match the extension.");
	let text: string;
	if (pdf) text = await readPdf(bytes);
	else {
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			throw new Problem(400, "Save the document in UTF-8 before uploading.");
		}
	}
	return { title: fileName, kind, text: validate(text) };
}
