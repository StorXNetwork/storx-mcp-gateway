#!/usr/bin/env node
// Deletes all objects under each of the 8 AI storage pilots' key prefixes
// in the StorX bucket used for local testing. Defaults to a dry run that
// only lists what would be deleted.
//
// Usage:
//   node cleanup-test-data.mjs            # dry run: list objects per pilot prefix
//   node cleanup-test-data.mjs --delete    # actually delete them
//   node cleanup-test-data.mjs --delete --only=receiptvault,ai-memory
//
// Reads the same STORX_ACCESS_KEY / STORX_SECRET_KEY / STORX_BUCKET env vars
// (and repo-root .env) as the pilots and index.js.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '.env') });

const accessKeyId = process.env.STORX_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID;
const secretAccessKey = process.env.STORX_SECRET_KEY || process.env.AWS_SECRET_ACCESS_KEY;
const endpoint = process.env.STORX_ENDPOINT || process.env.AWS_ENDPOINT_URL || 'https://gateway.storx.io';
const region = process.env.STORX_REGION || process.env.AWS_REGION || 'us-east-1';
const bucket = process.env.STORX_BUCKET || 'ai-storage-pilots';

if (!accessKeyId || !secretAccessKey) {
  console.error('Missing StorX credentials: set STORX_ACCESS_KEY and STORX_SECRET_KEY (e.g. in the repo root .env).');
  process.exit(1);
}

const client = new S3Client({ endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true });

// Same prefixes/env overrides as storx-unified-mcp/src/pilots.mjs
const PREFIXES = {
  receiptvault: process.env.RECEIPTVAULT_PREFIX || 'receiptvault',
  'ai-memory': process.env.AI_MEMORY_PREFIX || 'ai-memory',
  'ai-backup': process.env.AI_BACKUP_PREFIX || 'ai-backup',
  merchanthub: process.env.MERCHANTHUB_PREFIX || 'merchanthub',
  'ai-proof': process.env.AI_PROOF_PREFIX || 'ai-proof',
  filedrop: process.env.FILEDROP_PREFIX || 'filedrop',
  knowledgevault: process.env.KNOWLEDGEVAULT_PREFIX || 'knowledgevault',
  datamarket: process.env.DATAMARKET_PREFIX || 'datamarket',
};

const args = process.argv.slice(2);
const doDelete = args.includes('--delete');
const onlyArg = args.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()) : null;

async function listAllKeys(prefix) {
  const keys = [];
  let ContinuationToken;
  do {
    const res = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: `${prefix}/`,
      ContinuationToken,
    }));
    for (const obj of res.Contents || []) keys.push(obj.Key);
    ContinuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return keys;
}

async function deleteKeys(keys) {
  // StorX's gateway rejects the batch DeleteObjects request (missing
  // Content-MD5), so delete one key at a time, same as every other
  // delete in this repo (index.js, each pilot's storx.mjs).
  for (const Key of keys) {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
  }
}

async function main() {
  console.log(`Bucket: ${bucket}`);
  console.log(doDelete ? 'Mode: DELETE (live)' : 'Mode: dry run (pass --delete to actually remove objects)');
  console.log('');

  let totalFound = 0;
  let totalDeleted = 0;

  for (const [name, prefix] of Object.entries(PREFIXES)) {
    if (only && !only.includes(name)) continue;

    const keys = await listAllKeys(prefix);
    totalFound += keys.length;
    console.log(`${name} (${prefix}/): ${keys.length} object(s)`);
    for (const key of keys) console.log(`  - ${key}`);

    if (doDelete && keys.length > 0) {
      await deleteKeys(keys);
      totalDeleted += keys.length;
      console.log(`  -> deleted ${keys.length} object(s)`);
    }
  }

  console.log('');
  console.log(`Total found: ${totalFound}`);
  if (doDelete) console.log(`Total deleted: ${totalDeleted}`);
  else console.log('Nothing deleted (dry run). Re-run with --delete to remove these objects.');
}

main().catch((err) => {
  console.error('Cleanup failed:', err);
  process.exit(1);
});
