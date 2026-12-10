# OpenPet MCP Usage

The MCP endpoint is disabled by default. Enable the local HTTP service from the Control Center Service tab; it remains loopback-only.

## Enable

1. Open Control Center.
2. Go to Service.
3. Enable HTTP API.
4. Save.
5. Copy the MCP endpoint and token.

Copy the MCP URL and token from Service settings. The URL uses the configured loopback host and port, for example:

```text
http://127.0.0.1:<port>/mcp
```

Set it in the shell for the examples below:

```bash
export OPENPET_MCP_URL='http://127.0.0.1:<port>/mcp'
```

Every request must include one token header:

```text
Authorization: Bearer <token>
```

or:

```text
X-OpenPet-Token: <token>
```

## Initialize

```bash
curl -i "$OPENPET_MCP_URL" \
  -H "Authorization: Bearer $OPENPET_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize"}'
```

Save the returned `Mcp-Session-Id` header. Tool requests must include it.

## List Tools

```bash
curl "$OPENPET_MCP_URL" \
  -H "Authorization: Bearer $OPENPET_TOKEN" \
  -H "Mcp-Session-Id: $OPENPET_MCP_SESSION" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

## Call A Tool

```bash
curl "$OPENPET_MCP_URL" \
  -H "Authorization: Bearer $OPENPET_TOKEN" \
  -H "Mcp-Session-Id: $OPENPET_MCP_SESSION" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"openpet.say","arguments":{"text":"hello from MCP"}}}'
```

## Stream Handshake

`GET /mcp` is a short authenticated endpoint handshake for clients probing streamable HTTP. It is not a persistent bidirectional event stream:

```bash
curl "$OPENPET_MCP_URL" \
  -H "Authorization: Bearer $OPENPET_TOKEN" \
  -H "Mcp-Session-Id: $OPENPET_MCP_SESSION"
```

The current implementation exposes tools only. It does not expose MCP resources or prompts.

The service responds with a short `text/event-stream` endpoint event.

## Tools

- `openpet.status`: returns the pet snapshot.
- `openpet.say`: shows a speech bubble.
- `openpet.play_action`: plays an action by id.
- `openpet.set_event`: sets a pet event with an optional message.

Legacy `ibot.*` tool names remain accepted for upgrade compatibility, but new integrations should use `openpet.*`.

## Security Notes

- The service binds only to loopback hosts.
- The service is off by default.
- Token rotation revokes every MCP session.
- Service tab can revoke all MCP sessions without rotating the token.
- Access logs do not store token values.
