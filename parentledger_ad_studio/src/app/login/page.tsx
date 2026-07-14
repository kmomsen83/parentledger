"use client";

import { signIn } from "next-auth/react";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function LoginPage() {
  const router = useRouter();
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

    if (!needs2FA) {
      const pre = await fetch("/api/auth/precheck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      }).then((r) => r.json());

      if (pre.locked) {
        setLoading(false);
        setError("Account temporarily locked after too many failed attempts. Try again later.");
        return;
      }
      if (!pre.ok) {
        setLoading(false);
        setError("Invalid email or password.");
        return;
      }
      if (pre.requires2FA) {
        setNeeds2FA(true);
        setLoading(false);
        return;
      }
    }

    const res = await signIn("credentials", {
      email,
      password,
      totp: totp || undefined,
      redirect: false,
    });
    setLoading(false);
    if (res?.error) {
      setError(
        needs2FA
          ? "Invalid authenticator code or credentials."
          : "Invalid email or password.",
      );
      return;
    }
    router.push("/dashboard");
    router.refresh();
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
                disabled={needs2FA}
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
                disabled={needs2FA}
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
