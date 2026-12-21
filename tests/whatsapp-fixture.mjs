// Synthetic provider used only by the disposable full-stack test.
import { createHmac } from "node:crypto";
const e = process.env;
if (
	!/^http:\/\/127\.0\.0\.1:\d+$/.test(e.PUBLIC_ORIGIN || "") ||
	!/^http:\/\/127\.0\.0\.1:\d+$/.test(e.UNO_RUNTIME_URL || "") ||
	!e.UNO_SETUP_TOKEN ||
	!/^\/uno_test_[a-f0-9]+$/.test(new URL(e.DATABASE_URL).pathname)
)
	throw Error("Use the disposable test harness.");
const derive = (key) =>
	createHmac("sha256", e.UNO_SETUP_TOKEN).update(key).digest("hex");
Object.assign(e, {
	WHATSAPP_APP_SECRET: derive("mock-app"),
	WHATSAPP_VERIFY_TOKEN: derive("mock-verify"),
	WHATSAPP_ACCESS_TOKEN: derive("mock-access"),
	WHATSAPP_PHONE_NUMBER_ID: "8811",
	WHATSAPP_BUSINESS_ACCOUNT_ID: "8822",
	WHATSAPP_GRAPH_VERSION: "v25.0",
	WHATSAPP_TEAM_ENABLED: "1",
});
const original = globalThis.fetch;
let count = 0;
globalThis.fetch = async (input, init) => {
	const url = String(input);
	if (new URL(url).origin === e.UNO_RUNTIME_URL) return original(input, init);
	if (
		url !== "https://graph.facebook.com/v25.0/8811/messages" ||
		new Headers(init.headers).get("authorization") !==
			"Bearer " + derive("mock-access")
	)
		throw Error("Unexpected network request.");
	const message = JSON.parse(String(init.body));
	if (message.to !== "15555550101" || message.type !== "text")
		throw Error("Unexpected recipient.");
	const answer = message.text.body;
	if (answer === "Simulate a network interruption.")
		throw Error("Response lost.");
	if (
		!(
			answer.startsWith("To talk with our team") ||
			answer === "We'll meet you by the door." ||
			answer === "Monday at 10."
		)
	)
		throw Error("Unexpected channel traffic.");
	return Response.json({ messages: [{ id: "fixture-" + ++count }] });
};
