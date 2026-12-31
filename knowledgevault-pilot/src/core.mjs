import { createHash } from 'node:crypto';
import { createStorxClient, getJson, putJson } from './storx.mjs';

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function docKey(vaultId, docId) {
  return `${vaultId}:${docId}`;
}

/**
 * KnowledgeVault - private enterprise knowledge used by AI (issue #9):
 * dedicated per-vault document storage with scoped access, granular
 * read/write permissions, an audit log, change detection (no new version
 * is recorded when content is unchanged), versioning, and metadata search.
 * Modeled to support authorized RAG/embedding use: search only ever
 * surfaces documents the requesting actor can read.
 *
 * Backed by a real StorX bucket via the S3-compatible API (same client
 * pattern as index.js). Documents and the audit log each live as one JSON
 * object (`${prefix}/documents.json`, `${prefix}/audit.json`) in the bucket.
 */
export class KnowledgeVault {
  constructor(bucket, { prefix = 'knowledgevault', client } = {}) {
    if (!bucket) throw new Error('bucket is required');
    this.bucket = bucket;
    this.prefix = prefix;
    this.docsKey = `${prefix}/documents.json`;
    this.auditKey = `${prefix}/audit.json`;
    this._client = client;
  }

  get client() {
    if (!this._client) this._client = createStorxClient();
    return this._client;
  }

  async _loadJson(key) {
    return (await getJson(this.client, this.bucket, key)) ?? [];
  }

  async _saveJson(key, data) {
    await putJson(this.client, this.bucket, key, data);
  }

  async _audit(entry) {
    const log = await this._loadJson(this.auditKey);
    log.push({ ...entry, at: new Date().toISOString() });
    await this._saveJson(this.auditKey, log);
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
    const docs = await this._loadJson(this.docsKey);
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
      await this._saveJson(this.docsKey, docs);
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
    await this._saveJson(this.docsKey, docs);
    await this._audit({ vaultId, docId, actor, action: 'update', version });
    return { doc, changed: true, version };
  }

  async getDocument(vaultId, docId, { actor } = {}) {
    const docs = await this._loadJson(this.docsKey);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) return null;
    if (!this._canRead(doc, actor)) throw new Error('access denied: actor lacks read permission');
    await this._audit({ vaultId, docId, actor, action: 'read' });
    return doc.versions[doc.versions.length - 1];
  }

  async listVersions(vaultId, docId, { actor } = {}) {
    const docs = await this._loadJson(this.docsKey);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) return [];
    if (!this._canRead(doc, actor)) throw new Error('access denied: actor lacks read permission');
    return doc.versions.map(({ content, ...rest }) => rest);
  }

  async grantAccess(vaultId, docId, { actor, role, granter }) {
    const docs = await this._loadJson(this.docsKey);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) throw new Error('document not found');
    if (doc.owner !== granter) throw new Error('only the owner can grant access');
    if (!['read', 'write'].includes(role)) throw new Error("role must be 'read' or 'write'");
    if (!doc.permissions[role].includes(actor)) doc.permissions[role].push(actor);
    await this._saveJson(this.docsKey, docs);
    await this._audit({ vaultId, docId, actor: granter, action: 'grant', target: actor, role });
    return doc.permissions;
  }

  async revokeAccess(vaultId, docId, { actor, role, granter }) {
    const docs = await this._loadJson(this.docsKey);
    const doc = docs.find((d) => d.key === docKey(vaultId, docId));
    if (!doc) throw new Error('document not found');
    if (doc.owner !== granter) throw new Error('only the owner can revoke access');
    doc.permissions[role] = doc.permissions[role].filter((a) => a !== actor);
    await this._saveJson(this.docsKey, docs);
    await this._audit({ vaultId, docId, actor: granter, action: 'revoke', target: actor, role });
    return doc.permissions;
  }

  /** Metadata/content search, scoped to documents the actor can read (safe to feed to RAG/embedding). */
  async search(vaultId, { query, actor } = {}) {
    const docs = await this._loadJson(this.docsKey);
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
    let log = await this._loadJson(this.auditKey);
    log = log.filter((e) => e.vaultId === vaultId);
    if (docId) log = log.filter((e) => e.docId === docId);
    return log;
  }
}
