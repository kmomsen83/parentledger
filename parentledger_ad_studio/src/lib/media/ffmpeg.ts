import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { estimateSpokenDurationSeconds } from "@/lib/duration";

const execFileAsync = promisify(execFile);

function resolveBinary(configured: string, fallbackModule?: string): string {
  if (configured && configured !== "ffmpeg" && configured !== "ffprobe") {
    return configured;
  }
  try {
    if (fallbackModule === "ffmpeg") {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require("ffmpeg-static") as string;
    }
    if (fallbackModule === "ffprobe") {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require("ffprobe-static") as { path: string };
      return mod.path;
    }
  } catch {
    // ignore
  }
  return configured;
}

export function getFfmpegPath(): string {
  const env = getEnv();
  return resolveBinary(env.FFMPEG_PATH, "ffmpeg");
}

export function getFfprobePath(): string {
  const env = getEnv();
  return resolveBinary(env.FFPROBE_PATH, "ffprobe");
}

export async function probeAudioDurationMs(buffer: Buffer): Promise<number> {
  const tmp = path.join(os.tmpdir(), `adstudio-audio-${Date.now()}.mp3`);
  try {
    await fs.writeFile(tmp, buffer);
    const ffprobe = getFfprobePath();
    const { stdout } = await execFileAsync(ffprobe, [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      tmp,
    ]);
    const seconds = Number(stdout.trim());
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new Error("Invalid duration");
    }
    return Math.round(seconds * 1000);
  } catch {
    // Fallback estimate if ffprobe unavailable
    return Math.round(estimateSpokenDurationSeconds("x ".repeat(40)) * 1000);
  } finally {
    await fs.unlink(tmp).catch(() => undefined);
  }
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync(getFfmpegPath(), ["-version"]);
    return true;
  } catch {
    return false;
  }
}

export async function checkFfprobeAvailable(): Promise<boolean> {
  try {
    await execFileAsync(getFfprobePath(), ["-version"]);
    return true;
  } catch {
    return false;
  }
}
