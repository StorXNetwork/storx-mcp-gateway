import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Point every pilot's store at an isolated temp directory before the
// server module (which constructs the stores at import time) is loaded.
const tmp = await mkdtemp(join(tmpdir(), 'ai-storage-pilots-mcp-test-'));
process.env.RECEIPTVAULT_ROOT = join(tmp, 'receiptvault');
process.env.AI_MEMORY_ROOT = join(tmp, 'memory');
process.env.AI_BACKUP_ROOT = join(tmp, 'backup');
process.env.MERCHANTHUB_ROOT = join(tmp, 'merchanthub');
process.env.AI_PROOF_ROOT = join(tmp, 'proof');
process.env.FILEDROP_ROOT = join(tmp, 'filedrop');
process.env.KNOWLEDGEVAULT_ROOT = join(tmp, 'kv');
process.env.DATAMARKET_ROOT = join(tmp, 'dataset');

const { TOOLS, HANDLERS, stores, createServer } = await import('../src/server.mjs');

test.after(() => rm(tmp, { recursive: true, force: true }));

test('every tool name is unique across all 8 pilots', () => {
  const names = TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  assert.equal(names.length, 52);
});

test('every tool has a registered handler, and vice versa', () => {
  const toolNames = new Set(TOOLS.map((t) => t.name));
  const handlerNames = new Set(Object.keys(HANDLERS));
  assert.deepEqual([...toolNames].sort(), [...handlerNames].sort());
});

test('createServer wires a Server with the combined tool list', () => {
  const server = createServer();
  assert.ok(server);
});

test('each pilot prefix is present, confirming the registry is complete', () => {
  const prefixes = ['receipt_', 'memory_', 'backup_', 'catalog_', 'proof_', 'filedrop_', 'kv_', 'dataset_'];
  for (const prefix of prefixes) {
    assert.ok(TOOLS.some((t) => t.name.startsWith(prefix)), `missing tools for prefix ${prefix}`);
  }
});

test('smoke test: one round trip per pilot through the shared store instances', async () => {
  const receipt = await HANDLERS.receipt_store({
    vendor: 'Acme', amount: 10, currency: 'USD', purchaseDate: '2026-01-01',
  });
  assert.ok((await HANDLERS.receipt_verify({ id: receipt.id })).intact);

  await HANDLERS.memory_set({ scope: 'agent-1', key: 'tone', value: 'formal', approved: true });
  assert.equal((await HANDLERS.memory_get({ scope: 'agent-1', key: 'tone' })).value, 'formal');

  const product = await HANDLERS.catalog_upsert_product({
    merchantId: 'm1', product: { sku: 'A', name: 'Widget' },
  });
  assert.equal(product.sku, 'A');

  const evidence = await HANDLERS.proof_record({ agentId: 'a1', transactionType: 'x', payload: {} });
  assert.ok((await HANDLERS.proof_verify({ id: evidence.id })).intact);

  const uploadLink = await HANDLERS.filedrop_create_upload_link({});
  const { downloadLink } = await HANDLERS.filedrop_submit_upload({
    token: uploadLink.token, filename: 'a.txt', content: 'hello',
  });
  assert.equal((await HANDLERS.filedrop_download({ token: downloadLink.token })).content, 'hello');

  await HANDLERS.kv_put_document({ vaultId: 'v1', docId: 'd1', title: 'T', content: 'c', actor: 'alice' });
  assert.ok(await HANDLERS.kv_get_document({ vaultId: 'v1', docId: 'd1', actor: 'alice' }));

  await HANDLERS.dataset_publish_version({ publisherId: 'p1', datasetId: 'ds1', content: 'row1' });
  const grant = await HANDLERS.dataset_grant_access({ datasetId: 'ds1', grantee: 'agent-1' });
  assert.equal((await HANDLERS.dataset_download({ token: grant.token })).content, 'row1');

  assert.ok(stores.backup); // backup needs a real workspace dir on disk; covered by ai-backup-pilot's own tests
});
