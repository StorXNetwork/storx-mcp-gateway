import { createHash, randomUUID } from 'node:crypto';
import { createStorxClient, getJson, putJson } from './storx.mjs';

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function isExpired(grant) {
  return Boolean(grant.expiresAt) && new Date(grant.expiresAt) < new Date();
}

/**
 * DataMarket - secure dataset distribution for AI applications (issue
 * #10): authorized listings, versioned storage with SHA-256 integrity
 * verification, temporary scoped access grants with license/usage
 * restrictions, and download history/analytics.
 *
 * Custody of payment/settlement for a dataset's sale is explicitly out of
 * scope, as the issue specifies; this only governs who may fetch which
 * version of which dataset, and records that they did.
 *
 * Backed by a real StorX bucket via the S3-compatible API (same client
 * pattern as index.js). Listings, grants and download history each live as
 * one JSON object (`${prefix}/listings.json`, `${prefix}/grants.json`,
 * `${prefix}/history.json`) in the given bucket.
 */
export class DataMarket {
  constructor(bucket, { prefix = 'datamarket', client } = {}) {
    if (!bucket) throw new Error('bucket is required');
    this.bucket = bucket;
    this.prefix = prefix;
    this.listingsKey = `${prefix}/listings.json`;
    this.grantsKey = `${prefix}/grants.json`;
    this.historyKey = `${prefix}/history.json`;
    this._client = client;
  }

  get client() {
    if (!this._client) this._client = createStorxClient();
    return this._client;
  }

  async _loadJson(key) {
    return (await getJson(this.client, this.bucket, key)) ?? [];
  }

  async _saveJson(key, data) {
    await putJson(this.client, this.bucket, key, data);
  }

  /** Publish a new dataset listing, or a new version of an existing one. */
  async publishVersion(publisherId, datasetId, { title, description, license, content } = {}) {
    if (content === undefined) throw new Error('content is required');
    const listings = await this._loadJson(this.listingsKey);
    let listing = listings.find((l) => l.datasetId === datasetId);
    const hash = sha256(content);
    const now = new Date().toISOString();

    if (!listing) {
      listing = {
        datasetId,
        publisherId,
        title,
        description: description ?? '',
        license: license ?? null,
        versions: [],
      };
      listings.push(listing);
    } else if (listing.publisherId !== publisherId) {
      throw new Error('only the original publisher may add versions to this listing');
    }

    const version = listing.versions.length + 1;
    listing.versions.push({ version, content, hash, license: license ?? listing.license, publishedAt: now });
    await this._saveJson(this.listingsKey, listings);
    return { listing: this._publicListing(listing), version };
  }

  _publicListing(listing) {
    const { versions, ...meta } = listing;
    return { ...meta, versions: versions.map(({ content, ...rest }) => rest) };
  }

  async listListings({ publisherId } = {}) {
    let listings = await this._loadJson(this.listingsKey);
    if (publisherId) listings = listings.filter((l) => l.publisherId === publisherId);
    return listings.map((l) => this._publicListing(l));
  }

  async getListing(datasetId) {
    const listings = await this._loadJson(this.listingsKey);
    const listing = listings.find((l) => l.datasetId === datasetId);
    return listing ? this._publicListing(listing) : null;
  }

  /** Verify a published version's stored content still matches its recorded hash. */
  async verifyVersion(datasetId, version) {
    const listings = await this._loadJson(this.listingsKey);
    const listing = listings.find((l) => l.datasetId === datasetId);
    if (!listing) return { found: false, intact: false };
    const v = listing.versions.find((ver) => ver.version === version);
    if (!v) return { found: false, intact: false };
    return { found: true, intact: sha256(v.content) === v.hash };
  }

  /** Grant a consumer temporary, scoped access to a dataset version under a license. */
  async grantAccess(datasetId, { grantee, version, license, expiresAt, maxDownloads = 1 } = {}) {
    if (!grantee) throw new Error('grantee is required');
    const listing = await this.getListing(datasetId);
    if (!listing) throw new Error('dataset not found');
    const resolvedVersion = version ?? listing.versions[listing.versions.length - 1]?.version;
    if (!listing.versions.some((v) => v.version === resolvedVersion)) {
      throw new Error(`version ${resolvedVersion} does not exist for dataset ${datasetId}`);
    }

    const grants = await this._loadJson(this.grantsKey);
    const grant = {
      token: randomUUID(),
      datasetId,
      version: resolvedVersion,
      grantee,
      license: license ?? listing.license,
      maxDownloads,
      downloadCount: 0,
      createdAt: new Date().toISOString(),
      expiresAt: expiresAt ?? null,
      revoked: false,
    };
    grants.push(grant);
    await this._saveJson(this.grantsKey, grants);
    return grant;
  }

  async revokeAccess(token) {
    const grants = await this._loadJson(this.grantsKey);
    const grant = grants.find((g) => g.token === token);
    if (!grant) return false;
    grant.revoked = true;
    await this._saveJson(this.grantsKey, grants);
    return true;
  }

  /** Fetch dataset content through a scoped grant, recording the download for analytics. */
  async download(token) {
    const grants = await this._loadJson(this.grantsKey);
    const grant = grants.find((g) => g.token === token);
    if (!grant) throw new Error('access grant not found');
    if (grant.revoked) throw new Error('access grant has been revoked');
    if (isExpired(grant)) throw new Error('access grant has expired');
    if (grant.downloadCount >= grant.maxDownloads) throw new Error('download limit reached for this grant');

    const listings = await this._loadJson(this.listingsKey);
    const listing = listings.find((l) => l.datasetId === grant.datasetId);
    const v = listing.versions.find((ver) => ver.version === grant.version);

    grant.downloadCount += 1;
    await this._saveJson(this.grantsKey, grants);

    const history = await this._loadJson(this.historyKey);
    history.push({
      datasetId: grant.datasetId,
      version: grant.version,
      grantee: grant.grantee,
      license: grant.license,
      at: new Date().toISOString(),
    });
    await this._saveJson(this.historyKey, history);

    return { datasetId: grant.datasetId, version: grant.version, license: grant.license, content: v.content };
  }

  async downloadHistory({ datasetId } = {}) {
    let history = await this._loadJson(this.historyKey);
    if (datasetId) history = history.filter((h) => h.datasetId === datasetId);
    return history;
  }

  /** Aggregate download analytics for a dataset: totals by version and by grantee. */
  async analytics(datasetId) {
    const history = await this.downloadHistory({ datasetId });
    const byVersion = {};
    const byGrantee = {};
    for (const entry of history) {
      byVersion[entry.version] = (byVersion[entry.version] ?? 0) + 1;
      byGrantee[entry.grantee] = (byGrantee[entry.grantee] ?? 0) + 1;
    }
    return { datasetId, totalDownloads: history.length, byVersion, byGrantee };
  }
}
