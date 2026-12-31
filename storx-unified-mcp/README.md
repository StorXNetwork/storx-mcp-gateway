# StorX Unified MCP

A single MCP connection that fronts every StorX pilot in this repo, so a
client (e.g. Claude Desktop) needs only **one** `mcpServers` entry instead
of several.

It does not reimplement anything:

- **The 8 AI storage pilots (issues #3–#10)** run **in-process**. Their
  tools and handlers come from [`src/pilots.mjs`](src/pilots.mjs), which
  imports each pilot's existing `core.mjs` class directly
  (`receiptvault-pilot`, `ai-memory-pilot`, `ai-backup-pilot`,
  `merchanthub-pilot`, `ai-proof-pilot`, `filedrop-pilot`,
  `knowledgevault-pilot`, `datamarket-pilot`, as siblings of this folder).
  No subprocess, no extra wrapper server just for them.
- **The main gateway** (`../index.js`) and **AI SafeSave** (issue #1,
  `../safesave-pilot`, Python) each run as a **child process**, connected
  to as an MCP client over stdio — they're separate products/runtimes
  that can't be imported in-process the way the 8 pilots' plain JS
  classes can.

Tool names are already namespaced by each source, so there's no collision
when merged here:

| Prefix       | Source                        | Issue |
|--------------|--------------------------------|-------|
| *(none)*     | Main gateway (`list_buckets`, `upload_object`, `delete_bucket`, `get_bucket_details`, `share_object`, etc.) | — |
| `receipt_*`  | AI ReceiptVault                | #3    |
| `memory_*`   | AI Memory                       | #4    |
| `backup_*`   | AI Backup                       | #5    |
| `catalog_*`  | AI MerchantHub                  | #6    |
| `proof_*`    | AI Proof                        | #7    |
| `filedrop_*` | AI FileDrop                     | #8    |
| `kv_*`       | AI Knowledge Vault              | #9    |
| `dataset_*`  | AI DataMarket                   | #10   |
| `save_generated_text` | AI SafeSave            | #1    |

66 tools in total (13 gateway + 52 pilots + 1 SafeSave).

### Vault/object management (gateway)

Beyond basic CRUD, the gateway also covers the closest MCP equivalents of a
few actions from the `storx.io` web dashboard's bucket/object menus:

| Dashboard action | Tool | Notes |
|---|---|---|
| Delete Vault | `delete_bucket` | Standard S3 `DeleteBucket`; bucket must be empty first. |
| View Vault Details | `get_bucket_details` | Creation date, object count, total size (aggregated via listing — not a single API call). |
| Share (object) | `share_object` | Time-limited pre-signed download URL (standard S3 feature), not a permanent public link. |
| Share Vault / Publish Vault / Publish (object) / Set immutability | — not implemented | These aren't part of the plain S3 API this project talks to, and aren't publicly documented by StorX. Implementing them needs the actual request StorX's own dashboard sends (e.g. captured from your browser's Network tab while clicking the button), not a guess. |

**Confirmation gate:** `delete_object`, `delete_bucket`, and `share_object`
all require `confirm: true` to actually do anything. Called without it (the
default), each one performs no action and instead returns a preview of what
it *would* do — e.g. the object's size and last-modified date for a delete,
or the expiry and public-download warning for a share — so a client always
shows the user what's about to happen before it's irreversible or public.
Call the same tool again with `confirm: true` to proceed. Verified live:
an unconfirmed `delete_object` leaves the object in place, an unconfirmed
`share_object` generates no URL at all, and an unconfirmed `delete_bucket`
on a non-empty bucket explicitly warns that the delete would fail.

Nested folders: any object key can contain `/` (e.g. `reports/2026/q1.pdf`).
Pass `folderView: true` to `list_objects` to browse one level at a time
(subfolders and files directly under `prefix`), like a file browser, instead
of listing every object under it.

To upload/download a whole local folder at once, including any number of
nested subfolders, use `upload_folder` / `download_folder` instead of
calling `upload_file`/`download_file` once per file. Verified live against a
real bucket with a 2-folder, multi-level-deep test tree (6 files across 4
nesting levels): all uploaded in one call, listed correctly at every depth,
and downloaded back byte-for-byte identical.

## Configuration

Reads the same `.env` at the repo root as `index.js` and each pilot:

- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required (used by the gateway and the 8 pilots).
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_REGION` — defaults to `us-east-1`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared bucket for the 8 pilots; each still writes under its own key prefix — see `src/pilots.mjs`).
- `SAFESAVE_MODE` — defaults to `demo` (local only, never touches StorX). Live mode needs its own dedicated, upload-only vault credential and the checklist in `../safesave-pilot/SECURITY.md` — do not point it at the shared master key above.
- `SAFESAVE_PYTHON` — optional override for the SafeSave venv's Python interpreter path; defaults to `../safesave-pilot/.venv/bin/python`.

## Usage

```bash
npm test               # mocked unit tests for the 8 in-process pilots, no network/credentials
node src/server.mjs    # run the real server (spawns the gateway + SafeSave as children)
node cleanup-test-data.mjs [--delete] [--only=receiptvault,ai-memory]  # clear test data for the 8 pilots
```

Claude Desktop (or any local MCP client) config — one entry for everything:

```json
{
  "mcpServers": {
    "storx": {
      "command": "node",
      "args": ["/absolute/path/to/storx-unified-mcp/src/server.mjs"],
      "env": {
        "STORX_ACCESS_KEY": "...",
        "STORX_SECRET_KEY": "...",
        "STORX_ENDPOINT": "https://gateway.storx.io",
        "STORX_REGION": "us-east-1",
        "STORX_BUCKET": "ai-storage-pilots",
        "SAFESAVE_MODE": "demo"
      }
    }
  }
}
```
