// Adapted from Noodle Seed's website bootstrap. This standalone widget is scoped
// to the public edge that served its script. It never receives service credentials.
(() => {
	"use strict";
	const script = document.currentScript;
	const embed = script?.dataset.embedId;
	const page = script?.dataset.page === "true";
	if (!script?.src || !embed || !/^[a-zA-Z0-9_-]{1,128}$/.test(embed)) return;
	const edge = new URL(script.src, document.baseURI).origin;
	const endpoint = edge + "/api/live/" + encodeURIComponent(embed);

	function mount() {
		if (document.querySelector("uno-assistant")) return;
		const host = document.createElement("uno-assistant");
		const root = host.attachShadow({ mode: "open" });
		const node = (name, cls, label = "") => {
			const element = document.createElement(name);
			element.className = cls;
			element.textContent = label;
			return element;
		};
		const button = (cls, label) => {
			const b = node("button", cls, label);
			b.type = "button";
			return b;
		};
		const style = node("style", "");
		if (script.nonce) style.nonce = script.nonce;
		style.textContent = `
      :host {
        all:initial; color-scheme:light; position:fixed; z-index:2147483000;
        --ink:#0d0d0d; --paper:#fff; --warm:#fffaf5; --surface:#f7f7f7; --line:#e8e8e8;
        --rose:#ffb6c9; --cream:#ffe3b3; --cobalt:#173cc4; --muted:#5d5d5d;
        --pad:clamp(10px,3.5vw,24px);
        right:max(var(--pad),env(safe-area-inset-right));
        bottom:max(var(--pad),env(safe-area-inset-bottom));
        font:400 16px/1.48 Geist, 'Geist Sans', system-ui, sans-serif;
        text-align:start; color:var(--ink); overflow-wrap:anywhere; -webkit-text-size-adjust:100%;
      }
      *,*::before,*::after { box-sizing:border-box }
      [hidden] { display:none!important }
      button,textarea { font:inherit; color:inherit; border:none }
      button { min-height:44px; padding:10px 17px; border-radius:99px; cursor:pointer;
        color:var(--paper); background:var(--ink); font-weight:550; font-size:.94em }
      button:enabled:hover { background:#303030 }
      button:disabled { cursor:default; opacity:.6 }
      :focus-visible { outline:3px solid var(--cobalt); outline-offset:2px }
      .launch { display:flex; gap:12px; align-items:center; padding:14px 22px; min-height:54px;
        box-shadow:0 3px 7px #0001,0 10px 32px #0002; max-width:calc(100vw - 2 * var(--pad)) }
      .launch,.launch:enabled:hover { color:var(--launcher-text); background:var(--launcher);
        border:1px solid #0002; text-align:start }
      .launch:enabled:hover { box-shadow:0 4px 9px #0002,0 12px 36px #0003 }
      .launch::before { content:''; flex:none; width:11px; height:11px; border-radius:50%;
        background:currentColor; opacity:.85 }
      .card { background:var(--paper); border:1px solid var(--line);
        box-shadow:0 16px 66px #0002,0 3px 10px #0001; border-radius:28px;
        width:min(400px, calc(100vw - 2 * var(--pad))); height:min(556px, calc(var(--view,100dvh) - 2 * var(--pad)));
        display:flex; flex-direction:column; overflow:auto; overscroll-behavior:contain }
      .head,.actions,.form { display:flex; align-items:center; gap:10px; justify-content:space-between }
      .head { padding:12px 14px 12px 21px; border-bottom:1px solid var(--line);
        position:sticky; top:0; flex:none; z-index:1; background:var(--paper) }
      .title { font-size:1.05em; font-weight:610; letter-spacing:-.025em; margin:0;
        overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical }
      .close { flex:none }
      .close,.withdraw { background:var(--surface); color:var(--ink); padding-inline:14px; font-size:.875em }
      .close:enabled:hover,.withdraw:enabled:hover { background:var(--line) }
      .welcome { padding:24px 22px; margin:auto 0; display:flex; flex-direction:column; gap:18px;
        flex:0 1 auto; overflow:auto; min-height:0; overscroll-behavior:contain }
      .welcome > * { flex:none }
      .explain:focus-visible,.log:focus-visible,.welcome:focus-visible { outline-offset:-4px }
      .intro { border-radius:20px; padding:25px 20px; background:linear-gradient(115deg, var(--warm),var(--cream) 69%,var(--rose));
        font-size:1.63em; line-height:1.13; font-weight:570; letter-spacing:-.045em; margin:0 }
      .explain { margin:0; white-space:pre-wrap }
      .chat { flex:1; min-height:min-content; display:flex; flex-direction:column }
      .log { flex:1 1 0; min-height:76px; overflow:auto; overscroll-behavior:contain;
        padding:18px; display:flex; flex-direction:column; gap:14px }
      .row { flex:none; max-width:93%; white-space:pre-wrap }
      .visitor { align-self:flex-end; padding:11px 16px; border-radius:19px 19px 4px; background:var(--surface) }
      .response { align-self:flex-start; padding:0 3px }
      .suggestions { display:flex; flex:none; flex-direction:column; align-items:flex-start; gap:8px;
        padding:1px 3px 6px; width:100% }
      .suggestion { background:var(--paper); color:var(--ink); border:1px solid #a4a4a4;
        max-width:100%; font-size:1em; text-align:start; border-radius:22px; padding:9px 15px;
        line-height:1.35; font-weight:500; white-space:pre-wrap; overflow-wrap:anywhere }
      .suggestion:enabled:hover { background:var(--surface); border-color:var(--ink) }
      .sub { font-size:.83em; color:var(--muted); display:block; margin-top:5px; line-height:1.5 }
      a { color:var(--cobalt); text-decoration:underline; text-underline-offset:3px }
      .form { margin:6px 13px 0; border:1px solid #8a8a8a; border-radius:28px; padding:5px 5px 5px 14px }
      .form:focus-within { outline:2px solid var(--cobalt); outline-offset:1px }
      .input { background:transparent; flex:1; min-width:0; padding:5px 0; font-size:1em;
        resize:none; max-height:clamp(46px,22dvh,136px); overflow-y:auto }
      .input:focus { outline:none }
      .actions { padding:7px 14px 12px 20px; flex-wrap:wrap; gap:2px 8px }
      .actions,.form { flex:none }
      .withdraw { background:transparent; color:var(--muted); text-decoration:underline; padding-inline:9px }
      .credit { font-size:.875em; color:var(--muted) }
      .status { margin:0; padding:0 20px; flex:none; font-size:.91em; color:var(--muted) }
      .status:not(:empty) { padding-block:8px }
      .status[data-error] { color:#9c1238 }

      .contact-toggle {background:var(--surface); color:var(--ink); font-size:.875em; padding-inline:14px}
      .contact-toggle:enabled:hover {background:var(--line)}
      .contact {flex:1 1 0; min-height:110px; width:min(100%,530px); margin-inline:auto; overflow:auto;
        overscroll-behavior:contain; padding:18px 20px 24px; scroll-padding-block:16px}
      .shop-view {display:flex;flex-direction:column;gap:14px;overflow-wrap:anywhere}
      .shop-view > * {flex-shrink:0;min-width:0}
      .shop-view .contact-field {margin-top:6px}
      .shop-view .contact-summary {margin:0}
      .shop-view .power-form {display:grid;gap:10px;margin-block:10px}
      .shop-view .contact-toggle {max-width:100%;white-space:normal;overflow-wrap:anywhere;text-align:start}
      .contact-heading {font-size:1.46em; line-height:1.25; font-weight:580; letter-spacing:-.035em; margin:0 0 16px}
      .contact-heading:focus,.contact-feedback:focus {outline:none}
      .contact-label {display:block; font-size:.9em; font-weight:540; margin:0 0 5px}
      .contact-field {display:block; background:var(--paper); font:inherit; color:var(--ink);
        width:100%; min-width:0; min-height:44px; border:1px solid #8a8a8a; padding:9px 12px;
        border-radius:12px; margin:0 0 13px; resize:vertical}
      .power-body {display:grid; gap:12px; min-width:0; grid-template-columns:minmax(0,1fr)}
      .power-body .contact-toggle {text-align:start; justify-self:start; max-width:100%; overflow-wrap:anywhere}
      .power-form {display:block; min-width:0}
      .power-item {min-width:0; padding-block:6px; border-bottom:1px solid var(--line)}
      .power-badge {justify-self:start; border-radius:24px; padding:4px 10px; font-size:.84em; background:var(--surface)}
      .power-kicker,.power-detail {margin:4px 0; font-size:.91em; color:var(--muted)}
      .power-link {min-height:44px; display:inline-flex; align-items:center; overflow-wrap:anywhere}
      .power-answer {min-width:0}
      .power-form .power-review-list {display:grid; grid-template-columns:minmax(0, 2fr) minmax(0, 3fr); margin-bottom:0; gap:10px; align-items:baseline; padding:12px}
      .power-review-list .contact-label {margin:0; overflow-wrap:anywhere}
      .power-form .contact-heading {margin-bottom:8px}
      .power-form .contact-next {padding-inline:12px}
      .power-form .contact-controls {margin-top:10px}
      .contact-controls {display:flex; gap:8px; align-items:center; justify-content:flex-end; flex-wrap:wrap; margin-top:16px}
      .contact-summary {margin:0 0 18px; padding:14px; background:var(--surface); border-radius:16px}
      .contact-answer {white-space:pre-wrap; margin:0; font-size:.95em; overflow-wrap:anywhere}
      .contact-answer+.contact-label {margin-top:12px}
      .contact-consent {display:flex; align-items:flex-start; gap:10px; font-size:.9em; cursor:pointer}
      .contact-permit {margin:2px 0 0; width:18px; height:18px; flex:none; accent-color:var(--ink)}
      .contact-feedback {margin:0; line-height:1.5}
      .contact-feedback:not(:empty) {margin-top:14px}
      .contact-feedback[data-error] {color:#9c1238}
      .contact-next {max-width:100%; overflow-wrap:anywhere}
      @media(max-width:360px){.contact {padding:14px}.contact-toggle,.withdraw {padding-inline:8px}}
      @media(max-height:380px) {
        .head { padding-block:4px } .actions { padding-block:2px }
        .welcome { padding:12px 18px; gap:12px } .intro { padding:13px 16px; font-size:1.25em }
        .log { padding-block:10px } .credit { display:none } .withdraw { margin-inline-start:auto }
      }
      @media(forced-colors:active){button,.form,.card{border:1px solid ButtonText}}
    `;
		if (!page)
			style.textContent += `
        .contact { padding-block:12px; }
        .contact-heading { font-size:1.3em; margin-bottom:9px; }
        .contact-field { padding-block:7px; margin-bottom:7px; }
        .contact-label { margin-bottom:3px; }
        textarea.contact-field { height:4em; }
        .contact-controls { margin-top:8px; }
        .contact-summary { padding:12px; margin-bottom:14px; }
        @media(max-height:520px) {
          .contact {padding-block:8px}
          .contact-heading {margin-bottom:6px}
          .contact-field {margin-bottom:6px}
        }
      `;
		// Full-page mode follows the published assistant layout. It shares the
		// visitor transport and consent state with the floating widget.
		if (page)
			style.textContent += `
        :host {
            position:fixed; inset:auto 0 0; height:var(--view,100dvh);
            background:var(--uno-page-background,#fff); z-index:auto;
            --gutter:max(17px,env(safe-area-inset-left),env(safe-area-inset-right));
        }
        .card { width:100%; height:100%; background:transparent; box-shadow:none; border:0; border-radius:0;
            padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom) }
        .head { border:0; background:transparent; padding:18px max(var(--gutter),3vw); align-items:center;
            justify-content:flex-start; position:static; min-height:72px }
        .head::before { content:''; flex:none; width:16px; height:16px; border-radius:50%;
            background:var(--launcher); box-shadow:inset 0 0 0 1px #0001 }
        .title { font-size:1.125em; font-weight:540 }
        .credit { margin-inline-start:auto; flex:none }
        .welcome { width:min(100%,620px); margin:auto; align-items:center; text-align:center;
            padding:24px var(--gutter); gap:20px }
        .intro { font-size:clamp(2em,4vw,2.75em); line-height:1.15; font-weight:510;
            background:none; padding:0; text-wrap:balance }
        .explain { line-height:1.65; color:#363636; max-width:46ch; text-wrap:pretty }
        .accept { min-height:48px; padding:12px 25px; font-size:1em; margin-top:7px }
        .status { text-align:center; width:min(100%,760px); margin-inline:auto }
        .status:not(:empty) {padding:12px var(--gutter)}
        .chat { width:min(100%,808px); margin-inline:auto }
        .contact { margin-block:auto; flex:0 1 auto; padding-inline:var(--gutter) }
        .contact-heading { font-size:clamp(1.6em,3.5vw,2em) }
        .log { padding:18px var(--gutter); gap:24px }
        .log:focus-visible { outline:2px solid var(--cobalt); border-radius:16px }
        .log[data-start] .response { width:min(100%,640px); max-width:100%; margin:auto auto 0;
            text-align:center; font-size:clamp(1.5em,3vw,2em); font-weight:460;
            line-height:1.28; letter-spacing:-.035em; text-wrap:balance }
        .log[data-start]::after { content:''; flex:none; margin-bottom:auto }
        .suggestions { flex-flow:row wrap; justify-content:center; gap:10px; max-width:660px; margin-inline:auto }
        .suggestion { border-color:#b5b5b5; background:#ffffffc9 }
        .row { line-height:1.6; max-width:88% }
        .visitor { background:#eee }
        .form { margin:6px var(--gutter) 0; gap:15px; padding:8px 8px 8px 21px; background:#fff;
            border-radius:31px; box-shadow:0 3px 12px #17171708, 0 6px 28px #17171706 }
        .send { padding-inline:21px }
        .actions { justify-content:flex-end; padding:4px var(--gutter) 12px }
        @media(max-width:430px) {
            .head { min-height:60px; padding-block:12px }
            .suggestions { align-items:center; flex-direction:column; flex-wrap:nowrap; gap:8px }
            .actions { padding-bottom:4px }
            .intro { font-size:2em }
        }
        @media(max-height:400px) {
            .head { min-height:42px; padding-block:6px }
            .welcome { padding-block:12px; gap:10px }
            .intro { font-size:1.5em }
            .actions { padding-block:0 }
            .log { gap:10px; padding-block:8px }
            .log[data-start] .response { font-size:1.25em }
        }
        @media(forced-colors:active){.head::before{border:1px solid ButtonText}}
        `;
		style.textContent += `
:host([data-theme=dark]) {--ink:#fbf9f7;--paper:#151515;--surface:#2c2e32;--line:#434448;--muted:#c1c5cb;--cobalt:#a9c7ff;--warm:#2b1b23;--cream:#554028;--rose:#64384b;color-scheme:dark}
@media(prefers-color-scheme:dark){:host([data-theme=auto]) {--ink:#fbf9f7;--paper:#151515;--surface:#2c2e32;--line:#434448;--muted:#c1c5cb;--cobalt:#a9c7ff;--warm:#2b1b23;--cream:#554028;--rose:#64384b;color-scheme:dark}}
:host([data-side=left]){left:max(var(--pad),env(safe-area-inset-left));right:auto}
:host([data-theme]) .explain{color:var(--ink)}
:host([data-theme]) .accept:enabled:hover,:host([data-theme]) .send:enabled:hover{color:var(--ink);background:var(--surface)}
:host([data-theme]) .contact-field{background:var(--paper);color:var(--ink)}
:host([data-theme]) .status[data-error]{color:var(--ink)}
:host([data-finish=paper]) .card {background-color:var(--paper);background-image:radial-gradient(circle at top right,color-mix(in srgb,var(--rose) 35%,transparent),transparent 56%),radial-gradient(circle at bottom left,color-mix(in srgb,var(--cream) 28%,transparent),transparent 55%)}
:host([data-finish=glass]) .card {background:color-mix(in srgb,var(--paper) 92%,transparent);backdrop-filter:blur(22px) saturate(1.1)}
:host([data-standalone][data-theme=dark]){background:var(--paper)}
@media(prefers-color-scheme:dark){:host([data-standalone][data-theme=auto]){background:var(--paper)}}
.identity {width:32px;height:32px;object-fit:contain;flex:none;border-radius:50%;background:white}
.head .identity:not([hidden])+.title {margin-inline-end:auto}
:host([data-logo]) .head::before,:host([data-logo]) .launch::before{display:none}
:host([data-compact]) .launch{width:56px;height:56px;justify-content:center;padding:4px}
:host([data-compact]) .identity{width:38px;height:38px}
.launch{overflow-wrap:anywhere;max-width:min(25em,calc(100vw - 2 * var(--pad)));margin-left:auto}
:host([data-side=left]) .launch{margin-left:0;margin-right:auto}
.quiet {margin-block-end:10px;display:flex;align-items:center;gap:2px;max-width:min(310px,calc(100vw - 2 * var(--pad)));max-height:45dvh;overflow:auto;background:var(--paper);border:1px solid var(--line);border-radius:22px;padding:4px 6px;box-shadow:0 4px 20px #0002}
.quiet-copy,.quiet-close,.quiet-copy:enabled:hover,.quiet-close:enabled:hover {background:transparent;color:var(--ink);min-height:44px;font-size:15px;text-align:start;font-weight:500;overflow-wrap:anywhere;padding:10px}
.quiet-close {font-size:13px;text-decoration:underline;color:var(--muted)}
.quiet-copy:focus-visible,.quiet-close:focus-visible {outline-offset:-3px}
.quiet[data-follow]{box-shadow:0 7px 32px #0002;border-color:transparent}
@media(prefers-reduced-motion:no-preference) and (forced-colors:none){.quiet:not([data-follow]){animation:once .26s ease-out both}@keyframes once{from{transform:translateY(4px);opacity:.1}to{transform:none;opacity:1}}}
`;

		// Use the script's optional color before the first open, keeping the config
		// request lazy. The published version becomes authoritative on load.
		function launcherColor(value) {
			if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) return;
			const [red, green, blue] = value
				.slice(1)
				.match(/../g)
				.map((hex) => {
					const n = Number.parseInt(hex, 16) / 255;
					return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
				});
			// Choose the higher of the WCAG black and white contrast ratios.
			const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
			host.style.setProperty("--launcher", value);
			host.style.setProperty(
				"--launcher-text",
				(luma + 0.05) ** 2 >= 0.0525 ? "#000" : "#fff",
			);
		}
		launcherColor("#ed285d");
		launcherColor(script.dataset.idleColor);
		const trigger = button("launch", "Ask a question");
		trigger.setAttribute("aria-expanded", "false");
		trigger.setAttribute("aria-controls", "uno-chat");
		const card = node("section", "card");
		card.id = "uno-chat";
		card.setAttribute("role", page ? "main" : "dialog");
		card.setAttribute("aria-labelledby", "uno-title");
		card.hidden = true;
		const header = node("header", "head");
		const title = node(page ? "h1" : "h2", "title", "Assistant");
		title.id = "uno-title";
		const close = button("close", "Close");
		header.append(title);
		const credit = node("span", "credit", "Powered by Uno");
		header.append(page ? credit : close);
		const welcome = node("div", "welcome");
		welcome.tabIndex = 0;
		welcome.setAttribute("role", "region");
		welcome.setAttribute("aria-label", "Privacy notice");
		const intro = node("p", "intro", "Before we chat");
		const notice = node("p", "explain");
		notice.id = "uno-notice";
		notice.dir = "auto";
		const accept = button("accept", "Agree and continue");
		accept.setAttribute("aria-describedby", notice.id);
		welcome.append(intro, notice, accept);
		const resumeChat = button("contact-toggle", "Agree and resume this chat");
		resumeChat.hidden = true;
		resumeChat.setAttribute("aria-describedby", notice.id);
		welcome.append(resumeChat);
		// The first-party page can recover text only. No forms, actions or chat content
		// are serialized in the browser, and a new activation cannot resume a session.
		const resumeKey = "uno:web:" + embed;
		const firstParty = page && location.origin === edge;
		function rememberSession(value) {
			if (!firstParty) return;
			try {
				if (value && handoffEnabled)
					sessionStorage.setItem(
						resumeKey,
						JSON.stringify({ version: versionId, id: value }),
					);
				else sessionStorage.removeItem(resumeKey);
			} catch {}
		}
		function lastSession() {
			if (!firstParty || !handoffEnabled) return;
			try {
				const prior = JSON.parse(sessionStorage.getItem(resumeKey));
				if (prior?.version === versionId && typeof prior.id === "string")
					return prior.id;
			} catch {}
		}
		resumeChat.onclick = async () => {
			const prior = lastSession();
			if (!prior || sessionId || accept.disabled || withdrawing) return;
			accept.disabled = resumeChat.disabled = true;
			try {
				const restored = await request("/handoff", {
					resume: true,
					versionId,
					sessionId: prior,
					consent: true,
				});
				if (!Array.isArray(restored.history) || !restored.history.length)
					throw Error();
				accept.disabled = false;
				beginSession(prior);
				interacted = true;
				handoffMode = restored.mode;
				handoffRevision = restored.revision;
				cursor = restored.cursor;
				suggestions.remove();
				log.removeAttribute("data-start");
				for (const entry of restored.history) {
					if (entry.role === "visitor") add("visitor", entry.text);
					else
						add(
							"response",
							entry.role === "team" ? "Team · " + entry.text : entry.text,
						);
				}
				if (handoffMode !== "assistant") {
					if (contact) contact.toggle.disabled = true;
					add("response", "Automated replies are paused for the team.");
				}
				log.scrollTop = log.scrollHeight;
				input.focus();
				void updates();
			} catch (error) {
				if ([403, 404, 409].includes(error.status)) {
					rememberSession(null);
					resumeChat.hidden = true;
				}
				say(
					"Couldn’t restore this chat. Check your connection or start a new chat.",
					true,
				);
			} finally {
				accept.disabled = resumeChat.disabled = false;
			}
		};
		const chat = node("div", "chat");
		const log = node("div", "log");
		log.tabIndex = 0;
		log.setAttribute("role", "log");
		log.setAttribute("aria-label", "Conversation");
		log.setAttribute("aria-relevant", "additions");
		const form = node("form", "form");
		const suggestions = node("div", "suggestions");
		suggestions.setAttribute("role", "group");
		suggestions.setAttribute("aria-label", "Suggested questions");
		const input = node("textarea", "input");
		input.rows = 1;
		input.dir = "auto";
		input.placeholder = "Ask a question";
		input.setAttribute("aria-label", "Your question");
		input.maxLength = 2000;
		input.autocomplete = "off";
		const send = button("send", "Send");
		send.type = "submit";
		form.append(input, send);
		const actions = node("footer", "actions");
		const withdraw = button("withdraw", "Withdraw consent");
		if (!page) actions.append(credit);
		actions.append(withdraw);
		const status = node("p", "status");
		status.setAttribute("role", "status");
		chat.append(log, form, actions);
		chat.hidden = true;
		card.append(header, welcome, status, chat);
		root.append(style);
		if (!page) root.append(trigger);
		root.append(card);
		document.body.append(host);

		let greeting;
		let prompts = [];
		let versionId;
		let sessionId;
		const previousQuestions = [];
		let sending;
		let interacted = false;
		let contactEnabled = false;
		let shopData, shopHelper, shopController;
		const shopButton = button("contact-toggle", "Shop");
		shopButton.hidden = true;
		shopButton.setAttribute("aria-expanded", "false");
		const storeView = node("section", "contact shop-view");
		storeView.hidden = true;
		storeView.id = "uno-store";
		storeView.setAttribute("aria-label", "Store");
		shopButton.setAttribute("aria-controls", storeView.id);
		chat.insertBefore(storeView, actions);
		actions.insertBefore(shopButton, withdraw);
		function closeShop() {
			if (storeView.hidden && !shopController) return;
			shopController?.abort();
			shopController = undefined;
			shopHelper?.close();
			shopHelper = undefined;
			storeView.hidden = true;
			shopButton.textContent = "Shop";
			shopButton.setAttribute("aria-expanded", "false");
			if (contact) contact.toggle.hidden = false;
			form.hidden = log.hidden = false;
			shopButton.disabled = handoffMode !== "assistant";
		}
		async function openShop(product) {
			if (
				!shopData ||
				!sessionId ||
				sending ||
				withdrawing ||
				shopController ||
				handoffMode !== "assistant"
			)
				return;
			const current = sessionId;
			if (contact && !contact.panel.hidden) contact.back();
			const controller = new AbortController();
			shopController = controller;
			shopButton.disabled = true;
			try {
				const { storePanel } = await import(edge + "/shop.js");
				if (
					controller.signal.aborted ||
					sessionId !== current ||
					withdrawing ||
					sending ||
					handoffMode !== "assistant" ||
					(contact && !contact.panel.hidden)
				)
					return;
				shopHelper = storePanel(storeView, shopData, async (payload) => {
					if (
						current !== sessionId ||
						storeView.hidden ||
						withdrawing ||
						handoffMode !== "assistant"
					)
						throw Error("Shop unavailable.");
					interacted = true;
					return request(
						"/shop",
						{ ...payload, consent: true, sessionId, versionId },
						controller.signal,
					);
				});
				if (contact) contact.toggle.hidden = true;
				form.hidden = log.hidden = true;
				storeView.hidden = false;
				shopButton.setAttribute("aria-expanded", "true");
				shopButton.textContent = "Back to chat";
				if (product) await shopHelper.detail(product.id, product.variantId);
				else shopHelper.start();
			} catch {
				if (!controller.signal.aborted)
					say("The store could not open. Try again.", true);
			} finally {
				if (storeView.hidden && shopController === controller)
					shopController = undefined;
				shopButton.disabled = handoffMode !== "assistant";
			}
		}
		shopButton.onclick = () => {
			if (storeView.hidden) void openShop();
			else {
				closeShop();
				shopButton.focus();
			}
		};
		function shopResults(matches) {
			if (!shopData || !Array.isArray(matches) || handoffMode !== "assistant")
				return;
			const group = node("div", "suggestions");
			for (const product of matches.slice(0, 4)) {
				if (!product || typeof product.title !== "string") continue;
				const b = button("suggestion", "View options · " + product.title);
				b.onclick = () => openShop(product);
				group.append(b);
			}
			log.append(group);
		}

		let powerData;
		// Poll only after a retained visitor turn. Never restore or replay a form.
		let handoffEnabled = false,
			handoffMode = "assistant",
			handoffRevision = 0,
			cursor = "0",
			handoffTimer,
			pollController;
		const teamButton = button("contact-toggle", "Talk to a person");
		teamButton.hidden = true;
		actions.insertBefore(teamButton, withdraw);
		function stopUpdates() {
			clearTimeout(handoffTimer);
			pollController?.abort();
			pollController = undefined;
			handoffMode = "assistant";
			cursor = "0";
			handoffRevision = 0;
			teamButton.hidden = true;
			teamButton.textContent = "Talk to a person";
		}
		async function updates(requestTeam = false) {
			if (!sessionId || !handoffEnabled || withdrawing || !host.isConnected)
				return;
			clearTimeout(handoffTimer);
			if (pollController) {
				if (!requestTeam) return;
				pollController.abort();
			}
			if (!requestTeam && (document.hidden || card.hidden)) {
				handoffTimer = setTimeout(() => updates(), 5500);
				return;
			}
			const controller = (pollController = new AbortController());
			const before = sessionId;
			let again = true;
			if (requestTeam) teamButton.disabled = true;
			try {
				const data = await request(
					"/handoff",
					{
						sessionId,
						versionId,
						consent: true,
						after: cursor,
						requestTeam,
						revision: handoffRevision,
					},
					controller.signal,
				);
				if (controller.signal.aborted || before !== sessionId || withdrawing)
					return;
				if (
					!["assistant", "team", "requested"].includes(data.mode) ||
					!Array.isArray(data.replies)
				)
					throw Error();
				const previous = handoffMode;
				handoffMode = data.mode;
				if (handoffMode !== "assistant") closeShop();
				shopButton.disabled = handoffMode !== "assistant";
				handoffRevision = data.revision;
				if (contact) {
					if (handoffMode !== "assistant" && !contact.panel.hidden && !sending)
						contact.back();
					contact.toggle.disabled = !!sending || handoffMode !== "assistant";
				}
				teamButton.hidden = false;
				teamButton.textContent =
					data.mode === "assistant"
						? "Talk to a person"
						: data.mode === "team"
							? "Team chat · Check replies"
							: "Requested · Check replies";
				for (const entry of data.replies) {
					if (
						typeof entry.text !== "string" ||
						typeof entry.cursor !== "string"
					)
						continue;
					cursor = entry.cursor;
					add("response", "Team · " + entry.text);
				}
				if (data.mode !== previous) {
					previousQuestions.length = 0;
					if (data.mode === "requested")
						add(
							"response",
							"The team has your request. Automated answers are paused. Keep this chat open to receive a reply.",
						);
					if (data.mode === "team")
						add("response", "A team member has taken over this chat.");
					if (data.mode === "assistant")
						add("response", "The assistant will answer your next question.");
				}
				if (requestTeam && !sending) say();
			} catch (e) {
				if (controller.signal.aborted || before !== sessionId) return;
				if ([403, 404, 409].includes(e.status) && !requestTeam) {
					again = false;
					teamButton.hidden = true;
					say(
						"This chat is no longer current. Withdraw consent to start again.",
						true,
					);
				} else if (requestTeam || handoffMode !== "assistant")
					say("Couldn’t check team replies. We’ll try again.", true);
			} finally {
				if (pollController === controller) {
					pollController = undefined;
					teamButton.disabled = false;
					if (again && sessionId === before && !withdrawing)
						handoffTimer = setTimeout(
							() => updates(),
							handoffMode === "assistant" ? 9500 : 3500,
						);
				}
			}
		}
		teamButton.onclick = () => {
			if (!sending && !withdrawing) void updates(handoffMode === "assistant");
		};

		let contactAttempted = false;
		let contact;
		let withdrawing = false;
		function draftChanged() {
			suggestions.hidden = !!input.value;
			input.style.height = "auto";
			input.style.height = input.scrollHeight + "px";
		}
		input.oninput = draftChanged;
		input.onkeydown = (event) => {
			if (
				event.key === "Enter" &&
				!event.shiftKey &&
				!event.isComposing &&
				event.keyCode !== 229
			) {
				event.preventDefault();
				if (!event.repeat) form.requestSubmit();
			}
		};
		function say(text = "", error = false) {
			status.toggleAttribute("data-error", error);
			status.textContent = text;
		}
		function add(cls, text, sources = [], citations = []) {
			const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 38;
			const item = node("div", "row " + cls);
			item.setAttribute(
				"aria-label",
				cls === "visitor" ? "You" : title.textContent,
			);
			item.dir = "auto";
			// Product links are separate from FAQ and model text. Never render supplied HTML.
			for (const [i, line] of text.split("\n").entries()) {
				if (i) item.append("\n");
				if (
					sources.includes("Shopify storefront") &&
					/^https:\/\/[^\s]+$/.test(line) &&
					URL.canParse(line)
				) {
					const url = new URL(line);
					const link = node("a", "", "View product");
					link.href = url.href;
					link.target = "_blank";
					link.rel = "noopener noreferrer";
					item.append(link);
				} else item.append(line);
			}
			if (sources.length)
				item.append(
					node("small", "sub", "Source \u00b7 " + sources.join(" \u00b7 ")),
				);
			if (Array.isArray(citations)) {
				const seen = new Set();
				for (const ref of citations.slice(0, 8)) {
					if (
						!ref ||
						typeof ref.title !== "string" ||
						!sources.includes(ref.title) ||
						!ref.url ||
						!URL.canParse(ref.url)
					)
						continue;
					const u = new URL(ref.url);
					if (
						u.protocol !== "https:" ||
						u.username ||
						u.password ||
						seen.has(u.href)
					)
						continue;
					seen.add(u.href);
					const a = node("a", "sub", "Read " + ref.title);
					a.href = u.href;
					a.target = "_blank";
					a.rel = "noopener noreferrer";
					item.append(a);
				}
			}
			log.append(item);
			if (atBottom || cls === "visitor") log.scrollTop = log.scrollHeight;
		}
		async function request(path, payload, signal) {
			const response = await fetch(endpoint + path, {
				mode: "cors",
				credentials: "omit",
				redirect: "error",
				cache: "no-store",
				referrerPolicy: "origin",
				signal: signal
					? AbortSignal.any([signal, AbortSignal.timeout(45000)])
					: AbortSignal.timeout(15000),
				...(payload
					? {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify(payload),
						}
					: {}),
			});
			if (!response.ok && path === "/shop") {
				const body = await response.json().catch(() => null);
				throw Error(
					typeof body?.error === "string"
						? body.error
						: "The store did not confirm the request. Check your cart.",
				);
			}
			if (!response.ok)
				throw Object.assign(new Error("Request unsuccessful"), {
					status: response.status,
				});
			return response.json();
		}

		// Mount the optional form only after the visitor has accepted the current notice.
		// Keep the draft and the retry identifier only for the lifetime of this session.
		function mountedPowers(data) {
			const panel = node("section", "contact");
			const toggle = button("contact-toggle", "Explore");
			panel.hidden = true;
			panel.id = "uno-powers";
			panel.setAttribute("aria-label", "Offerings and requests");
			toggle.setAttribute("aria-expanded", "false");
			toggle.setAttribute("aria-controls", panel.id);
			chat.insertBefore(panel, actions);
			actions.insertBefore(toggle, withdraw);
			if (!page) credit.hidden = true;
			let helper,
				active = true,
				loading = false,
				retain = false;
			const back = () => {
				if (!active || sending || withdrawing) return;
				panel.hidden = true;
				log.hidden = form.hidden = false;
				toggle.textContent = helper?.uncertain ? "Check receipt" : "Explore";
				toggle.setAttribute("aria-expanded", "false");
				toggle.focus();
				retain = true;
			};
			const dispatch = async (payload) => {
				if (
					!active ||
					sending ||
					withdrawing ||
					!sessionId ||
					!versionId ||
					panel.hidden ||
					handoffMode !== "assistant"
				)
					throw Error("Request unavailable");
				interacted = true;
				if (payload.operation === "confirm") contactAttempted = true;
				const controller = new AbortController();
				sending = controller;
				toggle.disabled = true;
				try {
					return await request(
						"/contact",
						{ ...payload, sessionId, versionId, consent: true },
						controller.signal,
					);
				} finally {
					if (sending === controller) {
						sending = undefined;
						toggle.disabled = false;
					}
				}
			};
			async function open(action) {
				if (
					!active ||
					loading ||
					withdrawing ||
					sending ||
					!sessionId ||
					handoffMode !== "assistant"
				)
					return;
				if (!helper) {
					loading = true;
					say("Opening options…");
					try {
						const mod = await import(edge + "/power-flow.js");
						if (
							!active ||
							withdrawing ||
							sending ||
							!sessionId ||
							handoffMode !== "assistant"
						)
							return;
						helper = mod.requestFlow(panel, data, dispatch, {
							onExit() {
								retain = false;
								back();
								retain = false;
							},
						});
					} catch {
						if (active) say("Unable to open these options. Try again.", true);
						return;
					} finally {
						loading = false;
					}
				}
				say();
				panel.hidden = false;
				log.hidden = form.hidden = true;
				toggle.textContent = "Back to chat";
				toggle.setAttribute("aria-expanded", "true");
				if (!action && retain) helper.focus();
				else helper.open(action);
				retain = false;
			}
			toggle.onclick = () => (panel.hidden ? open() : back());
			function suggest(list) {
				if (!Array.isArray(list) || !active) return;
				const group = node("div", "suggestions");
				for (const entry of list) {
					const found = [...data.forms, ...data.offerings].find(
						(o) => o.id === entry.id,
					);
					if (!found) continue;
					const label = entry.offeringId
						? found.title +
							" · " +
							(data.offerings.find((o) => o.id === entry.offeringId)?.title ||
								"")
						: found.title;
					const choice = button("suggestion", label);
					choice.onclick = () => open(entry);
					group.append(choice);
				}
				if (group.childElementCount) {
					const scroll =
						log.scrollHeight - log.scrollTop - log.clientHeight < 38;
					log.append(group);
					if (scroll) log.scrollTop = log.scrollHeight;
				}
			}
			return {
				panel,
				toggle,
				back,
				suggest,
				focus: () => helper?.focus(),
				clear() {
					active = false;
					helper?.clear();
					panel.remove();
					toggle.remove();
					log.hidden = form.hidden = false;
					if (!page) credit.hidden = false;
				},
			};
		}

		function contactFlow() {
			const toggle = button("contact-toggle", "Contact us");
			const panel = node("form", "contact");
			panel.id = "uno-contact";
			panel.setAttribute("aria-labelledby", "uno-contact-heading");
			toggle.setAttribute("aria-controls", panel.id);
			toggle.setAttribute("aria-expanded", "false");
			panel.hidden = true;
			const heading = node("h2", "contact-heading");
			heading.id = "uno-contact-heading";
			heading.tabIndex = -1;
			const details = node("div", "contact-details");
			const feedback = node("p", "contact-feedback");
			feedback.setAttribute("role", "status");
			feedback.tabIndex = -1;
			const controls = node("div", "contact-controls");
			const edit = button("close", "Edit");
			const next = button("contact-next", "Review message");
			next.type = "submit";
			controls.append(edit, next);
			panel.append(heading, details, feedback, controls);
			const fields = [
				["name", "Name", 80],
				["email", "Email", 254],
				["message", "Message", 2000],
			].map(([key, label, max]) => {
				const control = node(
					key === "message" ? "textarea" : "input",
					"contact-field",
				);
				control.name = key;
				control.id = "uno-contact-" + key;
				control.dir = "auto";
				control.required = true;
				control.maxLength = max;
				if (key === "message") control.rows = 3;
				else control.type = key === "email" ? "email" : "text";
				control.autocomplete = key === "message" ? "off" : key;
				control.oninput = () => control.setCustomValidity("");
				const caption = node("label", "contact-label", label);
				caption.htmlFor = control.id;
				return { control, caption, label };
			});
			const permit = node("input", "contact-permit");
			permit.type = "checkbox";
			permit.required = true;
			const permission = node("label", "contact-consent");
			permission.append(
				permit,
				"I agree to save my contact details and message for 30 days so the team can reply by email.",
			);
			let step = "edit";
			let pending;
			function reset() {
				pending = undefined;
				permit.checked = false;
				for (const { control } of fields) control.value = "";
				details.replaceChildren();
				feedback.textContent = "";
			}
			function focus() {
				if (!card.hidden && !panel.hidden) {
					panel.scrollTop = 0;
					heading.focus({ preventScroll: true });
				}
			}
			function show(stage, message = "") {
				step = stage;
				heading.textContent = {
					edit: "Contact us",
					review: "Review your message",
					received: "Message received",
					stale: "Submission not confirmed",
				}[stage];
				details.replaceChildren();
				feedback.textContent = message;
				feedback.toggleAttribute(
					"data-error",
					!!message && stage !== "received",
				);
				next.hidden = stage === "received" || stage === "stale";
				edit.hidden = stage !== "review";
				if (stage === "edit") {
					for (const { caption, control } of fields)
						details.append(caption, control);
					next.textContent = "Review message";
				} else if (stage === "review") {
					const summary = node("dl", "contact-summary");
					for (const { label, control } of fields) {
						const entry = node("dd", "contact-answer", control.value.trim());
						entry.dir = "auto";
						summary.append(node("dt", "contact-label", label), entry);
					}
					permit.checked = false;
					details.append(summary, permission);
					next.textContent = "Submit message";
				}
				focus();
			}
			function back() {
				if (panel.hidden || sending || withdrawing) return;
				panel.hidden = true;
				log.hidden = form.hidden = false;
				toggle.setAttribute("aria-expanded", "false");
				toggle.textContent =
					step === "received"
						? "View receipt"
						: pending
							? "Review submission"
							: "Contact us";
				toggle.focus();
			}
			toggle.onclick = () => {
				if (sending || withdrawing || !sessionId) return;
				if (!panel.hidden) return back();
				say();
				log.hidden = form.hidden = true;
				panel.hidden = false;
				toggle.textContent = "Back to chat";
				toggle.setAttribute("aria-expanded", "true");
				focus();
			};
			edit.onclick = () => {
				if (!sending && !pending) show("edit");
			};
			panel.onsubmit = async (event) => {
				event.preventDefault();
				if (
					sending ||
					withdrawing ||
					panel.hidden ||
					!sessionId ||
					!versionId ||
					handoffMode !== "assistant"
				)
					return;
				if (step === "edit") {
					for (const { control, label } of fields) {
						if (
							!control.value.trim() ||
							control.value.length > control.maxLength
						) {
							control.setCustomValidity(
								"Enter a valid " + label.toLowerCase() + ".",
							);
							control.reportValidity();
							return;
						}
					}
					show("review");
					return;
				}
				if (step !== "review" || !permit.checked) return;
				// If the response is lost, only an explicit retry may repeat the same payload.
				pending ??= {
					...Object.fromEntries(
						fields.map(({ control }) => [control.name, control.value.trim()]),
					),
					sessionId,
					versionId,
					requestId: crypto.randomUUID(),
					consent: true,
					contactConsent: true,
				};
				const controller = new AbortController();
				sending = controller;
				interacted = true;
				contactAttempted = true;
				next.disabled = toggle.disabled = permit.disabled = true;
				edit.hidden = true;
				feedback.removeAttribute("data-error");
				feedback.textContent = "Submitting your message…";
				try {
					const result = await request("/contact", pending, controller.signal);
					if (sending !== controller) return;
					if (result?.ok !== true) throw new Error();
					reset();
					show(
						"received",
						result.duplicate === true
							? "Your message was already saved. No duplicate was created."
							: "Your message is saved. The team can reply using the email you provided.",
					);
				} catch (error) {
					if (sending !== controller) return;
					if (error.status === 400) {
						pending = undefined;
						show(
							"edit",
							"Check your contact details and message before trying again.",
						);
					} else if ([403, 404, 409].includes(error.status)) {
						reset();
						show(
							"stale",
							"We can’t confirm this request in the current session. Withdraw consent before starting a new session.",
						);
					} else {
						next.textContent = "Retry submission";
						feedback.textContent =
							"We couldn’t confirm receipt. Retrying uses the same request to avoid a duplicate.";
						feedback.setAttribute("data-error", "");
						if (!card.hidden) feedback.focus();
					}
				} finally {
					if (sending === controller) {
						sending = undefined;
						next.disabled = toggle.disabled = false;
						if (!pending) permit.disabled = false;
					}
				}
			};
			show("edit");
			chat.insertBefore(panel, actions);
			actions.insertBefore(toggle, withdraw);
			if (!page) credit.hidden = true;
			return {
				toggle,
				panel,
				back,
				focus,
				clear() {
					reset();
					toggle.remove();
					panel.remove();
					log.hidden = form.hidden = false;
					if (!page) credit.hidden = false;
				},
			};
		}
		const identity = node("img", "identity");
		identity.hidden = true;
		identity.alt = "";

		const quiet = node("div", "quiet"),
			invite = button("quiet-copy", ""),
			dismiss = button("quiet-close", "Dismiss");
		quiet.hidden = true;
		let opened = false,
			dismissed = false,
			followUp = "",
			shownFollowUp = false;
		if (!page) {
			quiet.append(invite, dismiss);
			root.insertBefore(quiet, trigger);
			invite.onclick = () => trigger.click();
			dismiss.onclick = () => {
				dismissed = true;
				quiet.hidden = true;
				trigger.focus({ preventScroll: true });
			};
		}
		function applyBrand(a) {
			if (!a) return;
			if (["light", "dark", "auto"].includes(a.theme))
				host.dataset.theme = a.theme;
			if (["paper", "solid", "glass"].includes(a.material))
				host.dataset.finish = a.material;
			if (page) host.setAttribute("data-standalone", "");
			else host.dataset.side = a.position === "left" ? "left" : "right";
			const label =
				typeof a.label === "string" && a.label.trim() && a.label.length <= 48
					? a.label
					: "Ask a question";
			host.toggleAttribute("data-compact", a.launcher === "compact");
			trigger.textContent = a.launcher === "compact" ? "" : label;
			trigger.setAttribute("aria-label", label);
			const valid =
				typeof a.logo === "string" &&
				a.logo.length <= 150000 &&
				/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(a.logo);
			identity.hidden = !valid;
			host.toggleAttribute("data-logo", valid);
			if (valid) {
				identity.src = a.logo;
				header.prepend(identity);
				trigger.prepend(identity.cloneNode());
			} else {
				identity.removeAttribute("src");
				identity.remove();
			}
		}
		async function offerWelcome(config) {
			if (
				page ||
				opened ||
				dismissed ||
				!config.appearance?.invitations ||
				!host.isConnected ||
				script.dataset.appearance !== "true"
			)
				return;
			const renderId = crypto.randomUUID(),
				version = config.versionId;
			quiet.hidden = false;
			invite.textContent = "…";
			invite.setAttribute("aria-label", "Open assistant");
			try {
				const pair = await request("/welcome", {
					versionId: version,
					renderId,
				});
				if (
					!host.isConnected ||
					version !== versionId ||
					pair.versionId !== version ||
					pair.renderId !== renderId ||
					typeof pair.welcome !== "string" ||
					!pair.welcome.trim() ||
					pair.welcome.length > 160
				)
					throw Error();
				if (typeof pair.followUp === "string" && pair.followUp.length <= 150)
					followUp = pair.followUp;
				if (opened || dismissed || !card.hidden) return;
				invite.removeAttribute("aria-label");
				invite.textContent = pair.welcome;
				quiet.hidden = false;
			} catch {
				quiet.hidden = true;
			}
		}

		async function load() {
			welcome.hidden = false;
			chat.hidden = true;
			accept.disabled = true;
			notice.textContent = "";
			versionId = undefined;
			say("Loading the privacy notice\u2026");
			try {
				const config = await request("");
				if (
					typeof config?.name !== "string" ||
					!config.name.trim() ||
					typeof config.notice !== "string" ||
					!config.notice.trim() ||
					typeof config.versionId !== "string" ||
					!config.versionId ||
					!crypto.randomUUID
				)
					throw new Error();
				title.dir = "auto";
				title.textContent = config.name;
				if (page) document.title = config.name + " · Uno";
				greeting =
					typeof config.greeting === "string" &&
					config.greeting.trim() &&
					config.greeting.length <= 300
						? config.greeting
						: "What would you like to know?";
				prompts = Array.isArray(config.suggestions)
					? [
							...new Set(
								config.suggestions.filter(
									(q) => typeof q === "string" && q.trim() && q.length <= 120,
								),
							),
						].slice(0, 5)
					: [];
				launcherColor(config.idleColor);
				applyBrand(config.appearance);
				notice.textContent = config.notice;
				welcome.scrollTop = 0;
				versionId = config.versionId;
				void offerWelcome(config);
				contactEnabled = config.contact === true;
				shopData = config.shop || null;
				powerData =
					Array.isArray(config.powers?.forms) &&
					Array.isArray(config.powers?.offerings)
						? config.powers
						: null;
				handoffEnabled = config.handoff === true;
				resumeChat.hidden = !lastSession();
				accept.textContent = "Agree and continue";
				say();
			} catch {
				say(
					"Unable to open this assistant. Check the connection and try again.",
					true,
				);
				accept.textContent = "Try again";
			} finally {
				accept.disabled = false;
			}
		}
		function viewport() {
			const view = window.visualViewport;
			if (!view || card.hidden) return;
			host.style.setProperty("--view", view.height + "px");
			const offset = Math.max(0, innerHeight - view.height - view.offsetTop);
			host.style.bottom = page
				? offset + "px"
				: "calc(max(var(--pad), env(safe-area-inset-bottom)) + " +
					offset +
					"px)";
		}
		trigger.onclick = () => {
			opened = true;
			quiet.hidden = true;
			card.hidden = false;
			trigger.hidden = true;
			trigger.setAttribute("aria-expanded", "true");
			viewport();
			window.visualViewport?.addEventListener("resize", viewport);
			window.visualViewport?.addEventListener("scroll", viewport);
			if (!sessionId && !versionId && !accept.disabled) void load();
			if (!storeView.hidden) storeView.querySelector("h3")?.focus();
			else if (contact && !contact.panel.hidden) contact.focus();
			else if (!page)
				(sessionId && !input.disabled ? input : close).focus({
					preventScroll: true,
				});
		};
		close.onclick = () => {
			if (!dismissed && followUp && !shownFollowUp && !page) {
				invite.textContent = followUp;
				invite.removeAttribute("aria-label");
				quiet.hidden = false;
				quiet.setAttribute("data-follow", "");
				shownFollowUp = true;
			}
			window.visualViewport?.removeEventListener("resize", viewport);
			window.visualViewport?.removeEventListener("scroll", viewport);
			host.style.removeProperty("bottom");
			trigger.hidden = false;
			card.hidden = true;
			trigger.setAttribute("aria-expanded", "false");
			trigger.focus({ preventScroll: true });
		};
		card.onkeydown = (event) => {
			if (event.key === "Escape" && !event.isComposing && !storeView.hidden) {
				event.stopPropagation();
				closeShop();
				shopButton.focus();
				return;
			}
			if (
				event.key === "Escape" &&
				!event.isComposing &&
				contact &&
				!contact.panel.hidden &&
				!sending
			) {
				event.stopPropagation();
				contact.back();
			} else if (!page && event.key === "Escape" && !event.isComposing) {
				event.stopPropagation();
				close.click();
			}
		};
		accept.onclick = () => beginSession();
		function beginSession(prior) {
			if (!versionId) {
				void load();
				return;
			}
			if (sessionId || withdrawing || accept.disabled) return;
			contactAttempted = false;
			sessionId = prior || crypto.randomUUID();
			if (!prior) rememberSession(null);
			interacted = false;
			welcome.hidden = true;
			chat.hidden = false;
			input.disabled = false;
			send.disabled = false;
			withdraw.disabled = false;
			shopButton.hidden = !shopData;
			shopButton.disabled = false;
			if (powerData) contact = mountedPowers(powerData);
			else if (contactEnabled) contact = contactFlow();
			say();
			log.toggleAttribute("data-start", true);
			add("response", greeting);
			suggestions.replaceChildren();
			for (const question of prompts) {
				const choice = button("suggestion", question);
				choice.dir = "auto";
				choice.onclick = () => {
					if (!sessionId || sending || withdrawing || input.value) return;
					input.value = question;
					draftChanged();
					input.focus();
				};
				suggestions.append(choice);
			}
			if (prompts.length) log.append(suggestions);
			draftChanged();
			log.scrollTop = 0;
			(prompts.length ? log : input).focus();
		}
		form.onsubmit = async (event) => {
			event.preventDefault();
			const message = input.value.trim();
			if (sending || withdrawing || !sessionId || form.hidden || !message)
				return;
			const controller = new AbortController();
			sending = controller;
			interacted = true;
			send.disabled = true;
			if (contact) contact.toggle.disabled = true;
			say("Finding an answer\u2026");
			log.removeAttribute("data-start");
			suggestions.remove();
			add("visitor", message);
			input.value = "";
			draftChanged();
			input.focus({ preventScroll: true });
			try {
				const result = await request(
					"/turn",
					{
						message,
						history: previousQuestions.slice(-3),
						versionId,
						sessionId,
						consent: true,
						requestId: crypto.randomUUID(),
					},
					controller.signal,
				);
				if (sending !== controller) return;
				if (typeof result?.text !== "string" || !Array.isArray(result.sources))
					throw new Error();
				if (!result.handoff) previousQuestions.push(message);
				if (previousQuestions.length > 3) previousQuestions.shift();
				add("response", result.text, result.sources, result.citations);
				shopResults(result.shopProducts);
				if (!result.handoff && handoffMode === "assistant")
					contact?.suggest?.(result.actions);
				if (handoffEnabled) {
					rememberSession(sessionId);
					void updates();
				}
				say();
			} catch {
				if (sending !== controller) return;
				if (!input.value) {
					input.value = message;
					draftChanged();
				}
				say(
					"No reply confirmed. Your message was not resent. Try again or withdraw consent to begin a new session.",
					true,
				);
			} finally {
				if (sending === controller) {
					sending = undefined;
					if (contact) contact.toggle.disabled = handoffMode !== "assistant";
					send.disabled = false;
				}
			}
		};
		withdraw.onclick = async () => {
			if (!sessionId || withdrawing) return;
			withdrawing = true;
			stopUpdates();
			const hadContact = contactAttempted;
			closeShop();
			shopButton.hidden = true;
			contact?.clear();
			contact = undefined;
			sending?.abort();
			sending = undefined;
			input.disabled = send.disabled = withdraw.disabled = true;
			input.value = "";
			log.replaceChildren();
			say("Withdrawing consent\u2026");
			try {
				if (
					interacted &&
					(await request("/withdraw", { sessionId }))?.ok !== true
				)
					throw new Error("Withdrawal unconfirmed");
				rememberSession(null);
				sessionId = undefined;
				previousQuestions.length = 0;
				withdraw.textContent = "Withdraw consent";
				await load();
				if (versionId) {
					say(
						hadContact
							? "Consent withdrawn. Saved messages and contact requests for this session were deleted."
							: "Consent withdrawn. This chat is cleared from this page.",
					);
					accept.focus();
				}
			} catch {
				say(
					"This chat has stopped. Withdrawal wasn\u2019t confirmed. Retry to record it.",
					true,
				);
				withdraw.disabled = false;
				withdraw.textContent = "Retry withdrawal";
				withdraw.focus();
			} finally {
				withdrawing = false;
			}
		};
		if (page) trigger.click();
		else if (script.dataset.appearance === "true") {
			const prepare = () => {
				if (!host.isConnected || document.hidden) return;
				document.removeEventListener("visibilitychange", prepare);
				if (!opened && !versionId && !accept.disabled) void load();
			};
			if (document.hidden)
				document.addEventListener("visibilitychange", prepare);
			else prepare();
		}
	}
	if (document.readyState === "loading")
		document.addEventListener("DOMContentLoaded", mount, { once: true });
	else mount();
})();
