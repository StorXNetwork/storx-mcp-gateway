import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentMemory } from '../src/core.mjs';

async function withMemory(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'ai-memory-test-'));
  try {
    await fn(new AgentMemory(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('set rejects unapproved entries', () =>
  withMemory(async (memory) => {
    await assert.rejects(() => memory.set('agent-1', 'tone', 'formal', { approved: false }));
    await assert.rejects(() => memory.set('agent-1', 'tone', 'formal', {}));
  }));

test('set then get round-trips a value', () =>
  withMemory(async (memory) => {
    await memory.set('agent-1', 'tone', 'formal', { approved: true, tags: ['style'] });
    const entry = await memory.get('agent-1', 'tone');
    assert.equal(entry.value, 'formal');
    assert.deepEqual(entry.tags, ['style']);
  }));

test('set overwrites an existing key in the same scope', () =>
  withMemory(async (memory) => {
    await memory.set('agent-1', 'tone', 'formal', { approved: true });
    await memory.set('agent-1', 'tone', 'casual', { approved: true });
    const entry = await memory.get('agent-1', 'tone');
    assert.equal(entry.value, 'casual');
    assert.equal((await memory.list({ scope: 'agent-1' })).length, 1);
  }));

test('list filters by scope and tag', () =>
  withMemory(async (memory) => {
    await memory.set('agent-1', 'tone', 'formal', { approved: true, tags: ['style'] });
    await memory.set('agent-2', 'tone', 'casual', { approved: true, tags: ['style'] });
    await memory.set('agent-1', 'language', 'en', { approved: true, tags: ['locale'] });

    assert.equal((await memory.list({ scope: 'agent-1' })).length, 2);
    assert.equal((await memory.list({ tag: 'style' })).length, 2);
    assert.equal((await memory.list({ scope: 'agent-1', tag: 'locale' })).length, 1);
  }));

test('delete removes a single entry', () =>
  withMemory(async (memory) => {
    await memory.set('agent-1', 'tone', 'formal', { approved: true });
    assert.equal(await memory.delete('agent-1', 'tone'), true);
    assert.equal(await memory.get('agent-1', 'tone'), null);
    assert.equal(await memory.delete('agent-1', 'tone'), false);
  }));

test('export/import round-trips entries across stores (portability)', () =>
  withMemory(async (memoryA) => {
    await memoryA.set('agent-1', 'tone', 'formal', { approved: true, tags: ['style'] });
    const exported = await memoryA.export({ scope: 'agent-1' });

    const dir = await mkdtemp(join(tmpdir(), 'ai-memory-test-'));
    try {
      const memoryB = new AgentMemory(dir);
      await memoryB.import(exported);
      const entry = await memoryB.get('agent-1', 'tone');
      assert.equal(entry.value, 'formal');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }));

test('import skips unapproved entries', () =>
  withMemory(async (memory) => {
    await memory.import([{ scope: 'agent-1', key: 'tone', value: 'formal', approved: false }]);
    assert.equal(await memory.get('agent-1', 'tone'), null);
  }));
