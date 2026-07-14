"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export default function SettingsPage() {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: async () => fetch("/api/health").then((r) => r.json()),
  });
  const voices = useQuery({
    queryKey: ["voices"],
    queryFn: async () => fetch("/api/voiceover").then((r) => r.json()),
  });
  const sessionsQuery = useQuery({
    queryKey: ["sessions"],
    queryFn: async () => {
      const res = await fetch("/api/sessions");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed");
      return json.sessions as Array<{
        id: string;
        ipAddress: string | null;
        userAgent: string | null;
        createdAt: string;
        expiresAt: string;
        current: boolean;
      }>;
    },
  });
  const twoFactorQuery = useQuery({
    queryKey: ["twofactor"],
    queryFn: async () => {
      const res = await fetch("/api/auth/2fa");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed");
      return Boolean(json.enabled);
    },
  });
  const auditQuery = useQuery({
    queryKey: ["audit"],
    enabled: session?.user?.role === "OWNER",
    queryFn: async () => {
      const res = await fetch("/api/audit?limit=30");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed");
      return json.logs as Array<{
        id: string;
        action: string;
        success: boolean;
        createdAt: string;
        user?: { email: string } | null;
      }>;
    },
  });

  const [qrDataUrl, setQrDataUrl] = useState("");
  const [setupSecret, setSetupSecret] = useState("");
  const [code, setCode] = useState("");

  const twoFactorEnabled = twoFactorQuery.data ?? false;
  const sessions = sessionsQuery.data || [];
  const auditLogs = auditQuery.data || [];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[#148F77]">Settings</p>
        <h1 className="h-display text-4xl">Studio settings</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Account security</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-[#5D6D7E]">
            Signed in as {session?.user?.email} ({session?.user?.role}). Optional authenticator
            2FA is recommended for OWNER and ADMIN accounts.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={twoFactorEnabled ? "success" : "warning"}>
              2FA {twoFactorEnabled ? "enabled" : "disabled"}
            </Badge>
            {!twoFactorEnabled ? (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await fetch("/api/auth/2fa", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "setup" }),
                  });
                  const json = await res.json();
                  if (!res.ok) {
                    toast.error(json.error || "Setup failed");
                    return;
                  }
                  setQrDataUrl(json.qrDataUrl);
                  setSetupSecret(json.secret);
                }}
              >
                Set up 2FA
              </Button>
            ) : (
              <div className="flex gap-2">
                <Input
                  className="w-36"
                  placeholder="Code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const res = await fetch("/api/auth/2fa", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "disable", code }),
                    });
                    const json = await res.json();
                    if (!res.ok) {
                      toast.error(json.error || "Could not disable");
                      return;
                    }
                    setCode("");
                    toast.success("2FA disabled");
                    queryClient.invalidateQueries({ queryKey: ["twofactor"] });
                  }}
                >
                  Disable 2FA
                </Button>
              </div>
            )}
          </div>
          {qrDataUrl ? (
            <div className="space-y-3 rounded-xl border border-[#E5EEF5] p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrDataUrl} alt="2FA QR code" className="h-40 w-40" />
              <p className="text-xs text-[#5D6D7E]">Secret: {setupSecret}</p>
              <div className="flex gap-2">
                <Input
                  placeholder="Enter authenticator code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <Button
                  onClick={async () => {
                    const res = await fetch("/api/auth/2fa", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "confirm", code }),
                    });
                    const json = await res.json();
                    if (!res.ok) {
                      toast.error(json.error || "Invalid code");
                      return;
                    }
                    setQrDataUrl("");
                    setSetupSecret("");
                    setCode("");
                    toast.success("2FA enabled");
                    queryClient.invalidateQueries({ queryKey: ["twofactor"] });
                  }}
                >
                  Confirm
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Active sessions</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await fetch("/api/sessions", {
                method: "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ revokeAll: true }),
              });
              toast.success("Other sessions revoked");
              queryClient.invalidateQueries({ queryKey: ["sessions"] });
            }}
          >
            Revoke other sessions
          </Button>
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EEF5] px-4 py-3 text-sm"
            >
              <div>
                <div className="font-medium">
                  {s.ipAddress || "Unknown IP"} {s.current ? <Badge>Current</Badge> : null}
                </div>
                <div className="text-xs text-[#5D6D7E]">
                  {s.userAgent || "Unknown device"} · expires{" "}
                  {new Date(s.expiresAt).toLocaleString()}
                </div>
              </div>
              {!s.current ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await fetch("/api/sessions", {
                      method: "DELETE",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ sessionId: s.id }),
                    });
                    queryClient.invalidateQueries({ queryKey: ["sessions"] });
                  }}
                >
                  Revoke
                </Button>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Voice settings</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-[#5D6D7E]">
            Use standard ElevenLabs voices from your authorized account. Do not clone anyone&apos;s
            voice. Model IDs come from environment variables.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Default voice ID</Label>
              <Input defaultValue={process.env.NEXT_PUBLIC_DEFAULT_VOICE || "21m00Tcm4TlvDq8ikWAM"} readOnly />
            </div>
            <div className="space-y-2">
              <Label>Model ID</Label>
              <Input defaultValue="eleven_multilingual_v2" readOnly />
            </div>
          </div>
          <div className="space-y-2">
            {(voices.data?.voices || []).map((v: { id: string; name: string }) => (
              <div
                key={v.id}
                className="flex items-center justify-between rounded-xl border border-[#E5EEF5] px-4 py-3 text-sm"
              >
                <span>{v.name}</span>
                <Badge>{v.id}</Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Provider health</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {health.data?.providers
            ? Object.entries(health.data.providers).map(([name, info]) => {
                const item = info as { ok: boolean; mode: string };
                return (
                  <div key={name} className="flex items-center justify-between text-sm">
                    <span className="capitalize">{name}</span>
                    <Badge variant={item.ok ? "success" : "warning"}>{item.mode}</Badge>
                  </div>
                );
              })
            : "Loading…"}
        </CardContent>
      </Card>

      {session?.user?.role === "OWNER" ? (
        <Card>
          <CardHeader>
            <CardTitle>Audit log</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {auditLogs.map((log) => (
              <div key={log.id} className="rounded-xl border border-[#E5EEF5] px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{log.action}</span>
                  <Badge variant={log.success ? "success" : "danger"}>
                    {log.success ? "ok" : "fail"}
                  </Badge>
                </div>
                <div className="text-xs text-[#5D6D7E]">
                  {log.user?.email || "system"} · {new Date(log.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
