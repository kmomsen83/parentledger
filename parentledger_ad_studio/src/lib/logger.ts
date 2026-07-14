type LogMeta = Record<string, unknown>;

function sanitize(meta?: LogMeta): LogMeta | undefined {
  if (!meta) return undefined;
  const clone: LogMeta = { ...meta };
  for (const key of Object.keys(clone)) {
    const lower = key.toLowerCase();
    if (
      lower.includes("key") ||
      lower.includes("secret") ||
      lower.includes("password") ||
      lower.includes("token") ||
      lower.includes("authorization")
    ) {
      clone[key] = "[redacted]";
    }
  }
  return clone;
}

export const logger = {
  info(message: string, meta?: LogMeta) {
    console.log(JSON.stringify({ level: "info", message, ...sanitize(meta), ts: new Date().toISOString() }));
  },
  warn(message: string, meta?: LogMeta) {
    console.warn(JSON.stringify({ level: "warn", message, ...sanitize(meta), ts: new Date().toISOString() }));
  },
  error(message: string, meta?: LogMeta) {
    console.error(JSON.stringify({ level: "error", message, ...sanitize(meta), ts: new Date().toISOString() }));
  },
};
