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
own independent on-disk store and env var for its root directory, exactly
as it has as a standalone server — nothing about the individual pilots
changes.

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

Pilot / demo mode only, same as every module it wraps: local disk, no
network, not wired into the main gateway (`index.js`).

## Usage

Run the tests (spins up every pilot's store in an isolated temp directory,
no `npm install` needed beyond the repo root's existing
`@modelcontextprotocol/sdk`):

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

Each pilot's store root directory can still be overridden independently:
`RECEIPTVAULT_ROOT`, `AI_MEMORY_ROOT`, `AI_BACKUP_ROOT`, `MERCHANTHUB_ROOT`,
`AI_PROOF_ROOT`, `FILEDROP_ROOT`, `KNOWLEDGEVAULT_ROOT`, `DATAMARKET_ROOT`.
