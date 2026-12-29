# AI Knowledge Vault (pilot)

Implements issue #9: private enterprise knowledge storage for AI. Stores
internal documents per vault with scoped access, granular per-document
read/write permissions, an audit log of create/read/update/grant/revoke
actions, change-detected versioning (identical content produces no new
version), and metadata/content search. Search only ever surfaces documents
the requesting actor can read, so it is safe to point an authorized
RAG/embedding pipeline at it.

## Status

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
documents and the audit log live in local JSON files
(`~/.storx-knowledgevault-pilot/` by default, override with
`KNOWLEDGEVAULT_ROOT`). Not wired to a live StorX bucket and not integrated
into the main gateway (`index.js`). No embedding/RAG pipeline is included —
only the access-scoped search a pipeline would call.

## Layout

- `src/core.mjs` — `KnowledgeVault` class.
- `src/mcp_server.mjs` — MCP server exposing `kv_put_document`,
  `kv_get_document`, `kv_list_versions`, `kv_grant_access`,
  `kv_revoke_access`, `kv_search`, `kv_audit_log` over stdio.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
