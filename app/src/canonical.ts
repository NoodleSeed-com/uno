// Adapted from Noodle Duo for Uno. Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
export function canonicalJson(value: unknown): string {
	if (
		value === null ||
		typeof value === "string" ||
		typeof value === "boolean" ||
		(typeof value === "number" && Number.isFinite(value))
	)
		return JSON.stringify(value);
	if (Array.isArray(value))
		return `[${Array.from(value).map(canonicalJson).join(",")}]`;
	if (
		value &&
		typeof value === "object" &&
		(Object.getPrototypeOf(value) === Object.prototype ||
			Object.getPrototypeOf(value) === null)
	)
		return `{${Object.keys(value)
			.sort()
			.map(
				(key) =>
					`${JSON.stringify(key)}:${canonicalJson(Reflect.get(value, key))}`,
			)
			.join(",")}}`;
	throw new Error("Canonical value must be JSON data");
}
