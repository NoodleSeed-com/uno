# Run Uno on a cloud server

One Ubuntu server can host a small, always-on Uno installation. This walkthrough uses **a DigitalOcean Droplet, a dedicated hostname and Docker Compose**. Only the web proxy listens for Internet traffic. You can use the same layout on another Ubuntu VM with a persistent disk, a stable address and firewall controls.

[Create the server](#1-create-the-server) · [Install the tools](#2-install-the-tools) · [Start Uno](#3-start-uno) · [Configure HTTPS](#4-configure-https) · [Open the assistant](#5-open-the-assistant) · [Operate and recover](#6-operate-and-recover)

```text
  Team network ──────────┐       Ubuntu VM
                         ▼    ┌─────────────────────────────────────────┐
  Visitor ── HTTPS ───► Caddy │ 127.0.0.1:4180 ──► app ──┬─► Runtime   │
  after approval         │    │                           └─► Postgres  │
                         │    │                               + volume  │
                         │    └─────────────────────────────────────────┘
                         └── workspace access restricted by source IP
```

This is a single-server preview. The app handles background jobs as well as HTTP traffic. Keep one app replica running. The server and disk are single points of failure. Plan for downtime during maintenance. Independent customers should use separate installations because the owner, model credentials, store and WhatsApp number are installation-wide.

## 1. Create the server

1. [Create a Droplet](https://docs.digitalocean.com/products/droplets/how-to/create/) with a fresh Ubuntu 24.04 LTS image, persistent storage, SSH key authentication and monitoring. For a small evaluation, start with **2 vCPUs, 4 GiB RAM and 40 GiB of disk**. This is a starting estimate for local search or an external model. Measure memory, disk and latency under your expected load. Size a local model host separately.
2. Use a stable public IP. Point the DNS `A` record for a dedicated hostname such as `uno.example.com` to it. Add `AAAA` only if IPv6 reaches the same server. Use direct DNS here. A CDN or load balancer changes the trusted proxy boundary.
3. [Attach a cloud firewall](https://docs.digitalocean.com/products/networking/firewalls/how-to/create/). Allow inbound TCP **22** only from your admin IP or VPN, and TCP **80 and 443** for certificate validation and HTTPS. Deny other inbound connections, including 4180, 5432, 8787, 11434 and Caddy's admin port. Apply the same policy for IPv6. Keep an SSH session open while checking a second login.
4. Plan outbound access for DNS, time sync, package and image registries, certificate issuance, approved website imports and providers you enable. Restrict access to cloud metadata and private services from app containers. Keep automatic OS security updates enabled.
5. Have a stable **operator egress IP** for the browser. Team members need an approved IP too. The proxy below initially denies every visitor. A VPN with fixed egress works for a distributed team.

Use a dedicated host. The following commands assume a fresh install with no existing `uno` Compose project or proxy sites. Never transfer an entire working directory, private setup links, local credentials or a data volume to a new server.

## 2. Install the tools

On your computer, verify the server SSH host key using a trusted channel. Copy a release archive cleared for this server and its checksum. The archive used here contains a top-level `uno/` directory. Replace the example destination with your SSH account and address.

```sh
VM=admin@203.0.113.20
ssh "$VM" 'umask 077; mkdir -p ~/uno-upload'
scp Uno-source.zip SHA256SUMS "$VM:uno-upload/"
ssh "$VM"
```

In that remote shell, check the checksum against a trusted release and stage the files in a new directory. Stop on any error. Use an account with sudo privileges. On an image that starts with root access, these commands can also run from the initial root session.

```sh
cd ~/uno-upload
sha256sum -c SHA256SUMS
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg openssl unzip nano
sudo mkdir -m 0700 /opt/uno
sudo unzip -q Uno-source.zip -d /opt
sudo chmod 755 /opt/uno/bin/uno /opt/uno/deploy/bootstrap.sh
sudo -i
```

The remaining **server** commands run in this administrative shell. Use the official [Docker Engine for Ubuntu](https://docs.docker.com/engine/install/ubuntu/#install-using-the-apt-repository) and [Caddy Debian/Ubuntu](https://caddyserver.com/docs/install#debian-ubuntu-raspbian) repositories. These commands target a fresh Ubuntu 24.04 system.

```sh
set -o pipefail
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod 0644 /etc/apt/keyrings/docker.asc
cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
  gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
chmod 0644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
  -o /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin caddy
systemctl enable --now docker caddy
docker compose version
caddy version
```

If you already have a reviewed release checkout, use its root in place of `/opt/uno`. Skip the archive copy and extraction steps. Avoid giving ordinary workspace users access to Docker or the server shell.

## 3. Start Uno

Change the example hostname below to your real DNS name. Run initialization once. Its default setup link points at localhost, so this procedure suppresses the output and uses the HTTPS setup screen instead.

```sh
cd /opt/uno
./bin/uno init >/dev/null
nano .env
```

Edit these existing lines. Preserve all generated secrets. Use the exact HTTPS origin without a trailing slash, port 443 suffix, path or query.

```dotenv
PUBLIC_ORIGIN=https://uno.example.com
UNO_PORT=4180
UNO_TRUST_PROXY=1
```

Trust the proxy only with the supplied single-proxy configuration, on a dedicated machine. It overwrites `X-Real-IP` and keeps the browser's original `Origin`. Leave external accounts blank for the first test. Avoid unredacted `docker compose config` output, which contains secrets.

```sh
chmod 600 .env
docker compose config --quiet
docker compose up -d --build --wait --wait-timeout 300
./bin/uno doctor
curl -fsS http://127.0.0.1:4180/readyz
docker compose ps
```

Expect `{"ok":true}`. Only the app should have a host port mapping, on `127.0.0.1:4180`. PostgreSQL data lives in the Compose volume. Check that a new install has its own volume. The database bootstrap runs only on the first initialization.

## 4. Configure HTTPS

[Caddy manages certificates](https://caddyserver.com/docs/automatic-https) on the host. The [example Caddyfile](../deploy/Caddyfile.example) leaves visitor and WhatsApp routes closed. Keep the public routes commented until the owner is set up.

```sh
cd /opt/uno
cp -n /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-uno
install -m 0644 deploy/Caddyfile.example /etc/caddy/Caddyfile.uno
nano /etc/caddy/Caddyfile.uno
```

Replace `uno.example.com` with your hostname and `192.0.2.10/32` with your browser's public IP in CIDR form. Use `/32` for one IPv4 or `/128` for one IPv6. Multiple addresses go on the same `remote_ip` line, separated by spaces. Avoid a catch-all range. Keep the full request path, OPTIONS preflight, request body and origin intact. The supplied config leaves access logging off.

Validate and activate. Run this block again after editing the staged file.

```sh
caddy validate --config /etc/caddy/Caddyfile.uno --adapter caddyfile &&
  install -m 0644 /etc/caddy/Caddyfile.uno /etc/caddy/Caddyfile &&
  systemctl reload caddy
```

From a computer on the **approved network**, run `curl -fsS https://uno.example.com/readyz` using your real hostname. Verify the certificate without bypassing validation. Expect an HTTP 403 from an unapproved network.

1. Open the HTTPS site from the approved network. In a private, unrecorded SSH terminal, open `/opt/uno/.env` and copy only `UNO_SETUP_TOKEN` into **Setup token**. Choose a unique owner password. Keep the environment file private.
2. Sign out and sign back in with the owner password and the email field blank. The setup token cannot recover your account. Store recovery material securely.
3. Create a fictional assistant with one FAQ. Leave **Local search** selected. Save, create a private **Test**, ask the FAQ and compare the answer. Check a question the assistant cannot answer.
4. Under **Share**, add the exact origins of authorized websites, including the installation's own HTTPS origin for standalone chat. Review the privacy notice, publish the tested version and open its standalone page as the operator.

## 5. Open the assistant

Keep the workspace private. In `/etc/caddy/Caddyfile.uno` uncomment the four lines beginning with the `@visitors` matcher and its `handle` block. Repeat the validation and activation block above. Leave the fallback `respond 403` in place. Use the optional three-line WhatsApp block only when ready to verify a configured number.

From a different network, verify that the standalone link loads, consent precedes a chat turn, the FAQ works and the website embed works from an approved origin. Check that `/`, `/api/state` and `/readyz` still return **403**. Add team IPs through the operator matcher. Never expose Runtime or its internal MCP interface directly.

- **OpenAI or Ollama**. Follow the [provider guide](knowledge.md#choose-a-provider). Keep provider keys on the server. An Ollama container requires the additional Compose file for lifecycle commands. Avoid exposing its API to the Internet.
- **Shopify and WhatsApp**. Follow the [connector guide](integrations.md). Use test accounts first. The callback path is `/v1/channels/whatsapp/meta`. Keep query strings, verification tokens, signatures and request bodies out of logs.
- **Before customer traffic**. Apply traffic limits at your network edge, verify actual provider responses and deletion, review retention, set disk and error alerts, test a restore and document who can rotate keys. Uno's application limits alone do not protect the host from high traffic.

**Updating an existing proxy.** Compare the visitor matcher with the [current Caddyfile](../deploy/Caddyfile.example). The widget uses `/power-flow.js` for forms and offerings. The visitor API also needs the `handoff` and `welcome` paths under the assistant’s Live URL. Keep the workspace, owner API and Runtime private. Validate and reload Caddy, then check an allowed and a disallowed origin. Use a synthetic enquiry and a consented handoff before opening public traffic.

**Optional routes.** Website shopping also uses `/shop.js` and the `shop` operation on the existing visitor API. For [read-only MCP](mcp.md), enable the separate four-line `@mcp` block only if remote clients need it. Without a key the opened route should return 401 on a JSON POST. Keep `/auth/callback` within the existing operator access rules when configuring [OpenID Connect](roles.md#optional-openid-connect). Restrict proxy logs and credentials for the [WhatsApp callback](whatsapp.md).

## 6. Operate and recover

From `/opt/uno` run `./bin/uno backup`. Keep encrypted backups off the VM with a retention schedule. Preserve the matching release and environment secrets separately, especially `UNO_SESSION_KEY`. A local dump alone cannot survive a lost server. Follow the [isolated restore drill](operations.md#backups) before relying on a backup.

Monitor `./bin/uno doctor`, `docker compose ps`, free disk, certificate expiry and HTTPS readiness from an approved address. Readiness checks service connectivity. Test a real assistant separately. Before upgrades, take a backup, stage reviewed code in a separate directory, preserve the existing secrets and Compose project name, review migration notes and schedule downtime. Only one app should run background jobs for the installation. Avoid `docker compose down -v`, which deletes named volumes.

| Symptom | First check |
| --- | --- |
| HTTPS certificate missing | Verify A and AAAA, inbound ports 80 and 443, Caddy validation and `journalctl -u caddy`. Keep diagnostics private. |
| Operator sees 403 | Check the actual VPN or IPv6 source address, exact `PUBLIC_ORIGIN`, forwarded Origin and cookie settings. Never disable CSRF checks. |
| Proxy reports 502 | Run the loopback readiness probe and `docker compose ps`. Verify the proxy runs on the host and points to the configured app port. |
| Large save stalls | Check the [request limits](operations.md#network-and-secrets). The Node server allows 20 seconds for the incoming request. Use smaller batches on slow links. |
| A connection changed | Check credentials, restart the affected service and test a new version before publishing. Keep the original OpenAI project available for cleanup. |

For a second VM, repeat the installation with a distinct hostname and new secrets. Use the recovery procedure for a migration. A server snapshot containing a working channel worker can send real replies if it starts with production credentials.
