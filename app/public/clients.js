// Only a publisher can create a key. Never put the key in a URL or persistent browser storage.
export function clients({
	api,
	esc,
	button,
	showDialog,
	review,
	date,
	current,
}) {
	const names = {
		search_knowledge: "Search published knowledge",
		list_offerings: "List published offerings",
	};
	const address = (s) => location.origin + "/mcp/" + s.embedId;
	function panel() {
		const s = current();
		if (!s?.account?.permissions?.publish) return "";
		return `<section class="group"><h2>Connect an AI client</h2><p class="note">Let an MCP client read selected tools from this Live version. Publishing again or rolling back ends its access.</p>${s.live ? button("clients-open", "Manage client access", "CommandLine") : '<p class="note">Publish a version to connect a client.</p>'}</section>`;
	}
	let activation = "",
		assistant = "",
		list = null;
	function dialog(data) {
		if (
			assistant !== current().assistantId ||
			activation !== current().activation
		)
			throw Error("Refresh Share and review the current version.");
		list = data.keys;
		showDialog(
			"AI client access",
			`<label for="rpc-address">MCP address</label><input id="rpc-address" readonly value="${esc(address(current()))}">
 ${data.token ? `<div class="notice"><label for="rpc-once">Copy this key now</label><p>Save it privately. You will only see it once. Use it as a bearer token.</p><input type="password" autocomplete="off" id="rpc-once" readonly value="${esc(data.token)}">${button("clients-copy", "Copy key", "DocumentDuplicate")}</div>` : ""}
 ${
		data.available.length
			? `<fieldset class="report-bare"><legend>New client</legend><label for="client-name">Client name</label><input id="client-name" maxlength="64" placeholder="Research assistant">
 <label for="key-expiry">Expires after</label><select id="key-expiry">${[1, 7, 30, 90].map((d) => `<option value="${d}" ${d === 7 ? "selected" : ""}>${d} ${d === 1 ? "day" : "days"}</option>`).join("")}</select>${data.available.map((k) => `<label class="report-check"><input type="checkbox" name="key-tools" value="${esc(k)}">${esc(names[k])}</label>`).join("")}
 <p class="note">Anyone with this key can read the selection until it expires or you revoke it. No write access.</p>${button("clients-issue", "Create read-only key", null, "primary")}</fieldset>`
			: '<p class="note">Publish knowledge or offerings to enable tools.</p>'
 }
 <p id="form-error" role="alert"></p><h3>Active clients · ${data.keys.length}</h3>${data.keys.map((k) => `<section class="report-item"><strong>${esc(k.label)}</strong><p>${esc(k.tools.map((t) => names[t]).join(" · "))}</p><p class="note">Expires ${date(k.expires)} · ${k.used ? "Used " + date(k.used) : "No tool calls"}</p>${button("clients-confirm", "Revoke", null, "danger", `data-key="${esc(k.id)}"`)}</section>`).join("")}`,
		);
		if (data.token) review.querySelector("#rpc-once").focus();
	}
	async function act(action, btn) {
		if (action === "clients-open") {
			activation = current().activation;
			assistant = current().assistantId;
			return dialog(await api("mcp/list", { activation }));
		}
		if (
			assistant !== current().assistantId ||
			activation !== current().activation
		)
			throw Error("Refresh Share and review the current version.");
		const get = (q) => review.querySelector(q);
		if (action === "clients-copy") {
			const box = get("#rpc-once");
			try {
				await navigator.clipboard.writeText(box.value);
				btn.textContent = "Copied";
			} catch {
				box.type = "text";
				box.select();
				btn.textContent = "Select and copy the key";
			}
			return;
		}
		if (action === "clients-confirm") {
			const key = list.find((k) => k.id === btn.dataset.key);
			if (key)
				showDialog(
					"Revoke access?",
					`<p>${esc(key.label)} will no longer be able to call this version.</p><p id="form-error" role="alert"></p><footer>${button("clients-open", "Back")}${button("clients-revoke", "Revoke key", null, "danger", `data-key="${esc(key.id)}"`)}</footer>`,
				);
			return;
		}
		if (action === "clients-revoke")
			return dialog(
				await api("mcp/revoke", {
					activation,
					confirm: true,
					id: btn.dataset.key,
				}),
			);
		if (action === "clients-issue") {
			const tools = [
				...review.querySelectorAll('[name="key-tools"]:checked'),
			].map((i) => i.value);
			const label = get("#client-name").value.trim();
			if (!label || !tools.length) {
				get("#form-error").textContent =
					"Name the client and select at least one tool.";
				return;
			}
			return dialog(
				await api("mcp/issue", {
					activation,
					confirm: true,
					tools,
					label,
					days: Number(get("#key-expiry").value),
				}),
			);
		}
	}
	review.addEventListener("close", () => {
		const key = review.querySelector("#rpc-once");
		if (key) key.value = "";
	});
	return { panel, act };
}
