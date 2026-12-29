import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeS3Client } from './fakeS3.mjs';

import { ReceiptVault } from '../../receiptvault-pilot/src/core.mjs';
import { AgentMemory } from '../../ai-memory-pilot/src/core.mjs';
import { BackupManager } from '../../ai-backup-pilot/src/core.mjs';
import { ProductCatalog } from '../../merchanthub-pilot/src/core.mjs';
import { ProofStore } from '../../ai-proof-pilot/src/core.mjs';
import { FileDrop } from '../../filedrop-pilot/src/core.mjs';
import { KnowledgeVault } from '../../knowledgevault-pilot/src/core.mjs';
import { DataMarket } from '../../datamarket-pilot/src/core.mjs';

const { TOOLS, HANDLERS, stores, createServer } = await import('../src/server.mjs');

// Swap every store for one backed by an in-memory fake S3 client, so these
// tests need no real network/credentials. HANDLERS looks up stores.<name>
// at call time, so mutating the properties on the shared `stores` object
// is enough — no need to touch server.mjs itself.
const client = new FakeS3Client();
const bucket = 'test-bucket';
stores.receiptvault = new ReceiptVault(bucket, { prefix: 'receiptvault', client });
stores.memory = new AgentMemory(bucket, { prefix: 'ai-memory', client });
stores.backup = new BackupManager(bucket, { prefix: 'ai-backup', client });
stores.catalog = new ProductCatalog(bucket, { prefix: 'merchanthub', client });
stores.proof = new ProofStore(bucket, { prefix: 'ai-proof', client });
stores.filedrop = new FileDrop(bucket, { prefix: 'filedrop', client });
stores.kv = new KnowledgeVault(bucket, { prefix: 'knowledgevault', client });
stores.dataset = new DataMarket(bucket, { prefix: 'datamarket', client });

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
