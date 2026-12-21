# People and workspace access

Start with [local setup](../README.md#quick-start) or the [cloud guide](cloud.md). The first sign-in creates an installation administrator. Leave the email field blank for that account. The administrator creates workspaces, starts as their owner and approves server-level model uploads and provider settings. You can transfer ownership of an individual workspace without sharing the installation password.

## Choose a role

| Workspace role | Aggregate analytics | Edit and test | Publish and restore | Review customer records and reply | Manage roles and ownership |
| --- | --- | --- | --- | --- | --- |
| Owner | Yes | Yes | Yes | Yes | Yes |
| Member | Yes | Yes | Yes | Yes | No |
| Editor | Yes | Yes | No | No | No |
| Reviewer | Yes | No | No | Yes | No |
| Viewer | Yes | No | No | No | No |

The owner can approve corrections, handle or delete form requests and change who has access. A reviewer’s private note stays personal. Use **Editor** for a teammate preparing draft material, **Reviewer** for someone answering customer messages and **Viewer** for aggregate activity. **Member** carries broad access, including publication and customer data. Existing memberships and invitations retain this role after an upgrade.

The installation administrator retains access across workspaces. After a transfer, the administrator keeps member access and can invite members but has to recover or receive ownership to manage roles. Keep separate installations when organizations need independent administrators, storage or secrets.

## Invite a teammate

1. Switch to the intended workspace. Open **Settings → People and access** and enter the exact email address. Check the workspace name before inviting anyone.
2. Select a role. For **Member**, optionally enable **Allow this member to invite other members**. Delegated senders can manage only their own invitations. Only the owner can assign other roles or grant invitation permission.
3. Choose **Create invitation**. Send the private single-use link directly to the intended person, or explicitly choose **Send email** when configured. Creating a link alone never sends mail.
4. The recipient opens the link, enters the matching address and chooses a password of 12–256 characters. Existing members use their current password. With an identity provider configured, a new user can instead select **Accept with identity provider**. The link alone does not authenticate a returning account.
5. Check **People** after acceptance. An active membership appears in **Workspace access**. A pending link expires after 48 hours. **Resend** creates a replacement and invalidates the original immediately. Deliver the new link separately. **Revoke** cancels a pending or expired invitation. Expired entries are cleared after seven more days.

An invitation link is a credential. With local sign-in, the recipient proves possession of the link and supplies the matching address. Uno cannot independently verify the recipient’s mailbox without a verified identity provider. Avoid shared or public delivery channels. An operator using the restricted cloud proxy must also allow the teammate’s network to reach the workspace.

## Change a role or owner

- **Change role** takes effect on the next request. Have the person refresh any open tabs. Previously viewed information cannot be recalled. The change revokes their outstanding invitations.
- **Remove** ends sessions currently in this workspace, revokes outstanding invitations from that person and denies future workspace selection. A member can also choose **Leave**. Access to unrelated workspaces is unchanged.
- **Transfer ownership** names an existing active member. Check the address before confirming. The previous owner becomes a member. All pending invitations in this workspace are revoked. Stale or repeated confirmations cannot transfer it again. The owner must transfer before leaving. Another owner can transfer back to the installation administrator.

## Optional invitation email

Configure an [SMTP service with implicit TLS](https://nodemailer.com/smtp) in the private root `.env`. Set `UNO_SMTP_HOST`, `UNO_SMTP_PORT` (default `465`), `UNO_SMTP_USER`, `UNO_SMTP_PASSWORD` and a single sender address in `UNO_SMTP_FROM`. Use a mail account dedicated to this installation. Keep certificate verification enabled.

Run `docker compose up -d --force-recreate --no-deps app` after changing settings. Use a test address you control. **Send email** asks for confirmation and allows one delivery attempt per invitation. A mail server acceptance does not confirm inbox delivery. If the result is unknown, check the provider before replacing the link. A replacement invalidates the previous invitation even if the email arrives later.

## Optional OpenID Connect

Use a confidential web application registered with an HTTPS issuer that supports discovery, authorization code with PKCE, client secret basic authentication and RS256 ID tokens. Configure a verified email claim in the ID token. Use a stable issuer and subject for each person.

1. Set the exact HTTPS `PUBLIC_ORIGIN`. Register `https://uno.example.org/auth/callback` at the identity provider using your own hostname. Keep this path inside the operator network boundary. Do not log callback query strings, codes or cookies.
2. Set `UNO_OIDC_ISSUER`, `UNO_OIDC_CLIENT_ID` and `UNO_OIDC_CLIENT_SECRET` in the private root `.env`. Use the exact issuer from discovery. Recreate the app as described above.
3. A new member opens a fresh invitation and chooses **Accept with identity provider**. The provider must assert a verified email matching the invitation. An existing local member signs in with their password first, then uses **Settings → Identity provider** to confirm that password and link their account.
4. Sign out and choose **Continue with identity provider**. The provider identity must match the stored issuer, subject and verified email. Workspace roles come from the current local membership. An identity with access removed cannot reopen that workspace. The installation administrator retains local password sign-in.

The sign-in request expires after ten minutes. Start again in the same browser if it expires. Changing an issuer or a subject requires account recovery. Never map an existing account by email alone. Removing a person from the identity provider does not cancel local sessions or local passwords. Revoke their workspace memberships in Uno as well.

## Operator recovery

Run these commands from the installation directory on the trusted host. They require administrative access to the app and database. There is no public recovery URL. [Back up the database](operations.md#backups) first and verify the person’s identity outside the application.

**Reset a local password.** In Bash, use a private prompt. Substitute an exact member email for `administrator` to reset a member account.

```sh
read -r -s -p "New password: " NEW_PASSWORD
printf '\n'
printf '%s' "$NEW_PASSWORD" | docker compose exec -T app node src/team-recovery.ts password administrator --confirm
unset NEW_PASSWORD
```

A reset ends all sessions for that account, including those in other workspaces. For a member it also invalidates pending invitations to their address and removes the previous provider link. Sign in locally, then link the intended identity again. A reset does not create a new membership.

**Recover a workspace.** List the IDs and names. Check the intended workspace, then replace `WORKSPACE_ID` below with its exact ID. This returns ownership to the installation administrator, closes sessions in that workspace and revokes its outstanding invitations. The previous owner remains a member. Remove them separately if their access should end.

```sh
docker compose exec -T app node src/team-recovery.ts list
docker compose exec -T app node src/team-recovery.ts ownership WORKSPACE_ID --confirm
```

Sign in again and review roles, invitations and provider connections. Keep the installation key and database credentials private. Never put passwords or invitation links into shell history, public issue reports or screenshots.
