// Public copy and public IDs only. Customer numbers, credentials and provider IDs stay server-side.
export function whatsappInbox({
	context,
	esc,
	tag,
	date,
	button,
	showDialog,
	review,
	commit,
}) {
	let pending = null,
		onlyRequested = false,
		scope;
	const aid = (thread) => thread.id.slice(0, 8);
	const label = (thread) =>
		!thread.active
			? "Past release"
			: thread.mode === "requested"
				? "Handoff requested"
				: thread.mode === "team"
					? "Team replying"
					: "Assistant replying";
	function settings() {
		const { state, draft } = context();
		const { team, numbers } = state.whatsapp;
		const disabled = state.account.permissions.manage ? "" : " disabled";
		const chosen = draft.whatsappNumber ?? "default";
		const options = numbers
			.map(
				(n) =>
					`<option value="${esc(n.key)}" ${chosen === n.key ? "selected" : ""}>${esc(n.label)}</option>`,
			)
			.join("");
		return `<section class="record" aria-labelledby="whatsapp-heading">
   <div class="row"><h2 id="whatsapp-heading">WhatsApp</h2>
    <label class="switch"><input type="checkbox" role="switch" aria-label="Enable WhatsApp" data-field="whatsapp" ${draft.whatsapp ? "checked" : ""} ${disabled || (!numbers.length && !draft.whatsapp ? "disabled" : "")}><span></span></label>
   </div>
   <p>Answer messages received on your business number.</p>
   ${numbers.length ? `<div class="field brand-choice"><label for="wa-number">Business number</label><select id="wa-number" data-field="whatsappNumber" ${disabled}>${numbers.some((n) => n.key === chosen) ? "" : '<option value="" selected disabled>Choose a number</option>'}${options}</select><p class="note">Only one Live assistant can use a number at a time.</p></div>` : '<p class="note">Ask your server operator to configure a business number for this workspace.</p>'}
   ${
			team && numbers.length
				? `<div class="field brand-choice"><label for="wa-media">Incoming attachments</label><select id="wa-media" data-field="whatsappMedia" ${disabled}><option value="ignore">Ignore attachments</option><option value="handoff" ${draft.whatsappMedia === "handoff" ? "selected" : ""}>Ask the team to follow up</option></select>
    <p class="note">With follow-up enabled, a new attachment pauses automated replies after consent. Uno records only the file type.</p></div><p>Customers can send TEAM, then AGREE to share new messages with the team. STOP removes saved messages and opts out.</p>`
				: '<p class="note">Team review is off. The server operator can enable it before publication.</p>'
		}
   ${disabled ? '<p class="note">Only the workspace owner can change the number or attachment policy.</p>' : ""}
  </section>`;
	}
	const receipt = {
		queued: "Queued",
		running: "Preparing",
		sending: "Sending",
		accepted: "Accepted by WhatsApp",
		sent: "Sent",
		failed: "Failed",
		read: "Read",
		delivered: "Delivered",
		unknown: "Unconfirmed. Check WhatsApp before sending again.",
		suppressed: "Not sent",
		expired: "Reply window closed",
	};
	function render() {
		const { state } = context();
		if (!state.account.permissions.review) return "";
		if (scope !== state.assistantId) {
			scope = state.assistantId;
			onlyRequested = false;
		}
		const { team, threads } = state.whatsapp;
		if (!threads.length && (!team || !state.whatsapp.numbers.length)) return "";
		const filtered = threads.filter(
			(t) => !onlyRequested || (t.active && t.mode !== "assistant"),
		);
		return `<section class="wa-inbox panel" aria-labelledby="wa-heading">
   <div class="row"><h2 id="wa-heading" tabindex="-1">WhatsApp inbox</h2>${tag(threads.filter((t) => t.active && t.mode === "requested").length + " requested")}</div>
   <p class="note">Only chats with customer consent appear here. Refresh to check messages and delivery.</p>
   <div class="review-tools" aria-label="Filter WhatsApp chats">${button("wa-all", "All chats", null, onlyRequested ? "ghost" : "secondary", 'aria-pressed="' + !onlyRequested + '"')}${button("wa-escalated", "Escalated", null, onlyRequested ? "secondary" : "ghost", 'aria-pressed="' + onlyRequested + '"')}</div>
   ${filtered.length ? filtered.map(thread).join("") : `<p class="note" role="status">${onlyRequested ? "No escalated chats." : "A customer can send TEAM and then AGREE to request a person."}</p>`}
  </section>`;
	}
	function thread(t) {
		const action = (kind, title, style = "secondary") =>
			button("wa-" + kind, title, null, style, 'data-wa="' + esc(t.id) + '"');
		const mode = t.mode;
		const pendingSend = t.messages.some(
			(m) => m.team && ["queued", "running", "sending"].includes(m.status),
		);
		const controls = !t.active
			? ""
			: (mode === "team"
					? t.sendable && !pendingSend
						? action("reply", "Reply on WhatsApp", "primary")
						: ""
					: action("takeover", "Take over WhatsApp chat", "primary")) +
				(mode !== "assistant" && !pendingSend
					? action("resume", "Resume WhatsApp assistant")
					: "");
		const content = t.messages
			.map(
				(m) => `<article class="wa-turn"><time>${esc(date(m.at))}</time>
   ${m.customer ? `<h3>Customer</h3><p dir="auto">${esc(m.customer)}</p>` : ""}
   ${m.reply ? `<h3>${m.team ? "Team member" : "Assistant"}</h3><p dir="auto">${esc(m.reply)}</p>` : ""}
   ${receipt[m.status] ? `<p class="note" role="status">${esc(receipt[m.status])}</p>` : ""}</article>`,
			)
			.join("");
		return `<details class="wa-entry" data-wa-thread="${esc(t.id)}"><summary><strong>Chat ${aid(t)}</strong> · ${esc(date(t.at))}<span class="review-flags">${tag(label(t), t.active && mode !== "assistant")}</span></summary>
   <p class="note">${!t.active ? "This version is closed to replies." : pendingSend ? "A reply is being processed. Refresh to check its status." : t.sendable ? "Reply by " + esc(date(t.expiresAt)) + "." : "The reply window is closed. Wait for a new customer message."}</p>
   <div class="review-tools">${controls}${action("delete", "Delete saved chat", "ghost")}</div>
   ${content}
  </details>`;
	}
	function act(btn) {
		const { state } = context(),
			kind = btn.dataset.action.slice(3);
		if (kind === "all" || kind === "escalated") {
			onlyRequested = kind === "escalated";
			const section = document.querySelector(".wa-inbox");
			section.outerHTML = render();
			document.querySelector('[data-action="wa-' + kind + '"]')?.focus();
			return;
		}
		const t = state.whatsapp.threads.find((x) => x.id === btn.dataset.wa);
		if (!t) throw Error("Refresh to see the current WhatsApp chat.");
		const [heading, description, submit] = {
			takeover: [
				"Take over this chat?",
				"This pauses automated answers. Check the latest message before replying.",
				"Take over",
			],
			resume: [
				"Resume automated replies?",
				"The assistant will reply to the next message. Earlier questions will not be resent.",
				"Resume assistant",
			],
			reply: [
				"Reply on WhatsApp",
				"Review the message before sending it to this customer. Delivery can take a moment.",
				"Send WhatsApp reply",
			],
			delete: [
				"Delete saved chat?",
				"This removes saved content from Uno and cancels queued replies. Existing messages on WhatsApp and anonymized delivery records remain.",
				"Delete chat",
			],
		}[kind];
		pending = {
			kind,
			thread: t.id,
			revision: t.revision,
			assistant: state.assistantId,
		};
		showDialog(
			heading,
			`<form id="wa-form"><p>Chat ${aid(t)} · ${description}</p>
    ${kind === "reply" ? '<label for="wa-text">Message</label><textarea required id="wa-text" name="text" maxlength="2000" rows="5" autofocus></textarea>' : ""}
    <p role="alert" id="form-error"></p><footer>${button("cancel", "Cancel", null, "secondary")}<button type="submit" class="btn primary">${submit}</button></footer></form>`,
		);
	}
	async function submit(form) {
		const p = pending;
		if (!p || p.assistant !== context().state.assistantId)
			throw Error("Refresh to see this WhatsApp chat.");
		const text = String(new FormData(form).get("text") ?? "").trim();
		if (p.kind === "reply" && !text) throw Error("Enter your message.");
		if (!p.operation || p.text !== text) {
			p.operation = crypto.randomUUID();
			p.text = text;
		}
		const status = {
			reply: "Reply queued. Refresh to check delivery.",
			takeover: "Team replies enabled.",
			delete: "Saved chat removed.",
			resume: "WhatsApp assistant resumed.",
		};
		await commit(
			"whatsapp",
			{
				kind: p.kind,
				thread: p.thread,
				revision: p.revision,
				confirm: true,
				operation: p.operation,
				text,
			},
			status[p.kind],
		);
		if (review.open) review.close();
		const item = document.querySelector('[data-wa-thread="' + p.thread + '"]');
		if (item) {
			item.open = true;
			item.querySelector("summary")?.focus({ preventScroll: true });
		} else document.querySelector('.wa-inbox [aria-pressed="true"]')?.focus();
		pending = null;
	}
	return { render, settings, act, submit };
}
