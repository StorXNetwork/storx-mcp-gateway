import test from 'node:test';
import assert from 'node:assert/strict';
import { ReceiptVault } from '../src/core.mjs';
import { FakeS3Client } from './fakeS3.mjs';

function newVault() {
  return new ReceiptVault('test-bucket', { prefix: 'receiptvault-test', client: new FakeS3Client() });
}

test('store assigns id, hash, createdAt', async () => {
  const vault = newVault();
  const entry = await vault.store({
    vendor: 'Acme Corp',
    amount: 42.5,
    currency: 'USD',
    purchaseDate: '2026-01-01',
  });
  assert.ok(entry.id);
  assert.ok(entry.hash);
  assert.ok(entry.createdAt);
  assert.equal(entry.vendor, 'Acme Corp');
});

test('store rejects missing required fields', async () => {
  const vault = newVault();
  await assert.rejects(() => vault.store({ vendor: 'Acme' }));
});

test('get returns stored entry, null for unknown id', async () => {
  const vault = newVault();
  const entry = await vault.store({
    vendor: 'Acme', amount: 1, currency: 'USD', purchaseDate: '2026-01-01',
  });
  assert.deepEqual(await vault.get(entry.id), entry);
  assert.equal(await vault.get('does-not-exist'), null);
});

test('list filters by vendor and date range', async () => {
  const vault = newVault();
  await vault.store({ vendor: 'A', amount: 1, currency: 'USD', purchaseDate: '2026-01-01' });
  await vault.store({ vendor: 'B', amount: 2, currency: 'USD', purchaseDate: '2026-02-01' });
  await vault.store({ vendor: 'A', amount: 3, currency: 'USD', purchaseDate: '2026-03-01' });

  assert.equal((await vault.list({ vendor: 'A' })).length, 2);
  assert.equal((await vault.list({ from: '2026-02-01' })).length, 2);
  assert.equal((await vault.list({ to: '2026-01-01' })).length, 1);
});

test('verify detects tampering', async () => {
  const vault = newVault();
  const entry = await vault.store({
    vendor: 'Acme', amount: 1, currency: 'USD', purchaseDate: '2026-01-01',
  });
  const ok = await vault.verify(entry.id);
  assert.equal(ok.intact, true);

  const entries = await vault._loadLedger();
  entries.find((e) => e.id === entry.id).amount = 999;
  await vault._saveLedger(entries);

  const tampered = await vault.verify(entry.id);
  assert.equal(tampered.intact, false);
});

test('verify detects tampering with nested items', async () => {
  const vault = newVault();
  const entry = await vault.store({
    vendor: 'Acme', amount: 1, currency: 'USD', purchaseDate: '2026-01-01',
    items: [{ name: 'Widget', qty: 1 }],
  });
  assert.equal((await vault.verify(entry.id)).intact, true);

  const entries = await vault._loadLedger();
  entries.find((e) => e.id === entry.id).items[0].qty = 999;
  await vault._saveLedger(entries);

  assert.equal((await vault.verify(entry.id)).intact, false);
});

test('exportCsv produces a header and one row per receipt', async () => {
  const vault = newVault();
  await vault.store({ vendor: 'Acme', amount: 1, currency: 'USD', purchaseDate: '2026-01-01' });
  await vault.store({ vendor: 'Beta', amount: 2, currency: 'USD', purchaseDate: '2026-01-02' });
  const csv = await vault.exportCsv();
  const lines = csv.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'id,vendor,amount,currency,purchaseDate,agentId,hash');
});
