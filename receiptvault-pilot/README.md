# AI ReceiptVault (pilot)

Implements issue #3: a secure receipt/invoice archive for agentic commerce.
Archives receipts, invoices, and purchase confirmations generated during
AI-driven purchases, with search, a CSV export for accounting tools, support
for attaching signed AP2 authorization records, and tamper-evident integrity
verification via a SHA-256 hash recorded alongside each entry.

Payment processing and custody of funds are explicitly out of scope — this
stores records *about* purchases, not the purchases themselves.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. The whole ledger lives as one
JSON object at `<prefix>/ledger.json` in the bucket. Not yet integrated
into the main gateway (`index.js`); it's a standalone companion module,
same as `safesave-pilot/`.

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `RECEIPTVAULT_PREFIX` — defaults to `receiptvault` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON helpers.
- `src/core.mjs` — `ReceiptVault` class: store/get/list/verify/exportCsv.
- `src/mcp_server.mjs` — MCP server exposing `receipt_store`, `receipt_get`,
  `receipt_list`, `receipt_verify`, `receipt_export_csv` over stdio.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
