import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { getEnv } from "@/lib/env";

export type StoredObject = {
  storageKey: string;
  absolutePath?: string;
};

export interface StorageProvider {
  putObject(key: string, data: Buffer, contentType: string): Promise<StoredObject>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  getSignedUrl(key: string, expiresInSeconds?: number): Promise<string>;
}

export function resolveMediaRoot(): string {
  const env = getEnv();
  return path.resolve(process.cwd(), env.LOCAL_MEDIA_DIRECTORY);
}

export function resolveLocalMediaPath(key: string): string {
  const cleaned = key.replace(/^\/+/, "").replace(/\.\./g, "");
  return path.join(resolveMediaRoot(), cleaned);
}

/** URL Remotion can fetch during headless render (no auth cookies). */
export async function getRenderAssetUrl(key: string): Promise<string> {
  const env = getEnv();
  // Remotion only downloads http(s) assets during render.
  const token = encodeURIComponent(env.AUTH_SECRET);
  const encodedKey = encodeURIComponent(key);
  return `${env.APP_URL}/api/media/file?key=${encodedKey}&token=${token}`;
}

export class LocalStorageProvider implements StorageProvider {
  private root = resolveMediaRoot();

  private async ensureRoot() {
    await fs.mkdir(this.root, { recursive: true });
  }

  private abs(key: string) {
    const cleaned = key.replace(/^\/+/, "").replace(/\.\./g, "");
    return path.join(this.root, cleaned);
  }

  async putObject(key: string, data: Buffer, contentType: string): Promise<StoredObject> {
    void contentType;
    await this.ensureRoot();
    const absolutePath = this.abs(key);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, data);
    return { storageKey: key, absolutePath };
  }

  async getObject(key: string): Promise<Buffer> {
    return fs.readFile(this.abs(key));
  }

  async deleteObject(key: string): Promise<void> {
    await fs.unlink(this.abs(key)).catch(() => undefined);
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    void expiresInSeconds;
    const env = getEnv();
    return `${env.APP_URL}/api/media/file?key=${encodeURIComponent(key)}`;
  }
}

export class SupabaseStorageProvider implements StorageProvider {
  private local = new LocalStorageProvider();

  async putObject(key: string, data: Buffer, contentType: string): Promise<StoredObject> {
    const env = getEnv();
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return this.local.putObject(key, data, contentType);
    }
    const url = `${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_STORAGE_BUCKET}/${key}`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": contentType,
        "x-upsert": "true",
      },
      body: new Uint8Array(data),
    });
    if (!res.ok) {
      // Fall back to local so uploads never hard-fail in MVP
      return this.local.putObject(key, data, contentType);
    }
    return { storageKey: key };
  }

  async getObject(key: string): Promise<Buffer> {
    const env = getEnv();
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return this.local.getObject(key);
    }
    const url = `${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_STORAGE_BUCKET}/${key}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
    });
    if (!res.ok) return this.local.getObject(key);
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteObject(key: string): Promise<void> {
    const env = getEnv();
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return this.local.deleteObject(key);
    }
    const url = `${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_STORAGE_BUCKET}/${key}`;
    await fetch(url, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
    }).catch(() => undefined);
    await this.local.deleteObject(key);
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    const env = getEnv();
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return this.local.getSignedUrl(key, expiresInSeconds);
    }
    const url = `${env.SUPABASE_URL}/storage/v1/object/sign/${env.SUPABASE_STORAGE_BUCKET}/${key}`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });
    if (!res.ok) return this.local.getSignedUrl(key, expiresInSeconds);
    const data = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const signed = data.signedURL ?? data.signedUrl;
    if (!signed) return this.local.getSignedUrl(key, expiresInSeconds);
    return signed.startsWith("http") ? signed : `${env.SUPABASE_URL}/storage/v1${signed}`;
  }
}

export function getStorageProvider(): StorageProvider {
  const env = getEnv();
  if (env.STORAGE_PROVIDER === "supabase") return new SupabaseStorageProvider();
  return new LocalStorageProvider();
}

export async function createThumbnail(image: Buffer): Promise<Buffer> {
  return sharp(image).resize(480, 480, { fit: "inside" }).png().toBuffer();
}

export function buildStorageKey(userId: string, filename: string): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${userId}/${randomUUID()}-${safe}`;
}
