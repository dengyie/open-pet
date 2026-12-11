# OpenPet MCP Compatibility Matrix

> Last checked against source and tests: 2026-12-11 (`main@dcb7d6c3`)

Automated tests establish the server-side protocol behavior. They do not establish that a named third-party client can connect and use it without client-specific configuration.

| Integration surface | Status | Evidence boundary |
| --- | --- | --- |
| Local HTTP MCP protocol | Automated server tests | JSON-RPC behavior, auth, session lifecycle, tool validation, and loopback sidecar routing are covered. |
| Codex clients | Not verified in a real client | Use only after configuring the local MCP URL and token; no client-specific acceptance evidence is archived here. |
| Claude Desktop | Not verified in a real client | No client-specific transport or configuration acceptance evidence is archived here. |
| Cursor / Windsurf | Not verified in a real client | No client-specific transport or configuration acceptance evidence is archived here. |
| OpenAI Agents SDK | Not verified in a real client | The server exposes MCP JSON-RPC; this is not evidence of an SDK-specific tool bridge. |

## Implemented Server Behavior

- The local HTTP service is disabled by default and binds to loopback.
- `POST /mcp` supports MCP protocol version `2025-03-26`, `initialize`, `notifications/initialized`, other notifications, `ping`, `tools/list`, and `tools/call`.
- Calls after `initialize` require both the configured HTTP bearer token and the returned `Mcp-Session-Id`.
- MCP sessions expire after one hour by default and are bounded to 16 active sessions. The Service surface can revoke all sessions without rotating the token; `DELETE /mcp` revokes one session.
- Token rotation clears existing MCP sessions. Tool arguments are validated against each declared input schema.
- `GET /mcp` emits one authenticated `text/event-stream` endpoint handshake. It is not a long-lived bidirectional transport.
- The server exposes tools only. It does not expose MCP resources or prompts.
- Legacy `ibot.*` tool names remain aliases for upgrade compatibility; new integrations should use `openpet.*`.

## Verification Sources

- [`mcp-usage.md`](./mcp-usage.md) contains a local `curl` walkthrough.
- `tests/backend/mcp-sidecar.test.js` exercises the Backend sidecar endpoint and its loopback boundary.
- `tests/services/local-http-service.test.js` and `tests/services/mcp-transport-service.test.js` cover authentication, session TTL/revocation, notifications, ping, and tool behavior.

Do not report a named client as supported until a real client connection and a representative tool call have been verified and recorded.
