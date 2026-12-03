import "server-only";

import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";

// contracts module - the object store for contract PDFs and signatures (MinIO locally and on
// the servers, any S3-compatible store elsewhere). E7-03.

export type ObjectStore = {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
};

/** Shown when the store cannot be reached: the action fails and nothing changes. */
export const STORAGE_DOWN =
  "Document storage isn't available right now. Nothing was changed; try again in a minute.";

let client: { s3: S3Client; bucket: string; ready: Promise<void> | null } | null = null;

function s3() {
  if (!client) {
    const env = getEnv();
    client = {
      s3: new S3Client({
        endpoint: env.S3_ENDPOINT,
        region: "us-east-1",
        forcePathStyle: true,
        credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 3_000, requestTimeout: 20_000 },
      }),
      bucket: env.S3_BUCKET,
      ready: null,
    };
  }
  return client;
}

/** Creates the bucket the first time it is needed (a fresh MinIO has none). */
async function ensureBucket(c: NonNullable<typeof client>) {
  c.ready ??= (async () => {
    try {
      await c.s3.send(new HeadBucketCommand({ Bucket: c.bucket }));
    } catch {
      await c.s3.send(new CreateBucketCommand({ Bucket: c.bucket }));
    }
  })().catch((err: unknown) => {
    c.ready = null;
    throw err;
  });
  return c.ready;
}

function down(): AppError {
  return new AppError("INTERNAL", STORAGE_DOWN);
}

/** The S3 store from the environment. Every failure becomes one clear AppError. */
export const objectStore: ObjectStore = {
  async put(key, body, contentType) {
    try {
      const c = s3();
      await ensureBucket(c);
      await c.s3.send(
        new PutObjectCommand({ Bucket: c.bucket, Key: key, Body: body, ContentType: contentType }),
      );
    } catch {
      throw down();
    }
  },
  async get(key) {
    try {
      const c = s3();
      const res = await c.s3.send(new GetObjectCommand({ Bucket: c.bucket, Key: key }));
      if (!res.Body) throw new Error("empty");
      return await res.Body.transformToByteArray();
    } catch {
      throw down();
    }
  },
};

/** The store for record files (E15-06): the same bucket, plus delete. */
export type FileStore = ObjectStore & { remove(key: string): Promise<void> };

export const fileStore: FileStore = {
  ...objectStore,
  async remove(key) {
    try {
      const c = s3();
      await c.s3.send(new DeleteObjectCommand({ Bucket: c.bucket, Key: key }));
    } catch {
      throw down();
    }
  },
};
