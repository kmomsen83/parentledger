import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

const PUBLIC_EXACT = new Set(["/login", "/forgot-password", "/reset-password", "/invite"]);
const PUBLIC_PREFIXES = [
  "/api/auth",
  "/api/invites/accept",
  "/forgot-password",
  "/reset-password",
  "/invite",
];

function isPublicPath(pathname: string) {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname === "/robots.txt"
  ) {
    return NextResponse.next();
  }

  // Allow Remotion render worker to fetch media with shared secret token.
  if (pathname.startsWith("/api/media/file")) {
    const renderToken = req.nextUrl.searchParams.get("token");
    if (renderToken && renderToken === process.env.AUTH_SECRET) {
      return NextResponse.next();
    }
  }

  const isProd = process.env.NODE_ENV === "production";
  const token = await getToken({
    req,
    secret: process.env.AUTH_SECRET?.trim(),
    // Firebase Hosting only forwards `__session` to Cloud Run.
    cookieName: "__session",
    secureCookie: isProd,
  });

  // Prefer full session token when present; fall back to sub for path-hosted auth.
  const authenticated = Boolean(token?.sub);

  const noStore = {
    "Cache-Control": "private, no-store, max-age=0",
  };

  if (pathname === "/login" || pathname === "/") {
    if (authenticated) {
      const url = req.nextUrl.clone();
      url.pathname = "/dashboard";
      return NextResponse.redirect(url, { headers: noStore });
    }
    if (pathname === "/") {
      const url = req.nextUrl.clone();
      url.pathname = "/login";
      return NextResponse.redirect(url, { headers: noStore });
    }
    return NextResponse.next();
  }

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  if (!authenticated) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: noStore },
      );
    }
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url, { headers: noStore });
  }

  const res = NextResponse.next();
  Object.entries(noStore).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.png$).*)"],
};
