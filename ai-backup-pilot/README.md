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

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
snapshots are copied onto local disk under
`~/.storx-ai-backup-pilot/snapshots/` by default (override with
`AI_BACKUP_ROOT`). Not wired to a live StorX bucket and not integrated into
the main gateway (`index.js`). "Scheduled" backups (cron-style triggering)
are left to the MCP client/host; this module provides the create/list/
diff/verify/restore/prune primitives a scheduler would call.

## Layout

- `src/core.mjs` — `BackupManager` class.
- `src/mcp_server.mjs` — MCP server exposing `backup_create`, `backup_list`,
  `backup_diff`, `backup_verify`, `backup_restore`, `backup_prune` over
  stdio.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
