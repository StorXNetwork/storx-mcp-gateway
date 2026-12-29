import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProofStore } from '../src/core.mjs';

async function withStore(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'ai-proof-test-'));
  try {
    await fn(new ProofStore(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('record assigns id, hash, timestamp', () =>
  withStore(async (proofs) => {
    const entry = await proofs.record({
      agentId: 'agent-1',
      transactionType: 'purchase_authorization',
      payload: { amount: 10 },
    });
    assert.ok(entry.id);
    assert.ok(entry.hash);
    assert.ok(entry.timestamp);
    assert.equal(entry.anchor, null);
  }));

test('record rejects missing required fields', () =>
  withStore(async (proofs) => {
    await assert.rejects(() => proofs.record({ agentId: 'a', transactionType: 't' }));
  }));

test('verify detects tampering with the ledger', () =>
  withStore(async (proofs) => {
    const entry = await proofs.record({
      agentId: 'agent-1', transactionType: 'x', payload: { amount: 10 },
    });
    assert.equal((await proofs.verify(entry.id)).intact, true);

    const ledger = await proofs._loadJson(proofs.ledgerPath);
    ledger.find((e) => e.id === entry.id).payload.amount = 999;
    await proofs._saveJson(proofs.ledgerPath, ledger);

    assert.equal((await proofs.verify(entry.id)).intact, false);
  }));

test('list filters by agentId and transactionType', () =>
  withStore(async (proofs) => {
    await proofs.record({ agentId: 'a1', transactionType: 'purchase', payload: {} });
    await proofs.record({ agentId: 'a2', transactionType: 'purchase', payload: {} });
    await proofs.record({ agentId: 'a1', transactionType: 'refund', payload: {} });

    assert.equal((await proofs.list({ agentId: 'a1' })).length, 2);
    assert.equal((await proofs.list({ transactionType: 'purchase' })).length, 2);
    assert.equal((await proofs.list({ agentId: 'a1', transactionType: 'refund' })).length, 1);
  }));

test('anchor attaches an external reference', () =>
  withStore(async (proofs) => {
    const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
    const anchored = await proofs.anchor(entry.id, 'external-txid-123');
    assert.equal(anchored.anchor.ref, 'external-txid-123');
    assert.ok(anchored.anchor.anchoredAt);
  }));

test('share/resolveShare/revokeShare lifecycle', () =>
  withStore(async (proofs) => {
    const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
    const grant = await proofs.share(entry.id, { grantee: 'auditor@example.com' });

    const resolved = await proofs.resolveShare(grant.token);
    assert.equal(resolved.valid, true);
    assert.equal(resolved.evidence.id, entry.id);

    await proofs.revokeShare(grant.token);
    const afterRevoke = await proofs.resolveShare(grant.token);
    assert.equal(afterRevoke.valid, false);
    assert.equal(afterRevoke.reason, 'revoked');
  }));

test('resolveShare rejects expired grants', () =>
  withStore(async (proofs) => {
    const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
    const grant = await proofs.share(entry.id, {
      grantee: 'auditor@example.com',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    const result = await proofs.resolveShare(grant.token);
    assert.equal(result.valid, false);
    assert.equal(result.reason, 'expired');
  }));

test('export includes the integrity disclaimer', () =>
  withStore(async (proofs) => {
    const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
    const exported = await proofs.export(entry.id);
    assert.equal(exported.intact, true);
    assert.match(exported.disclaimer, /not.*legal validity/);
  }));
