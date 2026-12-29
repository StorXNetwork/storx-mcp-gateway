# AI Storage Pilots MCP (unified server)

A single MCP server process that combines every pilot module for issues
#3–#10 — AI ReceiptVault, AI Memory, AI Backup, AI MerchantHub, AI Proof,
AI FileDrop, AI Knowledge Vault, and AI DataMarket — into one connection,
instead of launching eight separate servers to test them.

It does not reimplement anything: it imports each pilot's existing
`core.mjs` class directly (`receiptvault-pilot`, `ai-memory-pilot`,
`ai-backup-pilot`, `merchanthub-pilot`, `ai-proof-pilot`, `filedrop-pilot`,
`knowledgevault-pilot`, `datamarket-pilot`, as siblings of this folder) and
registers all of their tools on one `Server` instance. Each pilot keeps its
own independent StorX bucket key prefix and env var, exactly as it has as
a standalone server — nothing about the individual pilots changes.

Tool names are namespaced per pilot so there is no overlap:

| Prefix       | Pilot                  | Issue |
|--------------|-------------------------|-------|
| `receipt_*`  | AI ReceiptVault         | #3    |
| `memory_*`   | AI Memory               | #4    |
| `backup_*`   | AI Backup               | #5    |
| `catalog_*`  | AI MerchantHub          | #6    |
| `proof_*`    | AI Proof                | #7    |
| `filedrop_*` | AI FileDrop             | #8    |
| `kv_*`       | AI Knowledge Vault      | #9    |
| `dataset_*`  | AI DataMarket           | #10   |

52 tools in total.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. All 8 pilots write into one
bucket (`ai-storage-pilots` by default), each under its own key prefix.
Not wired into the main gateway (`index.js`).

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots`.

## Usage

Run the tests (every pilot's store is swapped for an in-memory fake S3
client, no real network/credentials needed, no `npm install` beyond the
repo root's existing `@modelcontextprotocol/sdk`):

```bash
cd ai-storage-pilots-mcp
npm test
```

Run the server directly:

```bash
node src/server.mjs
```

Or inspect it interactively with the official MCP inspector:

```bash
npx @modelcontextprotocol/inspector node src/server.mjs
```

Or point an MCP client (e.g. Claude Desktop) at it via
`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ai-storage-pilots": {
      "command": "node",
      "args": ["/absolute/path/to/ai-storage-pilots-mcp/src/server.mjs"]
    }
  }
}
```

Each pilot's key prefix inside the bucket can still be overridden
independently: `RECEIPTVAULT_PREFIX`, `AI_MEMORY_PREFIX`,
`AI_BACKUP_PREFIX`, `MERCHANTHUB_PREFIX`, `AI_PROOF_PREFIX`,
`FILEDROP_PREFIX`, `KNOWLEDGEVAULT_PREFIX`, `DATAMARKET_PREFIX`.
