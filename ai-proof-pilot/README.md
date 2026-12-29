# AI Proof (pilot)

Implements issue #7: verifiable evidence for AI agent transactions. Records
signed agent authorizations and transaction evidence with SHA-256 hashes,
timestamps and metadata, supports authorized/revocable sharing with a
grantee, export, and optional external anchoring (recording a reference to
an independent, externally-verifiable anchor).

As the issue notes: a recorded hash proves the evidence has not been
altered since it was stored — it does not, by itself, establish the legal
validity of the underlying transaction. `proof_export` always carries that
disclaimer alongside the data.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. Evidence and share grants
each live as one JSON object (`<prefix>/ledger.json`,
`<prefix>/grants.json`) in the bucket. Not integrated into the main
gateway (`index.js`), and external anchoring only records a reference
string — it does not itself submit anything to an external ledger.

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `AI_PROOF_PREFIX` — defaults to `ai-proof` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON helpers.
- `src/core.mjs` — `ProofStore` class.
- `src/mcp_server.mjs` — MCP server exposing `proof_record`, `proof_get`,
  `proof_list`, `proof_verify`, `proof_anchor`, `proof_share`,
  `proof_revoke_share`, `proof_resolve_share`, `proof_export` over stdio.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
