# AI Memory (pilot)

Implements issue #4: private, portable memory for AI agents. Stores approved
preferences and summaries, scoped per agent/platform, with full user control
to inspect, list, export, and delete memory, plus import/export for
portability across platforms.

Only explicitly-approved content (`approved: true`) can be written — this
models the issue's requirement that memory holds reviewed preferences and
summaries, not raw unreviewed agent output.

## Status

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
entries live in a local JSON file (`~/.storx-ai-memory-pilot/memory.json` by
default, override with `AI_MEMORY_ROOT`). Not wired to a live StorX bucket
and not integrated into the main gateway (`index.js`).

## Layout

- `src/core.mjs` — `AgentMemory` class: set/get/list/delete/export/import.
- `src/mcp_server.mjs` — MCP server exposing `memory_set`, `memory_get`,
  `memory_list`, `memory_delete`, `memory_export`, `memory_import` over stdio.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
