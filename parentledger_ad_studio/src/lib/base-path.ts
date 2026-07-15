/** Public URL prefix for path-based hosting (e.g. `/studio`). Empty locally. */
export function getBasePath(): string {
  const raw =
    process.env.NEXT_PUBLIC_BASE_PATH ||
    process.env.BASE_PATH ||
    "";
  const fromEnv = raw.replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  // Browser fallback when public env was not inlined into a particular chunk.
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/studio")) {
    return "/studio";
  }
  return "";
}

/** Prefix an app path with basePath. Pass paths starting with `/`. */
export function withBasePath(path: string): string {
  if (!path.startsWith("/")) return path;
  const base = getBasePath();
  if (!base) return path;
  if (path === base || path.startsWith(`${base}/`)) return path;
  return `${base}${path}`;
}

/** Auth.js client/server route base (includes `/api/auth`). */
export function authBasePath(): string {
  return withBasePath("/api/auth");
}

/** Client/server fetch that respects Next.js `basePath`. */
export function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(withBasePath(input), init);
}
