"use client";

import { useEffect, useMemo, useState, type ComponentType } from "react";
import { useParams } from "next/navigation";
import { Player } from "@remotion/player";
import { toast } from "sonner";
import {
  CustodyCalendar,
  ExpenseReceipt,
  FeatureMontage,
  LegalOrganization,
  MessageConflict,
  RealUserStory,
} from "@/remotion/compositions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Label } from "@/components/ui/label";
import { countWords, isScriptTooLong } from "@/lib/duration";
import type { CompositionProps } from "@/lib/schemas";

const COMPOSITION_COMPONENTS: Record<string, ComponentType<CompositionProps>> = {
  RealUserStory,
  MessageConflict,
  ExpenseReceipt,
  CustodyCalendar,
  LegalOrganization,
  FeatureMontage,
};

const REVISION_ACTIONS = [
  ["MORE_NATURAL", "Make More Natural"],
  ["SHORTEN", "Shorten"],
  ["STRONGER_HOOK", "Stronger Hook"],
  ["LESS_SALESY", "Less Salesy"],
  ["MORE_EMOTIONAL", "More Emotional"],
  ["MORE_PROFESSIONAL", "More Professional"],
  ["GENERATE_ALTERNATIVES", "Generate Alternatives"],
  ["FIX_TIMING", "Fix Timing"],
] as const;

export default function ProjectEditorPage() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<{
    project: Record<string, unknown> & {
      id: string;
      title: string;
      hook?: string;
      voiceoverScript?: string;
      cta?: string;
      socialCaption?: string;
      hashtags?: string[];
      durationSeconds: number;
      tone: string;
      platform?: string;
      concepts: Array<Record<string, unknown> & { id: string; title: string; selected: boolean; firstScreenHook: string; voiceoverScript: string; whyItMayPerform: string; emotionalAngle: string }>;
      voiceovers: Array<{ id: string; durationMs: number; mock: boolean; version: number }>;
      renderJobs: Array<{ id: string; status: string; progress: number; output?: { storageKey: string } | null }>;
    };
    composition: { props: CompositionProps; compositionId: string };
  } | null>(null);
  const [findings, setFindings] = useState<Array<{ severity: string; message: string; code: string }>>([]);
  const [renderJobId, setRenderJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch(`/api/projects/${params.id}`);
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error || "Failed to load");
      return;
    }
    setData(json);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/projects/${params.id}`);
      const json = await res.json();
      if (cancelled) return;
      if (!res.ok) {
        toast.error(json.error || "Failed to load");
        return;
      }
      setData(json);
    })();
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  useEffect(() => {
    if (!renderJobId) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/render?id=${renderJobId}`);
      const json = await res.json();
      if (json.job) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                project: {
                  ...prev.project,
                  renderJobs: [json.job, ...prev.project.renderJobs.filter((j) => j.id !== json.job.id)],
                },
              }
            : prev,
        );
        if (["COMPLETED", "FAILED", "CANCELED"].includes(json.job.status)) {
          clearInterval(timer);
          if (json.job.status === "COMPLETED") toast.success("Render complete");
          if (json.job.status === "FAILED") toast.error(json.job.errorMessage || "Render failed");
          load();
        }
      }
    }, 1500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderJobId]);

  const timing = useMemo(() => {
    if (!data) return null;
    return isScriptTooLong(
      data.project.voiceoverScript || "",
      data.project.durationSeconds,
      data.project.tone,
    );
  }, [data]);

  async function selectConcept(conceptId: string) {
    setBusy(true);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: params.id, conceptId }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not select concept");
      return;
    }
    toast.success("Concept selected");
    load();
  }

  async function saveProject() {
    if (!data) return;
    setBusy(true);
    await fetch(`/api/projects/${params.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: data.project.title,
        hook: data.project.hook,
        voiceoverScript: data.project.voiceoverScript,
        cta: data.project.cta,
        socialCaption: data.project.socialCaption,
        hashtags: data.project.hashtags,
      }),
    });
    setBusy(false);
    toast.success("Saved");
    load();
  }

  async function revise(action: string) {
    if (!data) return;
    setBusy(true);
    const res = await fetch("/api/scripts/revise", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        projectId: params.id,
        hook: data.project.hook,
        voiceoverScript: data.project.voiceoverScript,
        cta: data.project.cta,
        socialCaption: data.project.socialCaption,
        hashtags: data.project.hashtags,
        durationSeconds: data.project.durationSeconds,
        tone: data.project.tone,
        enabledFeatures: [],
      }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) {
      toast.error(json.error || "Revision failed");
      return;
    }
    toast.success(json.notes || "Script updated");
    await load();
  }

  async function generateVoice() {
    if (!data) return;
    setBusy(true);
    const res = await fetch("/api/voiceover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: params.id,
        text: data.project.voiceoverScript,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Voiceover failed");
      return;
    }
    toast.success("Voiceover generated");
    load();
  }

  async function startRender() {
    setBusy(true);
    const compliance = await fetch("/api/compliance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: params.id }),
    }).then((r) => r.json());
    setFindings(compliance.findings || []);

    const res = await fetch("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: params.id }),
    });
    const json = await res.json();
    setBusy(false);
    if (json.ok === false) {
      setFindings(json.findings || []);
      toast.error("Resolve blocking compliance issues first");
      return;
    }
    if (!res.ok) {
      toast.error(json.error || "Render failed to queue");
      return;
    }
    setRenderJobId(json.job.id);
    toast.success("Render queued — start the worker if it is not running");
  }

  function copyText(label: string, value: string) {
    navigator.clipboard.writeText(value);
    toast.success(`${label} copied`);
  }

  if (!data) {
    return <div className="p-8 text-[#5D6D7E]">Loading project…</div>;
  }

  const latestRender = data.project.renderJobs[0];
  const selected = data.project.concepts.find((c) => c.selected);
  const PreviewComposition =
    COMPOSITION_COMPONENTS[data.composition.compositionId] ?? RealUserStory;

  return (
    <div className="mx-auto grid max-w-7xl gap-6 xl:grid-cols-[1.1fr_0.9fr]">
      <div className="space-y-6">
        <div>
          <p className="text-sm font-medium text-[#148F77]">Project</p>
          <Input
            className="mt-2 h-auto border-0 bg-transparent px-0 text-3xl font-semibold shadow-none focus-visible:ring-0"
            value={data.project.title}
            onChange={(e) =>
              setData({ ...data, project: { ...data.project, title: e.target.value } })
            }
          />
        </div>

        {!selected ? (
          <Card>
            <CardHeader>
              <CardTitle>Choose a concept</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {data.project.concepts.map((c) => (
                <div key={c.id} className="rounded-2xl border border-[#E5EEF5] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-[#1B2631]">{c.title}</div>
                      <div className="mt-1 text-sm text-[#1B4F72]">{c.firstScreenHook}</div>
                      <p className="mt-2 text-sm text-[#5D6D7E]">{c.whyItMayPerform}</p>
                      <Badge className="mt-2">{c.emotionalAngle}</Badge>
                    </div>
                    <Button disabled={busy} onClick={() => selectConcept(c.id)}>
                      Select
                    </Button>
                  </div>
                  <p className="mt-3 text-sm text-[#5D6D7E]">{c.voiceoverScript}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Script editor</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Hook</Label>
                <Input
                  value={data.project.hook || ""}
                  onChange={(e) =>
                    setData({ ...data, project: { ...data.project, hook: e.target.value } })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Voiceover</Label>
                <Textarea
                  className="min-h-[140px]"
                  value={data.project.voiceoverScript || ""}
                  onChange={(e) =>
                    setData({
                      ...data,
                      project: { ...data.project, voiceoverScript: e.target.value },
                    })
                  }
                />
              </div>
              <div className="flex flex-wrap gap-3 text-sm text-[#5D6D7E]">
                <span>{countWords(data.project.voiceoverScript || "")} words</span>
                {timing ? (
                  <span>
                    Est. {timing.estimatedSeconds}s / {data.project.durationSeconds}s
                    {timing.tooLong ? " · too long" : ""}
                  </span>
                ) : null}
                {data.project.voiceovers[0] ? (
                  <span>
                    VO {Math.round(data.project.voiceovers[0].durationMs / 1000)}s
                    {data.project.voiceovers[0].mock ? " (mock)" : ""}
                  </span>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label>CTA</Label>
                <Input
                  value={data.project.cta || ""}
                  onChange={(e) =>
                    setData({ ...data, project: { ...data.project, cta: e.target.value } })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Social caption</Label>
                <Textarea
                  value={data.project.socialCaption || ""}
                  onChange={(e) =>
                    setData({
                      ...data,
                      project: { ...data.project, socialCaption: e.target.value },
                    })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Hashtags</Label>
                <Input
                  value={(data.project.hashtags || []).join(" ")}
                  onChange={(e) =>
                    setData({
                      ...data,
                      project: {
                        ...data.project,
                        hashtags: e.target.value.split(/\s+/).filter(Boolean),
                      },
                    })
                  }
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {REVISION_ACTIONS.map(([action, label]) => (
                  <Button key={action} size="sm" variant="outline" disabled={busy} onClick={() => revise(action)}>
                    {label}
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={saveProject} disabled={busy}>
                  Save
                </Button>
                <Button variant="secondary" onClick={generateVoice} disabled={busy}>
                  Generate voiceover
                </Button>
                <Button variant="outline" onClick={startRender} disabled={busy}>
                  Render MP4
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {findings.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Compliance</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {findings.map((f, i) => (
                <div key={`${f.code}-${i}`} className="flex items-start gap-2 text-sm">
                  <Badge
                    variant={
                      f.severity === "BLOCKING"
                        ? "danger"
                        : f.severity === "WARNING"
                          ? "warning"
                          : "default"
                    }
                  >
                    {f.severity}
                  </Badge>
                  <span>{f.message}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Preview</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mx-auto aspect-[9/16] w-full max-w-[320px] overflow-hidden rounded-2xl border border-[#E5EEF5] bg-black">
              <Player
                component={PreviewComposition}
                inputProps={data.composition.props}
                durationInFrames={data.composition.props.durationInFrames}
                compositionWidth={1080}
                compositionHeight={1920}
                fps={30}
                controls
                style={{ width: "100%", height: "100%" }}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Export & publish</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {latestRender ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span>Render status</span>
                  <Badge>{latestRender.status}</Badge>
                </div>
                <Progress value={Math.round((latestRender.progress || 0) * 100)} />
              </div>
            ) : (
              <p className="text-sm text-[#5D6D7E]">No renders yet.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyText("Caption", data.project.socialCaption || "")}
              >
                Copy caption
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyText("Hashtags", (data.project.hashtags || []).join(" "))}
              >
                Copy hashtags
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  copyText(
                    "YouTube",
                    `${data.project.title}\n\n${data.project.socialCaption}\n\n${(data.project.hashtags || []).join(" ")}`,
                  )
                }
              >
                Copy YouTube text
              </Button>
              {latestRender?.status === "COMPLETED" ? (
                <>
                  <Button asChild size="sm">
                    <a href={`/api/media/file?key=${encodeURIComponent(latestRender.output?.storageKey || "")}`}>
                      Download MP4
                    </a>
                  </Button>
                  <Button asChild size="sm" variant="secondary">
                    <a href={`/api/publish?projectId=${params.id}`}>Publishing ZIP</a>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const res = await fetch("/api/publish", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          projectId: params.id,
                          platform: data.project.platform || "UNIVERSAL_VERTICAL",
                          status: "MANUALLY_POSTED",
                        }),
                      });
                      if (!res.ok) {
                        toast.error("Could not mark as posted");
                        return;
                      }
                      toast.success("Marked as manually posted");
                    }}
                  >
                    Mark manually posted
                  </Button>
                </>
              ) : null}
            </div>
            <p className="text-xs text-[#5D6D7E]">
              Social auto-posting adapters are scaffolded only. Mark posts manually after publishing
              outside the app.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
