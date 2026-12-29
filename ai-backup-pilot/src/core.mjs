import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { createStorxClient, getJson, putJson, getBytes, putBytes } from './storx.mjs';

async function walk(dir, base = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  let files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files = files.concat(await walk(full, base));
    } else if (entry.isFile()) {
      files.push(relative(base, full));
    }
  }
  return files;
}

function hashBytes(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * BackupManager - scheduled backup/recovery for AI workspaces (issue #5).
 * Distinct from AI SafeSave: this snapshots a whole approved workspace
 * directory at a point in time, rather than archiving individual generated
 * items as they are produced.
 *
 * Backed by a real StorX bucket via the S3-compatible API (same client
 * pattern as index.js). The workspace being snapshotted/restored is a real
 * local directory (that's what's being backed up); the snapshot content
 * itself — manifests and file bytes — lives in the bucket under
 * `${prefix}/snapshots/<id>/...`, with `${prefix}/index.json` and
 * `${prefix}/notifications.json` as the summary index and event log.
 */
export class BackupManager {
  constructor(bucket, { prefix = 'ai-backup', client } = {}) {
    if (!bucket) throw new Error('bucket is required');
    this.bucket = bucket;
    this.prefix = prefix;
    this.indexKey = `${prefix}/index.json`;
    this.notificationsKey = `${prefix}/notifications.json`;
    this._client = client;
  }

  get client() {
    if (!this._client) this._client = createStorxClient();
    return this._client;
  }

  _snapshotKey(id, suffix) {
    return `${this.prefix}/snapshots/${id}/${suffix}`;
  }

  async _loadIndex() {
    return (await getJson(this.client, this.bucket, this.indexKey)) ?? [];
  }

  async _saveIndex(entries) {
    await putJson(this.client, this.bucket, this.indexKey, entries);
  }

  async _notify(event) {
    const notifications = (await getJson(this.client, this.bucket, this.notificationsKey)) ?? [];
    notifications.push({ ...event, at: new Date().toISOString() });
    await putJson(this.client, this.bucket, this.notificationsKey, notifications);
  }

  async notifications() {
    return (await getJson(this.client, this.bucket, this.notificationsKey)) ?? [];
  }

  /** Take a versioned snapshot of an approved workspace directory. */
  async createSnapshot(workspaceDir, { label } = {}) {
    if (!existsSync(workspaceDir)) throw new Error(`workspace not found: ${workspaceDir}`);

    const relFiles = await walk(workspaceDir);
    const manifest = [];
    const id = randomUUID();

    for (const rel of relFiles) {
      const buf = await readFile(join(workspaceDir, rel));
      const hash = hashBytes(buf);
      await putBytes(this.client, this.bucket, this._snapshotKey(id, rel), buf);
      manifest.push({ path: rel, hash, size: buf.length });
    }

    const index = await this._loadIndex();
    const previous = index
      .filter((e) => e.workspaceDir === workspaceDir)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];

    const record = {
      id,
      workspaceDir,
      label: label ?? null,
      createdAt: new Date().toISOString(),
      parentId: previous?.id ?? null,
      manifest,
    };
    await putJson(this.client, this.bucket, this._snapshotKey(id, 'manifest.json'), record);

    index.push({
      id,
      workspaceDir,
      label: record.label,
      createdAt: record.createdAt,
      parentId: record.parentId,
      fileCount: manifest.length,
    });
    await this._saveIndex(index);
    await this._notify({ type: 'backup_created', id, workspaceDir, fileCount: manifest.length });
    return record;
  }

  async list({ workspaceDir } = {}) {
    let index = await this._loadIndex();
    if (workspaceDir) index = index.filter((e) => e.workspaceDir === workspaceDir);
    return index;
  }

  async get(id) {
    return getJson(this.client, this.bucket, this._snapshotKey(id, 'manifest.json'));
  }

  /** Incremental diff of this snapshot against its parent (added/modified/removed). */
  async diff(id) {
    const record = await this.get(id);
    if (!record) throw new Error('snapshot not found');
    if (!record.parentId) {
      return { added: record.manifest.map((f) => f.path), modified: [], removed: [] };
    }
    const parent = await this.get(record.parentId);
    const parentMap = new Map(parent.manifest.map((f) => [f.path, f.hash]));
    const currentMap = new Map(record.manifest.map((f) => [f.path, f.hash]));
    const added = [...currentMap.keys()].filter((p) => !parentMap.has(p));
    const modified = [...currentMap.keys()].filter(
      (p) => parentMap.has(p) && parentMap.get(p) !== currentMap.get(p)
    );
    const removed = [...parentMap.keys()].filter((p) => !currentMap.has(p));
    return { added, modified, removed };
  }

  /** Recompute hashes of stored snapshot files to detect corruption. */
  async verify(id) {
    const record = await this.get(id);
    if (!record) return { id, found: false, intact: false };
    const files = [];
    for (const f of record.manifest) {
      const buf = await getBytes(this.client, this.bucket, this._snapshotKey(id, f.path));
      const intact = buf !== null && hashBytes(buf) === f.hash;
      files.push({ path: f.path, intact });
    }
    return { id, found: true, intact: files.every((f) => f.intact), files };
  }

  /** Controlled restore: dry-run by default, listing what would be written. */
  async restore(id, targetDir, { dryRun = true } = {}) {
    const record = await this.get(id);
    if (!record) throw new Error('snapshot not found');
    if (dryRun) {
      return { id, targetDir, dryRun: true, files: record.manifest.map((f) => f.path) };
    }
    for (const f of record.manifest) {
      const buf = await getBytes(this.client, this.bucket, this._snapshotKey(id, f.path));
      const dest = join(targetDir, f.path);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, buf);
    }
    await this._notify({ type: 'backup_restored', id, targetDir, fileCount: record.manifest.length });
    return { id, targetDir, dryRun: false, files: record.manifest.map((f) => f.path) };
  }

  /** Retention: keep the most recent `keep` snapshots per workspace, delete the rest. */
  async prune({ workspaceDir, keep = 5 } = {}) {
    const index = await this._loadIndex();
    const group = index
      .filter((e) => e.workspaceDir === workspaceDir)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const toDelete = group.slice(keep);
    const deletedIds = new Set(toDelete.map((e) => e.id));

    // Note: this removes the deleted snapshots from the index; their
    // underlying objects are left in the bucket (StorX access here is
    // upload/overwrite-oriented, same conservative posture as SafeSave).
    const next = index.filter((e) => !deletedIds.has(e.id));
    await this._saveIndex(next);
    if (deletedIds.size) await this._notify({ type: 'backup_pruned', workspaceDir, deleted: [...deletedIds] });
    return { deleted: [...deletedIds], kept: next.filter((e) => e.workspaceDir === workspaceDir).length };
  }
}
