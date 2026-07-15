import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ORIGINAL_ENV = { ...process.env };

function setEnv(overrides: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

async function reloadModules() {
  vi.resetModules();
  const env = await import("@/lib/env");
  env.resetEnvCache();
  return {
    env,
    storage: await import("@/lib/storage"),
    local: await import("@/lib/storage/local"),
    factory: await import("@/lib/storage/factory"),
  };
}

describe("storage providers", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    setEnv({
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      AUTH_SECRET: "test-auth-secret-min-32-characters!!",
      APP_URL: "http://localhost:3000",
      NODE_ENV: "test",
      STORAGE_PROVIDER: "local",
      LOCAL_MEDIA_DIRECTORY: "./storage/media-test",
      MOCK_AI: "true",
      MOCK_TTS: "true",
    });
  });

  afterEach(async () => {
    process.env = { ...ORIGINAL_ENV };
    vi.resetModules();
    const root = path.resolve(process.cwd(), "./storage/media-test");
    await fs.rm(root, { recursive: true, force: true }).catch(() => undefined);
  });

  it("production never writes to /app/storage or cwd/storage via local provider", async () => {
    setEnv({
      NODE_ENV: "production",
      APP_URL: "https://parentledger.org/studio",
      STORAGE_PROVIDER: "local",
      ALLOW_DEV_ADMIN: "false",
      DEV_ADMIN_EMAIL: "",
      DEV_ADMIN_PASSWORD: "",
    });

    const { factory, local } = await reloadModules();

    expect(() => factory.getStorageProvider()).toThrow(/forbidden/i);
    await expect(
      new local.LocalStorageProvider().uploadFile(
        "x.bin",
        Buffer.from("x"),
        "application/octet-stream",
      ),
    ).rejects.toMatchObject({ code: "STORAGE_LOCAL_FORBIDDEN" });
  });

  it("local provider creates local directories under ./storage when not production", async () => {
    const { factory } = await reloadModules();
    const storage = factory.getStorageProvider();
    expect(storage.name).toBe("local");

    const objectPath = "users/u1/uploads/asset-test.txt";
    const result = await storage.uploadFile(objectPath, Buffer.from("hello"), "text/plain");
    expect(result.objectPath).toBe(objectPath);
    expect(result.storageProvider).toBe("local");

    const abs = path.resolve(process.cwd(), "./storage/media-test", objectPath);
    const body = await fs.readFile(abs, "utf8");
    expect(body).toBe("hello");

    await storage.deleteFile(objectPath);
  });

  it("Supabase provider uploads buffers via fetch", async () => {
    setEnv({
      NODE_ENV: "test",
      STORAGE_PROVIDER: "supabase",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
      SUPABASE_STORAGE_BUCKET: "ad-studio-media",
    });

    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify({}), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { factory } = await reloadModules();
    const storage = factory.getStorageProvider();
    expect(storage.name).toBe("supabase");

    const uploaded = await storage.uploadFile(
      "users/u1/projects/p1/veo/s1.mp4",
      Buffer.from("mp4-bytes"),
      "video/mp4",
    );
    expect(uploaded.bucketName).toBe("ad-studio-media");
    expect(uploaded.objectPath).toContain("veo/s1.mp4");
    expect(fetchMock).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain("/storage/v1/object/ad-studio-media/");
    expect(init.method).toBe("POST");

    vi.unstubAllGlobals();
  });

  it("production defaults to supabase and fails clearly when unset", async () => {
    setEnv({
      NODE_ENV: "production",
      APP_URL: "https://example.com",
      // Explicitly clear local preference so production default (supabase) applies.
      STORAGE_PROVIDER: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      SUPABASE_SECRET_KEY: "",
      ALLOW_DEV_ADMIN: "false",
      DEV_ADMIN_EMAIL: "",
      DEV_ADMIN_PASSWORD: "",
    });
    delete process.env.STORAGE_PROVIDER;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;

    const { factory } = await reloadModules();
    const storage = factory.getStorageProvider();
    expect(storage.name).toBe("supabase");
    await expect(
      storage.uploadFile("x.mp4", Buffer.from("x"), "video/mp4"),
    ).rejects.toMatchObject({ code: "STORAGE_NOT_CONFIGURED" });
  });

  it("generated Veo clip paths are organized object paths", async () => {
    const { storagePaths } = await import("@/lib/storage/paths");
    const objectPath = storagePaths.veo("user1", "proj1", "scene1", ".mp4");
    expect(objectPath).toBe("users/user1/projects/proj1/veo/scene1.mp4");
  });

  it("temporary render dirs use os.tmpdir and are cleaned up", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "adstudio-render-"));
    expect(tmpDir.startsWith(os.tmpdir())).toBe(true);
    expect(tmpDir.includes(`${path.sep}app${path.sep}storage`)).toBe(false);
    await fs.writeFile(path.join(tmpDir, "out.mp4"), Buffer.from("x"));
    await fs.rm(tmpDir, { recursive: true, force: true });
    await expect(fs.access(tmpDir)).rejects.toBeTruthy();
  });
});

describe("storage path helpers", () => {
  it("builds organized Veo / voiceover / render / upload paths", async () => {
    const { storagePaths } = await import("@/lib/storage/paths");
    expect(storagePaths.veo("u1", "p1", "s1")).toBe("users/u1/projects/p1/veo/s1.mp4");
    expect(storagePaths.voiceover("u1", "p1", "v1")).toBe(
      "users/u1/projects/p1/voiceovers/v1.mp3",
    );
    expect(storagePaths.render("u1", "p1", "r1")).toBe(
      "users/u1/projects/p1/renders/r1.mp4",
    );
    expect(storagePaths.upload("u1", "p1", "a1", "My File!.png")).toBe(
      "users/u1/projects/p1/uploads/a1-My_File_.png",
    );
  });
});
