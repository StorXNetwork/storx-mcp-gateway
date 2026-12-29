# AI MerchantHub (pilot)

Implements issue #6: AI-ready product catalog storage. Hosts a merchant's
approved product listings (media, specs, pricing, availability, warranty,
returns) so AI shopping agents can discover and query them. Record fields
are kept close to Universal Commerce Protocol (UCP) naming so a catalog can
later be exported toward a Shopify/WooCommerce-compatible feed without
reshaping.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. The whole catalog lives as
one JSON object at `<prefix>/catalog.json` in the bucket. Not yet
integrated into the main gateway (`index.js`). No actual Shopify/
WooCommerce connector is implemented — only a compatible export shape.

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `MERCHANTHUB_PREFIX` — defaults to `merchanthub` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON helpers.
- `src/core.mjs` — `ProductCatalog` class: upsert/get/list/delete/export.
- `src/mcp_server.mjs` — MCP server exposing `catalog_upsert_product`,
  `catalog_get_product`, `catalog_list_products`, `catalog_delete_product`,
  `catalog_export` over stdio.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
