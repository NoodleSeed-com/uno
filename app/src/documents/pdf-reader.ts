import { parentPort, workerData } from "node:worker_threads";

// Text extraction requires only the caller's bytes. Never resolve linked resources,
// system fonts, XFA forms or remote data from the contents of the document.
const noResource = async (): Promise<never> => {
	throw new Error("External data disabled");
};
globalThis.fetch = noResource;
class EmbeddedOnly {
	fetch = noResource;
}

const { input, limit }: { input: Uint8Array; limit: number } = workerData;
async function parse() {
	const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const task = getDocument({
		data: input,
		verbosity: 0,
		stopAtErrors: true,
		disableAutoFetch: true,
		disableRange: true,
		disableStream: true,
		disableFontFace: true,
		useSystemFonts: false,
		useWasm: false,
		enableXfa: false,
		useWorkerFetch: false,
		BinaryDataFactory: EmbeddedOnly,
	});
	task.onPassword = () => {
		parentPort?.postMessage({ error: "locked" });
		void task.destroy();
	};
	const pdf = await task.promise;
	if (pdf.numPages > 100) return { error: "pages" };
	const { info } = await pdf.getMetadata();
	if (
		info &&
		typeof info === "object" &&
		"EncryptFilterName" in info &&
		info.EncryptFilterName != null
	)
		return { error: "locked" };

	const output: string[] = [];
	let size = 0;
	let separator = "";
	for (let index = 1; index <= pdf.numPages; index++) {
		const page = await pdf.getPage(index);
		const reader = page.streamTextContent().getReader();
		for (;;) {
			const batch = await reader.read();
			if (batch.done) break;
			for (const item of batch.value.items) {
				if (typeof item.str !== "string") continue;
				if (item.str.length) {
					size += Buffer.byteLength(item.str) + separator.length;
					if (size > limit) return { error: "size" };
					output.push(separator, item.str);
					separator = /\s$/u.test(item.str) ? "" : " ";
				}
				if (item.hasEOL && output.length) separator = "\n";
			}
		}
		page.cleanup();
		if (output.length) separator = "\n\n";
	}
	await task.destroy();
	return output.join("");
}

// Return text or a small error category, never parser exceptions or file metadata.
try {
	parentPort?.postMessage(await parse());
} catch {
	parentPort?.postMessage({ error: "invalid" });
}
