import { jsonError, jsonOk } from "@/lib/api";
import { prisma } from "@/lib/db";
import { shouldMockAI, shouldMockTTS, shouldMockVeo, getEnv } from "@/lib/env";
import { checkFfmpegAvailable, checkFfprobeAvailable } from "@/lib/media/ffmpeg";
import { requireSessionUser } from "@/lib/session";
import { checkStorageHealth } from "@/lib/storage";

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

    const storageHealth = await checkStorageHealth();
    const ffmpeg = await checkFfmpegAvailable();
    const ffprobe = await checkFfprobeAvailable();
    const mockAI = shouldMockAI();
    const mockTTS = shouldMockTTS();
    const mockVeo = shouldMockVeo();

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
        veo: {
          ok: true,
          mode: mockVeo ? "mock" : "live",
          model: env.GOOGLE_VEO_MODEL,
          enabled: env.ENABLE_VEO,
        },
        storage: {
          ok: storageHealth.ok,
          mode: storageHealth.mode,
          bucketName: storageHealth.bucketName,
          code: storageHealth.code,
          message: storageHealth.message,
          probed: storageHealth.probed,
        },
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
