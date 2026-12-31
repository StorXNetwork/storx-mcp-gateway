import { createHash, randomUUID } from 'node:crypto';
import { createStorxClient, getJson, putJson } from './storx.mjs';

function sha256(payload) {
  return createHash('sha256').update(payload).digest('hex');
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortKeysDeep(value[key]);
        return acc;
      }, {});
  }
  return value;
}

function canonicalize(obj) {
  return JSON.stringify(sortKeysDeep(obj));
}

/**
 * ProofStore - verifiable evidence for AI agent transactions (issue #7):
 * signed authorizations and transaction evidence with hashes, timestamps
 * and metadata, authorized sharing with grantees, export, and optional
 * external hash anchoring.
 *
 * Important, per the issue: a recorded hash proves the evidence has not
 * been altered since it was stored — it is not, by itself, legal proof of
 * the underlying transaction. Every export carries that disclaimer.
 *
 * Backed by a real StorX bucket via the S3-compatible API (same client
 * pattern as index.js). Evidence and share grants each live as one JSON
 * object (`${prefix}/ledger.json`, `${prefix}/grants.json`) in the bucket.
 */
export class ProofStore {
  constructor(bucket, { prefix = 'ai-proof', client } = {}) {
    if (!bucket) throw new Error('bucket is required');
    this.bucket = bucket;
    this.prefix = prefix;
    this.ledgerKey = `${prefix}/ledger.json`;
    this.grantsKey = `${prefix}/grants.json`;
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

  /** Record signed evidence of an agent transaction/authorization. */
  async record({ agentId, transactionType, payload, metadata } = {}) {
    if (!agentId) throw new Error('agentId is required');
    if (!transactionType) throw new Error('transactionType is required');
    if (payload === undefined) throw new Error('payload is required');

    const body = { agentId, transactionType, payload, metadata: metadata ?? {} };
    const hash = sha256(canonicalize(body));
    const entry = {
      id: randomUUID(),
      hash,
      timestamp: new Date().toISOString(),
      anchor: null,
      ...body,
    };

    const ledger = await this._loadJson(this.ledgerKey);
    ledger.push(entry);
    await this._saveJson(this.ledgerKey, ledger);
    return entry;
  }

  async get(id) {
    const ledger = await this._loadJson(this.ledgerKey);
    return ledger.find((e) => e.id === id) ?? null;
  }

  async list({ agentId, transactionType } = {}) {
    let ledger = await this._loadJson(this.ledgerKey);
    if (agentId) ledger = ledger.filter((e) => e.agentId === agentId);
    if (transactionType) ledger = ledger.filter((e) => e.transactionType === transactionType);
    return ledger;
  }

  /** Recompute the hash over the recorded fields and compare to what was stored. */
  async verify(id) {
    const entry = await this.get(id);
    if (!entry) return { id, found: false, intact: false };
    const { id: _id, hash, timestamp, anchor, ...body } = entry;
    const recomputed = sha256(canonicalize(body));
    return { id, found: true, intact: recomputed === hash, recomputed, recorded: hash };
  }

  /** Optional external anchoring: record a reference to an external, independently-verifiable anchor. */
  async anchor(id, anchorRef) {
    const ledger = await this._loadJson(this.ledgerKey);
    const entry = ledger.find((e) => e.id === id);
    if (!entry) throw new Error('evidence not found');
    entry.anchor = { ref: anchorRef, anchoredAt: new Date().toISOString() };
    await this._saveJson(this.ledgerKey, ledger);
    return entry;
  }

  /** Grant a third party authorized, read-only access to a piece of evidence. */
  async share(id, { grantee, expiresAt } = {}) {
    const entry = await this.get(id);
    if (!entry) throw new Error('evidence not found');
    if (!grantee) throw new Error('grantee is required');

    const grants = await this._loadJson(this.grantsKey);
    const grant = {
      token: randomUUID(),
      evidenceId: id,
      grantee,
      createdAt: new Date().toISOString(),
      expiresAt: expiresAt ?? null,
      revoked: false,
    };
    grants.push(grant);
    await this._saveJson(this.grantsKey, grants);
    return grant;
  }

  async revokeShare(token) {
    const grants = await this._loadJson(this.grantsKey);
    const grant = grants.find((g) => g.token === token);
    if (!grant) return false;
    grant.revoked = true;
    await this._saveJson(this.grantsKey, grants);
    return true;
  }

  /** Resolve a share token to its evidence, honoring revocation and expiry. */
  async resolveShare(token) {
    const grants = await this._loadJson(this.grantsKey);
    const grant = grants.find((g) => g.token === token);
    if (!grant) return { valid: false, reason: 'not_found' };
    if (grant.revoked) return { valid: false, reason: 'revoked' };
    if (grant.expiresAt && new Date(grant.expiresAt) < new Date()) {
      return { valid: false, reason: 'expired' };
    }
    const entry = await this.get(grant.evidenceId);
    return { valid: true, evidence: entry };
  }

  /** Export evidence with its integrity disclaimer, suitable for handing to a counterparty or auditor. */
  async export(id) {
    const entry = await this.get(id);
    if (!entry) return null;
    const verification = await this.verify(id);
    return {
      ...entry,
      intact: verification.intact,
      disclaimer:
        'This hash proves the recorded evidence has not been altered since it was stored. It does not, by itself, establish the legal validity of the underlying transaction.',
    };
  }
}
