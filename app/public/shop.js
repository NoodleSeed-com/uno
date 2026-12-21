// One bounded flow is shared by the read-only editor preview and visitor widget.
// Never put order credentials, cart IDs or confirmation material into chat.
export function storePanel(root, features, send, preview = false) {
	const node = (tag, text = "", className = "") => {
		const n = document.createElement(tag);
		n.textContent = text;
		n.className = className;
		return n;
	};
	const info = (t) => node("p", t, preview ? "note" : "contact-answer");
	const controls = () => node("div", "", preview ? "row" : "contact-controls");
	const group = () => node("div", "", preview ? "record" : "contact-summary");
	const button = (label, action, primary = false) => {
		const b = node(
			"button",
			label,
			preview
				? primary
					? "btn primary"
					: "btn secondary"
				: primary
					? "contact-next"
					: "contact-toggle",
		);
		b.type = "button";
		b.onclick = () => go(action);
		return b;
	};
	let busy = false,
		active = true;
	const feedback = node("p", "", preview ? "note" : "contact-feedback");
	feedback.setAttribute("role", "status");
	function screen(title, ...items) {
		if (!active) return;
		feedback.textContent = "";
		const h = node("h3", title, preview ? "" : "contact-heading");
		h.tabIndex = -1;
		root.replaceChildren(h, ...items, feedback);
		root.scrollTop = 0;
		h.focus({ preventScroll: true });
	}
	async function go(action) {
		if (!active || busy) return;
		busy = true;
		root.setAttribute("aria-busy", "true");
		feedback.textContent = "Checking…";
		try {
			await action();
		} catch (e) {
			if (!active) return;
			const reason =
				e.message && e.message !== "Failed to fetch"
					? e.message
					: "Connection lost. Review the cart before any new change.";
			screen("Check the store", info(reason), menu());
		} finally {
			busy = false;
			root.removeAttribute("aria-busy");
		}
	}
	function input(label, type, max, value = "") {
		const l = node("label", label, preview ? "" : "contact-label");
		const field = node("input", "", preview ? "" : "contact-field");
		field.type = type;
		field.maxLength = max;
		field.autocomplete = "off";
		field.value = value;
		field.required = true;
		if (type === "number") {
			field.min = "1";
			field.max = "99";
			field.step = "1";
		}
		l.append(field);
		return { l, field };
	}
	function form(label, callback, ...fields) {
		const f = node("form", "", preview ? "record" : "power-form");
		const submit = button(label, () => {}, true);
		submit.type = "submit";
		submit.onclick = null;
		f.onsubmit = (e) => {
			e.preventDefault();
			e.stopPropagation();
			go(callback);
		};
		f.append(...fields, submit);
		return f;
	}
	function menu(home = true) {
		const row = controls();
		if (home) row.append(button("Browse store", start));
		if (features.cart && !preview) row.append(button("View cart", cart));
		row.append(button("Store policies", policies));
		if (features.orders && !preview)
			row.append(button("Track an order", order));
		return row;
	}
	const request = (operation, data = {}) =>
		send({ operation, ...data, requestId: crypto.randomUUID() });
	function start() {
		const item = input("Product name", "search", 120);
		screen(
			"Shop",
			...(preview
				? [
						info(
							"Private Test reads current store data. No cart changes or delivery checks are sent.",
						),
					]
				: []),
			form(
				"Find products",
				async () => {
					const { matches } = await request("search", {
						search: item.field.value,
					});
					const items = matches.map((m) =>
						button(
							m.title +
								" · " +
								m.price +
								(!m.available ? " · Check availability" : ""),
							() => detail(m.id, m.variantId),
						),
					);
					screen(
						"Search results",
						...(items.length
							? items
							: [info("No verified matches. Try another product name.")]),
						menu(),
					);
				},
				item.l,
			),
			menu(false),
		);
	}
	async function detail(product, selected) {
		const { product: p } = await request("product", { product });
		const rows = p.variants
			.slice()
			.sort(
				(a, b) =>
					Number(b.variantId === selected) - Number(a.variantId === selected),
			);
		const options = rows.map((v) => {
			const section = group();
			section.append(
				node("strong", v.name + " · " + v.price),
				info(v.available ? "Available" : "Unavailable"),
			);
			if (features.cart && v.available) {
				const q = input("Quantity", "number", 2, "1");
				section.append(
					form(
						"Review addition",
						() =>
							review({
								action: "add",
								variant: v.variantId,
								quantity: Number(q.field.value),
							}),
						q.l,
					),
				);
			}
			return section;
		});
		screen(
			p.title,
			info(p.description || "See the current variants below."),
			...options,
			...(p.more ? [info("Only the first 100 variants are shown.")] : []),
			menu(),
		);
	}
	async function policies() {
		const { policies } = await request("policies");
		const items = policies.map((p) => {
			const a = node("a", p.title);
			a.href = p.url;
			a.target = "_blank";
			a.rel = "noopener noreferrer";
			const item = info("");
			item.append(a);
			return item;
		});
		screen(
			"Store policies",
			...(items.length
				? items
				: [info("No public policy links were available.")]),
			menu(),
		);
	}
	async function cart() {
		const result = await request("cart");
		showCart(result.cart, result.expired ? "This cart has expired." : "");
	}
	function showCart(c, note = "") {
		const rows = c.items.map((item) => {
			const box = group();
			box.append(
				node("strong", item.product + " · " + item.name),
				info(
					item.price +
						" each · " +
						item.quantity +
						" in cart" +
						(item.available ? "" : " · Check availability"),
				),
			);
			const q = input("New quantity", "number", 2, String(item.quantity));
			box.append(
				form(
					"Review change",
					() =>
						review({
							action: "change",
							variant: item.variantId,
							quantity: Number(q.field.value),
						}),
					q.l,
				),
				button("Remove item", () =>
					review({ action: "remove", variant: item.variantId }),
				),
			);
			return box;
		});
		const after = controls();
		after.append(button("Browse store", start));
		if (c.items.length)
			after.append(
				button("Review checkout", () => review({ action: "checkout" }), true),
			);
		screen(
			"Your cart",
			...(note ? [info(note)] : []),
			...rows,
			info(
				c.items.length ? "Estimated total · " + c.total : "Your cart is empty.",
			),
			after,
		);
	}
	async function review(change) {
		const r = await request("review", change);
		if (r.expired)
			return showCart(
				r.cart,
				"Your previous cart expired. Review the product before starting again.",
			);
		if (r.preview)
			return screen(
				"Review addition",
				info(r.summary),
				info("Test stops before changing the cart."),
				menu(),
			);
		const checkout = change.action === "checkout";
		const row = controls();
		const pending = {
			operation: "confirm",
			...change,
			proof: r.proof,
			expires: r.expires,
			approved: true,
			requestId: crypto.randomUUID(),
		};
		row.append(
			button("Cancel", checkout || change.action !== "add" ? cart : start),
			button(
				checkout ? "Get checkout link" : "Confirm change",
				async () => {
					const result = await send(pending);
					if (result.checkout) {
						const a = node("a", "Continue to merchant checkout");
						a.target = "_blank";
						a.rel = "noopener noreferrer";
						a.href = result.checkout;
						return screen(
							"Checkout link ready",
							info(
								"Complete your purchase at the store. No order or payment has been confirmed here.",
							),
							a,
							menu(),
						);
					}
					showCart(
						result.cart,
						result.expired
							? "Your cart expired."
							: result.adjusted
								? "Shopify adjusted this request. Check the cart before continuing."
								: "Cart updated.",
					);
				},
				true,
			),
		);
		const lines = checkout
			? r.cart.items.map((i) =>
					info(
						i.product +
							" · " +
							i.name +
							" × " +
							i.quantity +
							" · " +
							i.price +
							" each",
					),
				)
			: [];
		screen(
			checkout ? "Review checkout" : "Review cart change",
			...lines,
			info(r.summary),
			row,
		);
	}
	function order() {
		const n = input("Order number", "text", 40),
			email = input("Order email", "email", 254);
		screen(
			"Track an order",
			info(
				"The store checks these details and may email a verification code. Your order details stay outside chat.",
			),
			form(
				"Email a code",
				async () => {
					await request("challenge", {
						number: n.field.value,
						email: email.field.value,
						approved: true,
					});
					const code = input("Six-digit code", "text", 6);
					code.field.inputMode = "numeric";
					code.field.pattern = "[0-9]{6}";
					code.field.autocomplete = "one-time-code";
					screen(
						"Check your email",
						info(
							"If the details match, a code should arrive shortly. It expires in ten minutes.",
						),
						form(
							"Check delivery",
							async () => {
								const r = await request("verify", { code: code.field.value });
								code.field.value = "";
								if (!r.verified) {
									feedback.textContent =
										"Code unavailable or incorrect. Check it or request a new one.";
									code.field.focus();
									return;
								}
								const d = r.delivery;
								const rows = d.shipments.map((s) => {
									const item = group();
									item.append(info(s.status.replaceAll("_", " ")));
									if (s.estimated)
										item.append(info("Estimated delivery · " + s.estimated));
									for (const t of s.tracking)
										item.append(
											info([t.company, t.number].filter(Boolean).join(" · ")),
										);
									return item;
								});
								screen(
									"Order " + d.name,
									info(d.fulfillment.replaceAll("_", " ")),
									...rows,
									info("Checked " + new Date(d.checkedAt).toLocaleString()),
									button("Done", start),
								);
							},
							code.l,
						),
						button("Request a new code", order),
						button("Back to store", start),
					);
				},
				n.l,
				email.l,
			),
			button("Back to store", start),
		);
	}
	return {
		start,
		detail: (id, variant) => go(() => detail(id, variant)),
		close: () => {
			active = false;
			root.replaceChildren();
		},
	};
}
