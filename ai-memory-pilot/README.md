# AI Memory (pilot)

Implements issue #4: private, portable memory for AI agents. Stores approved
preferences and summaries, scoped per agent/platform, with full user control
to inspect, list, export, and delete memory, plus import/export for
portability across platforms.

Only explicitly-approved content (`approved: true`) can be written — this
models the issue's requirement that memory holds reviewed preferences and
summaries, not raw unreviewed agent output.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. All entries live as one JSON
object at `<prefix>/memory.json` in the bucket. Not yet integrated into the
main gateway (`index.js`); it's a standalone companion module.

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `AI_MEMORY_PREFIX` — defaults to `ai-memory` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON helpers.
- `src/core.mjs` — `AgentMemory` class: set/get/list/delete/export/import.
- `src/mcp_server.mjs` — MCP server exposing `memory_set`, `memory_get`,
  `memory_list`, `memory_delete`, `memory_export`, `memory_import` over stdio.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
