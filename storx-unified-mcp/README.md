# StorX Unified MCP

A single MCP connection that fronts every StorX pilot in this repo, so a
client (e.g. Claude Desktop) needs only **one** `mcpServers` entry instead
of several.

It does not reimplement anything:

- **The 8 AI storage pilots (issues #3–#10)** run **in-process**. Their
  tools and handlers come from [`src/pilots.mjs`](src/pilots.mjs), which
  imports each pilot's existing `core.mjs` class directly
  (`receiptvault-pilot`, `ai-memory-pilot`, `ai-backup-pilot`,
  `merchanthub-pilot`, `ai-proof-pilot`, `filedrop-pilot`,
  `knowledgevault-pilot`, `datamarket-pilot`, as siblings of this folder).
  No subprocess, no extra wrapper server just for them.
- **The main gateway** (`../index.js`) and **AI SafeSave** (issue #1,
  `../safesave-pilot`, Python) each run as a **child process**, connected
  to as an MCP client over stdio — they're separate products/runtimes
  that can't be imported in-process the way the 8 pilots' plain JS
  classes can.

Tool names are already namespaced by each source, so there's no collision
when merged here:

| Prefix       | Source                        | Issue |
|--------------|--------------------------------|-------|
| *(none)*     | Main gateway (`list_buckets`, `upload_object`, etc.) | — |
| `receipt_*`  | AI ReceiptVault                | #3    |
| `memory_*`   | AI Memory                       | #4    |
| `backup_*`   | AI Backup                       | #5    |
| `catalog_*`  | AI MerchantHub                  | #6    |
| `proof_*`    | AI Proof                        | #7    |
| `filedrop_*` | AI FileDrop                     | #8    |
| `kv_*`       | AI Knowledge Vault              | #9    |
| `dataset_*`  | AI DataMarket                   | #10   |
| `save_generated_text` | AI SafeSave            | #1    |

61 tools in total (8 gateway + 52 pilots + 1 SafeSave).

## Configuration

Reads the same `.env` at the repo root as `index.js` and each pilot:

- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required (used by the gateway and the 8 pilots).
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_REGION` — defaults to `us-east-1`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared bucket for the 8 pilots; each still writes under its own key prefix — see `src/pilots.mjs`).
- `SAFESAVE_MODE` — defaults to `demo` (local only, never touches StorX). Live mode needs its own dedicated, upload-only vault credential and the checklist in `../safesave-pilot/SECURITY.md` — do not point it at the shared master key above.
- `SAFESAVE_PYTHON` — optional override for the SafeSave venv's Python interpreter path; defaults to `../safesave-pilot/.venv/bin/python`.

## Usage

```bash
npm test               # mocked unit tests for the 8 in-process pilots, no network/credentials
node src/server.mjs    # run the real server (spawns the gateway + SafeSave as children)
node cleanup-test-data.mjs [--delete] [--only=receiptvault,ai-memory]  # clear test data for the 8 pilots
```

Claude Desktop (or any local MCP client) config — one entry for everything:

```json
{
  "mcpServers": {
    "storx": {
      "command": "node",
      "args": ["/absolute/path/to/storx-unified-mcp/src/server.mjs"],
      "env": {
        "STORX_ACCESS_KEY": "...",
        "STORX_SECRET_KEY": "...",
        "STORX_ENDPOINT": "https://gateway.storx.io",
        "STORX_REGION": "us-east-1",
        "STORX_BUCKET": "ai-storage-pilots",
        "SAFESAVE_MODE": "demo"
      }
    }
  }
}
```
