import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { blank, parseDraft, validate, Problem } from "../src/contracts.ts";
import {
	catalog,
	availableTools,
	checkedTools,
	hasPowers,
} from "../src/powers.ts";
import { reviewFields } from "../src/contacts.ts";
import { contactFieldTypes } from "../src/contact/config.ts";
const form = {
	id: randomUUID(),
	title: "Request service",
	purpose: "Private routing description",
	captureMode: "conversation",
	enabled: true,
	fields: contactFieldTypes.map((type, i) => ({
		id: randomUUID(),
		key: "field_" + i,
		label: type,
		type,
		required: true,
		helpText: "",
		...(["select", "multi_select"].includes(type)
			? {
					options: [
						{ value: "a", label: "First" },
						{ value: "b", label: "Second" },
					],
				}
			: {}),
	})),
};
const option = {
	id: randomUUID(),
	enabled: true,
	title: "Saturday lesson",
	kind: "class",
	subtitle: "",
	description: "Bring a brush.",
	priceDetails: "",
	badges: [],
	details: [],
	action: { kind: "form", formId: form.id, label: "Enquire" },
};
const start = blank("https://studio.example");
const powers = { forms: [form], offerings: { enabled: true, items: [option] } };
const current = parseDraft({ ...start, powers });
const input = {
	formId: form.id,
	offeringId: option.id,
	values: {
		field_0: "Lin",
		field_1: "Art supplies",
		field_2: "lin@example.org",
		field_3: "+1 (555) 010-1234",
		field_4: 2,
		field_5: "2028-02-29",
		field_6: true,
		field_7: "b",
		field_8: ["a", "b"],
	},
};
test("all nine typed answers are preserved, labelled and revalidated before review", () => {
	validate(current);
	const result = reviewFields(current, input);
	assert.equal(result.offering, "Saturday lesson");
	assert.equal(result.answers.length, 9);
	assert.deepEqual(result.values, input.values);
	assert.equal(result.answers.at(-1)?.answer, "First, Second");
	for (const [key, bad] of [
		"",
		"",
		"bad@",
		"invalid",
		"two",
		"2027-02-29",
		false,
		"x",
		["a", "a"],
	].entries()) {
		assert.throws(
			() =>
				reviewFields(current, {
					...input,
					values: { ...input.values, ["field_" + key]: bad },
				}),
			Problem,
		);
	}
	assert.throws(
		() =>
			reviewFields(current, {
				...input,
				values: { ...input.values, form: "bad" },
			}),
		Problem,
	);
});
test("a catalog excludes routing instructions, disabled capabilities and missing dependencies", () => {
	const inactive = {
		...form,
		id: randomUUID(),
		title: "Hidden form",
		enabled: false,
	};
	const snap = parseDraft({
		...start,
		powers: { ...powers, forms: [form, inactive] },
	});
	const visible = JSON.stringify(catalog(snap));
	assert(!visible.includes(form.purpose));
	assert(!visible.includes(inactive.title));
	assert.equal(availableTools(snap).length, 2);
	assert.throws(
		() => reviewFields(snap, { ...input, formId: inactive.id }),
		Problem,
	);
	assert.throws(
		() => parseDraft({ ...start, powers: { ...powers, forms: [inactive] } }),
		Problem,
	);
	assert.throws(
		() =>
			parseDraft({
				...start,
				powers: { ...powers, forms: [{ ...form, enabled: false }] },
			}),
		Problem,
	);
	const none = parseDraft({
		...start,
		powers: { forms: [inactive], offerings: { enabled: false, items: [] } },
	});
	assert(!hasPowers(none));
	assert.throws(() => validate(none), Problem);
});
test("strict definitions reject prototype keys, unknown actions, duplicate IDs and unsafe URLs", () => {
	const field = form.fields[0];
	for (const key of ["constructor", "__proto__", "prototype", "9number"]) {
		assert.throws(
			() =>
				parseDraft({
					...start,
					powers: {
						...powers,
						forms: [{ ...form, fields: [{ ...field, key }] }],
					},
				}),
			Problem,
		);
	}
	assert.throws(
		() => parseDraft({ ...start, powers: { ...powers, forms: [form, form] } }),
		Problem,
	);
	for (const url of [
		"javascript:alert(1)",
		"http://public.example",
		"https://127.0.0.1",
		"https://admin:secret@public.example",
	]) {
		assert.throws(
			() =>
				parseDraft({
					...start,
					powers: {
						forms: [],
						offerings: {
							enabled: true,
							items: [
								{ ...option, action: { kind: "website", url, label: "Visit" } },
							],
						},
					},
				}),
			Problem,
		);
	}
	const item = {
		...option,
		action: {
			kind: "website",
			url: "https://studio.example/visit",
			label: "Visit",
		},
	};
	const published = parseDraft({
		...start,
		powers: { forms: [], offerings: { enabled: true, items: [item] } },
	});
	validate(published);
	assert.equal(catalog(published)?.offerings[0]?.action.kind, "website");
});
test("Runtime controls only select enabled links and cannot supply new destinations", () => {
	const caller = {
		id: form.id,
		tool: "collect_contact_details",
		offeringId: option.id,
	};
	assert.deepEqual(
		checkedTools(current, [{ ...caller, url: "https://fake.example" }]),
		{ actions: [caller] },
	);
	for (const values of [
		[caller, caller],
		[{ ...caller, offeringId: randomUUID() }],
		[{ ...caller, tool: "submit" }],
		[{ ...caller, id: randomUUID() }],
	])
		assert.throws(() => checkedTools(current, values), Problem);
});
