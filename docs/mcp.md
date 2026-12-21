# Connect an AI client

A publisher can give a compatible Model Context Protocol client read-only access to one **Live** assistant. The endpoint stays unavailable to callers without a key. It never accepts a draft or a client-supplied knowledge base.

## Give a client access

1. Publish reviewed knowledge or enabled offerings. Open **Share → Manage client access**.
2. Name the client. Choose a lifetime of 1, 7, 30 or 90 days. Select only the tools that client needs. Choose **Create read-only key**.
3. Save the key in the client’s secret store immediately. It is shown once. Use the displayed MCP address as the server URL, and set the HTTP header `Authorization: Bearer <key>`. Keep the key out of URLs, chat messages, logs, screenshots and source control.
4. Use a client that supports [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) with a custom bearer header. Connect and list tools. Try an approved FAQ, then a question with no matches. Verify the assistant’s unpublished changes stay private.

| Tool | Input | Returned data |
| --- | --- | --- |
| `search_knowledge` | `{"query":"Where is the studio?"}` | Local search results from the Live FAQs and approved sources. No chat history or model request. |
| `list_offerings` | `{}` | Enabled offering names, types, descriptions and displayed prices. No form submission, inventory lookup or reservation. |

## Check a connection

Use a test key and a private terminal. With a shell variable `UNO_MCP_URL` set to the displayed address, the following Bash commands discover the tools and query the first one. Use an isolated terminal where process arguments cannot be viewed by other users.

```sh
read -rsp 'Client key ' UNO_MCP_KEY
printf '\n'
uno_mcp_request() {
  printf 'header = "Authorization: Bearer %s"\n' "$UNO_MCP_KEY" |
    curl --fail-with-body --silent --show-error --config - \
      -H 'Content-Type: application/json' \
      -H 'Accept: application/json, text/event-stream' \
      -H 'MCP-Protocol-Version: 2025-11-25' \
      --data "$1" "$UNO_MCP_URL"
}
uno_mcp_request '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"local-check","version":"1"}}}'
uno_mcp_request '{"jsonrpc":"2.0","method":"notifications/initialized"}'
uno_mcp_request '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
uno_mcp_request '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_knowledge","arguments":{"query":"Where is the studio?"}}}'
unset UNO_MCP_KEY
unset -f uno_mcp_request
```

Uno serves stateless JSON responses to POST requests. It accepts protocol versions `2025-11-25`, `2025-06-18` and `2025-03-26`. Clients that require OAuth discovery, browser-based cross-origin requests, a streaming GET connection or an anonymous URL need a different connection method.

## Revoke, rotate and expose safely

**Revoke** stops a client immediately. To rotate a key, create a new one, update the client and revoke the old one. Every new Live activation, including knowledge-only publication, rollback or disable, invalidates all older client keys. Returning to an earlier version does not restore old keys. Issue fresh keys after reviewing the active content. At most 20 current keys are allowed per assistant.

- For a remote client, enable only the four lines starting with `@mcp` in the [Caddy example](../deploy/Caddyfile.example) and [validate the proxy](cloud.md#4-configure-https). Keep Runtime and the workspace private. A local client on the same machine can use the loopback app address.
- A 401 usually means a missing, expired or revoked key. For a 403, check your proxy rules and browser origin. For a 429, reduce call frequency. The app limits requests by address and client, and tool calls per assistant use a separate hourly counter configured by `UNO_HOURLY_LIMIT`.
- Uno stores a digest of each key. Treat any published material as readable by every authorized client for that tool. Third-party clients may retain results. Revocation cannot recall previously returned content.
