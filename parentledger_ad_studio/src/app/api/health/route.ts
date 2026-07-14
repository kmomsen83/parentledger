import { jsonError, jsonOk } from "@/lib/api";
import { prisma } from "@/lib/db";
import { shouldMockAI, shouldMockTTS, getEnv } from "@/lib/env";
import { checkFfmpegAvailable, checkFfprobeAvailable } from "@/lib/media/ffmpeg";
import { requireSessionUser } from "@/lib/session";
import fs from "node:fs/promises";
import path from "node:path";

export async function GET() {
  try {
    await requireSessionUser();
    const env = getEnv();

    let database = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      database = true;
    } catch {
      database = false;
    }

    let storage = false;
    try {
      await fs.mkdir(path.resolve(process.cwd(), env.LOCAL_MEDIA_DIRECTORY), { recursive: true });
      storage = true;
    } catch {
      storage = false;
    }

    const ffmpeg = await checkFfmpegAvailable();
    const ffprobe = await checkFfprobeAvailable();
    const mockAI = shouldMockAI();
    const mockTTS = shouldMockTTS();

    return jsonOk({
      providers: {
        openai: {
          ok: mockAI || Boolean(env.OPENAI_API_KEY),
          mode: mockAI ? "mock" : "live",
        },
        elevenlabs: {
          ok: mockTTS || Boolean(env.ELEVENLABS_API_KEY),
          mode: mockTTS ? "mock" : "live",
        },
        storage: { ok: storage, mode: env.STORAGE_PROVIDER },
        remotion: { ok: true, mode: "installed" },
        ffmpeg: { ok: ffmpeg, mode: ffmpeg ? "available" : "missing" },
        ffprobe: { ok: ffprobe, mode: ffprobe ? "available" : "missing" },
        database: { ok: database, mode: database ? "connected" : "disconnected" },
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
