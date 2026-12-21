// Adapted from Duo for Uno. Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
export const contactFieldTypes = [
	"short_text",
	"long_text",
	"email",
	"phone",
	"number",
	"date",
	"checkbox",
	"select",
	"multi_select",
] as const;
export type ContactFieldType = (typeof contactFieldTypes)[number];
export type ContactField = Readonly<{
	id: string;
	key: string;
	label: string;
	type: ContactFieldType;
	required: boolean;
	helpText: string;
	options?: readonly Readonly<{ value: string; label: string }>[];
}>;
export type ContactFormConfig = Readonly<{
	enabled: boolean;
	title: string;
	reviewButtonLabel?: string;
	captureMode?: "form" | "conversation";
	fields: readonly ContactField[];
}>;
