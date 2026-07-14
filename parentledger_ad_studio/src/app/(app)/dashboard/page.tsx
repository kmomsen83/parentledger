"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { QUICK_START_CAMPAIGNS } from "@/lib/constants";
import { Plus } from "lucide-react";

async function fetchJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to load");
  return res.json();
}

export default function DashboardPage() {
  const stats = useQuery({ queryKey: ["dashboard"], queryFn: () => fetchJson("/api/dashboard") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => fetchJson("/api/health") });

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-sm font-medium text-[#148F77]">Dashboard</p>
          <h1 className="h-display text-4xl text-[#1B2631]">ParentLedger Ad Studio</h1>
          <p className="mt-2 max-w-2xl text-[#5D6D7E]">
            Create authentic co-parenting short-form ads with scripts, voiceovers, captions, and
            vertical video templates.
          </p>
        </div>
        <Button asChild size="lg">
          <Link href="/create">
            <Plus className="h-4 w-4" />
            Create New Ad
          </Link>
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Total projects", stats.data?.stats.total ?? "—"],
          ["Draft ads", stats.data?.stats.drafts ?? "—"],
          ["Rendered ads", stats.data?.stats.rendered ?? "—"],
          ["Created this week", stats.data?.stats.thisWeek ?? "—"],
        ].map(([label, value]) => (
          <Card key={label as string}>
            <CardHeader>
              <CardDescription>{label as string}</CardDescription>
              <CardTitle className="text-3xl">{value as React.ReactNode}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Quick-start campaigns</CardTitle>
            <CardDescription>Jump into a common ParentLedger pain point.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {QUICK_START_CAMPAIGNS.map((c) => (
              <Link
                key={c.id}
                href={`/create?painPoint=${encodeURIComponent(c.painPoint)}&title=${encodeURIComponent(c.title)}`}
                className="rounded-2xl border border-[#E5EEF5] bg-[#F8FBFD] p-4 transition hover:border-[#5DADE2]"
              >
                <div className="font-medium text-[#1B4F72]">{c.title}</div>
                <div className="mt-1 text-sm text-[#5D6D7E]">{c.painPoint}</div>
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Provider status</CardTitle>
            <CardDescription>Mocks stay enabled until API keys are set.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {health.data?.providers
              ? Object.entries(health.data.providers).map(([name, info]) => {
                  const item = info as { ok: boolean; mode: string };
                  return (
                    <div key={name} className="flex items-center justify-between text-sm">
                      <span className="capitalize text-[#1B2631]">{name}</span>
                      <Badge variant={item.ok ? "success" : "danger"}>
                        {item.mode}
                      </Badge>
                    </div>
                  );
                })
              : "Loading…"}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent projects</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {(stats.data?.recent || []).length === 0 ? (
            <p className="text-sm text-[#5D6D7E]">No projects yet. Create your first ad.</p>
          ) : (
            stats.data.recent.map((p: { id: string; title: string; status: string; platform: string }) => (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="flex items-center justify-between rounded-xl border border-[#E5EEF5] px-4 py-3 hover:bg-[#F8FBFD]"
              >
                <div>
                  <div className="font-medium text-[#1B2631]">{p.title}</div>
                  <div className="text-xs text-[#5D6D7E]">{p.platform}</div>
                </div>
                <Badge>{p.status}</Badge>
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
