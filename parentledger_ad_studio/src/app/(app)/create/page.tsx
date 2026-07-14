"use client";

import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AD_LENGTHS,
  AUDIENCE_PRESETS,
  CAMPAIGN_GOALS,
  CREATIVE_FORMATS,
  PAIN_POINTS,
  PLATFORMS,
  TONES,
} from "@/lib/constants";
import { maxWordsForDuration } from "@/lib/duration";

const STEPS = [
  "Campaign goal",
  "Platform",
  "Ad length",
  "Audience",
  "Pain point",
  "Creative format",
  "Tone",
  "Select media",
  "Generate concepts",
];

function CreateAdWizard() {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [customPainPoint, setCustomPainPoint] = useState("");
  const [form, setForm] = useState({
    campaignGoal: "APP_DOWNLOADS",
    platform: "UNIVERSAL_VERTICAL",
    durationSeconds: 15,
    audience: "General co-parenting audience",
    customAudience: "",
    painPoint: params.get("painPoint") || PAIN_POINTS[0],
    creativeFormat: "REAL_USER_STORY",
    tone: "AUTHENTIC",
    selectedMediaIds: [] as string[],
    title: params.get("title") || "",
  });
  const usingCustomPain = form.painPoint === "Custom pain point" || customPainPoint.length > 0;

  const media = useQuery({
    queryKey: ["media"],
    queryFn: async () => {
      const res = await fetch("/api/media");
      return res.json();
    },
  });

  const maxWords = useMemo(
    () => maxWordsForDuration(form.durationSeconds, form.tone),
    [form.durationSeconds, form.tone],
  );

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function generate() {
    const painPoint =
      form.painPoint === "Custom pain point" ? customPainPoint.trim() : form.painPoint;
    if (!painPoint || painPoint === "Custom pain point") {
      toast.error("Enter a custom pain point before generating.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/concepts/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          painPoint,
          audience: form.customAudience.trim() || form.audience,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const detail = data.issues?.[0]
          ? `${data.issues[0].path}: ${data.issues[0].message}`
          : data.error || "Generation failed";
        throw new Error(detail);
      }
      toast.success("Five concepts generated");
      router.push(`/projects/${data.project.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setLoading(false);
    }
  }

  function moveMedia(id: string, direction: -1 | 1) {
    const ids = [...form.selectedMediaIds];
    const index = ids.indexOf(id);
    if (index < 0) return;
    const next = index + direction;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next]!, ids[index]!];
    update("selectedMediaIds", ids);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[#148F77]">Create Ad</p>
        <h1 className="h-display text-4xl">Wizard</h1>
        <p className="mt-2 text-[#5D6D7E]">
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </p>
        <p className="mt-1 text-sm text-[#5D6D7E]">Target narration ≈ {maxWords} words max.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {STEPS.map((label, i) => (
          <button
            key={label}
            type="button"
            onClick={() => setStep(i)}
            className={`rounded-full px-3 py-1 text-xs ${
              i === step ? "bg-[#1B4F72] text-white" : "bg-white text-[#5D6D7E] border border-[#E5EEF5]"
            }`}
          >
            {i + 1}. {label}
          </button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{STEPS[step]}</CardTitle>
          <CardDescription>Authentic co-parenting ads — not corporate commercials.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {step === 0 && (
            <div className="grid gap-2">
              {CAMPAIGN_GOALS.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  onClick={() => update("campaignGoal", g.value)}
                  className={`rounded-xl border px-4 py-3 text-left ${
                    form.campaignGoal === g.value
                      ? "border-[#148F77] bg-[#E8F6F3]"
                      : "border-[#E5EEF5] bg-white"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          )}

          {step === 1 && (
            <div className="grid gap-2">
              {PLATFORMS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => update("platform", p.value)}
                  className={`rounded-xl border px-4 py-3 text-left ${
                    form.platform === p.value
                      ? "border-[#148F77] bg-[#E8F6F3]"
                      : "border-[#E5EEF5] bg-white"
                  }`}
                >
                  {p.label}
                </button>
              ))}
              <p className="text-sm text-[#5D6D7E]">Output: 1080×1920 · 9:16 · 30 FPS · H.264 MP4 · AAC</p>
            </div>
          )}

          {step === 2 && (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {AD_LENGTHS.map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  onClick={() => update("durationSeconds", seconds)}
                  className={`rounded-xl border px-4 py-6 text-center text-lg font-semibold ${
                    form.durationSeconds === seconds
                      ? "border-[#148F77] bg-[#E8F6F3]"
                      : "border-[#E5EEF5] bg-white"
                  }`}
                >
                  {seconds}s
                </button>
              ))}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid gap-2">
                {AUDIENCE_PRESETS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => update("audience", a)}
                    className={`rounded-xl border px-4 py-3 text-left ${
                      form.audience === a
                        ? "border-[#148F77] bg-[#E8F6F3]"
                        : "border-[#E5EEF5] bg-white"
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                <Label>Custom audience</Label>
                <Input
                  value={form.customAudience}
                  onChange={(e) => update("customAudience", e.target.value)}
                  placeholder="Optional"
                />
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="grid gap-2">
              {PAIN_POINTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    update("painPoint", p);
                    if (p !== "Custom pain point") setCustomPainPoint("");
                  }}
                  className={`rounded-xl border px-4 py-3 text-left ${
                    (
                      p === "Custom pain point"
                        ? usingCustomPain && form.painPoint === "Custom pain point"
                        : form.painPoint === p
                    )
                      ? "border-[#148F77] bg-[#E8F6F3]"
                      : "border-[#E5EEF5] bg-white"
                  }`}
                >
                  {p}
                </button>
              ))}
              {form.painPoint === "Custom pain point" ? (
                <Textarea
                  placeholder="Describe the custom pain point"
                  value={customPainPoint}
                  onChange={(e) => setCustomPainPoint(e.target.value)}
                />
              ) : null}
            </div>
          )}

          {step === 5 && (
            <div className="grid gap-2">
              {CREATIVE_FORMATS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => update("creativeFormat", f.value)}
                  className={`rounded-xl border px-4 py-3 text-left ${
                    form.creativeFormat === f.value
                      ? "border-[#148F77] bg-[#E8F6F3]"
                      : "border-[#E5EEF5] bg-white"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {step === 6 && (
            <div className="grid gap-2">
              {TONES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => update("tone", t.value)}
                  className={`rounded-xl border px-4 py-3 text-left ${
                    form.tone === t.value
                      ? "border-[#148F77] bg-[#E8F6F3]"
                      : "border-[#E5EEF5] bg-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
              <p className="text-sm text-[#5D6D7E]">
                Avoid portraying either parent as inherently evil or making inflammatory accusations.
              </p>
            </div>
          )}

          {step === 7 && (
            <div className="space-y-3">
              <p className="text-sm text-[#5D6D7E]">
                Choose screenshots or brand assets, then reorder the timeline with Up/Down.
              </p>
              {form.selectedMediaIds.length > 0 ? (
                <div className="space-y-2 rounded-xl border border-[#E5EEF5] bg-[#F8FBFD] p-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-[#5D6D7E]">
                    Timeline order
                  </p>
                  {form.selectedMediaIds.map((id, index) => {
                    const asset = (media.data?.assets || []).find(
                      (a: { id: string }) => a.id === id,
                    );
                    return (
                      <div
                        key={id}
                        className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-sm"
                      >
                        <span>
                          {index + 1}. {asset?.originalName || id}
                        </span>
                        <div className="flex gap-1">
                          <Button type="button" size="sm" variant="outline" onClick={() => moveMedia(id, -1)}>
                            Up
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => moveMedia(id, 1)}>
                            Down
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                {(media.data?.assets || []).map(
                  (asset: { id: string; originalName: string; category: string }) => {
                    const selected = form.selectedMediaIds.includes(asset.id);
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => {
                          update(
                            "selectedMediaIds",
                            selected
                              ? form.selectedMediaIds.filter((mid) => mid !== asset.id)
                              : [...form.selectedMediaIds, asset.id],
                          );
                        }}
                        className={`rounded-xl border px-4 py-3 text-left ${
                          selected ? "border-[#148F77] bg-[#E8F6F3]" : "border-[#E5EEF5]"
                        }`}
                      >
                        <div className="font-medium">{asset.originalName}</div>
                        <div className="text-xs text-[#5D6D7E]">{asset.category}</div>
                      </button>
                    );
                  },
                )}
              </div>
              {(media.data?.assets || []).length === 0 ? (
                <p className="text-sm text-[#5D6D7E]">
                  No media yet — you can continue and add assets later from Media Library.
                </p>
              ) : null}
            </div>
          )}

          {step === 8 && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label>Project title</Label>
                <Input
                  value={form.title}
                  onChange={(e) => update("title", e.target.value)}
                  placeholder="Optional title"
                />
              </div>
              <div className="rounded-xl bg-[#F8FBFD] p-4 text-sm text-[#5D6D7E]">
                Generate five distinct concepts with hooks, scripts, scene plans, CTAs, captions,
                and hashtags. Mock AI is used when OpenAI is not configured.
              </div>
            </div>
          )}

          <div className="flex justify-between pt-4">
            <Button variant="outline" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
              Back
            </Button>
            {step < STEPS.length - 1 ? (
              <Button onClick={() => setStep((s) => s + 1)}>Continue</Button>
            ) : (
              <Button onClick={generate} disabled={loading}>
                {loading ? "Generating…" : "Generate 5 concepts"}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function CreateAdPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[#5D6D7E]">Loading wizard…</div>}>
      <CreateAdWizard />
    </Suspense>
  );
}
