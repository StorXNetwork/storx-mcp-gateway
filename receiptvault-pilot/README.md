# AI ReceiptVault (pilot)

Implements issue #3: a secure receipt/invoice archive for agentic commerce.
Archives receipts, invoices, and purchase confirmations generated during
AI-driven purchases, with search, a CSV export for accounting tools, support
for attaching signed AP2 authorization records, and tamper-evident integrity
verification via a SHA-256 hash recorded alongside each entry.

Payment processing and custody of funds are explicitly out of scope — this
stores records *about* purchases, not the purchases themselves.

## Status

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
records are kept in a local JSON ledger on disk
(`~/.storx-receiptvault-pilot/ledger.json` by default, override with
`RECEIPTVAULT_ROOT`). It is **not** wired to a live StorX bucket and is not
integrated into the main gateway (`index.js`) — it is a standalone companion
project, same as the SafeSave pilot, until storage-backed persistence is
reviewed.

## Layout

- `src/core.mjs` — `ReceiptVault` class: store/get/list/verify/exportCsv.
- `src/mcp_server.mjs` — MCP server exposing `receipt_store`, `receipt_get`,
  `receipt_list`, `receipt_verify`, `receipt_export_csv` over stdio.
- `test/test.mjs` — unit tests (`node --test test/`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
