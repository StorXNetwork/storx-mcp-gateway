import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentMemory } from '../src/core.mjs';
import { FakeS3Client } from './fakeS3.mjs';

function newMemory(client = new FakeS3Client()) {
  return new AgentMemory('test-bucket', { prefix: 'ai-memory-test', client });
}

test('set rejects unapproved entries', async () => {
  const memory = newMemory();
  await assert.rejects(() => memory.set('agent-1', 'tone', 'formal', { approved: false }));
  await assert.rejects(() => memory.set('agent-1', 'tone', 'formal', {}));
});

test('set then get round-trips a value', async () => {
  const memory = newMemory();
  await memory.set('agent-1', 'tone', 'formal', { approved: true, tags: ['style'] });
  const entry = await memory.get('agent-1', 'tone');
  assert.equal(entry.value, 'formal');
  assert.deepEqual(entry.tags, ['style']);
});

test('set overwrites an existing key in the same scope', async () => {
  const memory = newMemory();
  await memory.set('agent-1', 'tone', 'formal', { approved: true });
  await memory.set('agent-1', 'tone', 'casual', { approved: true });
  const entry = await memory.get('agent-1', 'tone');
  assert.equal(entry.value, 'casual');
  assert.equal((await memory.list({ scope: 'agent-1' })).length, 1);
});

test('list filters by scope and tag', async () => {
  const memory = newMemory();
  await memory.set('agent-1', 'tone', 'formal', { approved: true, tags: ['style'] });
  await memory.set('agent-2', 'tone', 'casual', { approved: true, tags: ['style'] });
  await memory.set('agent-1', 'language', 'en', { approved: true, tags: ['locale'] });

  assert.equal((await memory.list({ scope: 'agent-1' })).length, 2);
  assert.equal((await memory.list({ tag: 'style' })).length, 2);
  assert.equal((await memory.list({ scope: 'agent-1', tag: 'locale' })).length, 1);
});

test('delete removes a single entry', async () => {
  const memory = newMemory();
  await memory.set('agent-1', 'tone', 'formal', { approved: true });
  assert.equal(await memory.delete('agent-1', 'tone'), true);
  assert.equal(await memory.get('agent-1', 'tone'), null);
  assert.equal(await memory.delete('agent-1', 'tone'), false);
});

test('export/import round-trips entries across stores (portability)', async () => {
  const memoryA = newMemory();
  await memoryA.set('agent-1', 'tone', 'formal', { approved: true, tags: ['style'] });
  const exported = await memoryA.export({ scope: 'agent-1' });

  const memoryB = newMemory();
  await memoryB.import(exported);
  const entry = await memoryB.get('agent-1', 'tone');
  assert.equal(entry.value, 'formal');
});

test('import skips unapproved entries', async () => {
  const memory = newMemory();
  await memory.import([{ scope: 'agent-1', key: 'tone', value: 'formal', approved: false }]);
  assert.equal(await memory.get('agent-1', 'tone'), null);
});
