# What you can run yourself

Uno is a self-hosted preview of the Duo workspace and its matching assistant Runtime. It has no dependency on a managed Duo account. This guide describes the scope of this build.

| Area | Included | Limits |
| --- | --- | --- |
| [People and workspaces](roles.md) | Separate workspace ownership, five roles, optional delegated invitations, resend, revoke, ownership transfer, local recovery, optional SMTP and OpenID Connect | The installation administrator retains access. Provider settings and infrastructure remain operator-controlled. |
| [Assistant setup](setup.md) | Saved brief, local or optional model suggestions, editable profile, goals, task and starter questions | Requires a reviewed source or goal. Applying a suggestion never connects an account or publishes. |
| [Website appearance](setup.md#match-your-website) | Logo, theme, material, color, launcher position, label and optional welcome | Model welcomes are opt-in. Use the latest website snippet. |
| [Knowledge](knowledge.md) | FAQs, static websites, scheduled scoped checks, Markdown and text PDFs, change review, separate knowledge Test, publication, index retries and restore | 60 FAQs, 100 combined sources, 256 KiB each and 25 MiB total source text. One scheduled site per assistant. Review changes manually. No OCR. |
| [Answers](../runtime/README.md) | Local search, Ollama, OpenAI ranking, composition or Responses with a dedicated vector store. Multipart questions, source links, partial answers, warnings for conflicting evidence and approved action suggestions | Local conflict checks are conservative. A cited match still needs review. No arbitrary remote tools or persistent cross-session memory. |
| Sharing | Reviewed Test, Live, disable, rollback, standalone link, website embed, consent and withdrawal | The standalone link requires the installation origin in Share. A new activation invalidates prior visitor sessions. |
| [Forms and offerings](actions.md) | Up to three forms, nine field types, single-screen or conversational capture, up to 30 offerings, review, consent, receipts and Results | Website and standalone chat. Test stops at review. A receipt confirms a request. Availability, appointments, follow-up and transactions require separate handling. |
| [Shopify](shopify.md) | Workspace store bindings, catalog and variants, policy links, stock checks, cart changes, checkout links and verified delivery lookup | Uses merchant credentials. Order lookup needs additional permissions and a verification relay. The merchant handles checkout and payment. |
| [WhatsApp](whatsapp.md) | Multiple number bindings, signed callbacks, opt-out, reply queue, consented team inbox, pause, takeover and delivery status | One Live assistant per number. Team mode requires explicit opt-in. Media is handled by type only. No file downloads or broadcast campaigns. |
| [Conversations](conversations.md) | Search, knowledge gaps, team replies, personal notes, completion and approved FAQ corrections from website or private Test | The website inbox groups the latest 200 activity records over 30 days. WhatsApp uses a separate consented team inbox. |
| [Analytics and Results](reporting.md) | Workspace and assistant filters, dates, channels, Live and private Test separation, daily CSV, event pages and form status filters | Last 30 days. Counts measure recorded activity. No revenue or inferred purchase attribution. |
| [Notifications](reporting.md#use-the-inbox) | Personal inbox, seen, read and archived state, category preferences and optional signed delivery | One operator-configured webhook for one workspace, separately enabled for each assistant. |
| [MCP client access](mcp.md) | Expiring, individual keys scoped to published search and offering tools | Read-only Streamable HTTP with a bearer header. Keys expire on every Live change. |

Uno runs without a managed account. Subscriptions, credits, managed identity, internal support tools, private telemetry and hosted deployment controls are outside this distribution.

## Which data persists

- Approved text and release snapshots persist in PostgreSQL. Reviewed website imports expire from the crawl queue after a day. Published content may be visible to anyone querying that assistant. Hosted indexes and their files must be removed separately. See [removal instructions](knowledge.md#remove-hosted-knowledge).
- Website chat text is off by default. Enabling it changes the consent notice. New messages are encrypted for storage. Disabling it stops future recording after publication. Existing content remains until withdrawal or expiry.
- Form submission always needs its own affirmative consent. It works independently of website transcript settings. Contact details are encrypted at rest. They never enter the answer engine.
- Withdrawal clears retained messages, team replies, reviewer notes and request payloads for that visitor session. Anonymous request keys, timing and delivery status support abuse protection and duplicate detection. Hourly cleanup removes the 30-day records. Backups have their own deletion schedule.
- [WhatsApp team history](whatsapp.md#understand-delivery-and-retention) requires separate opt-in and consent. The opt-out identifier persists until the sender opts back in. Provider retention policies are separate.
- Cart and verification details use an encrypted, session-bound store. Withdrawing website consent removes this local state. A cart or order already held by Shopify stays with the merchant.
- Notification preferences and per-recipient marks stay local. Linked request and handoff alerts are removed on withdrawal. [Webhook receivers](reporting.md#optional-signed-webhook) have their own retention policy.

See [operations](operations.md), [integration instructions](integrations.md) and [Runtime behavior](../runtime/README.md).

