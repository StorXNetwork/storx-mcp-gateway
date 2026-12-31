import { randomUUID } from 'node:crypto';
import { createStorxClient, getJson, putJson, getBytes, putBytes } from './storx.mjs';

const DEFAULT_MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MiB

function isExpired(link) {
  return Boolean(link.expiresAt) && new Date(link.expiresAt) < new Date();
}

/**
 * FileDrop - secure, scoped file exchange between AI agents and users
 * (issue #8): temporary upload/download links with expiry, revocation, a
 * size limit, and a download-count cap as a basic abuse control.
 *
 * Flow: a sender creates an upload link; whoever holds the token submits a
 * file to it once; on success a separate, scoped download link is minted
 * automatically for the recipient. Both link kinds can be revoked, expire,
 * and are size/limit-checked independently of each other.
 *
 * Backed by a real StorX bucket via the S3-compatible API (same client
 * pattern as index.js). Links live as one JSON object at
 * `${prefix}/links.json`; each uploaded file's bytes and metadata live as
 * their own objects under `${prefix}/files/<fileId>`.
 */
export class FileDrop {
  constructor(bucket, { prefix = 'filedrop', client } = {}) {
    if (!bucket) throw new Error('bucket is required');
    this.bucket = bucket;
    this.prefix = prefix;
    this.linksKey = `${prefix}/links.json`;
    this._client = client;
  }

  get client() {
    if (!this._client) this._client = createStorxClient();
    return this._client;
  }

  _fileKey(fileId) {
    return `${this.prefix}/files/${fileId}`;
  }

  _fileMetaKey(fileId) {
    return `${this.prefix}/files/${fileId}.meta.json`;
  }

  async _loadLinks() {
    return (await getJson(this.client, this.bucket, this.linksKey)) ?? [];
  }

  async _saveLinks(links) {
    await putJson(this.client, this.bucket, this.linksKey, links);
  }

  /** Create a scoped, single-use link that a sender (agent or user) can upload one file to. */
  async createUploadLink({
    expiresAt,
    maxSizeBytes = DEFAULT_MAX_SIZE_BYTES,
    maxDownloads = 1,
    createdBy,
  } = {}) {
    const links = await this._loadLinks();
    const link = {
      token: randomUUID(),
      kind: 'upload',
      status: 'pending',
      maxSizeBytes,
      maxDownloads,
      createdBy: createdBy ?? null,
      createdAt: new Date().toISOString(),
      expiresAt: expiresAt ?? null,
      fileId: null,
    };
    links.push(link);
    await this._saveLinks(links);
    return link;
  }

  /** Submit a file to a pending upload link; on success, mints a scoped download link. */
  async submitUpload(token, { filename, content, contentType } = {}) {
    const links = await this._loadLinks();
    const link = links.find((l) => l.token === token);
    if (!link) throw new Error('upload link not found');
    if (link.kind !== 'upload') throw new Error('not an upload link');
    if (link.status === 'revoked') throw new Error('upload link has been revoked');
    if (link.status !== 'pending') throw new Error('upload link has already been used');
    if (isExpired(link)) throw new Error('upload link has expired');
    if (!filename) throw new Error('filename is required');
    if (content === undefined) throw new Error('content is required');

    const bytes = Buffer.from(content, 'utf8');
    if (bytes.length > link.maxSizeBytes) {
      throw new Error(`file exceeds the link's size limit (${link.maxSizeBytes} bytes)`);
    }

    const fileId = randomUUID();
    await putBytes(this.client, this.bucket, this._fileKey(fileId), bytes);
    await putJson(this.client, this.bucket, this._fileMetaKey(fileId), {
      filename,
      contentType: contentType ?? 'application/octet-stream',
      size: bytes.length,
    });

    link.status = 'fulfilled';
    link.fileId = fileId;
    link.fulfilledAt = new Date().toISOString();

    const downloadLink = {
      token: randomUUID(),
      kind: 'download',
      status: 'active',
      fileId,
      maxDownloads: link.maxDownloads,
      downloadCount: 0,
      createdBy: link.createdBy,
      createdAt: new Date().toISOString(),
      expiresAt: link.expiresAt,
    };
    links.push(downloadLink);
    await this._saveLinks(links);
    return { uploadLink: link, downloadLink };
  }

  /** Fetch a file through a scoped download link, enforcing expiry, revocation, and the download cap. */
  async download(token) {
    const links = await this._loadLinks();
    const link = links.find((l) => l.token === token);
    if (!link) throw new Error('download link not found');
    if (link.kind !== 'download') throw new Error('not a download link');
    if (link.status === 'revoked') throw new Error('download link has been revoked');
    if (isExpired(link)) throw new Error('download link has expired');
    if (link.downloadCount >= link.maxDownloads) throw new Error('download limit reached for this link');

    const meta = await getJson(this.client, this.bucket, this._fileMetaKey(link.fileId));
    const bytes = await getBytes(this.client, this.bucket, this._fileKey(link.fileId));

    link.downloadCount += 1;
    if (link.downloadCount >= link.maxDownloads) link.status = 'exhausted';
    await this._saveLinks(links);

    return { filename: meta.filename, contentType: meta.contentType, content: bytes.toString('utf8') };
  }

  async revoke(token) {
    const links = await this._loadLinks();
    const link = links.find((l) => l.token === token);
    if (!link) return false;
    link.status = 'revoked';
    await this._saveLinks(links);
    return true;
  }

  async list({ createdBy } = {}) {
    let links = await this._loadLinks();
    if (createdBy) links = links.filter((l) => l.createdBy === createdBy);
    return links;
  }
}
