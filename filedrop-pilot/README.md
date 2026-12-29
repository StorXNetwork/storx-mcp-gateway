# AI FileDrop (pilot)

Implements issue #8: secure file exchange between AI agents and users.
Temporary, scoped upload links are single-use and size-limited; on a
successful upload a separate, scoped download link is minted automatically,
capped at a configurable number of downloads. Both link kinds support
expiry and revocation as abuse controls.

## Status

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
links and file bytes live on local disk
(`~/.storx-filedrop-pilot/` by default, override with `FILEDROP_ROOT`). Not
wired to a live StorX bucket and not integrated into the main gateway
(`index.js`).

## Layout

- `src/core.mjs` — `FileDrop` class: createUploadLink/submitUpload/
  download/revoke/list.
- `src/mcp_server.mjs` — MCP server exposing `filedrop_create_upload_link`,
  `filedrop_submit_upload`, `filedrop_download`, `filedrop_revoke_link`,
  `filedrop_list_links` over stdio.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
