# Run Uno

Use the [quick start](../README.md#quick-start) for a local install or the [cloud walkthrough](cloud.md) for a dedicated Ubuntu server. The default Compose project is named `uno`. Use a separate project name, free loopback port and secrets for each additional deployment. Do not point test commands at a working installation.

## Before the first sign-in

1. Run `./bin/uno init` once from a POSIX shell with OpenSSL installed. It creates a private environment file with five independent random values. Keep a secure copy. Never paste its output into an issue, recording or build log.
2. For a public service, set `PUBLIC_ORIGIN` to the final HTTPS origin without a trailing slash or path. If you change the origin after initialization, open the new origin and enter the setup token from your protected environment file. Complete setup before granting public access.
3. Start the stack with `docker compose up -d --build --wait`. The app applies migrations on startup. The database initialization script creates the app role only when the volume is empty. Run `./bin/uno doctor` to check the app, Runtime and database.
4. Create the owner password. Later sign-ins for the installation owner leave the email field blank. Members sign in with their invitation email and member password. Keep each account separate.
5. Use **Settings → People and access** to create a link scoped to this workspace. Send it privately to the intended address yourself. The token expires in 48 hours and can be redeemed once. A replacement link invalidates the previous one. The operator controls delivery. Uno has no independent mailbox verification.

The installation administrator creates workspaces. Each workspace has an owner who manages membership, access to visitor records and shared connections. See [roles, invitations and recovery](roles.md). Hosted knowledge setup still requires the installation administrator. Use separate installations for organizations that need independent administrators or provider accounts.

## Network and secrets

Compose exposes the app on loopback only. Put a TLS reverse proxy in front of the app on that host. Forward the original browser Origin header and the full request path. Keep database and Runtime ports private. Allow up to 56 MiB on authenticated draft, onboarding, workspace creation and assistant creation endpoints, 3 MiB on the document extractor and 1 MiB on visitor endpoints and a response deadline longer than 45 seconds. Disable body and query logging. Exclude setup and invitation links from analytics. Restrict outbound destinations independently at the host or network boundary.

The widget needs permission to load `/embed.js` and connect to the app. A strict host policy must also permit the widget style via the script nonce. Add each exact website origin in Share. Browser origin checks do not authenticate a visitor. Treat everything published as public. Keep sensitive sources out of an assistant.

| Setting | Purpose |
| --- | --- |
| `UNO_PORT` | Host port, default 4180. Change the local public origin to match. |
| `UNO_HOURLY_LIMIT` | Maximum Live requests per assistant in a one-hour window, default 120. |
| `UNO_TRUST_PROXY` | Leave at 0 unless the only route is through a trusted proxy that overwrites X-Real-IP. |
| `UNO_SETUP_TOKEN` | Establishes the initial owner once. A fresh value does not reset an account. |
| `UNO_SESSION_KEY` | Derives signing, lookup, suppression and encryption keys. Keep it with the data for recovery. |
| `UNO_SERVICE_TOKEN` | Private app-to-Runtime authentication. Rotate on both services together. |
| `POSTGRES_PASSWORD`, `UNO_DB_PASSWORD` | Separate database administrator and application passwords. Changing an environment value alone does not rotate a database role. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional, supplied to Runtime only. Compose derives an app-side disclosure flag. |
| `UNO_ANSWER_MODE` | Compatibility setting for older snapshots without a selected provider. New drafts start with local search. |
| `OPENAI_PROJECT_ID` | Optional dedicated project for the OpenAI knowledge service. Keep the project accessible until remote cleanup is confirmed. |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | Private local service and model. [Configure Ollama](knowledge.md#run-ollama) and select it in each assistant. |

When hosting the two Node services directly, set `UNO_MODEL_ENABLED=1` on the app only when Runtime has both model settings. For a private Ollama installation also set `UNO_OLLAMA_ENABLED=1` on the app when the Runtime endpoint and model are configured. Use the same legacy answer mode on both services. Provider selection belongs to each saved draft. The app sends the mode to Runtime for verification and adds the provider disclosure to visitor consent. Changes to the answer mode or integration bindings require fresh Test and publication. See [provider instructions](integrations.md).

### Optional services

Configure [stores](shopify.md), [phone numbers](whatsapp.md), [sign-in and email](roles.md), [notification delivery](reporting.md#optional-signed-webhook) and [MCP clients](mcp.md) independently. Credentials belong on the app service. Model credentials stay on Runtime. Recreate the affected service after changing its environment and review any changed assistant bindings before republishing.

## Upgrade a running installation

Back up the database, the installation key, configuration and current release together. Rehearse a restore before replacing services. Stop the previous app and Runtime, keep the project name, volume and secrets, then rebuild and start both services from the same release. Never remove the volume during an upgrade. Check the [visitor route changes](cloud.md#5-open-the-assistant) if you use a reverse proxy.

The app migrates the database on startup. Schema 7 adds roles, identity, scoped carts, WhatsApp team chats, reporting, notifications and MCP keys. Existing members retain their member role. Optional external services stay off until configured. Test coverage counts begin with this migration. Verify a saved Test, a Live answer, role access and an invitation before reopening traffic. Restore the matching application and database backup together if a migration fails.

## Backups

Run `./bin/uno backup` to create a custom PostgreSQL dump under `.uno/`. Move it into encrypted storage with restricted access. Back up the matching environment secrets separately. Backups contain workspace content and may retain deleted messages until they expire. Set and test a retention schedule.

Test recovery on an **isolated, empty** host. Use the matching application release and a new Compose project name. Block outbound channel, crawl, webhook, email, identity, commerce and model traffic before starting a restored app. Restored databases can contain queued work. Keep the original encrypted environment backup separate from the disposable copy.

1. On the recovery host, stage the same release in a new folder. Prebuild the containers and fetch the database image before disconnecting external access. Run `./bin/uno init >/dev/null` once in the clean folder. Edit its new private `.env` and copy only the original `UNO_SESSION_KEY` from the protected backup. This preserves the keys used to sign and decrypt stored data. Keep new database, setup and service secrets. Use `UNO_PORT=4181`, `PUBLIC_ORIGIN=http://localhost:4181` and `UNO_TRUST_PROXY=0`. Leave model and channel settings empty. Use a clean shell without inherited provider credentials.
2. Place a decrypted copy of the dump at `backup.dump` in the protected folder. Confirm the project name is unused and run the following commands from the release root. The restore replaces objects in the **disposable database only**. Stop if any step fails.

```sh
export COMPOSE_PROJECT_NAME=uno-restore
docker compose config --quiet
docker compose build app runtime
docker compose pull db
docker compose up -d --wait db
docker compose exec -T db pg_restore -U postgres -d uno \
  --single-transaction --clean --if-exists --exit-on-error < backup.dump
docker compose exec -T db psql -U postgres -d uno \
  -v ON_ERROR_STOP=1 -c 'DELETE FROM uno.sessions' -c 'DELETE FROM uno.invites' \
  -c 'DELETE FROM uno.signin_attempts' -c 'DELETE FROM uno.mcp_keys' \
  -c "UPDATE uno.alerts SET delivery='cancelled' WHERE delivery='queued'"
```

3. Confirm outbound isolation, then run `docker compose up -d --no-build --pull never --wait` in the same shell. To inspect the clone remotely, use `ssh -N -L 4181:127.0.0.1:4181 admin@recovery-host` from your computer. Visit `http://localhost:4181` and sign in with the original owner password. Check memberships, drafts and a local Test answer. Existing website permissions may reference the original host. Provider-backed releases can be unavailable while disconnected.
4. Stop the drill with `docker compose stop` using the same project name. Apply the retention policy to the drill host and decrypted dump. For an actual cutover, stop the old workers, reconcile pending deliveries and indexing jobs, restore verified provider settings, configure the final HTTPS origin and proxy, and check readiness before routing traffic. Avoid changing the session key without migrating data encrypted or indexed with it.

## Changes and recovery

- **Assistant content**. Test a saved revision and review it before publishing. Each assistant retains up to 40 releases. Rollback changes the active pointer and expires old visitor sessions. Disable Live to stop serving an assistant. Already accepted external deliveries cannot be recalled.
- **Application upgrade**. Save a dump, keep the matching checkout, review schema changes and use `docker compose up -d --build --wait`. Recheck readiness, the standalone page and the widget. Roll back incompatible schema changes by restoring into an isolated project with the old app version.
- **Lost password**. Signed-in users can change their password in Settings. For lockout, follow [operator recovery](roles.md#operator-recovery). Keep the setup link private. It cannot recover an existing account.
- **Unanswered questions**. Confirm that the desired revision is Live, the URL matches an exact allowed origin and a published source contains the terms. A successful readiness probe does not verify external accounts.

