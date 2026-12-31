import test from 'node:test';
import assert from 'node:assert/strict';
import { ProofStore } from '../src/core.mjs';
import { FakeS3Client } from './fakeS3.mjs';

function newStore(client = new FakeS3Client()) {
  return new ProofStore('test-bucket', { prefix: 'ai-proof-test', client });
}

test('record assigns id, hash, timestamp', async () => {
  const proofs = newStore();
  const entry = await proofs.record({
    agentId: 'agent-1',
    transactionType: 'purchase_authorization',
    payload: { amount: 10 },
  });
  assert.ok(entry.id);
  assert.ok(entry.hash);
  assert.ok(entry.timestamp);
  assert.equal(entry.anchor, null);
});

test('record rejects missing required fields', async () => {
  const proofs = newStore();
  await assert.rejects(() => proofs.record({ agentId: 'a', transactionType: 't' }));
});

test('verify detects tampering with the ledger', async () => {
  const proofs = newStore();
  const entry = await proofs.record({
    agentId: 'agent-1', transactionType: 'x', payload: { amount: 10 },
  });
  assert.equal((await proofs.verify(entry.id)).intact, true);

  const ledger = await proofs._loadJson(proofs.ledgerKey);
  ledger.find((e) => e.id === entry.id).payload.amount = 999;
  await proofs._saveJson(proofs.ledgerKey, ledger);

  assert.equal((await proofs.verify(entry.id)).intact, false);
});

test('list filters by agentId and transactionType', async () => {
  const proofs = newStore();
  await proofs.record({ agentId: 'a1', transactionType: 'purchase', payload: {} });
  await proofs.record({ agentId: 'a2', transactionType: 'purchase', payload: {} });
  await proofs.record({ agentId: 'a1', transactionType: 'refund', payload: {} });

  assert.equal((await proofs.list({ agentId: 'a1' })).length, 2);
  assert.equal((await proofs.list({ transactionType: 'purchase' })).length, 2);
  assert.equal((await proofs.list({ agentId: 'a1', transactionType: 'refund' })).length, 1);
});

test('anchor attaches an external reference', async () => {
  const proofs = newStore();
  const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
  const anchored = await proofs.anchor(entry.id, 'external-txid-123');
  assert.equal(anchored.anchor.ref, 'external-txid-123');
  assert.ok(anchored.anchor.anchoredAt);
});

test('share/resolveShare/revokeShare lifecycle', async () => {
  const proofs = newStore();
  const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
  const grant = await proofs.share(entry.id, { grantee: 'auditor@example.com' });

  const resolved = await proofs.resolveShare(grant.token);
  assert.equal(resolved.valid, true);
  assert.equal(resolved.evidence.id, entry.id);

  await proofs.revokeShare(grant.token);
  const afterRevoke = await proofs.resolveShare(grant.token);
  assert.equal(afterRevoke.valid, false);
  assert.equal(afterRevoke.reason, 'revoked');
});

test('resolveShare rejects expired grants', async () => {
  const proofs = newStore();
  const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
  const grant = await proofs.share(entry.id, {
    grantee: 'auditor@example.com',
    expiresAt: new Date(Date.now() - 1000).toISOString(),
  });
  const result = await proofs.resolveShare(grant.token);
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'expired');
});

test('export includes the integrity disclaimer', async () => {
  const proofs = newStore();
  const entry = await proofs.record({ agentId: 'a1', transactionType: 'x', payload: {} });
  const exported = await proofs.export(entry.id);
  assert.equal(exported.intact, true);
  assert.match(exported.disclaimer, /not.*legal validity/);
});
