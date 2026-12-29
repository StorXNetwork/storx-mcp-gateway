import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, stat, copyFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';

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

async function hashFile(path) {
  const data = await readFile(path);
  return createHash('sha256').update(data).digest('hex');
}

/**
 * BackupManager - local pilot implementation of scheduled backup/recovery
 * for AI workspaces (issue #5). Distinct from AI SafeSave: this snapshots a
 * whole approved workspace directory at a point in time, rather than
 * archiving individual generated items as they are produced.
 *
 * Demo-mode only: snapshots are copied onto local disk, not into a StorX
 * bucket, following the same pattern as safesave-pilot.
 */
export class BackupManager {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.indexPath = join(rootDir, 'index.json');
    this.notificationsPath = join(rootDir, 'notifications.json');
  }

  async _ensureRoot() {
    if (!existsSync(this.rootDir)) await mkdir(this.rootDir, { recursive: true });
  }

  async _loadIndex() {
    await this._ensureRoot();
    if (!existsSync(this.indexPath)) return [];
    const raw = await readFile(this.indexPath, 'utf8');
    return raw.trim() ? JSON.parse(raw) : [];
  }

  async _saveIndex(entries) {
    await this._ensureRoot();
    await writeFile(this.indexPath, JSON.stringify(entries, null, 2), 'utf8');
  }

  async _notify(event) {
    await this._ensureRoot();
    const notifications = existsSync(this.notificationsPath)
      ? JSON.parse(await readFile(this.notificationsPath, 'utf8'))
      : [];
    notifications.push({ ...event, at: new Date().toISOString() });
    await writeFile(this.notificationsPath, JSON.stringify(notifications, null, 2), 'utf8');
  }

  async notifications() {
    if (!existsSync(this.notificationsPath)) return [];
    return JSON.parse(await readFile(this.notificationsPath, 'utf8'));
  }

  /** Take a versioned snapshot of an approved workspace directory. */
  async createSnapshot(workspaceDir, { label } = {}) {
    if (!existsSync(workspaceDir)) throw new Error(`workspace not found: ${workspaceDir}`);

    const relFiles = await walk(workspaceDir);
    const manifest = [];
    const id = randomUUID();
    const snapshotDir = join(this.rootDir, 'snapshots', id);
    await mkdir(snapshotDir, { recursive: true });

    for (const rel of relFiles) {
      const src = join(workspaceDir, rel);
      const [hash, { size }] = await Promise.all([hashFile(src), stat(src)]);
      const dest = join(snapshotDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(src, dest);
      manifest.push({ path: rel, hash, size });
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
    await writeFile(join(snapshotDir, 'manifest.json'), JSON.stringify(record, null, 2), 'utf8');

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
    const manifestPath = join(this.rootDir, 'snapshots', id, 'manifest.json');
    if (!existsSync(manifestPath)) return null;
    return JSON.parse(await readFile(manifestPath, 'utf8'));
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
    const snapshotDir = join(this.rootDir, 'snapshots', id);
    const files = [];
    for (const f of record.manifest) {
      const path = join(snapshotDir, f.path);
      const intact = existsSync(path) && (await hashFile(path)) === f.hash;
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
    const snapshotDir = join(this.rootDir, 'snapshots', id);
    for (const f of record.manifest) {
      const dest = join(targetDir, f.path);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(join(snapshotDir, f.path), dest);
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

    for (const id of deletedIds) {
      await rm(join(this.rootDir, 'snapshots', id), { recursive: true, force: true });
    }
    const next = index.filter((e) => !deletedIds.has(e.id));
    await this._saveIndex(next);
    if (deletedIds.size) await this._notify({ type: 'backup_pruned', workspaceDir, deleted: [...deletedIds] });
    return { deleted: [...deletedIds], kept: next.filter((e) => e.workspaceDir === workspaceDir).length };
  }
}
