import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProductCatalog } from '../src/core.mjs';

async function withCatalog(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'merchanthub-test-'));
  try {
    await fn(new ProductCatalog(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('upsertProduct requires sku and name', () =>
  withCatalog(async (catalog) => {
    await assert.rejects(() => catalog.upsertProduct('m1', { name: 'Widget' }));
    await assert.rejects(() => catalog.upsertProduct('m1', { sku: 'W-1' }));
  }));

test('upsertProduct creates then updates in place', () =>
  withCatalog(async (catalog) => {
    await catalog.upsertProduct('m1', { sku: 'W-1', name: 'Widget', price: 10 });
    const updated = await catalog.upsertProduct('m1', { sku: 'W-1', name: 'Widget', price: 12 });
    assert.equal(updated.price, 12);
    assert.equal((await catalog.listProducts({ merchantId: 'm1' })).length, 1);
  }));

test('listProducts filters by merchant, availability, and query', () =>
  withCatalog(async (catalog) => {
    await catalog.upsertProduct('m1', { sku: 'A', name: 'Red Widget', availability: 'in_stock' });
    await catalog.upsertProduct('m1', { sku: 'B', name: 'Blue Gadget', availability: 'out_of_stock' });
    await catalog.upsertProduct('m2', { sku: 'C', name: 'Red Gizmo', availability: 'in_stock' });

    assert.equal((await catalog.listProducts({ merchantId: 'm1' })).length, 2);
    assert.equal((await catalog.listProducts({ availability: 'in_stock' })).length, 2);
    assert.equal((await catalog.listProducts({ query: 'red' })).length, 2);
  }));

test('getProduct and deleteProduct are scoped per merchant', () =>
  withCatalog(async (catalog) => {
    await catalog.upsertProduct('m1', { sku: 'A', name: 'Widget' });
    assert.equal(await catalog.getProduct('m2', 'A'), null);
    assert.ok(await catalog.getProduct('m1', 'A'));
    assert.equal(await catalog.deleteProduct('m2', 'A'), false);
    assert.equal(await catalog.deleteProduct('m1', 'A'), true);
    assert.equal(await catalog.getProduct('m1', 'A'), null);
  }));

test('exportCatalog returns UCP-shaped listings scoped to one merchant', () =>
  withCatalog(async (catalog) => {
    await catalog.upsertProduct('m1', { sku: 'A', name: 'Widget', price: 5, currency: 'USD' });
    await catalog.upsertProduct('m2', { sku: 'B', name: 'Other' });
    const listings = await catalog.exportCatalog('m1');
    assert.equal(listings.length, 1);
    assert.equal(listings[0].sku, 'A');
    assert.equal(listings[0].merchantId, undefined);
  }));
