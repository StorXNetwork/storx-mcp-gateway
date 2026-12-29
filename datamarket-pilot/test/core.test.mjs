import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataMarket } from '../src/core.mjs';

async function withMarket(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'datamarket-test-'));
  try {
    await fn(new DataMarket(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('publishVersion creates a listing on first publish, versions on repeat', () =>
  withMarket(async (market) => {
    const first = await market.publishVersion('pub-1', 'ds-1', {
      title: 'Sensor Data', license: 'CC-BY-4.0', content: 'row1,row2',
    });
    assert.equal(first.version, 1);

    const second = await market.publishVersion('pub-1', 'ds-1', { content: 'row1,row2,row3' });
    assert.equal(second.version, 2);
    assert.equal(second.listing.versions.length, 2);
  }));

test('only the original publisher may add versions', () =>
  withMarket(async (market) => {
    await market.publishVersion('pub-1', 'ds-1', { content: 'a' });
    await assert.rejects(() => market.publishVersion('pub-2', 'ds-1', { content: 'b' }));
  }));

test('listing content is not exposed by getListing/listListings', () =>
  withMarket(async (market) => {
    await market.publishVersion('pub-1', 'ds-1', { content: 'secret-row-data' });
    const listing = await market.getListing('ds-1');
    assert.equal('content' in listing.versions[0], false);
  }));

test('verifyVersion detects corrupted stored content', () =>
  withMarket(async (market) => {
    await market.publishVersion('pub-1', 'ds-1', { content: 'hello' });
    assert.equal((await market.verifyVersion('ds-1', 1)).intact, true);

    const listings = await market._loadJson(market.listingsPath);
    listings.find((l) => l.datasetId === 'ds-1').versions[0].content = 'tampered';
    await market._saveJson(market.listingsPath, listings);

    assert.equal((await market.verifyVersion('ds-1', 1)).intact, false);
  }));

test('grantAccess + download enforces the download cap and records history', () =>
  withMarket(async (market) => {
    await market.publishVersion('pub-1', 'ds-1', { content: 'hello', license: 'research-only' });
    const grant = await market.grantAccess('ds-1', { grantee: 'agent-1', maxDownloads: 2 });

    const result = await market.download(grant.token);
    assert.equal(result.content, 'hello');
    assert.equal(result.license, 'research-only');

    await market.download(grant.token);
    await assert.rejects(() => market.download(grant.token));

    const history = await market.downloadHistory({ datasetId: 'ds-1' });
    assert.equal(history.length, 2);
  }));

test('revoked and expired grants cannot be used', () =>
  withMarket(async (market) => {
    await market.publishVersion('pub-1', 'ds-1', { content: 'hello' });

    const revokedGrant = await market.grantAccess('ds-1', { grantee: 'agent-1' });
    await market.revokeAccess(revokedGrant.token);
    await assert.rejects(() => market.download(revokedGrant.token));

    const expiredGrant = await market.grantAccess('ds-1', {
      grantee: 'agent-2', expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    await assert.rejects(() => market.download(expiredGrant.token));
  }));

test('analytics aggregates downloads by version and grantee', () =>
  withMarket(async (market) => {
    await market.publishVersion('pub-1', 'ds-1', { content: 'v1' });
    await market.publishVersion('pub-1', 'ds-1', { content: 'v2' });

    const grantA = await market.grantAccess('ds-1', { grantee: 'agent-1', version: 1, maxDownloads: 1 });
    const grantB = await market.grantAccess('ds-1', { grantee: 'agent-2', version: 2, maxDownloads: 1 });
    await market.download(grantA.token);
    await market.download(grantB.token);

    const stats = await market.analytics('ds-1');
    assert.equal(stats.totalDownloads, 2);
    assert.equal(stats.byVersion[1], 1);
    assert.equal(stats.byVersion[2], 1);
    assert.equal(stats.byGrantee['agent-1'], 1);
  }));
