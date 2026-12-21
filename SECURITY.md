# Security

This is a self-hosted preview. Use synthetic content first. Review your deployment, access boundaries, dependencies, provider configuration and backups before handling customer information.

**Report a vulnerability privately.** Use the repository’s private vulnerability reporting feature if enabled, or contact the deployment owner through a trusted private channel. Include the version, impact, a minimal reproduction using fictional data and the affected component. Keep credentials, customer messages and exploit details out of public issues.

## Deployment boundary

- Assign [workspace roles](docs/roles.md#choose-a-role) according to the data and actions each person needs. Use workspace-bound stores and phones for separate businesses. The administrator retains installation-wide access. Isolate customers who need separate administrators or systems.
- A published source is public. The website origin list controls browser embedding and is insufficient for protecting private knowledge. Keep the Runtime bearer, setup token, database credentials and service ports private.
- Sign-in uses scrypt, expiring HTTP-only cookies, same-origin checks and a CSRF token. Protect the origin with HTTPS and enforce rate limits at the proxy. Do not log request bodies, fragment links or authorization headers.
- Treat imported text as untrusted. Review it before use. Restrict server egress. Content from external pages and model responses can be inaccurate or misleading.
- Keep the installation key and backups secure. Follow the [recovery guide](docs/operations.md#backups) and rehearse restoration. Provider delivery and retained backups have separate lifecycles.

If a deployment is compromised, restrict ingress, disable Live, preserve minimal evidence, invalidate affected sessions and rotate exposed credentials. Rebuild from a verified source and review access and published versions before restoring service.


## Optional data sharing

- The installation owner approves model-assisted setup and model welcomes separately. [Setup](docs/setup.md) describes the eligible inputs. An enabled model welcome can run when the launcher loads, before visitor consent to chat.
- Review [conversation retention](docs/conversations.md) before enabling team replies. Treat drafts, versions and approved corrections as potential public information. Remove personal details before authoring an FAQ. Only the original reviewer can read their own note through the workspace.
- Keep all form fields free of passwords and payment data. The server validates [form reviews](docs/actions.md) against the active release and checks consent again when saving a request.

- Keep optional [MCP keys](docs/mcp.md) in each client’s secret store and rotate them independently. Publish only material that authorized clients can retain. Rate-limit both web and MCP routes.
- Keep order codes, merchant access tokens and phone secrets out of transcripts. Review identity provider metadata and allow only operator-approved webhook destinations. Verify webhook signatures before acting on events.

## Knowledge providers

Use a dedicated project for hosted retrieval. Approving a hosted Test transfers saved source text before publication. Keep the original project credentials until [remote cleanup](docs/knowledge.md#remove-hosted-knowledge) finishes. A lost provider response can leave an unrecorded remote file. Check the provider console after an interrupted upload. Keep Ollama private, disable cloud features and limit access to the internal API. Validate citation text against the source before relying on generated answers.
