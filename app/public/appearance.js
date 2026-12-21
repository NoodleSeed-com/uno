const defaults = {
	theme: "light",
	material: "solid",
	launcher: "pill",
	position: "right",
	invitations: false,
	welcomeProvider: "local",
	label: "Ask a question",
	logo: "",
};
const option = (value) => value[0].toUpperCase() + value.slice(1);
const esc = (value) =>
	String(value ?? "").replace(
		/[&<>"']/gu,
		(c) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				c
			],
	);
function mark(a) {
	return a.logo
		? '<img class="brand-emblem" alt="" src="' + esc(a.logo) + '">'
		: '<i class="brand-emblem"></i>';
}
function sample(d) {
	const a = d.appearance || defaults;
	const invitation = d.suggestions.find((q) => q.trim() && q.length <= 100);
	return (
		'<div class="brand-scene" data-side="' +
		esc(a.position) +
		'" data-theme="' +
		esc(a.theme) +
		'" data-material="' +
		esc(a.material) +
		'">' +
		'<div class="brand-bubble"><strong>' +
		esc(d.name) +
		"</strong><p>" +
		esc(d.greeting || "How can I help?") +
		"</p></div>" +
		(a.invitations
			? '<p class="brand-hint">' +
				esc(
					invitation
						? "Try asking “" + invitation + "”"
						: d.greeting || "How can I help?",
				) +
				"</p>"
			: "") +
		'<div class="brand-launch" data-launcher="' +
		esc(a.launcher) +
		'">' +
		mark(a) +
		(a.launcher === "compact" ? "" : "<span>" + esc(a.label) + "</span>") +
		"</div></div>"
	);
}
function approvalKey(d) {
	const a = d.appearance;
	return !a?.invitations || !a.welcomeProvider || a.welcomeProvider === "local"
		? ""
		: JSON.stringify([a.welcomeProvider, d.greeting, ...d.suggestions]);
}
function welcomeSettings(a, state) {
	const option = (v, title) => {
		const active = (a.welcomeProvider || "local") === v;
		const unavailable =
			v === "local"
				? ""
				: !state.account?.owner
					? "Owner only"
					: !state.knowledgeProviders?.[v]
						? "Not configured"
						: "";
		return (
			'<option value="' +
			v +
			'" ' +
			(active ? "selected " : "") +
			(unavailable ? "disabled" : "") +
			">" +
			title +
			(unavailable ? " · " + unavailable : "") +
			"</option>"
		);
	};
	return (
		'<div id="welcome-options"><label class="brand-choice">Welcome style<select data-appearance="welcomeProvider">' +
		option("local", "Rotate published questions") +
		option("openai", "Compose with OpenAI") +
		option("ollama", "Compose with Ollama") +
		"</select></label>" +
		'<small class="note" id="welcome-disclosure">Each launcher load can send the published greeting and starter questions of up to 120 characters to the selected model. No visitor details are shared. Provider charges may apply. If unavailable, Uno rotates published copy.</small>' +
		'<label id="welcome-approval" class="brand-toggle"><input id="approve-welcome" type="checkbox"><span>I approve sending this public copy to the selected model.</span></label></div>'
	);
}
export function approved(d) {
	const checkbox = document.getElementById("approve-welcome");
	return !!(
		checkbox?.checked &&
		approvalKey(d) &&
		checkbox.dataset.copy === approvalKey(d)
	);
}
export function editor(d, state) {
	const a = d.appearance || defaults;
	const menu = (key, title, values) =>
		'<label class="brand-choice">' +
		title +
		'<select data-appearance="' +
		key +
		'">' +
		values
			.map(
				(v) =>
					'<option value="' +
					v +
					'" ' +
					(a[key] === v ? "selected" : "") +
					">" +
					option(v) +
					"</option>",
			)
			.join("") +
		"</select></label>";
	return (
		'<section class="group"><h2>Website appearance</h2><p class="note">Save and test before publishing. The sample below uses this draft.</p>' +
		'<div class="brand-editor"><div class="brand-controls">' +
		menu("theme", "Theme", ["light", "dark", "auto"]) +
		menu("material", "Material", ["solid", "paper", "glass"]) +
		menu("launcher", "Launcher", ["pill", "compact"]) +
		menu("position", "Position", ["right", "left"]) +
		"</div>" +
		'<label class="brand-choice">Launcher text<input maxlength="48" required data-appearance="label" value="' +
		esc(a.label) +
		'"></label>' +
		'<div class="brand-upload"><span id="brand-current"></span><label class="brand-picker"><span id="brand-caption">Assistant logo</span><input type="file" accept="image/png" id="brand-logo" aria-label="Assistant logo"></label>' +
		'<button class="btn secondary" type="button" data-action="brand-remove" ' +
		(a.logo ? "" : "hidden") +
		">Remove logo</button></div>" +
		'<small class="note">Public logo · PNG up to 1 MiB, 2,048 pixels per side.</small>' +
		'<label class="brand-toggle"><input data-appearance="invitations" type="checkbox" ' +
		(a.invitations ? "checked" : "") +
		"><span>Show a welcome beside the launcher</span></label>" +
		'<small class="note">Show a published question or greeting without starting a chat. Use the latest embed snippet in Share.</small>' +
		welcomeSettings(a, state) +
		'<div id="brand-sample" aria-label="Draft appearance sample">' +
		sample(d) +
		"</div></div></section>"
	);
}
export function refresh(d, state) {
	const slot = document.querySelector("#brand-sample");
	if (!slot) return;
	const fingerprint = approvalKey(d);
	document.getElementById("welcome-options").hidden =
		!d.appearance?.invitations;
	document.getElementById("welcome-disclosure").hidden = !fingerprint;
	const approval = document.getElementById("approve-welcome");
	const needsApproval =
		fingerprint &&
		fingerprint !== approvalKey(state.draft) &&
		state.account?.owner;
	document.getElementById("welcome-approval").hidden = !needsApproval;
	if (!needsApproval || approval.dataset.copy !== fingerprint)
		approval.checked = false;
	approval.dataset.copy = needsApproval ? fingerprint : "";
	slot.innerHTML = sample(d);
	document.getElementById("brand-caption").textContent = d.appearance?.logo
		? "Replace logo"
		: "Upload logo";
	document.getElementById("brand-current").innerHTML = d.appearance?.logo
		? mark(d.appearance)
		: "";
	document.getElementById("brand-current").hidden = !d.appearance?.logo;
	const color = d.idleColor;
	if (/^#[a-f0-9]{6}$/i.test(color)) {
		const [r, g, b] = color
			.slice(1)
			.match(/../g)
			.map((v) => {
				const n = parseInt(v, 16) / 255;
				return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
			});
		slot.style.setProperty("--brand-color", color);
		slot.style.setProperty(
			"--brand-ink",
			(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) ** 2 >= 0.0525
				? "#000"
				: "#fff",
		);
	}
	document.querySelector('[data-action="brand-remove"]').hidden =
		!d.appearance?.logo;
}
export function edit(d, key, value) {
	d.appearance = { ...defaults, ...d.appearance, [key]: value };
}
export async function readLogo(file) {
	const invalid =
		"Choose a static PNG no larger than 1 MiB or 2,048 pixels per side.";
	if (!file || file.size > 1048576 || file.size < 33) throw Error(invalid);
	const bytes = new DataView(await file.arrayBuffer());
	if (
		bytes.getUint32(0) !== 0x89504e47 ||
		bytes.getUint32(4) !== 0x0d0a1a0a ||
		bytes.getUint32(12) !== 0x49484452 ||
		bytes.getUint32(16) > 2048 ||
		bytes.getUint32(20) > 2048
	)
		throw Error(invalid);
	for (let pos = 8; pos + 12 <= file.size; pos += 12 + bytes.getUint32(pos)) {
		if (bytes.getUint32(pos + 4) === 0x6163544c) throw Error(invalid);
	}
	const bitmap = await createImageBitmap(
		new Blob([bytes], { type: "image/png" }),
	);
	try {
		if (
			!bitmap.width ||
			!bitmap.height ||
			bitmap.width > 2048 ||
			bitmap.height > 2048
		)
			throw Error(invalid);
		const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const ctx = canvas.getContext("2d");
		ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		return canvas.toDataURL("image/png");
	} finally {
		bitmap.close();
	}
}
export function testMark(a) {
	return a?.logo
		? '<img alt="" class="test-emblem" src="' + esc(a.logo) + '">'
		: "";
}
