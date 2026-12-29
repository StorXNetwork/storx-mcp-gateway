import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileDrop } from '../src/core.mjs';

async function withDrop(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'filedrop-test-'));
  try {
    await fn(new FileDrop(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('upload then download round-trips file content', () =>
  withDrop(async (drop) => {
    const uploadLink = await drop.createUploadLink({ createdBy: 'agent-1' });
    const { downloadLink } = await drop.submitUpload(uploadLink.token, {
      filename: 'report.txt',
      content: 'hello world',
      contentType: 'text/plain',
    });

    const result = await drop.download(downloadLink.token);
    assert.equal(result.filename, 'report.txt');
    assert.equal(result.content, 'hello world');
  }));

test('upload link is single-use', () =>
  withDrop(async (drop) => {
    const uploadLink = await drop.createUploadLink();
    await drop.submitUpload(uploadLink.token, { filename: 'a.txt', content: 'x' });
    await assert.rejects(() => drop.submitUpload(uploadLink.token, { filename: 'b.txt', content: 'y' }));
  }));

test('upload rejects files over the size limit', () =>
  withDrop(async (drop) => {
    const uploadLink = await drop.createUploadLink({ maxSizeBytes: 4 });
    await assert.rejects(() => drop.submitUpload(uploadLink.token, { filename: 'a.txt', content: 'too long' }));
  }));

test('expired upload link is rejected', () =>
  withDrop(async (drop) => {
    const uploadLink = await drop.createUploadLink({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    await assert.rejects(() => drop.submitUpload(uploadLink.token, { filename: 'a.txt', content: 'x' }));
  }));

test('download enforces the download-count cap', () =>
  withDrop(async (drop) => {
    const uploadLink = await drop.createUploadLink({ maxDownloads: 2 });
    const { downloadLink } = await drop.submitUpload(uploadLink.token, { filename: 'a.txt', content: 'x' });

    await drop.download(downloadLink.token);
    await drop.download(downloadLink.token);
    await assert.rejects(() => drop.download(downloadLink.token));
  }));

test('revoke blocks further use of a link', () =>
  withDrop(async (drop) => {
    const uploadLink = await drop.createUploadLink();
    assert.equal(await drop.revoke(uploadLink.token), true);
    await assert.rejects(() => drop.submitUpload(uploadLink.token, { filename: 'a.txt', content: 'x' }));
  }));

test('list filters by createdBy', () =>
  withDrop(async (drop) => {
    await drop.createUploadLink({ createdBy: 'agent-1' });
    await drop.createUploadLink({ createdBy: 'agent-2' });
    assert.equal((await drop.list({ createdBy: 'agent-1' })).length, 1);
    assert.equal((await drop.list()).length, 2);
  }));
