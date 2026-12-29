# AI Knowledge Vault (pilot)

Implements issue #9: private enterprise knowledge storage for AI. Stores
internal documents per vault with scoped access, granular per-document
read/write permissions, an audit log of create/read/update/grant/revoke
actions, change-detected versioning (identical content produces no new
version), and metadata/content search. Search only ever surfaces documents
the requesting actor can read, so it is safe to point an authorized
RAG/embedding pipeline at it.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. Documents and the audit log
each live as one JSON object (`<prefix>/documents.json`,
`<prefix>/audit.json`) in the bucket. Not integrated into the main gateway
(`index.js`). No embedding/RAG pipeline is included — only the
access-scoped search a pipeline would call.

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `KNOWLEDGEVAULT_PREFIX` — defaults to `knowledgevault` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON helpers.
- `src/core.mjs` — `KnowledgeVault` class.
- `src/mcp_server.mjs` — MCP server exposing `kv_put_document`,
  `kv_get_document`, `kv_list_versions`, `kv_grant_access`,
  `kv_revoke_access`, `kv_search`, `kv_audit_log` over stdio.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
