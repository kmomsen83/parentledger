"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch, withBasePath } from "@/lib/base-path";

const AUTH_TIMEOUT_MS = 20_000;

function withTimeout(ms: number): AbortSignal {
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}

/**
 * Credentials sign-in without next-auth/react `signIn()`.
 * Soft client navigations can hang behind Firebase + basePath; after a
 * successful auth cookie we do a full page load to /dashboard instead.
 */
async function credentialsSignIn(input: {
  email: string;
  password: string;
  totp?: string;
}) {
  const csrfRes = await apiFetch("/api/auth/csrf", {
    signal: withTimeout(AUTH_TIMEOUT_MS),
  });
  const csrfJson = (await csrfRes.json().catch(() => null)) as {
    csrfToken?: string;
  } | null;
  if (!csrfRes.ok || !csrfJson?.csrfToken) {
    throw new Error("CSRF_UNAVAILABLE");
  }

  const body = new URLSearchParams({
    csrfToken: csrfJson.csrfToken,
    email: input.email,
    password: input.password,
    callbackUrl: `${window.location.origin}${withBasePath("/dashboard")}`,
  });
  if (input.totp) body.set("totp", input.totp);

  const res = await apiFetch("/api/auth/callback/credentials", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Auth-Return-Redirect": "1",
    },
    body,
    signal: withTimeout(AUTH_TIMEOUT_MS),
  });

  const data = (await res.json().catch(() => null)) as { url?: string } | null;
  if (!res.ok || !data?.url) {
    return { ok: false as const, error: "CredentialsSignin" };
  }

  const err = new URL(data.url, window.location.origin).searchParams.get("error");
  if (err) {
    return { ok: false as const, error: err };
  }

  return { ok: true as const };
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needs2FA, setNeeds2FA] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      if (!needs2FA) {
        const preRes = await apiFetch("/api/auth/precheck", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
          signal: withTimeout(AUTH_TIMEOUT_MS),
        });
        const pre = (await preRes.json().catch(() => null)) as {
          ok?: boolean;
          locked?: boolean;
          requires2FA?: boolean;
        } | null;

        if (!preRes.ok || !pre || typeof pre.ok !== "boolean") {
          setError("Sign-in service unavailable. Please try again.");
          return;
        }
        if (pre.locked) {
          setError(
            "Account temporarily locked after too many failed attempts. Try again later.",
          );
          return;
        }
        if (!pre.ok) {
          setError("Invalid email or password.");
          return;
        }
        if (pre.requires2FA) {
          setNeeds2FA(true);
          return;
        }
      }

      const res = await credentialsSignIn({
        email,
        password,
        totp: totp || undefined,
      });
      if (!res.ok) {
        setError(
          needs2FA
            ? "Invalid authenticator code or credentials."
            : "Invalid email or password.",
        );
        return;
      }

      // Full navigation — App Router soft nav can hang after auth cookie set.
      window.location.assign(withBasePath("/dashboard"));
      return;
    } catch (err) {
      const aborted =
        err instanceof DOMException && err.name === "AbortError";
      setError(
        aborted
          ? "Sign-in timed out. Please refresh and try again."
          : "Sign-in failed. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-[#148F77]">
            ParentLedger
          </div>
          <CardTitle className="h-display text-3xl">Ad Studio</CardTitle>
          <CardDescription>
            Private internal workspace for authorized ParentLedger team members.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={needs2FA || loading}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={needs2FA || loading}
              />
            </div>
            {needs2FA ? (
              <div className="space-y-2">
                <Label htmlFor="totp">Authenticator code</Label>
                <Input
                  id="totp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={totp}
                  onChange={(e) => setTotp(e.target.value)}
                  required
                  disabled={loading}
                />
              </div>
            ) : null}
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
            <Button className="w-full" disabled={loading} type="submit">
              {loading ? "Signing in…" : needs2FA ? "Verify & sign in" : "Sign in"}
            </Button>
            <div className="flex items-center justify-between text-sm">
              <Link href="/forgot-password" className="text-[#1B4F72] hover:underline">
                Forgot password?
              </Link>
              {needs2FA ? (
                <button
                  type="button"
                  className="text-[#5D6D7E] hover:underline"
                  onClick={() => {
                    setNeeds2FA(false);
                    setTotp("");
                  }}
                >
                  Back
                </button>
              ) : null}
            </div>
            <p className="text-xs text-[#5D6D7E]">
              Access is invitation-only. There is no public registration.
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
