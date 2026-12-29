import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

function catalogId(merchantId, sku) {
  return `${merchantId}:${sku}`;
}

/**
 * ProductCatalog - local pilot store for AI-ready product catalogs
 * (issue #6): merchants publish approved product listings (media, specs,
 * pricing, availability, warranty/returns) so AI shopping agents can
 * discover them. The record shape is kept close to the Universal Commerce
 * Protocol (UCP) field names the issue names, so it can later be mapped
 * onto a Shopify/WooCommerce export without reshaping.
 *
 * Demo-mode only: the catalog lives in a JSON file on local disk, not in a
 * StorX bucket, following the same pattern as safesave-pilot.
 */
export class ProductCatalog {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.storePath = join(rootDir, 'catalog.json');
  }

  async _ensureRoot() {
    if (!existsSync(this.rootDir)) await mkdir(this.rootDir, { recursive: true });
  }

  async _load() {
    await this._ensureRoot();
    if (!existsSync(this.storePath)) return [];
    const raw = await readFile(this.storePath, 'utf8');
    return raw.trim() ? JSON.parse(raw) : [];
  }

  async _save(entries) {
    await this._ensureRoot();
    await writeFile(this.storePath, JSON.stringify(entries, null, 2), 'utf8');
  }

  async upsertProduct(merchantId, product) {
    if (!merchantId) throw new Error('merchantId is required');
    if (!product?.sku) throw new Error('product.sku is required');
    if (!product?.name) throw new Error('product.name is required');

    const id = catalogId(merchantId, product.sku);
    const entries = await this._load();
    const now = new Date().toISOString();
    const existing = entries.find((e) => e.id === id);

    const record = {
      id,
      merchantId,
      sku: product.sku,
      name: product.name,
      description: product.description ?? '',
      price: product.price ?? null,
      currency: product.currency ?? null,
      availability: product.availability ?? 'in_stock',
      media: product.media ?? [],
      specs: product.specs ?? {},
      warranty: product.warranty ?? null,
      returns: product.returns ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (existing) {
      Object.assign(existing, record);
    } else {
      entries.push(record);
    }
    await this._save(entries);
    return existing ?? record;
  }

  async getProduct(merchantId, sku) {
    const entries = await this._load();
    return entries.find((e) => e.id === catalogId(merchantId, sku)) ?? null;
  }

  async listProducts({ merchantId, availability, query } = {}) {
    let entries = await this._load();
    if (merchantId) entries = entries.filter((e) => e.merchantId === merchantId);
    if (availability) entries = entries.filter((e) => e.availability === availability);
    if (query) {
      const q = query.toLowerCase();
      entries = entries.filter(
        (e) => e.name.toLowerCase().includes(q) || e.description.toLowerCase().includes(q)
      );
    }
    return entries;
  }

  async deleteProduct(merchantId, sku) {
    const entries = await this._load();
    const id = catalogId(merchantId, sku);
    const next = entries.filter((e) => e.id !== id);
    const deleted = next.length !== entries.length;
    if (deleted) await this._save(next);
    return deleted;
  }

  /** Export a merchant's catalog as a UCP-compatible listing array. */
  async exportCatalog(merchantId) {
    const entries = await this.listProducts({ merchantId });
    return entries.map((e) => ({
      sku: e.sku,
      name: e.name,
      description: e.description,
      price: e.price,
      currency: e.currency,
      availability: e.availability,
      media: e.media,
      specs: e.specs,
      warranty: e.warranty,
      returns: e.returns,
      updatedAt: e.updatedAt,
    }));
  }
}
