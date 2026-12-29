import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupManager } from '../src/core.mjs';
import { FakeS3Client } from './fakeS3.mjs';
import { putBytes } from '../src/storx.mjs';

async function withFixture(fn) {
  const base = await mkdtemp(join(tmpdir(), 'ai-backup-test-'));
  const workspaceDir = join(base, 'workspace');
  await mkdir(workspaceDir, { recursive: true });
  const client = new FakeS3Client();
  try {
    await fn({
      backups: new BackupManager('test-bucket', { prefix: 'ai-backup-test', client }),
      client,
      workspaceDir,
      base,
    });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

test('createSnapshot captures all files with hashes', () =>
  withFixture(async ({ backups, workspaceDir }) => {
    await writeFile(join(workspaceDir, 'a.txt'), 'hello');
    await mkdir(join(workspaceDir, 'sub'));
    await writeFile(join(workspaceDir, 'sub', 'b.txt'), 'world');

    const snap = await backups.createSnapshot(workspaceDir, { label: 'first' });
    assert.equal(snap.manifest.length, 2);
    assert.equal(snap.parentId, null);
  }));

test('second snapshot records parentId and diff shows changes', () =>
  withFixture(async ({ backups, workspaceDir }) => {
    await writeFile(join(workspaceDir, 'a.txt'), 'hello');
    const first = await backups.createSnapshot(workspaceDir);

    await writeFile(join(workspaceDir, 'a.txt'), 'hello changed');
    await writeFile(join(workspaceDir, 'b.txt'), 'new file');
    const second = await backups.createSnapshot(workspaceDir);

    assert.equal(second.parentId, first.id);
    const diff = await backups.diff(second.id);
    assert.deepEqual(diff.added.sort(), ['b.txt']);
    assert.deepEqual(diff.modified.sort(), ['a.txt']);
    assert.deepEqual(diff.removed, []);
  }));

test('verify detects corrupted snapshot content', () =>
  withFixture(async ({ backups, client, workspaceDir }) => {
    await writeFile(join(workspaceDir, 'a.txt'), 'hello');
    const snap = await backups.createSnapshot(workspaceDir);
    assert.equal((await backups.verify(snap.id)).intact, true);

    await putBytes(client, 'test-bucket', `ai-backup-test/snapshots/${snap.id}/a.txt`, Buffer.from('corrupted'));
    assert.equal((await backups.verify(snap.id)).intact, false);
  }));

test('restore dry run lists files without writing them', () =>
  withFixture(async ({ backups, workspaceDir, base }) => {
    await writeFile(join(workspaceDir, 'a.txt'), 'hello');
    const snap = await backups.createSnapshot(workspaceDir);
    const targetDir = join(base, 'restored');

    const result = await backups.restore(snap.id, targetDir, { dryRun: true });
    assert.equal(result.dryRun, true);
    assert.deepEqual(result.files, ['a.txt']);

    await backups.restore(snap.id, targetDir, { dryRun: false });
    const content = await readFile(join(targetDir, 'a.txt'), 'utf8');
    assert.equal(content, 'hello');
  }));

test('prune applies retention policy, keeping only the most recent N', () =>
  withFixture(async ({ backups, workspaceDir }) => {
    const ids = [];
    for (let i = 0; i < 4; i++) {
      await writeFile(join(workspaceDir, 'a.txt'), `v${i}`);
      ids.push((await backups.createSnapshot(workspaceDir)).id);
    }
    const result = await backups.prune({ workspaceDir, keep: 2 });
    assert.equal(result.kept, 2);
    assert.equal(result.deleted.length, 2);

    const remaining = await backups.list({ workspaceDir });
    assert.equal(remaining.length, 2);
    assert.ok(remaining.every((e) => ids.slice(-2).includes(e.id)));
  }));

test('notifications record created/restored/pruned events', () =>
  withFixture(async ({ backups, workspaceDir, base }) => {
    await writeFile(join(workspaceDir, 'a.txt'), 'hello');
    const snap = await backups.createSnapshot(workspaceDir);
    await backups.restore(snap.id, join(base, 'restored'), { dryRun: false });
    await backups.prune({ workspaceDir, keep: 0 });

    const events = (await backups.notifications()).map((e) => e.type);
    assert.deepEqual(events, ['backup_created', 'backup_restored', 'backup_pruned']);
  }));
