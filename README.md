# ai-support-platform-mcp

Standalone HTTP MCP server for the [AI Support Platform](https://github.com/gowthamcodemaster/ai-support-platform)
capstone project — the "MCP Server" deliverable, built with the official
[`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk)
rather than hand-rolled JSON-RPC, and kept as its own sibling project so it
can be versioned, run, and registered independently of the main app.

It exposes every ticket REST operation as an MCP **tool**, plus **resources**
(live ticket data and the OpenAPI spec as readable URIs) and **prompts**
(pre-built instruction templates), using Streamable HTTP transport (MCP spec
2025-03-26).

## Why a separate repo

The ticket platform's `/mcp-server/` deliverable previously lived inline as
`src/mcp.js` inside the main app, using a hand-written JSON-RPC switch
statement. This repo replaces that with a properly SDK-backed server,
structured the same way the official MCP labs build one: as an independent
project that calls the ticket platform's REST API over HTTP, the same way any
other MCP client would.

## Project structure

```
src/
  index.js   Express entry point — mounts the MCP router, listens on PORT
  mcp.js     McpServer definition: tools, resources, prompts, API key guard
```

## Tools

| Tool              | Maps to                                                                        |
| ----------------- | ------------------------------------------------------------------------------ |
| `create_ticket`   | `POST /tickets`                                                                |
| `get_ticket`      | `GET /tickets/:id`                                                             |
| `list_tickets`    | `GET /tickets` (status, urgency, category, submitter_ref, search, page, limit) |
| `update_ticket`   | `PATCH /tickets/:id`                                                           |
| `close_ticket`    | `DELETE /tickets/:id`                                                          |
| `research_ticket` | `POST /tickets/:id/research`                                                   |
| `escalate_ticket` | `POST /tickets/:id/escalate`                                                   |
| `get_stats`       | `GET /tickets/stats`                                                           |

## Resources

- `tickets://catalogue` — live snapshot of the most recent tickets
- `tickets://stats` — aggregated counts by status/urgency
- `tickets://openapi` — the ticket platform's OpenAPI 3.1 spec, read live from
  disk on the sibling `ai-support-platform` checkout

## Prompts

- `review_ticket_schema` — checks the Ticket model, validators, and OpenAPI
  spec for consistency
- `seed_test_tickets [count]` — creates realistic test tickets across all
  categories via `create_ticket`

## Configuration

| Variable          | Default                        | Purpose                                                                                        |
| ----------------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `PORT`            | `3100`                         | Port this MCP server listens on                                                                |
| `TICKETS_API_URL` | `http://localhost:3000/api/v1` | Base URL of the running ticket REST API                                                        |
| `TICKETS_API_DIR` | `../ai-support-platform`       | Path to the sibling checkout, used to read `docs/openapi.yaml`                                 |
| `MCP_API_KEY`     | _(unset)_                      | If set, requires the `x-mcp-api-key` header on every request. Unset = open (local dev default) |

## Running locally

```bash
npm install
# Make sure ai-support-platform is running on port 3000 first
npm start
# MCP endpoint: http://localhost:3100/mcp
```

## Registering with Claude Code

From the `ai-support-platform` project root:

```bash
claude mcp add --transport http ai-support-platform-mcp http://localhost:3100/mcp --scope project
```

Then inside a Claude Code session:

```
/mcp
```

`ai-support-platform-mcp` should show as Connected with 8 tools, 3 resources,
and 2 prompts. Reference resources with `@ai-support-platform-mcp:tickets://stats`,
and invoke prompts as `/mcp__ai-support-platform-mcp__review_ticket_schema`.

## Security note

This is a local capstone scaffold. The API key guard is optional (controlled
by `MCP_API_KEY`) and uses a simple header comparison — do not expose this
endpoint publicly without real authentication, rate limiting, and transport
hardening.

## License

MIT
