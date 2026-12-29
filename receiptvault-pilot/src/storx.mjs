import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '..', '.env') });

/** Build an S3-compatible client pointed at StorX, reusing the same env vars as index.js. */
export function createStorxClient() {
  const accessKeyId = process.env.STORX_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.STORX_SECRET_KEY || process.env.AWS_SECRET_ACCESS_KEY;
  const endpoint = process.env.STORX_ENDPOINT || process.env.AWS_ENDPOINT_URL || 'https://gateway.storx.io';
  const region = process.env.STORX_REGION || process.env.AWS_REGION || 'us-east-1';

  if (!accessKeyId || !secretAccessKey) {
    throw new Error(
      'Missing StorX credentials: set STORX_ACCESS_KEY and STORX_SECRET_KEY (e.g. in the repo root .env).'
    );
  }

  return new S3Client({ endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true });
}

function isNotFound(err) {
  return err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404;
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export async function getJson(client, bucket, key) {
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const text = (await streamToBuffer(res.Body)).toString('utf8');
    return text.trim() ? JSON.parse(text) : null;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

export async function putJson(client, bucket, key, data) {
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: JSON.stringify(data, null, 2),
      ContentType: 'application/json',
    })
  );
}

export async function getBytes(client, bucket, key) {
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return await streamToBuffer(res.Body);
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

export async function putBytes(client, bucket, key, bytes, contentType = 'application/octet-stream') {
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType }));
}

export async function deleteObject(client, bucket, key) {
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
