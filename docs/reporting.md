# Reports and notifications

## Compare activity

Open **Analytics** and choose an assistant or **All workspace assistants**. Select **Live** or **Private Test**. Use the last 7 or 30 days, or choose dates within the last 30 UTC calendar days. Date endpoints are inclusive. Select **Apply filters**.

| View | What a count establishes |
| --- | --- |
| Sessions and messages | Sessions distinguish assistants and channels. Website questions and incoming WhatsApp events count separately from team replies. A visitor can create multiple sessions. |
| Completed replies | Runtime completed a website answer. It can still have incomplete evidence. |
| Possible knowledge gaps | A website answer had partial, conflicting, missing or uncited evidence. Check the source before changing an answer. Earlier releases without coverage data cannot be classified retroactively. |
| Saved requests | A visitor confirmed a form. The request remains available for follow-up. Handling a request does not establish that a booking was made. Deletion or withdrawal removes it from these counts. |
| Shopping | Confirmed cart changes, checkout links issued and verified order lookups appear separately. A link does not prove checkout, payment, revenue or attribution. An unconfirmed operation can require reconciliation with the merchant. |
| Private Test | Full and knowledge-only questions are counted from the reporting upgrade onwards. Test text is excluded. No customer requests or remote cart operations are recorded for Test. |

The chart shows message volume, or checkout links with the Shopify filter. Expand **Daily counts** for exact figures or choose **Download CSV**. The export contains one row per date and counts only. **Recent activity** requires a [role with review access](roles.md#choose-a-role). It pages through 20 events at a time without exposing message text, customer identifiers or order details.

Open **Results** to filter saved requests for the selected assistant by date and status. Use **Next page** for older items. A workspace owner can mark a request handled or delete it. [Form guide](actions.md)

## Use the inbox

Open **Notifications** for the selected assistant. The number beside it counts unseen items. Opening a page marks the visible notifications seen. Reading, archiving and restoring a notice are separate actions. They change only your view. Acknowledging an alert leaves a customer request or handoff open until someone resolves it in the appropriate workspace view.

**Preferences** controls which event types you see. Results and website or WhatsApp handoffs require review access. Knowledge failures require editing access. Release notices are available to everyone who can view the workspace. Select **Refresh** to check for new events. The feed covers 30 days. Withdrawing the underlying customer consent also removes linked review and request alerts.

## Optional signed webhook

By default, notifications stay inside Uno. To connect an operator-controlled event receiver, open **Notifications → Preferences** as the workspace owner and copy the workspace ID shown under **Shared webhook**. Configure the following private app variables and recreate the app service.

| Variable | Value |
| --- | --- |
| `UNO_ALERT_WORKSPACE` | Exact workspace UUID. A single configured destination serves only this workspace. |
| `UNO_ALERT_URL` | A fixed HTTPS endpoint controlled by the operator. Redirects are rejected. |
| `UNO_ALERT_SECRET` | A fresh random signing secret of at least 32 characters. Generate one with `openssl rand -hex 32`. |

Select categories for each assistant separately. Check the destination hostname, tick the confirmation and save. Only new events are eligible. Changing the configured destination or signing secret suspends the old approval. Saving new settings cancels previously queued attempts.

The receiver gets a JSON object with `version`, `id`, `assistant`, `kind` and `at`. The event has no visitor name, contact details, form fields, transcript, private note or order data. Kinds are `request`, `handoff`, `phone`, `release`, `disabled` and `knowledge`.

1. Check that `X-Uno-Timestamp` is recent, for example within five minutes. Calculate HMAC-SHA256 with the shared secret over the timestamp, a literal dot and the raw UTF-8 request body. Compare the lowercase hexadecimal digest to `X-Uno-Signature` using constant-time comparison.
2. Deduplicate on `Idempotency-Key`, which equals the event ID. Record the ID atomically before starting any work. A retry after a lost response can deliver an event more than once.
3. Return a 2xx response only after accepting the event. A 429, a server error or a network failure can trigger retries, up to four attempts within 24 hours. Other unsuccessful responses stop delivery. The inbox shows acceptance or failure for the owner.

Acceptance confirms the receiver responded successfully. It cannot establish that a person read a downstream message. External copies and backup retention remain under the operator’s control.
