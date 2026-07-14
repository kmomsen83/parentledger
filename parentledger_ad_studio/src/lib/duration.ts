/** Words-per-minute targets for natural short-form narration */
export const WPM_BY_TONE: Record<string, number> = {
  AUTHENTIC: 145,
  CALM: 135,
  RELATABLE: 150,
  FRUSTRATED_CONTROLLED: 148,
  REASSURING: 138,
  SERIOUS: 132,
  EMOTIONAL: 130,
  CONFIDENT: 150,
  EDUCATIONAL: 140,
  URGENT: 160,
  LIGHT_HUMOR: 155,
};

export function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function maxWordsForDuration(durationSeconds: number, tone = "AUTHENTIC"): number {
  const wpm = WPM_BY_TONE[tone] ?? 145;
  // Leave ~1.5s for silence/CTA beat
  const speakSeconds = Math.max(4, durationSeconds - 1.5);
  return Math.floor((wpm / 60) * speakSeconds);
}

export function estimateSpokenDurationSeconds(text: string, tone = "AUTHENTIC"): number {
  const words = countWords(text);
  const wpm = WPM_BY_TONE[tone] ?? 145;
  return Number(((words / wpm) * 60).toFixed(2));
}

export function isScriptTooLong(
  text: string,
  durationSeconds: number,
  tone = "AUTHENTIC",
): { tooLong: boolean; words: number; maxWords: number; estimatedSeconds: number } {
  const words = countWords(text);
  const maxWords = maxWordsForDuration(durationSeconds, tone);
  const estimatedSeconds = estimateSpokenDurationSeconds(text, tone);
  return {
    tooLong: words > maxWords || estimatedSeconds > durationSeconds + 0.5,
    words,
    maxWords,
    estimatedSeconds,
  };
}

export function segmentCaptions(script: string, durationMs: number): Array<{
  text: string;
  startMs: number;
  endMs: number;
  emphasisWords: string[];
}> {
  const phrases = script
    .split(/(?<=[.!?…])\s+|,\s+(?=[A-Z])|\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (phrases.length === 0) return [];

  const totalWords = phrases.reduce((sum, p) => sum + countWords(p), 0) || 1;
  let cursor = 0;
  return phrases.map((text) => {
    const words = countWords(text);
    const share = words / totalWords;
    const startMs = Math.round(cursor);
    const endMs = Math.min(durationMs, Math.round(cursor + share * durationMs));
    cursor = endMs;
    const emphasisWords = pickEmphasisWords(text);
    return { text: clampCaptionLines(text), startMs, endMs, emphasisWords };
  });
}

export function clampCaptionLines(text: string, maxCharsPerLine = 28, maxLines = 2): string {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxCharsPerLine) {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    } else {
      current = next;
    }
  }
  if (lines.length < maxLines && current) lines.push(current);
  return lines.slice(0, maxLines).join("\n");
}

function pickEmphasisWords(text: string): string[] {
  const stop = new Set([
    "a", "an", "the", "and", "or", "but", "to", "of", "in", "on", "for", "with", "i", "we", "you", "they", "it", "is", "was", "this", "that", "my", "our",
  ]);
  return text
    .replace(/[^\w\s']/g, "")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !stop.has(w.toLowerCase()))
    .slice(0, 2);
}

export function framesFromSeconds(seconds: number, fps = 30): number {
  return Math.max(1, Math.round(seconds * fps));
}

export function allocateSceneTimings(
  sceneCount: number,
  totalFrames: number,
): Array<{ startFrame: number; durationFrames: number }> {
  if (sceneCount <= 0) return [];
  const base = Math.floor(totalFrames / sceneCount);
  let remainder = totalFrames - base * sceneCount;
  let start = 0;
  return Array.from({ length: sceneCount }, () => {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    const durationFrames = base + extra;
    const item = { startFrame: start, durationFrames };
    start += durationFrames;
    return item;
  });
}
