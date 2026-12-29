import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KnowledgeVault } from '../src/core.mjs';

async function withVault(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'kv-test-'));
  try {
    await fn(new KnowledgeVault(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('first writer becomes owner and can read their own document', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'v1 text', actor: 'alice' });
    const doc = await vault.getDocument('v1', 'd1', { actor: 'alice' });
    assert.equal(doc.title, 'Policy');
    assert.equal(doc.version, 1);
  }));

test('non-owner without grant cannot read or write', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'x', actor: 'alice' });
    await assert.rejects(() => vault.getDocument('v1', 'd1', { actor: 'bob' }));
    await assert.rejects(() => vault.putDocument('v1', 'd1', { title: 'Policy', content: 'y', actor: 'bob' }));
  }));

test('grantAccess allows a granted actor to read, then write', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'x', actor: 'alice' });
    await vault.grantAccess('v1', 'd1', { actor: 'bob', role: 'read', granter: 'alice' });
    assert.ok(await vault.getDocument('v1', 'd1', { actor: 'bob' }));
    await assert.rejects(() => vault.putDocument('v1', 'd1', { title: 'Policy', content: 'z', actor: 'bob' }));

    await vault.grantAccess('v1', 'd1', { actor: 'bob', role: 'write', granter: 'alice' });
    const result = await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'z', actor: 'bob' });
    assert.equal(result.version, 2);
  }));

test('only the owner can grant or revoke access', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'x', actor: 'alice' });
    await assert.rejects(() =>
      vault.grantAccess('v1', 'd1', { actor: 'carol', role: 'read', granter: 'bob' })
    );
  }));

test('identical content produces no new version (change detection)', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'same', actor: 'alice' });
    const result = await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'same', actor: 'alice' });
    assert.equal(result.changed, false);
    assert.equal(result.version, 1);
  }));

test('listVersions returns metadata without content, newest last', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'a', actor: 'alice' });
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'b', actor: 'alice' });
    const versions = await vault.listVersions('v1', 'd1', { actor: 'alice' });
    assert.equal(versions.length, 2);
    assert.equal(versions[1].version, 2);
    assert.equal('content' in versions[0], false);
  }));

test('search only surfaces documents the actor can read', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Refund Policy', content: 'details', actor: 'alice' });
    await vault.putDocument('v1', 'd2', { title: 'Secret Plan', content: 'details', actor: 'alice' });
    await vault.grantAccess('v1', 'd1', { actor: 'bob', role: 'read', granter: 'alice' });

    const aliceResults = await vault.search('v1', { query: 'policy', actor: 'alice' });
    assert.equal(aliceResults.length, 1);

    const bobResults = await vault.search('v1', { query: '', actor: 'bob' });
    assert.equal(bobResults.length, 1);
    assert.equal(bobResults[0].docId, 'd1');
  }));

test('auditLog records create/update/read/grant actions', () =>
  withVault(async (vault) => {
    await vault.putDocument('v1', 'd1', { title: 'Policy', content: 'a', actor: 'alice' });
    await vault.getDocument('v1', 'd1', { actor: 'alice' });
    await vault.grantAccess('v1', 'd1', { actor: 'bob', role: 'read', granter: 'alice' });

    const log = await vault.auditLog('v1', { docId: 'd1' });
    assert.deepEqual(log.map((e) => e.action), ['create', 'read', 'grant']);
  }));
