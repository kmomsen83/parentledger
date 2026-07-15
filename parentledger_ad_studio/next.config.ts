import type { NextConfig } from "next";

/** Production path mount, e.g. `/studio` for https://parentledger.org/studio */
const basePath = (process.env.BASE_PATH || "").replace(/\/$/, "");

/**
 * Auth.js client reads `process.env.NEXTAUTH_URL` at module init and sets
 * `__NEXTAUTH.basePath` from its pathname. Must be origin + basePath + `/api/auth`
 * (do NOT prepend APP_URL which already includes `/studio`).
 */
function resolveNextAuthUrl() {
  if (process.env.NEXTAUTH_URL) {
    return process.env.NEXTAUTH_URL.replace(/\/$/, "");
  }
  const raw =
    process.env.APP_URL ||
    process.env.AUTH_URL ||
    (basePath ? "https://parentledger.org" : "http://localhost:3000");
  let origin: string;
  try {
    origin = new URL(raw).origin;
  } catch {
    origin = basePath ? "https://parentledger.org" : "http://localhost:3000";
  }
  return `${origin}${basePath}/api/auth`;
}

const nextAuthUrl = resolveNextAuthUrl();

const nextConfig: NextConfig = {
  ...(basePath ? { basePath } : {}),
  output: "standalone",
  env: {
    NEXTAUTH_URL: nextAuthUrl,
    NEXT_PUBLIC_BASE_PATH: basePath || process.env.NEXT_PUBLIC_BASE_PATH || "",
  },
  // Prevent browsers from keeping a stale /studio/login HTML that points at
  // old JS chunks (those still call /api/auth and JSON.parse HTML → AuthError).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-cache, no-store, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
