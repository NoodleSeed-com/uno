// Adapted from Duo for Uno. Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
import type { ContactField, ContactFormConfig } from "./config.ts";
import { Problem } from "../contracts.ts";
export type ContactValues = Readonly<
	Record<string, string | number | boolean | readonly string[]>
>;
export class ContactValidationError extends Problem {
	readonly fields: Readonly<Record<string, string>>;
	constructor(fields: Record<string, string>) {
		super(400, "Check your name, email address and message.");
		this.fields = fields;
	}
}
export const contactMaxLength = {
	short_text: 500,
	long_text: 4000,
	email: 254,
	phone: 40,
} as const;
export const contactEmailPattern = "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$";
export const contactPhonePattern = "^[+0-9() .\\-]+$";

function valid(
	field: ContactField,
	value: unknown,
	conversation = false,
): boolean {
	if (field.type === "multi_select")
		return (
			Array.isArray(value) &&
			(!field.required || value.length > 0) &&
			value.length <= (field.options?.length ?? 0) &&
			new Set(value).size === value.length &&
			value.every(
				(item) =>
					typeof item === "string" &&
					field.options?.some((option) => option.value === item),
			)
		);
	if (field.type === "number")
		return typeof value === "number" && Number.isFinite(value);
	if (field.type === "checkbox")
		return typeof value === "boolean" && (!field.required || value);
	if (
		typeof value !== "string" ||
		!value.isWellFormed() ||
		/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value) ||
		(field.required && !value.trim())
	)
		return false;
	if (
		field.type in contactMaxLength &&
		[...value].length >
			contactMaxLength[field.type as keyof typeof contactMaxLength]
	)
		return false;
	if (field.type === "email")
		return (
			new RegExp(contactEmailPattern).test(value) &&
			(!conversation || !value.endsWith("."))
		);
	if (field.type === "phone")
		return new RegExp(contactPhonePattern).test(value) && /[0-9]/.test(value);
	if (field.type === "date")
		return (
			/^\d{4}-\d{2}-\d{2}$/.test(value) &&
			Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
			new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
		);
	if (field.type === "select")
		return Boolean(field.options?.some((option) => option.value === value));
	return true;
}
export function parseContactValues(
	config: ContactFormConfig,
	value: unknown,
): ContactValues {
	if (
		!config.enabled ||
		!value ||
		typeof value !== "object" ||
		Array.isArray(value) ||
		new TextEncoder().encode(JSON.stringify(value)).byteLength > 32 * 1024
	)
		throw new ContactValidationError({ _form: "Invalid form submission" });
	const input = value as Record<string, unknown>,
		fields: Record<string, string> = {},
		output: Record<string, string | number | boolean | readonly string[]> = {};
	if (
		Object.keys(input).some(
			(key) => !config.fields.some((field) => field.key === key),
		)
	)
		fields._form = "Unexpected form fields";
	for (const field of config.fields) {
		if (!Object.hasOwn(input, field.key)) {
			if (field.required) fields[field.key] = "This field is required";
			continue;
		}
		const candidate = input[field.key];
		if (!valid(field, candidate, config.captureMode === "conversation"))
			fields[field.key] = "Enter a valid value";
		else
			output[field.key] = Array.isArray(candidate)
				? Object.freeze([...candidate])
				: (candidate as string | number | boolean);
	}
	if (Object.keys(fields).length) throw new ContactValidationError(fields);
	return Object.freeze(output);
}
