# AI MerchantHub (pilot)

Implements issue #6: AI-ready product catalog storage. Hosts a merchant's
approved product listings (media, specs, pricing, availability, warranty,
returns) so AI shopping agents can discover and query them. Record fields
are kept close to Universal Commerce Protocol (UCP) naming so a catalog can
later be exported toward a Shopify/WooCommerce-compatible feed without
reshaping.

## Status

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
the catalog lives in a local JSON file
(`~/.storx-merchanthub-pilot/catalog.json` by default, override with
`MERCHANTHUB_ROOT`). Not wired to a live StorX bucket, and not integrated
into the main gateway (`index.js`). No actual Shopify/WooCommerce
connector is implemented — only a compatible export shape.

## Layout

- `src/core.mjs` — `ProductCatalog` class: upsert/get/list/delete/export.
- `src/mcp_server.mjs` — MCP server exposing `catalog_upsert_product`,
  `catalog_get_product`, `catalog_list_products`, `catalog_delete_product`,
  `catalog_export` over stdio.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
