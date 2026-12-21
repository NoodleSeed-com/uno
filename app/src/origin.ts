// Adapted from Noodle Duo for Uno. Copyright 2026 TheNoodleSeed Corporation. Apache-2.0.
export function parseWebsiteOrigin(value: unknown): string {
	if (typeof value !== "string")
		throw new Error("Website origin must be an exact HTTPS origin");
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error("Website origin must be an exact HTTPS origin");
	}
	const host = url.hostname;
	if (
		url.protocol === "http:" &&
		["localhost", "127.0.0.1", "[::1]"].includes(host) &&
		value === url.origin &&
		!url.username &&
		!url.password
	)
		return value;
	if (
		url.protocol !== "https:" ||
		value !== url.origin ||
		url.username ||
		url.password ||
		!host.includes(".") ||
		host.endsWith(".") ||
		/^\d+\.\d+\.\d+\.\d+$/.test(host) ||
		host.includes(":") ||
		host
			.split(".")
			.some((part) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part)) ||
		/(?:^|\.)(?:localhost|local|internal|home|lan)$/.test(host)
	)
		throw new Error("Website origin must be an exact HTTPS public DNS origin");
	return url.origin;
}
