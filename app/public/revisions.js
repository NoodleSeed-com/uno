// Content-only publication uses a separate private candidate. The standard Test
// always remains a full draft and the currently active settings are preserved.
export function createRevisions(ui, providerName, privateSources) {
	const {
		context,
		esc,
		button,
		date,
		api,
		showDialog,
		review,
		root,
		commit,
		confirmAction,
	} = ui;
	const previous = (state) =>
		state.versions.filter((v) => v.id !== state.live?.id);
	function refreshControl() {
		const { state } = context(),
			plan = state.refreshSchedule;
		if (!state.account?.owner && !plan) return "";
		return `<section class="library-settings">
 <div class="row"><h3>Website refresh</h3>${state.account?.owner ? button("lib-k-schedule", plan ? "Edit schedule" : "Schedule refresh", "Clock") : ""}</div>
 <p class="note">${plan ? esc(plan.url) + " · " + (plan.automaticRefresh ? "Next check " + date(plan.nextAt) : "Automatic checks are off") : "Choose which website pages to check. You review changes before adding them to the draft."}</p>
 ${plan ? `<div class="library-actions">${state.account?.owner ? button("lib-k-check", "Check now", "ArrowPath", "secondary", ["queued", "running"].includes(state.crawl?.state) ? "disabled" : "") : ""}${button("lib-k-status", "Refresh status", null, "ghost")}</div>` : ""}</section>`;
	}
	function scheduleDialog() {
		const { state } = context(),
			plan = state.refreshSchedule;
		const url =
			plan?.url ||
			state.draft.sources.find((x) => x.url)?.url ||
			state.workspace.website ||
			"";
		let path = "/";
		try {
			path = new URL(url).pathname;
		} catch {}
		showDialog(
			"Website refresh",
			`<form id="library-schedule" class="library-form">
 <p>Check a public website for changes without updating your draft or Live answers. Start with a page you have permission to use.</p>
 <label for="check-url">Starting page</label><input required type="url" id="check-url" name="url" value="${esc(url)}" placeholder="https://example.com/help">
 <label for="check-allow">Include paths</label><textarea required rows="3" id="check-allow" name="include">${esc(plan?.include.join("\n") || path)}</textarea>
 <p class="note">One path per line. Each path includes child pages. Use / for the whole site. Include the starting page.</p>
 <label for="check-deny">Exclude paths</label><textarea rows="2" id="check-deny" name="exclude" placeholder="/help/archive">${esc(plan?.exclude.join("\n"))}</textarea>
 <label for="check-limit">Maximum pages</label><input type="number" required id="check-limit" name="limit" min="1" max="100" value="${plan?.limit ?? 10}">
 <label for="check-interval">Minutes between checks</label><input required id="check-interval" name="refreshMinutes" type="number" min="15" max="10080" value="${plan?.refreshMinutes ?? 1440}">
 <p class="note">Choose between 15 minutes and 10,080 minutes (7 days).</p>
 <label class="prepare-source"><input type="checkbox" name="automaticRefresh" ${plan?.automaticRefresh ? "checked" : ""}><span>Check for changes automatically</span></label>
 <p class="note">Saving replaces any prior schedule and cancels its pending review. Results are temporary. Changing the schedule never deletes saved pages.</p>
 <p id="form-error" role="alert"></p>
 <footer>${button("cancel", "Cancel")}<button type="submit" class="btn primary">Save schedule</button></footer></form>`,
		);
	}
	function trialPanel() {
		const { state } = context(),
			live = state.live,
			trial = state.knowledgeTrial;
		if (!live) return "";
		const provider = live.snapshot.knowledgeProvider || "local";
		const hosted = provider === "openai",
			blocked = hosted && !state.account?.owner;
		const busy = ["queued", "running", "deleting"].includes(
			state.knowledgeIndex?.state,
		);
		const note =
			trial?.state === "stale"
				? "The saved sources changed. Create a new knowledge Test."
				: trial?.state === "failed"
					? "The index failed. Live is unchanged. Review remote files before retrying."
					: trial?.state === "ready"
						? "Private knowledge Test ready · " +
							(trial.mode === "draft"
								? "Saved sources"
								: "Version " + trial.sourceNumber) +
							" · " +
							trial.faqs +
							" FAQs and " +
							trial.sources +
							" sources."
						: trial && busy
							? "Preparing the knowledge Test. Live stays unchanged."
							: "";
		return `<section class="index-progress"><h3>Publish knowledge separately</h3>
 <p class="note">Use Live version ${live.number} and ${esc(providerName(provider))}. Only FAQs and sources change. Other draft settings stay private.</p>
 ${note ? `<p role="status">${esc(note)}</p>` : ""}
 ${
		blocked
			? "<p>Only the owner can upload to OpenAI.</p>"
			: `<div class="library-actions">${trial?.state === "ready" ? button("lib-k-ask", "Ask a question", null, "primary") : ""}
 ${button("lib-k-review", trial?.state === "failed" && trial.mode === "draft" ? "Retry knowledge Test" : "Test knowledge only", null, "secondary", busy ? "disabled" : "")}
 ${hosted ? button("lib-k-live", "Rebuild Live index", null, "secondary", busy ? "disabled" : "") : ""}
 ${previous(state).length ? button("lib-k-versions", "Restore knowledge", null, "secondary", busy ? "disabled" : "") : ""}</div>`
 }
 </section>`;
	}
	function trialCheck() {
		const { state } = context(),
			trial = state.knowledgeTrial;
		showDialog(
			"Private knowledge Test",
			`<form class="library-form" id="library-probe" data-test="${esc(trial.id)}">
 <p>${trial.mode === "draft" ? "Saved FAQs and sources" : "Knowledge from version " + trial.sourceNumber} with Live version ${state.live.number} settings. ${esc(providerName(trial.provider))} will answer this question.</p>
 <label for="knowledge-question">Ask about the updated knowledge</label>
 <textarea required id="knowledge-question" name="message" rows="3" maxlength="2000"></textarea>
 <div id="knowledge-result" role="status"></div><p id="form-error" role="alert"></p>
 <footer>${button("cancel", "Close")}<button type="submit" class="btn primary">Ask privately</button></footer></form>`,
		);
		review.querySelector("#knowledge-question").focus();
	}
	async function reviewSources(mode, versionId) {
		const { state, draft } = context();
		if (
			mode === "draft" &&
			(JSON.stringify(draft.faqs) !== JSON.stringify(state.draft.faqs) ||
				JSON.stringify(draft.sources) !== JSON.stringify(state.draft.sources))
		)
			throw Error(
				"Save your source changes first. Settings in the saved draft will stay private.",
			);
		const params = {
			mode,
			activation: state.activation,
			revision: state.revision,
			versionId,
		};
		const { sources, faqs } = await api("knowledge/material", params);
		const provider = state.live.snapshot.knowledgeProvider || "local",
			hosted = provider === "openai";
		const previousVersion = state.versions.find((v) => v.id === versionId);
		const source =
			mode === "draft"
				? "your saved draft"
				: mode === "live"
					? "the current Live version"
					: "version " + previousVersion.number;
		const lines = [
			...faqs.map((f) => [f.question, f.answer]),
			...sources.map((f) => [f.title, f.text]),
		]
			.map(
				([name, value]) =>
					`<details class="cited-quote"><summary>${esc(name)}</summary><textarea readonly aria-label="${esc(name)}" rows="5">${esc(value)}</textarea></details>`,
			)
			.join("");
		showDialog(
			"Review knowledge",
			`<form class="library-form" id="library-stage" data-mode="${mode}" data-version="${esc(versionId || "")}">
 <p>Use ${faqs.length} FAQs and ${sources.length} sources from ${source}. This replaces your previous knowledge Test. Live will stay on version ${state.live.number} until you publish.</p>
 <p class="note">${esc(providerName(provider))} · ${hosted ? "This sends every item below to OpenAI and creates a hosted index. Previous files remain in the original project until removed. Review all content first." : "The answer provider will stay the same as Live."}</p>
 ${lines}<p id="form-error" role="alert"></p><footer>${button("cancel", "Cancel")}<button type="submit" class="btn primary">${hosted ? "Upload and test knowledge" : "Create knowledge Test"}</button></footer></form>`,
		);
	}
	async function act(btn) {
		const { state } = context(),
			trial = state.knowledgeTrial;
		switch (btn.dataset.action) {
			case "lib-k-schedule":
				return scheduleDialog();
			case "lib-k-check":
				return commit(
					"knowledge/schedule",
					{
						operation: "now",
						expectedGeneration: state.refreshSchedule.generation,
					},
					"Website check queued.",
				);
			case "lib-k-ask":
				return trialCheck();
			case "lib-k-review":
				return reviewSources("draft");
			case "lib-k-live":
				return reviewSources("live");
			case "lib-k-versions":
				return showDialog(
					"Restore knowledge",
					`<p>Review an earlier version’s FAQs and sources with today’s Live settings.</p><div class="options">${previous(
						state,
					)
						.map((v) =>
							button(
								"lib-k-restore",
								"Version " + v.number + " · " + date(v.at),
								null,
								"secondary",
								`data-version="${esc(v.id)}"`,
							),
						)
						.join("")}</div>`,
				);
			case "lib-k-restore":
				return reviewSources("restore", btn.dataset.version);
			case "lib-k-publish":
				if (!trial || btn.dataset.test !== trial.id)
					throw Error("The Test changed. Refresh first.");
				review.close();
				return confirmAction(
					"Publish knowledge only?",
					`<p>Update the FAQs and sources for ${esc(state.live.snapshot.name)} using the knowledge you just tested. Keep the current provider, appearance and instructions. Your draft will stay intact. Existing visitor sessions will end.</p>`,
					"Publish knowledge",
					() =>
						commit(
							"knowledge/publish",
							{ testId: trial.id, activation: state.activation },
							"Knowledge published. Other draft settings stayed private.",
						),
				);
		}
	}
	async function submit(form, data) {
		const { state } = context();
		if (form.id === "library-schedule") {
			const split = (name) =>
				String(data.get(name))
					.split(/\r?\n/)
					.map((s) => s.trim())
					.filter(Boolean);
			await commit(
				"knowledge/schedule",
				{
					operation: "save",
					url: data.get("url"),
					include: split("include"),
					exclude: split("exclude"),
					automaticRefresh: data.has("automaticRefresh"),
					limit: Number(data.get("limit")),
					refreshMinutes: Number(data.get("refreshMinutes")),
					expectedGeneration: state.refreshSchedule?.generation ?? null,
				},
				"Website schedule saved.",
			);
			review.close();
		} else if (form.id === "library-stage") {
			const hosted = state.live.snapshot.knowledgeProvider === "openai";
			await commit(
				"knowledge/stage",
				{
					activation: state.activation,
					revision: state.revision,
					mode: form.dataset.mode,
					versionId: form.dataset.version || undefined,
					uploadApproved: hosted,
				},
				hosted ? "Knowledge indexing queued." : "Knowledge Test ready.",
			);
			review.close();
			if (!hosted) trialCheck();
		} else if (form.id === "library-probe") {
			const result = form.querySelector("#knowledge-result");
			const testId = form.dataset.test;
			result.textContent = "Checking the selected sources…";
			form.querySelector("#form-error").textContent = "";
			try {
				const response = await api("preview", {
					testId,
					knowledgeOnly: true,
					requestId: crypto.randomUUID(),
					message: data.get("message"),
				});
				if (!review.open || !form.isConnected) return;
				result.innerHTML = `<div class="index-progress"><p>${esc(response.text)}</p>${privateSources(response)}${context().state.account.permissions.publish ? button("lib-k-publish", "Publish knowledge only", null, "secondary", `data-test="${esc(testId)}"`) : "Ask the workspace owner to publish these answers."}</div>`;
				result.scrollIntoView({ block: "start", behavior: "instant" });
			} catch (error) {
				result.textContent = "";
				throw error;
			}
		}
	}
	return { refreshControl, trialPanel, act, submit };
}
