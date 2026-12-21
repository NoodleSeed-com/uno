const root = document.querySelector("#team"),
	feedback = document.querySelector("#status");
const invitation = new URLSearchParams(location.hash.slice(1)).get("invite");
if (invitation) history.replaceState(null, "", "/people");
let state,
	busy = false;
function node(name, value, css) {
	const el = document.createElement(name);
	if (value !== undefined) el.textContent = value;
	if (css) el.className = css;
	return el;
}
function note(value) {
	return node("p", value, "note");
}
function field(parent, label, type) {
	const id = "team-" + type,
		input = node("input");
	input.id = id;
	input.type = type;
	input.required = true;
	const caption = node("label", label);
	caption.htmlFor = id;
	if (type === "password") {
		input.minLength = 12;
		input.maxLength = 256;
		input.autocomplete = "off";
	}
	const box = node("div", undefined, "field");
	box.append(caption, input);
	parent.append(box);
	return input;
}
async function post(action, data) {
	if (busy) return;
	busy = true;
	feedback.textContent = "Working…";
	try {
		const response = await fetch("/api/team/" + action, {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-uno-csrf": state.csrf },
			body: JSON.stringify({ scope: state.assistantId, ...data }),
		});
		const next = await response.json();
		if (!response.ok) throw Error(next.error || "Please try again.");
		if (action === "identity") {
			location.assign(next.redirect);
			return;
		}
		if (action === "email") {
			feedback.textContent =
				"The mail server accepted this invitation. Delivery is unconfirmed.";
			root.querySelector("#team-send")?.remove();
			return;
		}
		if (action === "accept" || action === "leave") {
			location.replace("/");
			return;
		}
		state = next;
		show();
		feedback.textContent =
			action === "invite" || action === "resend"
				? "Invitation created. Share it privately."
				: "Workspace access updated.";
	} catch (e) {
		feedback.textContent = e.message;
	} finally {
		busy = false;
	}
}
const roleNames = {
	owner: "Owner",
	member: "Member",
	editor: "Editor",
	reviewer: "Reviewer",
	viewer: "Viewer",
};
const descriptions = {
	member:
		"Edit and publish assistants, read customer requests and reply to conversations.",
	editor:
		"Edit drafts and run private Tests. No publishing, customer records or team replies.",
	reviewer:
		"Review customer requests and reply to conversations. No editing or publishing.",
	viewer:
		"See aggregate analytics and assistant names. No drafts or customer records.",
};
function roleFields(container, current = {}) {
	const id = container.tagName === "FORM" ? "invite-role" : "change-role";
	const label = node("label", "Workspace role", "team-role-caption");
	label.htmlFor = id;
	const select = node("select", undefined, "team-role-select");
	select.id = id;
	for (const k of Object.keys(descriptions)) {
		const opt = node("option", roleNames[k]);
		opt.value = k;
		select.append(opt);
	}
	select.value = current.role ?? "member";
	const description = note("");
	description.id = id + "-details";
	select.setAttribute("aria-describedby", description.id);
	const delegate = node("input");
	delegate.type = "checkbox";
	delegate.checked = !!current.canInvite;
	const toggle = node("label", undefined, "invite-toggle");
	toggle.append(
		delegate,
		document.createTextNode("Allow this member to invite other members"),
	);
	function update() {
		description.textContent = descriptions[select.value];
		toggle.hidden = select.value !== "member";
		if (toggle.hidden) delegate.checked = false;
	}
	select.onchange = update;
	update();
	container.append(label, select, description, toggle);
	return () => ({ role: select.value, canInvite: delegate.checked });
}
function action(name, member, title, label, detail = "", kind = "secondary") {
	const btn = node("button", label, "btn " + kind);
	btn.type = "button";
	btn.onclick = () => {
		const dialog = node("dialog");
		const heading = node("h2", title);
		heading.id = "team-title";
		dialog.setAttribute("aria-labelledby", heading.id);
		dialog.append(heading);
		if (detail) dialog.append(note(detail));
		const values = name === "role" ? roleFields(dialog, member) : () => ({});
		const row = node("div", undefined, "team-line");
		const cancel = node("button", "Cancel", "btn secondary");
		cancel.onclick = () => dialog.close();
		const confirm = node(
			"button",
			name === "role" ? "Save changes" : label,
			"btn " + (kind === "danger" ? "danger" : "primary"),
		);
		const operation = crypto.randomUUID();
		confirm.onclick = () => {
			const payload = {
				id: member.id,
				memberRevision: member.revision,
				revision: state.account.accessRevision,
				operation,
				approved: true,
				...values(),
			};
			dialog.close();
			if (name === "email") payload.invitation = state.invitation;
			post(name, payload);
		};
		row.append(cancel, confirm);
		dialog.append(row);
		dialog.addEventListener("close", () => {
			dialog.remove();
			btn.focus();
		});
		root.append(dialog);
		dialog.showModal();
		cancel.focus();
	};
	return btn;
}
function show() {
	root.replaceChildren();
	const account = state.account,
		{ manage, invite } = account.permissions;
	root.append(
		note(state.workspace.name),
		node("h1", "People"),
		note(
			"Your workspace role is " +
				roleNames[account.role] +
				". The owner manages roles and can transfer ownership to an existing member.",
		),
	);
	if (invite) {
		const form = node("form", undefined, "group");
		form.append(
			node("h2", "Invite a member"),
			note(
				"Share a private link with the intended recipient. Each invitation lasts 48 hours. A new link replaces any earlier one for that address.",
			),
		);
		const address = field(form, "Email address", "email");
		const values = manage ? roleFields(form) : () => ({ role: "member" });
		if (!manage) form.append(note(descriptions.member));
		form.append(node("button", "Create invitation", "btn primary"));
		form.onsubmit = (e) => {
			e.preventDefault();
			post("invite", { email: address.value, ...values() });
		};
		root.append(form);
		if (state.invitation) {
			const value = location.origin + "/people#invite=" + state.invitation;
			const box = node("div", undefined, "team-ticket");
			const link = field(box, "Single-use link · expires in 48 hours", "text");
			link.value = value;
			link.readOnly = true;
			const copy = node("button", "Copy link", "btn secondary");
			copy.onclick = async () => {
				try {
					await navigator.clipboard.writeText(value);
					feedback.textContent = "Link copied.";
				} catch {
					link.select();
					feedback.textContent = "Copy the selected link.";
				}
			};
			box.append(copy);
			if (state.identity.delivery) {
				const send = action(
					"email",
					{},
					"Email this link to " + state.recipient + "?",
					"Send email",
					"This shares the single-use invitation through your configured mail server.",
				);
				send.id = "team-send";
				box.append(send);
			}
			root.append(box);
			link.focus();
		}
	}
	const list = node("section", undefined, "group");
	list.append(node("h2", invite ? "Workspace access" : "Your access"));
	const add = (identity, detail, buttons) => {
		const row = node("div", undefined, "team-line");
		const name = node("div", undefined, "team-person");
		name.append(node("b", identity), note(detail));
		row.append(name);
		if (buttons.length) {
			const controls = node("div", undefined, "team-controls");
			controls.append(...buttons);
			row.append(controls);
		}
		list.append(row);
	};
	const transfer = (member, name) =>
		action(
			"transfer",
			member,
			"Transfer ownership to " + name + "?",
			"Transfer ownership",
			"You will become a member. The new owner can change access and remove members. All pending invitations will be revoked. This change takes effect immediately.",
			"danger",
		);
	if (invite || account.owner)
		add(
			"Installation administrator",
			(state.installationOwnsWorkspace ? "Owner" : "Member") +
				(account.owner ? " · You" : ""),
			manage && !account.owner
				? [transfer({ id: null }, "the installation administrator")]
				: [],
		);
	for (const m of state.members) {
		const self = m.id === account.id;
		const buttons = [];
		if (!self && manage) {
			buttons.push(
				action(
					"role",
					m,
					"Access for " + m.email,
					"Change role",
					"Changes apply on the next request. Invitations sent by this member will be revoked.",
				),
				transfer(m, m.email),
				action(
					"remove",
					m,
					"Remove access for " + m.email + "?",
					"Remove",
					"Their sessions in this workspace will end and their outstanding invitations will be revoked.",
					"danger",
				),
			);
		} else if (self && !manage)
			buttons.push(
				action(
					"leave",
					m,
					"Leave this workspace and sign out?",
					"Leave",
					"You will need a new invitation to return.",
					"danger",
				),
			);
		add(
			m.email,
			roleNames[m.role] +
				(self ? " · You" : "") +
				(m.canInvite && m.role !== "owner" ? " · Can invite" : ""),
			buttons,
		);
	}
	if (state.pending.length)
		list.append(
			node("h2", "Invitations"),
			note(
				"Resend creates a new private link. The previous one stops working immediately.",
			),
		);
	for (const i of state.pending) {
		const remaining =
			(i.expired ? "Expired " : "Expires ") +
			new Date(i.expiresAt).toLocaleString();
		add(
			i.email,
			roleNames[i.role] +
				(i.canInvite ? " · Can invite" : "") +
				" · " +
				remaining,
			[
				action(
					"resend",
					i,
					"Replace the invitation for " + i.email + "?",
					"Resend",
					"A fresh link will be shown here. Share it privately.",
				),
				action(
					"revoke",
					i,
					"Revoke the invitation for " + i.email + "?",
					"Revoke",
					"",
					"danger",
				),
			],
		);
	}
	root.append(list);
}
function accept() {
	const form = node("form");
	form.append(
		node("h1", "Join a workspace"),
		note(
			"Enter the email address your invitation was created for. Use your existing member password or choose a new one for your first invitation.",
		),
		note("Accepting signs this browser in as the invited member."),
	);
	const address = field(form, "Invited email address", "email");
	const password = field(
		form,
		"Member password · at least 12 characters",
		"password",
	);
	form.append(node("button", "Accept invitation", "btn primary"));
	form.onsubmit = (e) => {
		e.preventDefault();
		post("accept", {
			email: address.value,
			password: password.value,
			invitation,
		});
	};
	if (state.identity.provider) {
		const identity = node(
			"button",
			"Accept with identity provider",
			"btn secondary",
		);
		identity.type = "button";
		identity.onclick = () => post("identity", { invitation });
		form.append(identity);
	}
	root.replaceChildren(form);
}
try {
	const r = await fetch("/api/state");
	if (!r.ok) throw Error();
	state = await r.json();
	if (invitation) accept();
	else if (state.authenticated) show();
	else location.replace("/");
} catch {
	feedback.textContent = "Could not load this workspace. Reload to try again.";
}
