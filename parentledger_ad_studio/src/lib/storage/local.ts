import fs from "node:fs/promises";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { StorageError, STORAGE_ERROR_CODES } from "@/lib/storage/errors";
import type { FileMetadata, StorageProvider, UploadResult } from "@/lib/storage/types";

function assertLocalAllowed() {
  const env = getEnv();
  if (env.NODE_ENV === "production") {
    throw new StorageError(
      "LocalStorageProvider cannot run when NODE_ENV=production. Set STORAGE_PROVIDER=supabase.",
      STORAGE_ERROR_CODES.STORAGE_LOCAL_FORBIDDEN,
      500,
    );
  }
}

export function resolveMediaRoot(): string {
  assertLocalAllowed();
  const env = getEnv();
  return path.resolve(process.cwd(), env.LOCAL_MEDIA_DIRECTORY);
}

export function resolveLocalMediaPath(key: string): string {
  const cleaned = key.replace(/^\/+/, "").replace(/\.\./g, "");
  return path.join(resolveMediaRoot(), cleaned);
}

export class LocalStorageProvider implements StorageProvider {
  readonly name = "local" as const;
  readonly bucketName = "local";

  private root(): string {
    return resolveMediaRoot();
  }

  private abs(objectPath: string) {
    const cleaned = objectPath.replace(/^\/+/, "").replace(/\.\./g, "");
    return path.join(this.root(), cleaned);
  }

  private async ensureRoot() {
    await fs.mkdir(this.root(), { recursive: true });
  }

  async uploadFile(
    objectPath: string,
    data: Buffer,
    contentType: string,
  ): Promise<UploadResult> {
    assertLocalAllowed();
    await this.ensureRoot();
    const absolutePath = this.abs(objectPath);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, data);
    return {
      storageProvider: "local",
      bucketName: this.bucketName,
      objectPath,
      mimeType: contentType,
      sizeBytes: data.byteLength,
      storageKey: objectPath,
    };
  }

  async downloadFile(objectPath: string): Promise<Buffer> {
    assertLocalAllowed();
    try {
      return await fs.readFile(this.abs(objectPath));
    } catch {
      throw new StorageError(
        `Failed to download local object: ${objectPath}`,
        STORAGE_ERROR_CODES.STORAGE_DOWNLOAD_FAILED,
        404,
      );
    }
  }

  async deleteFile(objectPath: string): Promise<void> {
    assertLocalAllowed();
    await fs.unlink(this.abs(objectPath)).catch(() => undefined);
  }

  async createSignedDownloadUrl(objectPath: string, _expiresInSeconds = 3600): Promise<string> {
    assertLocalAllowed();
    void _expiresInSeconds;
    const env = getEnv();
    return `${env.APP_URL}/api/media/file?key=${encodeURIComponent(objectPath)}`;
  }

  async fileExists(objectPath: string): Promise<boolean> {
    assertLocalAllowed();
    try {
      await fs.access(this.abs(objectPath));
      return true;
    } catch {
      return false;
    }
  }

  async getFileMetadata(objectPath: string): Promise<FileMetadata> {
    assertLocalAllowed();
    try {
      const stat = await fs.stat(this.abs(objectPath));
      return {
        objectPath,
        bucketName: this.bucketName,
        sizeBytes: stat.size,
        lastModified: stat.mtime,
        exists: true,
      };
    } catch {
      return {
        objectPath,
        bucketName: this.bucketName,
        exists: false,
      };
    }
  }

  async putObject(key: string, data: Buffer, contentType: string) {
    const result = await this.uploadFile(key, data, contentType);
    return { storageKey: result.objectPath, absolutePath: this.abs(key) };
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
