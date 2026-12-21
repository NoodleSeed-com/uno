// Adapted from Duo for Uno. Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
import { parseContactFormId, parseUuid } from "./definitions.ts";
const OFFERINGS_LIMIT = 30;
export const offeringKinds = [
	"product",
	"service",
	"class",
	"event",
	"experience",
	"system",
	"custom",
] as const;
export type OfferingKind = (typeof offeringKinds)[number];
export type OfferingAction =
	| Readonly<{ kind: "none" }>
	| Readonly<{ kind: "website"; label: string; url: string }>
	| Readonly<{ kind: "form"; label: string; formId: string }>;
export type Offering = Readonly<{
	id: string;
	enabled: boolean;
	kind: OfferingKind;
	title: string;
	subtitle: string;
	description: string;
	image?: Readonly<{ url: string; alt: string }>;
	priceDetails: string;
	currency?: string;
	badges: readonly string[];
	details: readonly string[];
	action: OfferingAction;
}>;
export const offeringCurrencyCodes = Intl.supportedValuesOf("currency");
export function offeringPriceLabel(
	offering: Pick<Offering, "priceDetails" | "currency">,
): string {
	return offering.priceDetails.trim()
		? offering.currency
			? `${offering.currency} · ${offering.priceDetails}`
			: offering.priceDetails
		: "";
}
export type OfferingsConfig = Readonly<{
	enabled: boolean;
	items: readonly Offering[];
}>;

/** A correction the editor can associate with its labelled control. */
export class OfferingValidationError extends Error {
	readonly field: string;
	constructor(field: string, message: string) {
		super(message);
		this.field = field;
		this.name = "OfferingValidationError";
	}
}

function record(
	value: unknown,
	keys: readonly string[],
	label: string,
): Record<string, unknown> {
	if (
		!value ||
		typeof value !== "object" ||
		Array.isArray(value) ||
		Object.keys(value).length !== keys.length ||
		Object.keys(value).some((key) => !keys.includes(key))
	)
		throw new Error(`Invalid ${label}`);
	return value as Record<string, unknown>;
}
function text(
	value: unknown,
	max: number,
	label: string,
	empty = false,
	multiline = false,
): string {
	if (typeof value !== "string" || (!empty && !value.trim()))
		throw new OfferingValidationError(label, `Enter ${label}.`);
	if ([...value].length > max)
		throw new OfferingValidationError(
			label,
			`Use ${max} characters or fewer for ${label}.`,
		);
	const controls = multiline
		? /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/u
		: /[\u0000-\u001f\u007f]/u;
	if (!value.isWellFormed() || controls.test(value))
		throw new OfferingValidationError(
			label,
			`Remove unsupported characters from ${label}.`,
		);
	return value;
}
function publicHttpsUrl(value: unknown, label: string): string {
	const raw = text(value, 2048, label);
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new OfferingValidationError(
			label,
			`Enter a public HTTPS ${label}, such as https://example.com.`,
		);
	}
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.hostname.endsWith(".") ||
		!url.hostname.includes(".") ||
		url.hostname.includes(":") ||
		/^\d+(?:\.\d+){3}$/.test(url.hostname) ||
		url.hostname
			.split(".")
			.some((part) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part)) ||
		/(?:^|\.)(?:localhost|local|internal|home|lan)$/.test(url.hostname)
	)
		throw new OfferingValidationError(
			label,
			`Use a public HTTPS ${label}, such as https://example.com.`,
		);
	return raw;
}
function labels(
	value: unknown,
	maxItems: number,
	maxLength: number,
	label: string,
): readonly string[] {
	if (!Array.isArray(value) || value.length > maxItems)
		throw new OfferingValidationError(
			label,
			`Use up to ${maxItems} ${label}s, with ${maxLength} characters or fewer per line.`,
		);
	return Object.freeze(value.map((item) => text(item, maxLength, label)));
}
export function parseOfferings(value: unknown): OfferingsConfig {
	const input = record(value, ["enabled", "items"], "offerings");
	if (Array.isArray(input.items) && input.items.length > OFFERINGS_LIMIT)
		throw new Error("Use up to 30 offerings.");
	if (typeof input.enabled !== "boolean" || !Array.isArray(input.items))
		throw new Error("Invalid offerings");
	const items = input.items.map((value): Offering => {
		const item = record(
			value,
			[
				"id",
				"enabled",
				"kind",
				"title",
				"subtitle",
				"description",
				"priceDetails",
				...(value &&
				typeof value === "object" &&
				Object.hasOwn(value, "currency")
					? ["currency"]
					: []),
				"badges",
				"details",
				"action",
				...(value && typeof value === "object" && Object.hasOwn(value, "image")
					? ["image"]
					: []),
			],
			"offering",
		);
		const id = parseUuid(item.id);
		if (
			!id ||
			typeof item.enabled !== "boolean" ||
			!offeringKinds.includes(item.kind as OfferingKind)
		)
			throw new Error("Invalid offering identity");
		const actionInput = item.action;
		if (
			!actionInput ||
			typeof actionInput !== "object" ||
			Array.isArray(actionInput)
		)
			throw new Error("Invalid offering action");
		const kind = (actionInput as Record<string, unknown>).kind;
		let action: OfferingAction;
		if (kind === "none") {
			record(actionInput, ["kind"], "offering action");
			action = { kind: "none" };
		} else if (kind === "website") {
			const a = record(
				actionInput,
				["kind", "label", "url"],
				"offering action",
			);
			action = {
				kind: "website",
				label: text(a.label, 60, "action label"),
				url: publicHttpsUrl(a.url, "action URL"),
			};
		} else if (kind === "form") {
			const a = record(
				actionInput,
				["kind", "label", "formId"],
				"offering action",
			);
			const formId = parseContactFormId(a.formId);
			action = {
				kind: "form",
				label: text(a.label, 60, "action label"),
				formId,
			};
		} else throw new Error("Invalid offering action");
		let image: Offering["image"];
		if (Object.hasOwn(item, "image")) {
			const source = record(item.image, ["url", "alt"], "offering image");
			image = {
				url: publicHttpsUrl(source.url, "image URL"),
				alt: text(source.alt, 160, "image description"),
			};
		}
		if (
			Object.hasOwn(item, "currency") &&
			(typeof item.currency !== "string" ||
				!offeringCurrencyCodes.includes(item.currency))
		)
			throw new Error("Choose a valid currency");
		return Object.freeze({
			id,
			enabled: item.enabled,
			kind: item.kind as OfferingKind,
			title: text(item.title, 120, "offering title"),
			subtitle: text(item.subtitle, 180, "offering subtitle", true),
			description: text(
				item.description,
				2000,
				"offering description",
				true,
				true,
			),
			...(image ? { image } : {}),
			priceDetails: text(item.priceDetails, 120, "price details", true),
			...(typeof item.currency === "string" ? { currency: item.currency } : {}),
			badges: labels(item.badges, 5, 40, "badge"),
			details: labels(item.details, 12, 180, "detail"),
			action,
		});
	});
	if (new Set(items.map((item) => item.id)).size !== items.length)
		throw new Error("Offering IDs must be unique");
	return Object.freeze({ enabled: input.enabled, items: Object.freeze(items) });
}
