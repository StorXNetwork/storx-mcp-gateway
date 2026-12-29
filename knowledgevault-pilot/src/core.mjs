import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function docKey(vaultId, docId) {
  return `${vaultId}:${docId}`;
}

/**
 * KnowledgeVault - local pilot store for private enterprise knowledge used
 * by AI (issue #9): dedicated per-vault document storage with scoped
 * access, granular read/write permissions, an audit log, change detection
 * (no new version is recorded when content is unchanged), versioning, and
 * metadata search. Modeled to support authorized RAG/embedding use: search
 * only ever surfaces documents the requesting actor can read.
 *
 * Demo-mode only: documents live in a JSON file on local disk, not in a
 * StorX bucket, following the same pattern as safesave-pilot.
 */
export class KnowledgeVault {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.docsPath = join(rootDir, 'documents.json');
    this.auditPath = join(rootDir, 'audit.json');
  }

  async _ensureRoot() {
    if (!existsSync(this.rootDir)) await mkdir(this.rootDir, { recursive: true });
  }

  async _loadJson(path) {
    await this._ensureRoot();
    if (!existsSync(path)) return [];
    const raw = await readFile(path, 'utf8');
    return raw.trim() ? JSON.parse(raw) : [];
  }

  async _saveJson(path, data) {
    await this._ensureRoot();
    await writeFile(path, JSON.stringify(data, null, 2), 'utf8');
  }

  async _audit(entry) {
    const log = await this._loadJson(this.auditPath);
    log.push({ ...entry, at: new Date().toISOString() });
    await this._saveJson(this.auditPath, log);
  }

  _canRead(doc, actor) {
    return doc.owner === actor || doc.permissions.read.includes(actor) || doc.permissions.write.includes(actor);
  }

  _canWrite(doc, actor) {
    return doc.owner === actor || doc.permissions.write.includes(actor);
  }

  /**
   * Create or update a document. The first write by `actor` becomes the
   * owner; later writes require write access. Identical content produces
   * no new version (change detection).
   */
  async putDocument(vaultId, docId, { title, content, metadata, actor }) {
    if (!actor) throw new Error('actor is required');
    const docs = await this._loadJson(this.docsPath);
    const key = docKey(vaultId, docId);
    let doc = docs.find((d) => d.key === key);
    const hash = sha256(content ?? '');
    const now = new Date().toISOString();

    if (!doc) {
      doc = {
        key,
        vaultId,
        docId,
        owner: actor,
        permissions: { read: [], write: [] },
        versions: [{ version: 1, title, content, metadata: metadata ?? {}, hash, updatedAt: now, updatedBy: actor }],
      };
      docs.push(doc);
      await this._saveJson(this.docsPath, docs);
      await this._audit({ vaultId, docId, actor, action: 'create', version: 1 });
      return { doc, changed: true, version: 1 };
    }

    if (!this._canWrite(doc, actor)) throw new Error('access denied: actor lacks write permission');

    const latest = doc.versions[doc.versions.length - 1];
    if (latest.hash === hash && latest.title === title) {
      return { doc, changed: false, version: latest.version };
    }

    const version = latest.version + 1;
    doc.versions.push({ version, title, content, metadata: metadata ?? {}, hash, updatedAt: now, updatedBy: actor });
    await this._saveJson(this.docsPath, docs);
    await this._audit({ vaultId, docId, actor, action: 'update', version });
    return { doc, changed: true, version };
  }

  async getDocument(vaultId, docId, { actor } = {}) {
    const docs = await this._loadJson(this.docsPath);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) return null;
    if (!this._canRead(doc, actor)) throw new Error('access denied: actor lacks read permission');
    await this._audit({ vaultId, docId, actor, action: 'read' });
    return doc.versions[doc.versions.length - 1];
  }

  async listVersions(vaultId, docId, { actor } = {}) {
    const docs = await this._loadJson(this.docsPath);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) return [];
    if (!this._canRead(doc, actor)) throw new Error('access denied: actor lacks read permission');
    return doc.versions.map(({ content, ...rest }) => rest);
  }

  async grantAccess(vaultId, docId, { actor, role, granter }) {
    const docs = await this._loadJson(this.docsPath);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) throw new Error('document not found');
    if (doc.owner !== granter) throw new Error('only the owner can grant access');
    if (!['read', 'write'].includes(role)) throw new Error("role must be 'read' or 'write'");
    if (!doc.permissions[role].includes(actor)) doc.permissions[role].push(actor);
    await this._saveJson(this.docsPath, docs);
    await this._audit({ vaultId, docId, actor: granter, action: 'grant', target: actor, role });
    return doc.permissions;
  }

  async revokeAccess(vaultId, docId, { actor, role, granter }) {
    const docs = await this._loadJson(this.docsPath);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) throw new Error('document not found');
    if (doc.owner !== granter) throw new Error('only the owner can revoke access');
    doc.permissions[role] = doc.permissions[role].filter((a) => a !== actor);
    await this._saveJson(this.docsPath, docs);
    await this._audit({ vaultId, docId, actor: granter, action: 'revoke', target: actor, role });
    return doc.permissions;
  }

  /** Metadata/content search, scoped to documents the actor can read (safe to feed to RAG/embedding). */
  async search(vaultId, { query, actor } = {}) {
    const docs = await this._loadJson(this.docsPath);
    const q = (query ?? '').toLowerCase();
    return docs
      .filter((d) => d.vaultId === vaultId && this._canRead(d, actor))
      .map((d) => ({ doc: d, latest: d.versions[d.versions.length - 1] }))
      .filter(
        ({ latest }) =>
          !q ||
          latest.title?.toLowerCase().includes(q) ||
          latest.content?.toLowerCase().includes(q) ||
          JSON.stringify(latest.metadata ?? {}).toLowerCase().includes(q)
      )
      .map(({ doc, latest }) => ({ docId: doc.docId, title: latest.title, metadata: latest.metadata, version: latest.version }));
  }

  async auditLog(vaultId, { docId } = {}) {
    let log = await this._loadJson(this.auditPath);
    log = log.filter((e) => e.vaultId === vaultId);
    if (docId) log = log.filter((e) => e.docId === docId);
    return log;
  }
}
