// Adapted from Duo's published assistant page. Only the public identifier
// travels to the shared visitor widget. The server checks the Live origin.
(() => {
	"use strict";
	const opening = document.getElementById("opening");
	const status = opening.querySelector("[role=status]");
	const retry = opening.querySelector("a");
	function failed() {
		status.textContent =
			"This assistant could not be opened. Check the link or try again later.";
		retry.hidden = false;
	}
	const id =
		/^\/assistant\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/?$/.exec(
			location.pathname,
		)?.[1];
	if (!id) {
		status.textContent =
			"This assistant link is incomplete. Ask the site owner for a new link.";
		return;
	}
	const script = document.createElement("script");
	script.src = "/embed.js";
	script.dataset.embedId = id;
	script.dataset.page = "true";
	script.referrerPolicy = "no-referrer";
	if (document.currentScript?.nonce)
		script.nonce = document.currentScript.nonce;
	const timeout = setTimeout(failed, 15000);
	script.onload = () => {
		clearTimeout(timeout);
		if (document.querySelector("uno-assistant")) opening.remove();
		else failed();
	};
	script.onerror = () => {
		clearTimeout(timeout);
		failed();
	};
	document.head.append(script);
})();
