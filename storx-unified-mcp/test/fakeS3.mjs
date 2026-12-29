import { GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';

/** In-memory stand-in for the StorX S3 client, so tests don't need real network/credentials. */
export class FakeS3Client {
  constructor() {
    this.objects = new Map(); // `${bucket}/${key}` -> Buffer
  }

  async send(command) {
    if (command instanceof PutObjectCommand) {
      const { Bucket, Key, Body } = command.input;
      const buf = Buffer.isBuffer(Body) ? Body : Buffer.from(Body);
      this.objects.set(`${Bucket}/${Key}`, buf);
      return {};
    }
    if (command instanceof GetObjectCommand) {
      const { Bucket, Key } = command.input;
      const buf = this.objects.get(`${Bucket}/${Key}`);
      if (!buf) {
        const err = new Error('NoSuchKey');
        err.name = 'NoSuchKey';
        throw err;
      }
      return { Body: Readable.from(buf) };
    }
    if (command instanceof DeleteObjectCommand) {
      const { Bucket, Key } = command.input;
      this.objects.delete(`${Bucket}/${Key}`);
      return {};
    }
    throw new Error(`FakeS3Client: unsupported command ${command.constructor.name}`);
  }
}
