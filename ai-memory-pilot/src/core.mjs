import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AgentMemory - local pilot store for persistent, portable AI agent memory
 * (issue #4): approved preferences and summaries, scoped per agent/platform,
 * with full user control to inspect, export, edit and delete entries.
 *
 * Demo-mode only: entries live in a JSON file on local disk, not in a StorX
 * bucket, following the same pattern as safesave-pilot.
 */
export class AgentMemory {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.storePath = join(rootDir, 'memory.json');
  }

  async _ensureRoot() {
    if (!existsSync(this.rootDir)) {
      await mkdir(this.rootDir, { recursive: true });
    }
  }

  async _load() {
    await this._ensureRoot();
    if (!existsSync(this.storePath)) return [];
    const raw = await readFile(this.storePath, 'utf8');
    return raw.trim() ? JSON.parse(raw) : [];
  }

  async _save(entries) {
    await this._ensureRoot();
    await writeFile(this.storePath, JSON.stringify(entries, null, 2), 'utf8');
  }

  /**
   * Store or update a memory entry. Only explicitly-approved content is
   * persisted: this models the issue's requirement that memory holds
   * "approved preferences/summaries", not raw unreviewed agent output.
   */
  async set(scope, key, value, { tags = [], approved } = {}) {
    if (!scope) throw new Error('scope is required');
    if (!key) throw new Error('key is required');
    if (approved !== true) {
      throw new Error('memory entries require explicit approval (approved: true)');
    }

    const entries = await this._load();
    const now = new Date().toISOString();
    const existing = entries.find((e) => e.scope === scope && e.key === key);

    if (existing) {
      existing.value = value;
      existing.tags = tags;
      existing.updatedAt = now;
      await this._save(entries);
      return existing;
    }

    const entry = { scope, key, value, tags, approved: true, createdAt: now, updatedAt: now };
    entries.push(entry);
    await this._save(entries);
    return entry;
  }

  async get(scope, key) {
    const entries = await this._load();
    return entries.find((e) => e.scope === scope && e.key === key) ?? null;
  }

  async list({ scope, tag } = {}) {
    let entries = await this._load();
    if (scope) entries = entries.filter((e) => e.scope === scope);
    if (tag) entries = entries.filter((e) => e.tags?.includes(tag));
    return entries;
  }

  async delete(scope, key) {
    const entries = await this._load();
    const next = entries.filter((e) => !(e.scope === scope && e.key === key));
    const deleted = next.length !== entries.length;
    if (deleted) await this._save(next);
    return deleted;
  }

  /** Export entries (optionally scoped) as portable, platform-agnostic JSON. */
  async export({ scope } = {}) {
    return this.list({ scope });
  }

  /**
   * Import previously-exported entries, enabling portability across
   * platforms. Entries are merged by (scope, key); imported entries must
   * already be marked approved.
   */
  async import(entries) {
    const current = await this._load();
    const now = new Date().toISOString();
    for (const incoming of entries) {
      if (incoming.approved !== true) continue;
      const existing = current.find((e) => e.scope === incoming.scope && e.key === incoming.key);
      if (existing) {
        existing.value = incoming.value;
        existing.tags = incoming.tags ?? [];
        existing.updatedAt = now;
      } else {
        current.push({
          scope: incoming.scope,
          key: incoming.key,
          value: incoming.value,
          tags: incoming.tags ?? [],
          approved: true,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await this._save(current);
    return current;
  }
}
