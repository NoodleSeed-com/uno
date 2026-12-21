# Connect an operator-owned store and phone number

Both connections are optional. Begin with the website alone. Use a development store and an authorized Meta test number before enabling customer traffic. Add credentials to the **app service** using your local secret manager or a protected environment file. Keep them out of the browser, model instructions, public images, Git and access logs.

After editing `.env`, run `docker compose up -d --wait` to recreate the changed services. A configured connection means Uno found the expected local settings. Verify the upstream account separately. Test and publish a fresh assistant version after changing a binding.

## Shopify

The [Shopify setup guide](shopify.md) covers workspace-specific stores, product search, stock, policy links, carts and verified delivery. Start with a development store in private Test. Cart mutations, merchant checkout links and email verification require explicit operator configuration and a consented Live website session.

Only the workspace owner can change Shopify access. Changing the merchant or the enabled features requires a new Test and publication.

## WhatsApp · replies to inbound text

1. Create a Meta developer app with WhatsApp Cloud API, connect your WhatsApp Business Account and select the business phone number. Grant `whatsapp_business_messaging` to an authorized system user. See [Meta's setup and permission guidance](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview). Keep the account ID and phone number ID separate from the human-readable phone number.
2. Configure the following variables. The three secrets must be distinct, printable without whitespace and at least 16 characters each. Recreate the app.
3. Route public HTTPS requests at `/v1/channels/whatsapp/meta` to the app. Preserve the query string, raw request bytes and `X-Hub-Signature-256`. Disable query and body logging. In the Meta app dashboard, register that full callback URL with your chosen verification token, subscribe to `messages` and verify that the app is subscribed to the business account. Follow [Meta's webhook verification guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/).
4. Check your consent, retention and support procedures before activation. Select WhatsApp in the editor and review the intended assistant. **Publishing with WhatsApp enabled permits real automatic responses to eligible inbound text.** Only test with an authorized recipient. Verify that one inbound message receives one answer. A returned provider message ID confirms acceptance. Delivery requires a separate status callback.

| App environment variable | Value |
| --- | --- |
| `WHATSAPP_APP_SECRET` | The Meta app secret used to verify signed deliveries |
| `WHATSAPP_VERIFY_TOKEN` | A random verification string that you set in Meta and Uno |
| `WHATSAPP_ACCESS_TOKEN` | The authorized system user's Cloud API token |
| `WHATSAPP_PHONE_NUMBER_ID` | Numeric ID of the sending phone number |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Numeric WhatsApp Business Account ID |
| `WHATSAPP_GRAPH_VERSION` | Optional. Defaults to `v25.0`. |
| `WHATSAPP_TEAM_ENABLED` | Optional. Set to `1` for team handoff with explicit customer agreement. |
| `WHATSAPP_BINDINGS` | Optional. Add workspace-scoped phone numbers using [the bindings guide](whatsapp.md#more-than-one-number). |

This adapter processes signed inbound text for numeric WhatsApp phone identities. Respect opt-ins and [Meta’s customer service window](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages). Uno restricts free-form replies to incoming messages less than 24 hours old. `STOP` and `UNSUBSCRIBE` suppress replies and erase team history. `START` clears the opt-out. An ambiguous send is never retried automatically.

See the [team inbox walkthrough](whatsapp.md) for the consent prompt, attachment policy, escalation, human replies, delivery states and deletion. Test with a dedicated number before accepting customer traffic.

## Combine, rotate or disconnect

When both switches are published, an inbound product question uses the same approved store as the website. Tell customers that applicable search terms are sent to Shopify. Test an exact variant, a failed store lookup and a disabled connection before inviting customers.

To disconnect a provider, disable it in the draft and publish that revision first. Then revoke the upstream credential, remove local settings and recreate the app. For urgent shutdown, disable Live first. For rotation, replace the credential at the provider and locally, recreate the app, test and publish again. Old published credential bindings can no longer authorize a changed connection.

## Run offline checks

From the repository root with Node 24 or later, run `node --test app/src/connectors/connectors.test.ts`. Tests use synthetic data and replace all provider requests. A passing test does not establish that your shop, number or account is authorized.

