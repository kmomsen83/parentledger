import { getEnv, getSupabaseSecretKey, getSupabaseUrl } from "@/lib/env";
import { StorageError, STORAGE_ERROR_CODES } from "@/lib/storage/errors";
import type { FileMetadata, StorageProvider, UploadResult } from "@/lib/storage/types";

function requireSupabaseConfig() {
  const env = getEnv();
  const url = getSupabaseUrl();
  const secret = getSupabaseSecretKey();
  const bucket = env.SUPABASE_STORAGE_BUCKET || "ad-studio-media";
  if (!url || !secret) {
    throw new StorageError(
      "Supabase storage is not configured. Set NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY).",
      STORAGE_ERROR_CODES.STORAGE_NOT_CONFIGURED,
      503,
    );
  }
  return { url: url.replace(/\/$/, ""), secret, bucket };
}

export class SupabaseStorageProvider implements StorageProvider {
  readonly name = "supabase" as const;

  get bucketName(): string {
    return getEnv().SUPABASE_STORAGE_BUCKET || "ad-studio-media";
  }

  private headers(secret: string, extra?: Record<string, string>) {
    return {
      Authorization: `Bearer ${secret}`,
      apikey: secret,
      ...extra,
    };
  }

  async uploadFile(
    objectPath: string,
    data: Buffer,
    contentType: string,
  ): Promise<UploadResult> {
    const { url, secret, bucket } = requireSupabaseConfig();
    const endpoint = `${url}/storage/v1/object/${bucket}/${objectPath}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(secret, {
        "Content-Type": contentType,
        "x-upsert": "true",
      }),
      body: new Uint8Array(data),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (res.status === 404 || /bucket/i.test(body)) {
        throw new StorageError(
          `Storage bucket not found: ${bucket}`,
          STORAGE_ERROR_CODES.STORAGE_BUCKET_NOT_FOUND,
          404,
        );
      }
      throw new StorageError(
        `Storage upload failed (${res.status})`,
        STORAGE_ERROR_CODES.STORAGE_UPLOAD_FAILED,
        502,
      );
    }

    return {
      storageProvider: "supabase",
      bucketName: bucket,
      objectPath,
      mimeType: contentType,
      sizeBytes: data.byteLength,
      storageKey: objectPath,
    };
  }

  async downloadFile(objectPath: string): Promise<Buffer> {
    const { url, secret, bucket } = requireSupabaseConfig();
    const endpoint = `${url}/storage/v1/object/${bucket}/${objectPath}`;
    const res = await fetch(endpoint, {
      headers: this.headers(secret),
    });
    if (!res.ok) {
      throw new StorageError(
        `Storage download failed (${res.status})`,
        STORAGE_ERROR_CODES.STORAGE_DOWNLOAD_FAILED,
        res.status === 404 ? 404 : 502,
      );
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteFile(objectPath: string): Promise<void> {
    const { url, secret, bucket } = requireSupabaseConfig();
    const endpoint = `${url}/storage/v1/object/${bucket}/${objectPath}`;
    const res = await fetch(endpoint, {
      method: "DELETE",
      headers: this.headers(secret),
    });
    if (!res.ok && res.status !== 404) {
      // Fallback to remove API
      await fetch(`${url}/storage/v1/object/remove/${bucket}`, {
        method: "POST",
        headers: this.headers(secret, { "Content-Type": "application/json" }),
        body: JSON.stringify({ prefixes: [objectPath] }),
      }).catch(() => undefined);
    }
  }

  async createSignedDownloadUrl(
    objectPath: string,
    expiresInSeconds = 3600,
  ): Promise<string> {
    const { url, secret, bucket } = requireSupabaseConfig();
    const endpoint = `${url}/storage/v1/object/sign/${bucket}/${objectPath}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(secret, { "Content-Type": "application/json" }),
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });
    if (!res.ok) {
      throw new StorageError(
        `Failed to create signed URL (${res.status})`,
        STORAGE_ERROR_CODES.STORAGE_SIGNED_URL_FAILED,
        502,
      );
    }
    const data = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const signed = data.signedURL ?? data.signedUrl;
    if (!signed) {
      throw new StorageError(
        "Signed URL response missing signedURL",
        STORAGE_ERROR_CODES.STORAGE_SIGNED_URL_FAILED,
        502,
      );
    }
    return signed.startsWith("http") ? signed : `${url}/storage/v1${signed}`;
  }

  async fileExists(objectPath: string): Promise<boolean> {
    const meta = await this.getFileMetadata(objectPath);
    return meta.exists;
  }

  async getFileMetadata(objectPath: string): Promise<FileMetadata> {
    const { url, secret, bucket } = requireSupabaseConfig();
    const endpoint = `${url}/storage/v1/object/info/${bucket}/${objectPath}`;
    const res = await fetch(endpoint, {
      method: "GET",
      headers: this.headers(secret),
    });
    if (!res.ok) {
      return { objectPath, bucketName: bucket, exists: false };
    }
    const data = (await res.json()) as {
      contentType?: string;
      size?: number;
      lastModified?: string;
      metadata?: { mimetype?: string; size?: number };
    };
    return {
      objectPath,
      bucketName: bucket,
      mimeType: data.contentType ?? data.metadata?.mimetype,
      sizeBytes: data.size ?? data.metadata?.size,
      lastModified: data.lastModified ? new Date(data.lastModified) : undefined,
      exists: true,
    };
  }

  async putObject(key: string, data: Buffer, contentType: string) {
    const result = await this.uploadFile(key, data, contentType);
    return { storageKey: result.objectPath };
  }

  getObject(key: string) {
    return this.downloadFile(key);
  }

  deleteObject(key: string) {
    return this.deleteFile(key);
  }

  getSignedUrl(key: string, expiresInSeconds?: number) {
    return this.createSignedDownloadUrl(key, expiresInSeconds);
  }
}
