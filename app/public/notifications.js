const items = {
	request: [
		"New form request",
		"A visitor submitted a request. Review the details in Results.",
		"results",
	],
	handoff: [
		"Website handoff",
		"A visitor asked to speak with your team.",
		"conversations",
	],
	phone: [
		"WhatsApp handoff",
		"Someone has asked for a person on WhatsApp.",
		"conversations",
	],
	release: [
		"New version live",
		"Review the assistant’s published version.",
		"versions",
	],
	disabled: [
		"Assistant offline",
		"A team member disabled this assistant.",
		"versions",
	],
	knowledge: [
		"Knowledge check failed",
		"Inspect the affected source or index before retrying.",
		"knowledge",
	],
};
export function notifications({
	api,
	button,
	showDialog,
	review,
	esc,
	date,
	current,
	reconcile,
	navigate,
	icon,
}) {
	let filter = "all",
		page = 0,
		assistant,
		data,
		revision = 0;
	function update(values) {
		const badge = document.querySelector("#alert-count");
		if (!badge) return;
		badge.textContent = values.unseen > 0 ? String(values.unseen) : "";
		badge.hidden = !values.unseen;
		badge
			.closest("button")
			.setAttribute(
				"aria-label",
				"Notifications" +
					(values.unseen ? ", " + values.unseen + " unseen" : ""),
			);
	}
	function bell() {
		const n = current().notifications?.unseen ?? 0;
		return `<button type="button" data-action="alerts-open" class="nav-item" aria-haspopup="dialog" aria-label="Notifications${n ? ", " + n + " unseen" : ""}">${icon("Bell")}Notifications <span id="alert-count" class="alert-count" ${n ? "" : "hidden"}>${n || ""}</span></button>`;
	}
	async function fetch(op, params = {}) {
		const seq = ++revision;
		const result = await api(
			"alerts/" + op,
			{ filter, page, ...params },
			{ background: true },
		);
		if (seq !== revision || assistant !== current().assistantId)
			throw Error("The current assistant changed. Reopen notifications.");
		current().notifications = { unseen: result.unseen, unread: result.unread };
		update(result);
		return result;
	}
	const checkboxes = (prefix, selected) =>
		data.available
			.map(
				(k) =>
					`<label class="report-check"><input type="checkbox" name="${prefix}" value="${k}" ${selected.includes(k) ? "checked" : ""}>${esc(items[k][0])}</label>`,
			)
			.join("");
	function settings() {
		const d = data.destination;
		showDialog(
			"Notification preferences",
			`<p class="note">These preferences apply to your account for ${esc(current().draft.name)}. Hiding a category leaves its original records intact.</p>
 <fieldset class="report-bare"><legend>In this workspace</legend>${checkboxes("categories", data.kinds)}</fieldset>
 ${button("alerts-save", "Save preferences", null, "primary")}
 ${
		d
			? `<section class="report-item"><h3>Shared webhook</h3><p class="note">Workspace ID · ${esc(current().workspaceId)}</p>${
					d.host || d.stale
						? `<p class="note">${d.stale ? "Previous settings are suspended. " : ""}${d.host ? "Selected new events will be sent to " + esc(d.host) + ". No messages or contact details are included." : "The operator removed or changed the destination."} Saving cancels pending retries.</p>${d.host ? checkboxes("delivery", d.selected) : ""}
 <label class="report-check"><input id="approve-delivery" type="checkbox">I approve this change for the assistant.</label>${button("alerts-send", "Save webhook settings")}`
						: '<p class="note">No delivery destination configured. Ask the installation administrator to configure a signed HTTPS webhook.</p>'
				}</section>`
			: ""
 }
 <p id="form-error" role="alert"></p><footer>${button("alerts-refresh", "Back to notifications")}</footer>`,
		);
	}
	async function show(response, notice = "") {
		data = response;
		const destination = (e) =>
			items[e.kind][2] === "versions" && !current().account.permissions.edit
				? "analytics"
				: items[e.kind][2];
		const event = (e) => {
			const [title, description] = items[e.kind],
				attr = `data-event="${e.id}"`;
			return `<article class="report-item"><div class="row"><strong>${esc(title)}</strong><span class="note">${e.read ? "Read" : "Unread"}${e.archived ? " · Archived" : ""}</span></div>
 <p>${esc(description)}</p><time class="note" datetime="${esc(e.at)}">${date(e.at)}</time>
 ${e.delivery && e.delivery !== "off" ? `<p class="note">Webhook · ${esc(e.delivery)}</p>` : ""}
 <div class="report-actions">${button("alerts-follow", "Open", null, "secondary", attr + ` data-target="${destination(e)}"`)}${button("alerts-" + (e.read ? "unread" : "read"), e.read ? "Mark unread" : "Mark read", null, "ghost", attr)}
 ${button("alerts-" + (e.archived ? "restore" : "archive"), e.archived ? "Restore" : "Archive", null, "ghost", attr)}</div></article>`;
		};
		showDialog(
			"Notifications",
			`<p class="note">${esc(current().draft.name)} · ${data.unread} unread · Last 30 days</p>
 <div class="report-actions">${["all", "unread", "archived"].map((f) => button("alerts-filter", f[0].toUpperCase() + f.slice(1), null, filter === f ? "primary" : "secondary", `aria-pressed="${filter === f}" data-filter="${f}"`)).join("")}</div>
 <div class="report-actions">${button("alerts-settings", "Preferences", "Cog6Tooth", "ghost")}${button("alerts-refresh", "Refresh", "ArrowPath", "ghost")}</div><p role="status">${esc(notice)}</p>
 ${data.events.map(event).join("") || '<p class="note">No notifications in this view.</p>'}<p id="form-error" role="alert"></p>
 <footer>${page ? button("alerts-prev", "Previous page") : ""}${data.more ? button("alerts-next", "Next page") : ""}</footer>`,
		);
		review
			.querySelector('[aria-pressed="true"]')
			?.focus({ preventScroll: true });
		if (data.unseen && data.events.length)
			await fetch("mark", {
				change: "seen",
				ids: data.events.map((e) => e.id),
			});
	}
	async function act(btn) {
		const { action, event, filter: selected, target } = btn.dataset;
		const what = action.slice(7);
		if (what === "open") {
			assistant = current().assistantId;
			filter = "all";
			page = 0;
		}
		if (assistant !== current().assistantId)
			throw Error("Refresh notifications.");
		if (what === "filter") {
			filter = selected;
			page = 0;
		}
		if (what === "next") page++;
		if (what === "prev") page = Math.max(0, page - 1);
		if (what === "settings") return settings();
		if (what === "save" || what === "send") {
			const shared = what === "send";
			if (shared && !review.querySelector("#approve-delivery").checked)
				throw Error("Review and confirm the webhook change first.");
			const kinds = [
				...review.querySelectorAll(
					shared ? '[name="delivery"]:checked' : '[name="categories"]:checked',
				),
			].map((e) => e.value);
			page = 0;
			return show(
				await fetch(shared ? "delivery" : "preferences", {
					kinds,
					confirm: shared,
					binding: data.destination?.binding,
				}),
				"Preferences saved.",
			);
		}
		if (event) {
			const result = await fetch("mark", {
				ids: [event],
				change: what === "follow" ? "read" : what,
			});
			if (what === "follow") {
				const latest = await api("state", null, { background: true });
				if (!latest.authenticated || latest.assistantId !== assistant)
					throw Error("Refresh your workspace.");
				reconcile(latest);
				navigate(target);
				if (
					data.events.some((item) => item.id === event && item.kind === "phone")
				) {
					const panel = document.querySelector("#wa-heading");
					panel?.focus({ preventScroll: true });
					panel?.scrollIntoView({ block: "center" });
				}
				return;
			}
			return show(result, "Notification updated.");
		}
		return show(await fetch("list"));
	}
	return { act, bell };
}
