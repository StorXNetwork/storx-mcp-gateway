# AI Backup (pilot)

Implements issue #5: automated backup and recovery for AI workspaces.
Takes versioned snapshots of an approved workspace directory, tracks parent
links for incremental diffs, supports controlled restore (dry run by
default), integrity checks via recorded SHA-256 hashes, a retention/prune
policy, and a simple notification log.

Explicitly distinct from AI SafeSave (issue #1): SafeSave archives
individual generated items as they are produced; this snapshots a whole
workspace directory at a point in time.

## Status

Backed by a real StorX bucket via the S3-compatible API — the same
`S3Client`/credentials pattern as `index.js`. The workspace being
snapshotted/restored is a real local directory (that's what's being
backed up); the snapshot content itself — manifests and file bytes — lives
in the bucket under `<prefix>/snapshots/<id>/...`, with
`<prefix>/index.json` and `<prefix>/notifications.json` as the summary
index and event log. Not integrated into the main gateway (`index.js`).
"Scheduled" backups (cron-style triggering) are left to the MCP
client/host; this module provides the create/list/diff/verify/restore/
prune primitives a scheduler would call.

Configuration (env vars, same `.env` as the main gateway):
- `STORX_ACCESS_KEY` / `STORX_SECRET_KEY` — required.
- `STORX_ENDPOINT` — defaults to `https://gateway.storx.io`.
- `STORX_BUCKET` — defaults to `ai-storage-pilots` (shared across all 8 pilots).
- `AI_BACKUP_PREFIX` — defaults to `ai-backup` (key prefix inside the bucket).

## Layout

- `src/storx.mjs` — StorX S3 client + get/put JSON and raw-bytes helpers.
- `src/core.mjs` — `BackupManager` class.
- `src/mcp_server.mjs` — MCP server exposing `backup_create`, `backup_list`,
  `backup_diff`, `backup_verify`, `backup_restore`, `backup_prune` over
  stdio.
- `test/fakeS3.mjs` — in-memory fake S3 client so tests run with no network/credentials.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
