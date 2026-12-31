# AI FileDrop (pilot)

Implements issue #8: secure file exchange between AI agents and users.
Temporary, scoped upload links are single-use and size-limited; on a
successful upload a separate, scoped download link is minted automatically,
capped at a configurable number of downloads. Both link kinds support
expiry and revocation as abuse controls.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. Links live as one JSON
object at `<prefix>/links.json`; each uploaded file's bytes and metadata
live as their own objects under `<prefix>/files/<fileId>`. Not integrated
into the main gateway (`index.js`).

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `FILEDROP_PREFIX` — defaults to `filedrop` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON and raw-bytes helpers.
- `src/core.mjs` — `FileDrop` class: createUploadLink/submitUpload/
  download/revoke/list.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node ../storx-unified-mcp/src/server.mjs   # runs this pilot as part of the unified server
```
