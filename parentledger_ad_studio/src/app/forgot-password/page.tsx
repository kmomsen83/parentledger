"use client";
import { apiFetch } from "@/lib/base-path";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [resetUrl, setResetUrl] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMessage("");
    setResetUrl("");
    const res = await apiFetch("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const json = await res.json();
    setLoading(false);
    setMessage(json.message || "If an account exists, reset instructions were prepared.");
    if (json.resetUrl) setResetUrl(json.resetUrl);
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="h-display text-3xl">Reset password</CardTitle>
          <CardDescription>
            Enter your work email. Reset links expire and can be used once.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            {message ? <p className="text-sm text-[#1B4F72]">{message}</p> : null}
            {resetUrl ? (
              <p className="break-all rounded-xl bg-[#F8FBFD] p-3 text-xs text-[#5D6D7E]">
                Dev reset link: <a className="text-[#1B4F72] underline" href={resetUrl}>{resetUrl}</a>
              </p>
            ) : null}
            <Button className="w-full" disabled={loading} type="submit">
              {loading ? "Sending…" : "Send reset link"}
            </Button>
            <Link href="/login" className="block text-center text-sm text-[#1B4F72] hover:underline">
              Back to sign in
            </Link>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
