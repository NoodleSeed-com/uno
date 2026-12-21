# WhatsApp team inbox

Use your own WhatsApp Business numbers to answer inbound text and let customers request a person. One Live assistant can use each configured number. A separate operator setting and customer agreement are required for team history.

## Bind a number

1. Complete the [WhatsApp connection steps](integrations.md) with an authorized test number. Keep all credentials in the app’s server environment. The app verifies the exact signed request bytes before it checks the business account and phone number.
2. To enable human replies, set `WHATSAPP_TEAM_ENABLED=1` on the app. It defaults to `0`. Recreate the app and rebuild Test before publishing again. Changing this setting changes the approved connection for every assistant that uses WhatsApp.
3. As workspace owner, open **Connections → WhatsApp**. Enable WhatsApp and select the number. Choose **Ignore attachments** or **Ask the team to follow up**. Save the draft and run a private Test. The private preview does not send a WhatsApp message.
4. Review the assistant and publish only when you are ready to receive real messages. Check the exact configured number with a consenting test participant. When moving a number between assistants, publish a version with WhatsApp switched off on the first assistant before enabling it on the second.

The primary number uses the three existing settings for the access token, business account and phone ID. This shared option is available to workspace owners across the installation. Use workspace-specific numbers when separate teams need independent access. Leave those three primary settings empty if every number must be restricted to one workspace.

### More than one number

The app supports up to 24 additional numbers on the same Meta app. Keep the common app secret, webhook verification token and Graph version on the server. Add `WHATSAPP_BINDINGS` as a single-line JSON array in your private environment file. Get the workspace ID from **Connections**. The following example contains fictional values.

```dotenv
WHATSAPP_BINDINGS='[{"key":"studio","label":"Class enquiries","workspaceId":"d986cb3d-2c73-4eb4-8e57-500f51c3eaa1","account":"1000000001","phoneId":"2000000001","token":"replace-with-a-dedicated-token"}]'
```

Each key starts with a lowercase letter and can contain up to 30 lowercase letters, digits, hyphens or underscores. Reserve `default` for the primary number. Keep each key stable and unique, including when rotating credentials. A malformed entry or duplicate phone ID disables the number list. Operators see labels only. Existing Live versions require a fresh Test and publication after credential changes.

## Rehearse a handoff

1. The customer sends `TEAM`. Automated answers pause while Uno asks for consent. The customer can send `CANCEL` before accepting to return to automatic answers.
2. After receiving the notice, the customer sends `AGREE`. The team can now review new messages. A notification appears for eligible reviewers who have enabled this category. Earlier text stays out of the team transcript.
3. Open **Notifications → WhatsApp handoff → Open** or **Conversations → WhatsApp inbox**. Select **Escalated** and open the chat. The inbox shows up to 100 recent consented chats and 50 exchanges per chat. Use **Refresh** to retrieve later messages and delivery updates.
4. Choose **Take over WhatsApp chat**. Confirm, then select **Reply on WhatsApp**. Check the chat identifier and message before choosing **Send WhatsApp reply**. A message can be up to 2,000 characters. Access and the reply window are checked again before dispatch.
5. Choose **Resume WhatsApp assistant** when the team is done. Only the customer’s next message triggers an automated answer. The customer can request a person again with `TEAM` while consent remains active.

Attachment follow-up applies to a consented chat. An incoming image, sticker, audio clip, video or document pauses the assistant and adds a request for the team. Only the attachment type is shown. Uno discards media IDs, captions and file bytes and never fetches the file. Ask the customer for a text description if needed. With **Ignore attachments**, attachments do not trigger a reply or handoff.

## Understand delivery and retention

| Status | Meaning |
| --- | --- |
| Queued or Preparing | Uno accepted a local request. A later opt-out, permission change or publication can prevent it from leaving the server. |
| Sending | An outbound attempt has started. Wait for its outcome before changing the reply mode. |
| Accepted by WhatsApp | The provider returned a message ID. Check subsequent callbacks for delivery. |
| Sent, Delivered, Read or Failed | A verified status callback supplied this state. Older statuses cannot downgrade a delivered or read message. |
| Unconfirmed | An attempt may have succeeded before the response was lost. Check WhatsApp before composing another reply. Uno never automatically repeats an uncertain send. |
| Not sent or Reply window closed | Review current access, the active release and the last inbound message. Wait for a new customer message if the 24-hour reply window closed. |

- **Access.** The workspace owner controls the number and attachment policy. Reviewers, members and workspace owners can inspect, control and delete consented chats. Replies are restricted to the current Live activation. Publishing or restoring a version closes previous conversations to replies.
- **Storage.** Before agreement, message text and destination exist only in the encrypted queue while needed for delivery. After agreement, Uno encrypts the destination, customer text and saved replies. Team history expires 30 days after consent. Activity counts and delivery metadata have their own 30-day cleanup. Keep the installation key private.
- **Withdrawal.** `STOP`, `UNSUBSCRIBE` or `DELETE` clears the customer’s saved chats for that number, suppresses queued replies and opts out. `START` permits future automatic replies. Team history requires fresh agreement. **Delete saved chat** removes that conversation and pending replies from Uno without changing the customer’s opt-out preference. Existing messages on devices, a send already in flight, provider data and [backups](operations.md#backups) are separate.
- **Limits.** This adapter uses numeric phone identities and free-form text. It does not send campaigns, templates or media. Check the handling of customer data in the selected [answer provider](knowledge.md) and any [connected store](integrations.md) before enabling public traffic.

## Verify without external accounts

With the [disposable local test cluster](../CONTRIBUTING.md) configured, run `UNO_TEST_SUITE=whatsapp.browser.mjs node tests/check-stack.mjs` from the repository root. The browser suite uses only synthetic signed events and a local provider fixture. The app tests also cover overlapping message IDs across two workspace numbers, policy changes during retrieval and interrupted sends.
