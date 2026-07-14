"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function ProjectsPage() {
  const { data, refetch } = useQuery({
    queryKey: ["projects"],
    queryFn: async () => {
      const res = await fetch("/api/projects");
      return res.json();
    },
  });

  async function duplicate(id: string, title: string) {
    const detail = await fetch(`/api/projects/${id}`).then((r) => r.json());
    const project = detail.project;
    await fetch("/api/concepts/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        campaignGoal: project.campaignGoal,
        platform: project.platform,
        durationSeconds: project.durationSeconds,
        audience: project.audience,
        painPoint: project.painPoint,
        creativeFormat: project.creativeFormat,
        tone: project.tone,
        selectedMediaIds: project.selectedMediaIds,
        title: `${title} (Copy)`,
      }),
    });
    refetch();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[#148F77]">Projects</p>
          <h1 className="h-display text-4xl">Ad projects</h1>
        </div>
        <Button asChild>
          <Link href="/create">Create Ad</Link>
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(data?.projects || []).map(
          (p: {
            id: string;
            title: string;
            platform: string;
            durationSeconds: number;
            templateKey: string;
            status: string;
            createdAt: string;
            updatedAt: string;
            renderJobs: Array<{ status: string }>;
          }) => (
            <Card key={p.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-lg">{p.title}</CardTitle>
                  <Badge>{p.status}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm text-[#5D6D7E]">
                <div>{p.platform} · {p.durationSeconds}s · {p.templateKey}</div>
                <div suppressHydrationWarning>Updated {new Date(p.updatedAt).toLocaleString()}</div>
                <div>Render: {p.renderJobs[0]?.status || "—"}</div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm">
                    <Link href={`/projects/${p.id}`}>Open</Link>
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => duplicate(p.id, p.title)}>
                    Duplicate
                  </Button>
                </div>
              </CardContent>
            </Card>
          ),
        )}
      </div>
    </div>
  );
}
