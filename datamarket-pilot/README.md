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

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
listings, access grants and download history live in local JSON files
(`~/.storx-datamarket-pilot/` by default, override with `DATAMARKET_ROOT`).
Not wired to a live StorX bucket and not integrated into the main gateway
(`index.js`).

## Layout

- `src/core.mjs` — `DataMarket` class.
- `src/mcp_server.mjs` — MCP server exposing `dataset_publish_version`,
  `dataset_list_listings`, `dataset_get_listing`, `dataset_verify_version`,
  `dataset_grant_access`, `dataset_revoke_access`, `dataset_download`,
  `dataset_download_history`, `dataset_analytics` over stdio.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
