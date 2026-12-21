// A member's personal review and the team reply queue have separate revisions.
export function conversationInbox({
	esc,
	button,
	tag,
	date,
	review,
	showDialog,
	commit,
	context,
	filter,
}) {
	const label = (c) => (c.review?.resolved ? "Completed" : "Open");
	const mode = (r) =>
		!r.active
			? "Past release"
			: r.mode === "team"
				? "Team replying"
				: r.mode === "requested"
					? "Handoff requested"
					: "Assistant replying";
	const allowed = (m) => m.complete && !m.human && m.question && m.answer;
	const gap = (m) =>
		allowed(m) &&
		{
			unknown: "No cited answer",
			missing: "Missing evidence",
			partial: "Partial answer",
			conflict: "Conflicting sources",
		}[m.coverage];
	const option = (action, title, c, turn, kind) =>
		button(
			"inbox-" + action,
			title,
			null,
			kind,
			'data-thread="' + esc(c.id) + '" data-turn="' + esc(turn.ref) + '"',
		);
	function render(c) {
		const { state } = context(),
			r = c.review;
		const first = c.messages[0];
		let tools = "";
		if (r && first) {
			tools =
				'<div class="review-tools">' +
				(r.active
					? r.mode === "team"
						? option("reply", "Reply to visitor", c, first, "primary") +
							option("resume", "Resume assistant", c, first)
						: option("takeover", "Take over chat", c, first, "primary") +
							(r.mode === "requested"
								? option("resume", "Return to assistant", c, first)
								: "")
					: "") +
				option(
					"note",
					r.note ? "Edit private note" : "Add private note",
					c,
					first,
				) +
				option(
					r.resolved ? "reopen" : "resolve",
					r.resolved ? "Reopen review" : "Mark complete",
					c,
					first,
				) +
				"</div>" +
				(r.note
					? '<aside class="my-note"><strong>Your private note</strong><p dir="auto">' +
						esc(r.note) +
						"</p></aside>"
					: "");
		}
		const timeline = c.messages.map((m) => ({
			at: m.at,
			html:
				"<article><time>" +
				date(m.at) +
				'</time><h3>Visitor</h3><p dir="auto">' +
				esc(m.question) +
				"</p>" +
				(m.human
					? '<span class="note">Sent to the team</span>'
					: '<h3>Assistant</h3><p dir="auto">' + esc(m.answer) + "</p>") +
				(gap(m) ? tag(gap(m), true) : "") +
				(m.sources?.length
					? '<p class="note">Sources · ' +
						m.sources.map(esc).join(" · ") +
						"</p>"
					: "") +
				(r && state.account.workspaceOwner && allowed(m)
					? option("correction", "Improve answer", c, m)
					: "") +
				"</article>",
		}));
		for (const item of r?.replies || [])
			timeline.push({
				at: item.at,
				html:
					"<article><time>" +
					date(item.at) +
					'</time><h3>Team reply</h3><p dir="auto">' +
					esc(item.text) +
					"</p></article>",
			});
		return (
			'<details class="thread" data-conversation="' +
			esc(c.id) +
			'"><summary>' +
			(c.channel === "website" ? "Website" : "WhatsApp") +
			" · " +
			date(c.at) +
			(r
				? '<span class="review-flags">' +
					tag(mode(r), r.active && r.mode !== "assistant") +
					tag(label(c)) +
					"</span>"
				: "") +
			'<span class="note">' +
			c.turns +
			" " +
			(c.turns === 1 ? "message" : "messages") +
			" · " +
			esc(c.state.replaceAll("_", " ")) +
			" · ID " +
			esc(c.id) +
			"</span></summary>" +
			tools +
			(timeline.length
				? timeline
						.sort((a, b) => a.at.localeCompare(b.at))
						.map((item) => item.html)
						.join("")
				: '<p class="empty">No message text is available for this conversation.</p>') +
			"</details>"
		);
	}
	const statusFilter =
		'<div><label for="review-filter">Review</label><select id="review-filter"><option value="">All reviews</option><option value="open">Open</option><option value="resolved">Completed</option><option value="team">Team or requested</option><option value="gaps">Knowledge gaps</option></select></div>';
	function matches(c, v) {
		if (v === "gaps") return !!c.review && c.messages.some(gap);
		return (
			!v ||
			(!!c.review &&
				(v === "team"
					? c.review.active && c.review.mode !== "assistant"
					: (v === "resolved") === c.review.resolved))
		);
	}
	let pending = null;
	function open(btn, preview) {
		const { state, dirty } = context();
		const c = preview
			? null
			: state.conversations.find((x) => x.id === btn.dataset.thread);
		const m = preview ?? c?.messages.find((x) => x.ref === btn.dataset.turn);
		if (!m || !(preview ? state.test && m.ref : c?.review))
			throw Error("Refresh to review this conversation.");
		const kind = preview ? "correction" : btn.dataset.action.slice(6),
			r = c?.review;
		if (kind === "correction" && dirty)
			throw Error("Save your assistant draft before adding a correction.");
		const [title, body, send] = {
			reply: [
				"Reply to visitor",
				'<p>This goes to the visitor in this chat. They need to keep the page open to receive it.</p><label for="review-text">Your reply</label><textarea id="review-text" name="text" rows="5" required maxlength="2000" autofocus></textarea>',
				"Send to chat",
			],
			note: [
				"Your private note",
				'<p>Only you can see this note. It expires with the conversation. Clear the field to remove the note.</p><label for="review-text">Note</label><textarea id="review-text" name="text" maxlength="2000" rows="6" autofocus>' +
					esc(r?.note ?? "") +
					"</textarea>",
				"Save note",
			],
			takeover: [
				"Take over this chat?",
				"<p>The assistant will stop answering in this session. Review the latest messages and send a reply from the team. Use Refresh for new messages.</p>",
				"Take over",
			],
			resume: [
				"Resume assistant replies?",
				"<p>The assistant will answer the visitor’s next question. Earlier messages will not be resent.</p>",
				"Resume assistant",
			],
			resolve: [
				"Mark this review complete?",
				"<p>This changes your personal review status only. It does not close the visitor’s chat or resume the assistant.</p>",
				"Mark complete",
			],
			reopen: [
				"Reopen review?",
				"<p>Your private note will stay in place. The visitor will not receive a message.</p>",
				"Reopen",
			],
			correction: [
				"Improve answer",
				'<details class="review-original"><summary>Review original exchange</summary><p dir="auto">' +
					esc(m.question) +
					'</p><p dir="auto">' +
					esc(m.answer) +
					'</p></details><p>Write a reusable FAQ. Leave out names, personal details and private order information. Saving updates the draft and clears its Test. Live stays unchanged.</p><label for="fix-question">Question or topic</label><input id="fix-question" name="question" required maxlength="120" autofocus><label for="fix-answer">Corrected answer</label><textarea id="fix-answer" name="answer" required maxlength="1000" rows="5"></textarea><label class="replace-field"><input type="checkbox" name="replace"> Replace the existing answer if this question is already in the draft</label>',
				"Approve & save to draft",
			],
		}[kind];
		pending = {
			id: c?.id,
			testId: preview ? state.test.id : undefined,
			kind,
			turn: m.ref,
			scope: state.assistantId,
			revision:
				kind === "correction"
					? state.revision
					: ["resolve", "reopen", "note"].includes(kind)
						? r.personalRevision
						: r.revision,
		};
		showDialog(
			title,
			'<form id="conversation-form">' +
				body +
				'<p id="form-error" role="alert"></p><footer>' +
				button("cancel", "Cancel", null, "secondary") +
				'<button type="submit" class="btn primary">' +
				esc(send) +
				"</button></footer></form>",
		);
	}
	async function submit(form) {
		const { state } = context(),
			p = pending;
		if (!p || p.scope !== state.assistantId)
			throw Error("Reopen the conversation.");
		const data = new FormData(form),
			fields = Object.fromEntries(data);
		const key = JSON.stringify(fields);
		if (p.key !== key) {
			p.key = key;
			p.operation = crypto.randomUUID();
		}
		const params = {
			kind: p.kind,
			turn: p.turn,
			testId: p.testId,
			operation: p.operation,
			revision: p.revision,
			...fields,
			approved: true,
			replace: data.has("replace"),
		};
		const retain = [
			"#conversation-query",
			"#conversation-channel",
			"#review-filter",
		].map((k) => [k, document.querySelector(k)?.value]);
		const success = {
			note: "Private note saved.",
			reply:
				"Reply saved for this chat. Delivery depends on the visitor remaining connected.",
			correction: "FAQ saved to your draft. Test it before publishing.",
			takeover: "Team replies enabled. Use Refresh for new messages.",
			resume: "Assistant replies resumed.",
			resolve: "Review completed.",
			reopen: "Review reopened.",
		};
		await commit(
			p.testId ? "preview/correction" : "conversation",
			params,
			success[p.kind],
		);
		if (review.open) review.close();
		if (p.testId) {
			pending = null;
			return;
		}
		for (const [k, v] of retain) {
			const el = document.querySelector(k);
			if (el) el.value = v || "";
		}
		if (document.querySelector("#conversation-query")) filter();
		const current = document.querySelector(
			'[data-conversation="' + p.id + '"]',
		);
		if (current && !current.hidden) {
			current.open = true;
			current.querySelector("summary")?.focus({ preventScroll: true });
		} else document.querySelector("#review-filter")?.focus();
		pending = null;
	}
	return { render, open, submit, matches, statusFilter };
}
