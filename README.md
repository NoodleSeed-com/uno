<p align="center">
  <img src="docs/assets/cover.jpg" width="100%" alt="Uno by Noodle Seed. A self-hosted edition of Duo. A studio assistant answers a question from its class guide.">
</p>

<p align="center">
  <a href="#quick-start"><img src="docs/assets/self-hosted.svg" alt="Self-hosted preview"></a>
  <a href="docs/operations.md"><img src="docs/assets/compose.svg" alt="Docker Compose"></a>
  <a href="CONTRIBUTING.md"><img src="docs/assets/node.svg" alt="Node.js 24"></a>
  <a href="docs/operations.md#backups"><img src="docs/assets/postgres.svg" alt="PostgreSQL 17"></a>
  <a href="LICENSE"><img src="docs/assets/license.svg" alt="Apache 2.0"></a>
</p>

<h3 align="center">Build a customer assistant. Run it on your own infrastructure.</h3>

<p align="center">
  <a href="#quick-start">Quick start</a> &nbsp;·&nbsp;
  <a href="docs/cloud.md">Deploy to a server</a> &nbsp;·&nbsp;
  <a href="#your-first-assistant">First assistant</a> &nbsp;·&nbsp;
  <a href="docs/knowledge.md">Knowledge</a> &nbsp;·&nbsp;
  <a href="docs/actions.md">Forms and offerings</a> &nbsp;·&nbsp;
  <a href="docs/conversations.md">Conversations</a> &nbsp;·&nbsp;
  <a href="#how-it-works">Architecture</a> &nbsp;·&nbsp;
  <a href="docs/integrations.md">Shopify &amp; WhatsApp</a> &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md">Contribute</a> &nbsp;·&nbsp;
  <a href="#key-contributors">Key contributors</a>
</p>

**Uno** brings the Duo workspace and a self-hosted build of its Runtime into one repository. Give your assistant the answers you trust, test it privately and publish it to a website or a standalone chat page. You can try the entire first conversation without a model key or a cloud account.

Prefer a managed service? [Noodle Seed](https://www.noodleseed.com/) runs Duo in the cloud. With Uno, you run the services, manage access and choose where your data goes.

![The Uno workspace showing a fictional pottery studio’s settings, a private test and the answers it used](docs/assets/workspace.png)

## Quick start

**Using a cloud server?** Follow the [DigitalOcean and Ubuntu guide](docs/cloud.md) before the first startup. It sets up a private workspace, public visitor routes, HTTPS and recovery.

For a local install, you’ll need Git, Docker with the Compose plugin, and OpenSSL. If you already have a checkout, open a terminal at the repository root and skip the first two commands.

```sh
git clone https://github.com/NoodleSeed-com/uno.git
cd uno
./bin/uno init
docker compose up -d --build --wait
./bin/uno doctor
```

**Open the private setup link printed by the first command.** It points to your local installation at `http://localhost:4180`. Choose a password for the owner. Keep the link and the generated `.env` private. The link stops working once the owner exists.

Already set up? Start the services with `docker compose up -d --wait` and sign in. Stop them with `docker compose down`. The database stays in a named volume. See [deployment, backups and recovery](docs/operations.md) before exposing the installation to visitors.

## Your first assistant

![Draft, test privately, review a version, then publish](docs/assets/journey.png)

Try **Willow Studio**, a fictional pottery school. You can follow the guided setup or fill out the brief in one sitting.

1. **Create the workspace.** Enter `Willow Studio`, skip the website import and choose **Answer questions**.
2. **Set up the assistant.** Name it `Willow`. Give it a greeting, a color and a suggested question. Add the example below to its knowledge.
3. **Test privately.** Ask the same question in Test and check its source. Change the answer in your draft. Test the new revision before sharing it.
4. **Publish when ready.** In Share, review the privacy notice and allowed sites. Keep the installation origin to use the standalone page. Copy the embed code for an approved website.

> **What should I bring to class?**<br>
> Just bring an apron and a little curiosity. We provide the clay, tools and glazes.

<details>
<summary><strong>See guided setup</strong></summary>

![Choose guided or manual setup in Uno](docs/assets/setup.png)

Save an unfinished brief and return later. Try **Suggest a brief** for editable recommendations based on your goal, FAQ or reviewed website text. [Set up your assistant and launcher](docs/setup.md). A saved draft stays private until you publish it. New drafts leave the current visitor experience in place. Use **Versions** to restore an earlier release or **Disable Live** to take the assistant offline.

</details>

## Inside the workspace

| You want to | Open | What happens |
| --- | --- | --- |
| Work with your team | [People and access](docs/roles.md) | Invite teammates, delegate access or transfer workspace ownership. Choose a role for editing, publishing or reviewing customer records. |
| Add another assistant | Assistant selector | Start with its own brief, knowledge, versions and visitor link. |
| Match your site | [Website appearance](docs/setup.md#match-your-website) | Upload a logo, choose a theme and preview a welcome beside the launcher. |
| Keep answers current | [Knowledge](docs/knowledge.md#schedule-website-checks) | Schedule website checks, compare changes and publish a tested policy while other edits stay private. |
| Connect a storefront | [Shopify](docs/shopify.md) | Browse products and policies, review cart changes, open merchant checkout and verify order access before sharing delivery details. |
| Reply on WhatsApp | [Conversations](docs/whatsapp.md) | Bind a business number, review a consented handoff and take over or resume replies. |
| Collect an enquiry | [Super powers → Results](docs/actions.md) | Offer a class or service, ask questions one at a time and give the visitor a receipt for the request. |
| Answer in person | [Conversations](docs/conversations.md) | Take over a consented website chat, reply, add a private note and resume the assistant. Website history is off by default. |
| Improve a weak answer | [Test or Conversations](docs/conversations.md#correct-a-response) | Check the evidence, write a reusable FAQ and approve it for the draft. |
| Track outcomes | [Analytics and Results](docs/reporting.md) | Compare assistants, dates and channels. Review requests and export daily counts without customer details. |
| Follow up with your team | [Notifications](docs/reporting.md#use-the-inbox) | Check handoffs, new requests, releases and indexing failures. Opt in to signed webhook delivery. |
| Connect an AI client | [Share → Manage client access](docs/mcp.md) | Issue a read-only key for published knowledge or offerings. Revoke it whenever needed. |

<details>
<summary><strong>Preview a custom launcher and private Test</strong></summary>

![Willow Studio’s assistant editor with its logo, glass theme and launcher preview next to a private Test](docs/assets/appearance.png)

</details>

## Choose how your assistant searches

![Uno’s Knowledge tab with reviewed website pages and a test answer linked to the exact source](docs/assets/knowledge.png)

In **Knowledge**, review website pages, upload a PDF or Markdown file and add FAQs. Choose the answer provider for each assistant. Start with local search, then test the same questions with a second provider before you publish.

| Goal | Choose | How retrieval works |
| --- | --- | --- |
| Answer without a model | **Local search** | Search approved text on your server and return the matching passage. |
| Generate answers on your infrastructure | **Ollama** | A private model can plan additional searches, compare matches and write a cited answer. |
| Keep the index on your server and use OpenAI for the answer | **OpenAI ranking** or **OpenAI answers** | Send matching passages to select or compose an answer. |
| Use hosted retrieval like Duo | **OpenAI File Search** | With owner approval, upload this version’s knowledge. The Responses API plans searches and writes answers using results from its dedicated vector store. |

[Set up a provider](docs/knowledge.md#choose-a-provider) · [Run Ollama](docs/knowledge.md#run-ollama) · [Connect OpenAI](docs/knowledge.md#connect-openai) · [Remove a hosted index](docs/knowledge.md#remove-hosted-knowledge)

## How it works

![The Uno app connects website chat and optional WhatsApp team replies to Uno Runtime and PostgreSQL. Shopify can add catalog search, cart changes and verified order lookup.](docs/assets/map.png)

The **app** checks the selected workspace, the published version, site access and visitor consent. **Runtime** receives an approved snapshot for one question. It searches locally and returns an answer with its sources. PostgreSQL stores drafts and releases. Runtime never needs a database password.

| Capability | What leaves your installation |
| --- | --- |
| Local answers | No model request. Exact FAQs and matching passages come from your published content. |
| Website import | Uno fetches the pages you request over HTTPS. Discovery may read site maps and linked pages. Review the results before adding them. |
| Optional model | Depends on the provider. Hosted indexing uploads approved text. Local or private inference can keep all knowledge under your control. [Review data flows](docs/knowledge.md#choose-a-provider). |
| Optional Shopify | The configured merchant receives catalog and cart operations. Optional order verification uses a private email relay. [Set up a store](docs/shopify.md). |
| Optional WhatsApp | Meta handles incoming messages and outgoing replies. [Set up numbers and team handoff](docs/whatsapp.md). |
| Optional client access | An authorized MCP client can retrieve published text and offerings. [Select tools and key expiry](docs/mcp.md). |
| Optional identity and delivery | A configured identity provider handles sign-in. An SMTP server can receive explicitly sent invitations. An approved webhook can receive event metadata. [Access](docs/roles.md) · [Notifications](docs/reporting.md) |

## Explore the code

```text
 _   _
| | | |_ __   ___
| | | | '_ \ / _ \
| |_| | | | | (_) |
 \___/|_| |_|\___/

uno/
|-- app/        workspace, editor, channels and web API
|-- runtime/    answer engine, MCP endpoint and widget
|-- deploy/     container build, database bootstrap and HTTPS proxy
|-- bin/        setup, diagnostics and backups
|-- scripts/    release checks for Git history and private content
|-- tests/      cross-service browser and API checks
`-- docs/       guides and editable README artwork
```

This preview covers the workflows described here. The [capability guide](docs/capabilities.md) explains the differences from managed Duo, including identity, integrations and reporting. See [contributing](CONTRIBUTING.md) for local development and [security](SECURITY.md) for operational limits.

## Key contributors

Uno builds on Duo and its Runtime. Thank you to the Noodle Seed team members who helped build and ship those projects.

<p align="center">
  <a href="https://github.com/asadatnoodle"><img src="https://avatars.githubusercontent.com/u/206455043?s=144&amp;v=4" height="64" width="64" alt="@asadatnoodle"></a>
  <a href="https://github.com/saadzafar"><img src="https://avatars.githubusercontent.com/u/60088561?s=144&amp;v=4" height="64" width="64" alt="@saadzafar"></a>
  <a href="https://github.com/WahabShah23"><img src="https://avatars.githubusercontent.com/u/14151483?s=144&amp;v=4" height="64" width="64" alt="@WahabShah23"></a>
  <a href="https://github.com/hassan50306"><img src="https://avatars.githubusercontent.com/u/82761082?s=144&amp;v=4" height="64" width="64" alt="@hassan50306"></a>
  <a href="https://github.com/fahd-noodleseed"><img src="https://avatars.githubusercontent.com/u/143561808?s=144&amp;v=4" height="64" width="64" alt="@fahd-noodleseed"></a>
  <a href="https://github.com/ahb81"><img src="https://avatars.githubusercontent.com/u/286481454?s=144&amp;v=4" height="64" width="64" alt="@ahb81"></a>
  <a href="https://github.com/naveedrafi42"><img src="https://avatars.githubusercontent.com/u/11860492?s=144&amp;v=4" height="64" width="64" alt="@naveedrafi42"></a>
</p>
<p align="center">
  <a href="https://github.com/asadatnoodle">@asadatnoodle</a> ·
  <a href="https://github.com/saadzafar">@saadzafar</a> ·
  <a href="https://github.com/WahabShah23">@WahabShah23</a> ·
  <a href="https://github.com/hassan50306">@hassan50306</a> ·
  <a href="https://github.com/fahd-noodleseed">@fahd-noodleseed</a> ·
  <a href="https://github.com/ahb81">@ahb81</a> ·
  <a href="https://github.com/naveedrafi42">@naveedrafi42</a>
</p>

[Apache License 2.0](LICENSE) · [Notices and artwork](NOTICE) · [Runtime documentation](runtime/README.md)

