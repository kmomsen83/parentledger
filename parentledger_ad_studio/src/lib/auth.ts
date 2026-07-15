import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getEnv, getAuthUrl, isProduction } from "@/lib/env";
import { getBasePath } from "@/lib/base-path";
import { verifyPassword, generateSecureToken } from "@/lib/password";
import { verifyTwoFactorToken } from "@/lib/totp";
import { writeAuditLog } from "@/lib/audit";
import { rateLimit } from "@/lib/api";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totp: z.string().optional(),
});

function sessionMaxAgeSeconds() {
  return Math.floor(getEnv().AUTH_SESSION_MAX_AGE_HOURS * 60 * 60);
}

/** Auth.js API base, including Next.js basePath when hosted at /studio. */
function authJsBasePath() {
  const base = getBasePath();
  return base ? `${base}/api/auth` : "/api/auth";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET?.trim(),
  trustHost: true,
  basePath: authJsBasePath(),
  session: {
    strategy: "jwt",
    maxAge: sessionMaxAgeSeconds(),
    updateAge: 60 * 30,
  },
  useSecureCookies: isProduction(),
  // Firebase Hosting → Cloud Run only forwards a cookie named `__session`.
  // All other cookies are stripped from the request before they reach the app.
  cookies: {
    sessionToken: {
      name: "__session",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isProduction(),
        domain: undefined,
      },
    },
    csrfToken: {
      // Best-effort: Firebase will strip this on the way in. Credentials
      // sign-in still sends csrfToken in the POST body.
      name: isProduction() ? "__Host-authjs.csrf-token" : "authjs.csrf-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isProduction(),
      },
    },
    callbackUrl: {
      name: isProduction()
        ? "__Secure-authjs.callback-url"
        : "authjs.callback-url",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isProduction(),
        domain: undefined,
      },
    },
  },
  pages: {
    signIn: getBasePath() ? `${getBasePath()}/login` : "/login",
    error: getBasePath() ? `${getBasePath()}/login` : "/login",
  },
  providers: [
    Credentials({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        totp: { label: "Authenticator code", type: "text" },
      },
      async authorize(raw, request) {
        const env = getEnv();
        const parsed = credentialsSchema.safeParse(raw);
        const ip =
          request?.headers?.get?.("x-forwarded-for")?.split(",")[0]?.trim() ||
          request?.headers?.get?.("x-real-ip") ||
          "unknown";
        const userAgent = request?.headers?.get?.("user-agent") || null;

        if (!parsed.success) {
          await writeAuditLog({
            action: "LOGIN_FAILED",
            entity: "User",
            ipAddress: ip,
            userAgent,
            success: false,
            metadata: { reason: "invalid_payload" },
          });
          return null;
        }

        const email = parsed.data.email.toLowerCase();
        if (!rateLimit(`login-ip:${ip}`, 20, 15 * 60_000)) {
          await writeAuditLog({
            action: "LOGIN_RATE_LIMITED",
            entity: "User",
            ipAddress: ip,
            userAgent,
            success: false,
            metadata: { email },
          });
          return null;
        }
        if (!rateLimit(`login-email:${email}`, 10, 15 * 60_000)) {
          await writeAuditLog({
            action: "LOGIN_RATE_LIMITED",
            entity: "User",
            ipAddress: ip,
            userAgent,
            success: false,
            metadata: { email },
          });
          return null;
        }

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user || !user.active) {
          await writeAuditLog({
            action: "LOGIN_FAILED",
            entity: "User",
            ipAddress: ip,
            userAgent,
            success: false,
            metadata: { email, reason: "unknown_or_inactive" },
          });
          return null;
        }

        if (user.lockedUntil && user.lockedUntil > new Date()) {
          await writeAuditLog({
            userId: user.id,
            action: "LOGIN_LOCKED",
            entity: "User",
            entityId: user.id,
            ipAddress: ip,
            userAgent,
            success: false,
            metadata: { lockedUntil: user.lockedUntil.toISOString() },
          });
          return null;
        }

        const valid = await verifyPassword(parsed.data.password, user.passwordHash);
        if (!valid) {
          const attempts = user.failedLoginAttempts + 1;
          const lock =
            attempts >= env.LOGIN_MAX_ATTEMPTS
              ? new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60_000)
              : null;
          await prisma.user.update({
            where: { id: user.id },
            data: {
              failedLoginAttempts: attempts,
              lockedUntil: lock,
            },
          });
          await writeAuditLog({
            userId: user.id,
            action: "LOGIN_FAILED",
            entity: "User",
            entityId: user.id,
            ipAddress: ip,
            userAgent,
            success: false,
            metadata: { reason: "bad_password", attempts, locked: Boolean(lock) },
          });
          return null;
        }

        if (user.twoFactorEnabled) {
          if (!parsed.data.totp || !user.twoFactorSecret) {
            await writeAuditLog({
              userId: user.id,
              action: "LOGIN_2FA_REQUIRED",
              entity: "User",
              entityId: user.id,
              ipAddress: ip,
              userAgent,
              success: false,
            });
            throw new Error("TWO_FACTOR_REQUIRED");
          }
          if (!verifyTwoFactorToken(user.twoFactorSecret, parsed.data.totp)) {
            await writeAuditLog({
              userId: user.id,
              action: "LOGIN_FAILED",
              entity: "User",
              entityId: user.id,
              ipAddress: ip,
              userAgent,
              success: false,
              metadata: { reason: "bad_totp" },
            });
            return null;
          }
        }

        const sessionToken = generateSecureToken(32);
        const expiresAt = new Date(Date.now() + sessionMaxAgeSeconds() * 1000);
        await prisma.$transaction([
          prisma.user.update({
            where: { id: user.id },
            data: { failedLoginAttempts: 0, lockedUntil: null },
          }),
          prisma.authSession.create({
            data: {
              userId: user.id,
              sessionToken,
              ipAddress: ip,
              userAgent,
              expiresAt,
            },
          }),
        ]);

        await writeAuditLog({
          userId: user.id,
          action: "LOGIN_SUCCESS",
          entity: "User",
          entityId: user.id,
          ipAddress: ip,
          userAgent,
          success: true,
        });

        return {
          id: user.id,
          email: user.email,
          name: user.name ?? "ParentLedger Team",
          role: user.role,
          sessionToken,
          mustChangePassword: user.mustChangePassword,
        };
      },
    }),
  ],
  callbacks: {
    async redirect({ url }) {
      const appUrl = getAuthUrl();
      const origin = new URL(appUrl).origin;
      const base = getBasePath();

      // Auth.js uses URL.origin (drops /studio). Re-apply path mount.
      if (url.startsWith("/")) {
        const path = base && !url.startsWith(base) ? `${base}${url}` : url;
        return `${origin}${path}`;
      }

      try {
        const target = new URL(url);
        if (target.origin === origin) {
          if (base && !target.pathname.startsWith(base) && target.pathname !== base) {
            target.pathname = `${base}${target.pathname === "/" ? "" : target.pathname}`;
          }
          return target.toString();
        }
      } catch {
        // fall through
      }

      return appUrl;
    },
    async jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.email = user.email;
        token.name = user.name;
        token.role = (user as { role?: Role }).role ?? "VIEWER";
        token.sessionToken = (user as { sessionToken?: string }).sessionToken;
        token.mustChangePassword = Boolean(
          (user as { mustChangePassword?: boolean }).mustChangePassword,
        );
        return token;
      }

      // Validate server-side session when present, but never blank the JWT on
      // transient DB errors (those were clearing sessions behind /studio).
      if (token.sessionToken && token.sub) {
        try {
          const session = await prisma.authSession.findUnique({
            where: { sessionToken: token.sessionToken as string },
          });
          if (
            !session ||
            session.revokedAt ||
            session.expiresAt < new Date() ||
            session.userId !== token.sub
          ) {
            return { ...token, sub: undefined, sessionToken: undefined, role: undefined };
          }
        } catch {
          // Keep existing token claims if session lookup fails.
        }
      }

      if (token.sub) {
        try {
          const dbUser = await prisma.user.findUnique({ where: { id: token.sub } });
          if (!dbUser || !dbUser.active) {
            return { ...token, sub: undefined, sessionToken: undefined, role: undefined };
          }
          token.role = dbUser.role;
          token.mustChangePassword = dbUser.mustChangePassword;
          token.email = dbUser.email;
          token.name = dbUser.name;
        } catch {
          // Keep existing token claims if user lookup fails.
        }
      }

      return token;
    },
    async session({ session, token }) {
      if (!token.sub || !token.sessionToken) {
        return { ...session, user: undefined as never };
      }
      if (session.user) {
        session.user.id = token.sub;
        session.user.email = (token.email as string) ?? "";
        session.user.name = (token.name as string) ?? "";
        session.user.role = (token.role as Role) ?? "VIEWER";
        session.user.sessionToken = token.sessionToken as string;
        session.user.mustChangePassword = Boolean(token.mustChangePassword);
      }
      return session;
    },
  },
  events: {
    async signOut(message) {
      const token = "token" in message ? message.token : null;
      const sessionToken = token?.sessionToken as string | undefined;
      if (sessionToken) {
        await prisma.authSession.updateMany({
          where: { sessionToken, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    },
  },
});

export function getPublicAuthConfig() {
  return {
    appUrl: getAuthUrl(),
    sessionMaxAgeHours: getEnv().AUTH_SESSION_MAX_AGE_HOURS,
  };
}
