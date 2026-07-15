import { handlers } from "@/lib/auth";
import { NextRequest } from "next/server";
import { getBasePath } from "@/lib/base-path";

/**
 * Next.js strips `basePath` before App Router handlers run, but Auth.js
 * (with basePath `/studio/api/auth`) expects the full pathname. Re-inject it
 * while preserving method, headers (cookies!), and body.
 */
function injectBasePath(req: NextRequest): NextRequest {
  const basePath = getBasePath();
  if (!basePath) return req;

  const url = new URL(req.url);
  if (url.pathname.startsWith(basePath)) return req;

  url.pathname = `${basePath}${url.pathname}`;

  const headers = new Headers(req.headers);
  const method = req.method;

  if (method === "GET" || method === "HEAD") {
    return new NextRequest(url, { method, headers });
  }

  return new NextRequest(url, {
    method,
    headers,
    // Next.js RequestInit typing is stricter than the Fetch standard here.
    body: req.body,
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

export async function GET(req: NextRequest) {
  return handlers.GET(injectBasePath(req));
}

export async function POST(req: NextRequest) {
  return handlers.POST(injectBasePath(req));
}
