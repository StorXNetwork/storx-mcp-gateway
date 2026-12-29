# AI DataMarket (pilot)

Implements issue #10: secure distribution of licensed/authorized datasets
for AI applications. Publishers create authorized listings with versioned,
integrity-verified storage (SHA-256 per version), grant consumers
temporary, scoped access under a license, and get download
history/analytics per dataset.

Custody of payment and settlement for a dataset's sale is explicitly out of
scope, per the issue — this only governs who may fetch which version of
which dataset, under what license, and records that they did.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. Listings, access grants and
download history each live as one JSON object (`<prefix>/listings.json`,
`<prefix>/grants.json`, `<prefix>/history.json`) in the bucket. Not
integrated into the main gateway (`index.js`).

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `DATAMARKET_PREFIX` — defaults to `datamarket` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON helpers.
- `src/core.mjs` — `DataMarket` class.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node ../storx-unified-mcp/src/server.mjs   # runs this pilot as part of the unified server
```
