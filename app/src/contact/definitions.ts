// Adapted from Duo for Uno. Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
import {
	contactFieldTypes,
	type ContactField,
	type ContactFieldType,
	type ContactFormConfig,
} from "./config.ts";
export function parseUuid(value: unknown) {
	return typeof value === "string" &&
		/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
		? value.toLowerCase()
		: null;
}
function object(
	value: unknown,
	keys: readonly string[],
): Record<string, unknown> {
	if (
		!value ||
		typeof value !== "object" ||
		Array.isArray(value) ||
		Object.keys(value).length !== keys.length ||
		Object.keys(value).some((key) => !keys.includes(key))
	)
		throw new Error("Invalid contact configuration");
	return value as Record<string, unknown>;
}
function text(value: unknown, max: number, empty = false): string {
	if (
		typeof value !== "string" ||
		(!empty && !value.trim()) ||
		[...value].length > max ||
		!value.isWellFormed() ||
		/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
	)
		throw new Error("Invalid contact text");
	return value;
}
export function parseContactForm(value: unknown): ContactFormConfig {
	const config = object(value, [
		"enabled",
		"title",
		"fields",
		...(value &&
		typeof value === "object" &&
		Object.hasOwn(value, "reviewButtonLabel")
			? ["reviewButtonLabel"]
			: []),
		...(value &&
		typeof value === "object" &&
		Object.hasOwn(value, "captureMode")
			? ["captureMode"]
			: []),
	]);
	let captureMode: ContactFormConfig["captureMode"];
	if (Object.hasOwn(config, "captureMode")) {
		if (config.captureMode !== "form" && config.captureMode !== "conversation")
			throw new Error("Invalid contact capture mode");
		captureMode = config.captureMode;
	}
	let reviewButtonLabel: string | undefined;
	if (Object.hasOwn(config, "reviewButtonLabel")) {
		reviewButtonLabel = text(config.reviewButtonLabel, 60);
		if (/[\r\n\t\u2028\u2029]/u.test(reviewButtonLabel))
			throw new Error("Button text must be a single line");
		reviewButtonLabel = reviewButtonLabel.trim();
	}
	if (
		typeof config.enabled !== "boolean" ||
		!Array.isArray(config.fields) ||
		config.fields.length > 20 ||
		(config.enabled && !config.fields.length)
	)
		throw new Error("Choose 1–20 contact fields");
	const fields = config.fields.map((value): ContactField => {
		const input = object(value, [
			"id",
			"key",
			"label",
			"type",
			"required",
			"helpText",
			...(value && typeof value === "object" && Object.hasOwn(value, "options")
				? ["options"]
				: []),
		]);
		const id = parseUuid(input.id),
			key = text(input.key, 64);
		if (
			!id ||
			!/^[a-z][a-z0-9_]{0,63}$/.test(key) ||
			["constructor", "prototype", "__proto__"].includes(key) ||
			typeof input.required !== "boolean" ||
			!contactFieldTypes.some((type) => type === input.type)
		)
			throw new Error("Invalid contact field");
		const type = input.type as ContactFieldType;
		let options: ContactField["options"];
		if (type === "select" || type === "multi_select") {
			if (
				!Array.isArray(input.options) ||
				!input.options.length ||
				input.options.length > 30
			)
				throw new Error("Choose 1–30 options");
			options = Object.freeze(
				input.options.map((value) => {
					const option = object(value, ["value", "label"]);
					return Object.freeze({
						value: text(option.value, 100),
						label: text(option.label, 100),
					});
				}),
			);
			if (
				new Set(options.map((option) => option.value)).size !== options.length
			)
				throw new Error("Options must be unique");
		} else if (Object.hasOwn(input, "options"))
			throw new Error("Only dropdowns have options");
		return Object.freeze({
			id,
			key,
			type,
			required: input.required,
			label: text(input.label, 100),
			helpText: text(input.helpText, 300, true),
			...(options ? { options } : {}),
		});
	});
	if (
		new Set(fields.map((field) => field.key)).size !== fields.length ||
		new Set(fields.map((field) => field.id)).size !== fields.length
	)
		throw new Error("Fields must have unique identities");
	return Object.freeze({
		enabled: config.enabled,
		title: text(config.title, 100),
		...(reviewButtonLabel !== undefined ? { reviewButtonLabel } : {}),
		...(captureMode !== undefined ? { captureMode } : {}),
		fields: Object.freeze(fields),
	});
}

/** Saved forms, including disabled forms, count toward this limit. */
export const MAX_CONTACT_FORMS = 3;
export type ContactFormDefinition = ContactFormConfig &
	Readonly<{
		id: string;
		purpose: string;
	}>;
export function parseContactFormId(value: unknown): string {
	if (value === "default") return value;
	const id = parseUuid(value);
	if (!id) throw new Error("Invalid form identity");
	return id;
}
export function parseContactForms(
	value: unknown,
): readonly ContactFormDefinition[] {
	if (!Array.isArray(value) || value.length > MAX_CONTACT_FORMS)
		throw new Error("You can save up to 3 forms, including forms that are off");
	const forms = value.map((value): ContactFormDefinition => {
		if (!value || typeof value !== "object" || Array.isArray(value))
			throw new Error("Invalid form definition");
		const { id, purpose, ...config } = value;
		return Object.freeze({
			...parseContactForm(config),
			id: parseContactFormId(id),
			purpose: text(purpose, 500).trim(),
		});
	});
	if (new Set(forms.map((form) => form.id)).size !== forms.length)
		throw new Error("Forms must have unique identities");
	return Object.freeze(forms);
}
