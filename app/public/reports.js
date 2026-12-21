export function reportingView({ api, esc, button, date, current, contactRow }) {
	let active = "",
		scope,
		requests,
		lastDaily = [],
		run = 0;
	const day = 86400000;
	const stamp = (t) => new Date(t).toISOString().slice(0, 10);
	const today = () => stamp(Date.now());
	const earliest = () => stamp(Date.now() - 29 * day);
	function dateFields(s, prefix) {
		const input = (key, label) =>
			`<div><label for="${prefix}-${key}">${label}</label><input id="${prefix}-${key}" type="date" min="${earliest()}" max="${today()}" value="${s[key]}"></div>`;
		return input("start", "From") + input("end", "Through");
	}
	function select(name, label, items, selected) {
		return `<div><label for="${name}">${label}</label><select id="${name}">${items.map(([k, t]) => `<option value="${esc(k)}" ${selected === k ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>`;
	}
	function prepare() {
		const state = current();
		if (active === state.assistantId) return;
		active = state.assistantId;
		lastDaily = [];
		scope = {
			assistant: active,
			channel: "all",
			environment: "live",
			start: stamp(Date.now() - 6 * day),
			end: today(),
			page: 0,
		};
		requests = { start: earliest(), end: today(), status: "all", page: 0 };
	}
	const assistants = () =>
		current().workspaces.find((w) => w.id === current().workspaceId)
			?.assistants ?? [];
	function analytics() {
		prepare();
		return `<div class="row"><h1 id="page-title" tabindex="-1">Analytics</h1>${button("report-reload", "Refresh", "ArrowPath")}</div>
 <p class="lead">Activity and outcomes · UTC</p>
 <section class="panel">
 <div class="report-filters">
 ${select("report-assistant", "Assistant", [["all", "All workspace assistants"], ...assistants().map((a) => [a.id, a.name])], scope.assistant)}
 ${select(
		"report-environment",
		"Environment",
		[
			["live", "Live"],
			["test", "Private Test"],
		],
		scope.environment,
 )}
 ${select(
		"report-channel",
		"Channel",
		[
			["all", "All channels"],
			["website", "Website"],
			["whatsapp", "WhatsApp"],
			["shopify", "Shopify"],
		],
		scope.channel,
 )}
 ${dateFields(scope, "report")}
 <div class="report-run">${button("report-apply", "Apply filters", null, "primary")}</div>
 </div><div class="report-actions">${button("report-week", "Last 7 days", null, "ghost")}${button("report-month", "Last 30 days", null, "ghost")}</div>
 </section>
 <div id="reports-output" aria-busy="true"><p class="note" role="status">Loading activity…</p></div>`;
	}
	function requestPanel() {
		prepare();
		return `<section class="panel contacts"><h2 id="contact-heading" tabindex="-1">Contact requests</h2><p class="note">${esc(current().draft.name)} · Live website forms · UTC</p>
 <div class="report-filters">${dateFields(requests, "requests")}${select(
		"request-status",
		"Request status",
		[
			["all", "All requests"],
			["new", "New"],
			["handled", "Handled"],
		],
		requests.status,
 )}</div>
 <div class="report-actions">${button("report-requests", "Filter requests", null, "secondary")}</div>
 <div id="request-output" aria-busy="true"><p role="status">Loading requests…</p></div></section>`;
	}
	const paging = (s, more, prefix) =>
		`<div class="report-actions">${s.page ? button("report-" + prefix + "prev", "Previous page") : ""}<span class="note">Page ${s.page + 1}</span>${more ? button("report-" + prefix + "next", "Next page") : ""}</div>`;
	const titles = {
		question: "Question",
		message: "Message",
		team: "Team reply",
		request: "Form request",
		add: "Cart addition",
		change: "Cart change",
		remove: "Cart removal",
		checkout: "Checkout link",
		verify: "Order verification",
	};
	function chart(daily, field) {
		const max = Math.max(1, ...daily.map((d) => d[field]));
		return `<div class="report-chart" aria-hidden="true">${daily.map((d) => `<div class="report-column" title="${d.date} · ${d[field]}"><progress max="${max}" value="${d[field]}"></progress></div>`).join("")}</div><div class="row note"><span>${daily[0].date}</span><span>${daily.at(-1).date}</span></div>
 <details class="report-item"><summary>Daily counts</summary><div class="report-scroll" tabindex="0" role="region" aria-label="Daily counts"><table class="report-table"><thead><tr><th>Date</th><th>Messages</th><th>Gaps</th><th>Requests</th><th>Checkout links</th></tr></thead>
 <tbody>${daily.map((d) => `<tr><th>${d.date}</th><td>${d.messages}</td><td>${d.gaps}</td><td>${d.requests}</td><td>${d.checkouts}</td></tr>`).join("")}</tbody></table></div></details>`;
	}
	function totals(data, records) {
		const n = data.counts,
			live = data.environment === "live";
		const web = data.channel === "all" || data.channel === "website";
		const shop =
			live &&
			(data.channel === "shopify" ||
				(data.channel === "all" &&
					data.breakdown.some((row) => row.channel === "shopify")));
		const items = [
			...(live && data.channel !== "shopify" ? [["Sessions", n.sessions]] : []),
			...(data.channel !== "shopify"
				? [[live ? "Incoming messages" : "Test questions", n.messages]]
				: []),
			...(web
				? [
						[
							live ? "Completed website replies" : "Completed Tests",
							n.completed,
						],
						["Possible knowledge gaps", n.gaps],
					]
				: []),
			...(live && web
				? [
						["Saved requests", n.requests],
						["Marked handled", n.handled],
					]
				: []),
			...(live && data.channel !== "shopify"
				? [["Team replies recorded", n.team]]
				: []),
			...(shop
				? [
						["Cart changes", n.carts],
						["Checkout links issued", n.checkouts],
						["Orders verified", n.verifications],
						["Unconfirmed operations", n.unconfirmed],
					]
				: []),
		];
		const which =
			assistants().find((a) => a.id === scope.assistant)?.name ??
			"All workspace assistants";
		return `<section class="panel"><h2>${live ? "Live" : "Private Test"} · ${esc(which)}</h2><p class="note">${data.daily[0].date} to ${data.daily.at(-1).date} · ${esc(data.channel === "all" ? "All channels" : data.channel)}</p>
 <dl class="report-stats">${items.map(([label, v]) => `<div><dt>${label}</dt><dd>${v.toLocaleString()}</dd></div>`).join("")}</dl>
 ${data.breakdown.length ? "" : '<p class="note">No recorded activity matches these filters.</p>'}
 ${web ? `<p class="note">Gap counts include missing, conflicting, partial and uncited answers. Coverage classification and private Test tracking began ${esc(date(data.started))}. ${n.unknown ? esc(n.unknown) + " earlier replies have no classification." : ""}</p>` : ""}
 ${shop ? '<p class="note">A checkout link does not establish a purchase. Order verification confirms access only. These counts exclude revenue and payment status.</p>' : ""}
 ${live ? '<p class="note">Results count retained requests. Withdrawal or deletion can reduce this count. A team reply may still be awaiting delivery.</p>' : '<p class="note">Private Tests are counted separately. No Test prompts or answers are stored in reports.</p>'}</section>
 <section class="panel"><div class="row"><h2>${shop && data.channel === "shopify" ? "Checkout links issued" : "Message volume"}</h2>${button("report-export", "Download CSV", "DocumentText")}</div>
 ${data.channel === "shopify" ? '<p class="note">Expand daily counts to review checkout links by date.</p>' : ""}
 ${chart(data.daily, data.channel === "shopify" ? "checkouts" : "messages")}</section>
 ${
		records
			? `<section class="panel"><h2>Recent activity</h2><p class="note">Latest first · Content and personal identifiers are omitted.</p>
 ${records.records.map((r) => `<div class="report-event"><div><strong>${esc(titles[r.kind] ?? r.kind)}</strong><p class="note">${esc(assistants().find((a) => a.id === r.assistant)?.name)} · ${esc(r.channel)}</p></div><div><span>${esc(r.status === "unknown_evidence" ? "No cited answer" : r.status.replaceAll("_", " "))}</span><p class="note">${esc(date(r.at))}</p></div></div>`).join("") || '<p class="note">No activity on this page.</p>'}${paging(scope, records.more, "events-")}</section>`
			: ""
 }`;
	}
	async function load(focus = false) {
		const id = ++run,
			output = document.querySelector("#reports-output, #request-output");
		if (!output) return;
		const contacts = output.id === "request-output";
		const valid = () =>
			id === run && output.isConnected && current().assistantId === active;
		output.setAttribute("aria-busy", "true");
		if (!contacts) lastDaily = [];
		try {
			if (contacts) {
				const data = await api("insights/requests", requests, {
					background: true,
				});
				if (!valid()) return;
				current().contacts = data.contacts;
				output.innerHTML =
					`<p class="note">${data.contacts.length} on this page · ${requests.start} to ${requests.end}</p>` +
					(data.contacts.length
						? '<div class="request-list">' +
							data.contacts.map(contactRow).join("") +
							"</div>"
						: '<p class="note">No Live requests yet for this selection.</p>') +
					paging(requests, data.more, "results-");
			} else {
				const [summary, rows] = await Promise.all([
					api("insights/summary", scope, { background: true }),
					current().account.permissions.review
						? api("insights/records", scope, { background: true })
						: null,
				]);
				if (!valid()) return;
				output.innerHTML = totals(summary, rows);
				lastDaily = summary.daily;
			}
			if (focus) {
				output.tabIndex = -1;
				output.focus({ preventScroll: true });
			}
		} catch (e) {
			if (valid())
				output.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>${button("report-reload", "Try again")}`;
		} finally {
			if (valid()) output.setAttribute("aria-busy", "false");
		}
	}
	function act(action) {
		const val = (id) => document.getElementById(id).value;
		if (action === "report-export") {
			if (!lastDaily.length) throw Error("Refresh the report first.");
			const rows = [
				"Date (UTC),Messages,Possible gaps,Requests,Checkout links",
				...lastDaily.map((d) =>
					[d.date, d.messages, d.gaps, d.requests, d.checkouts].join(","),
				),
			];
			const url = URL.createObjectURL(
				new Blob([rows.join("\r\n") + "\r\n"], {
					type: "text/csv;charset=utf-8",
				}),
			);
			const el = document.createElement("a");
			el.href = url;
			el.download =
				"activity-" + lastDaily[0].date + "-" + lastDaily.at(-1).date + ".csv";
			el.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			return;
		}
		if (action === "report-requests")
			requests = {
				start: val("requests-start"),
				end: val("requests-end"),
				status: val("request-status"),
				page: 0,
			};
		if (["report-week", "report-month", "report-apply"].includes(action)) {
			const step =
				action === "report-week" ? 6 : action === "report-month" ? 29 : null;
			if (step !== null) {
				document.querySelector("#report-start").value = stamp(
					Date.now() - step * day,
				);
				document.querySelector("#report-end").value = today();
			}
			if (val("report-environment") === "test")
				document.querySelector("#report-channel").value = "website";
			scope = {
				start: val("report-start"),
				end: val("report-end"),
				assistant: val("report-assistant"),
				environment: val("report-environment"),
				channel: val("report-channel"),
				page: 0,
			};
		}
		if (action.endsWith("-prev") || action.endsWith("-next")) {
			const selected = action.includes("-events-") ? scope : requests;
			selected.page = Math.max(
				0,
				selected.page + (action.endsWith("-prev") ? -1 : 1),
			);
		}
		return load(true);
	}
	return { analytics, requestPanel, load, act };
}
