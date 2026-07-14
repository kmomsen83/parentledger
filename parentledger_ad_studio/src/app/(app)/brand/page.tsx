"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";

type Brand = {
  brandName: string;
  productDescription: string;
  website: string;
  appStoreUrl: string;
  googlePlayUrl: string;
  primaryCta: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  fontFamily: string;
  defaultDisclaimer: string;
  defaultVoiceId?: string | null;
  defaultDuration: number;
  defaultPlatform: string;
  defaultCaptionStyle: string;
  features: Array<{ key: string; label: string; enabled: boolean }>;
};

export default function BrandPage() {
  const [brand, setBrand] = useState<Brand | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/brand")
      .then((r) => r.json())
      .then((d) => setBrand(d.brand));
  }, []);

  async function save() {
    if (!brand) return;
    setSaving(true);
    const res = await fetch("/api/brand", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...brand,
        features: brand.features.map((f) => ({ key: f.key, enabled: f.enabled })),
      }),
    });
    setSaving(false);
    if (!res.ok) {
      toast.error("Save failed");
      return;
    }
    const json = await res.json();
    setBrand(json.brand);
    toast.success("Brand settings saved");
  }

  if (!brand) return <div className="p-8 text-[#5D6D7E]">Loading brand settings…</div>;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[#148F77]">Brand Settings</p>
        <h1 className="h-display text-4xl">ParentLedger brand</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Identity</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          {(
            [
              ["brandName", "Brand name"],
              ["website", "Website"],
              ["appStoreUrl", "App Store URL"],
              ["googlePlayUrl", "Google Play URL"],
              ["primaryColor", "Primary color"],
              ["secondaryColor", "Secondary color"],
              ["accentColor", "Accent color"],
              ["fontFamily", "Font family"],
              ["defaultVoiceId", "Default voice ID"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="space-y-2">
              <Label>{label}</Label>
              <Input
                value={(brand[key] as string) || ""}
                onChange={(e) => setBrand({ ...brand, [key]: e.target.value })}
              />
            </div>
          ))}
          <div className="space-y-2 md:col-span-2">
            <Label>Product description</Label>
            <Textarea
              value={brand.productDescription}
              onChange={(e) => setBrand({ ...brand, productDescription: e.target.value })}
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>Primary CTA</Label>
            <Input
              value={brand.primaryCta}
              onChange={(e) => setBrand({ ...brand, primaryCta: e.target.value })}
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>Default disclaimer</Label>
            <Textarea
              value={brand.defaultDisclaimer}
              onChange={(e) => setBrand({ ...brand, defaultDisclaimer: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label>Default ad duration (seconds)</Label>
            <Input
              type="number"
              value={brand.defaultDuration}
              onChange={(e) =>
                setBrand({ ...brand, defaultDuration: Number(e.target.value) || 15 })
              }
            />
          </div>
          <div className="space-y-2">
            <Label>Default platform</Label>
            <select
              className="flex h-11 w-full rounded-xl border border-[#D6E3EE] bg-white px-3 text-sm text-[#1B2631]"
              value={brand.defaultPlatform}
              onChange={(e) => setBrand({ ...brand, defaultPlatform: e.target.value })}
            >
              <option value="TIKTOK">TikTok</option>
              <option value="INSTAGRAM_REELS">Instagram Reels</option>
              <option value="FACEBOOK_REELS">Facebook Reels</option>
              <option value="YOUTUBE_SHORTS">YouTube Shorts</option>
              <option value="UNIVERSAL_VERTICAL">Universal vertical</option>
            </select>
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>Default caption style</Label>
            <select
              className="flex h-11 w-full rounded-xl border border-[#D6E3EE] bg-white px-3 text-sm text-[#1B2631]"
              value={brand.defaultCaptionStyle}
              onChange={(e) => setBrand({ ...brand, defaultCaptionStyle: e.target.value })}
            >
              <option value="CLEAN_WHITE">Clean White</option>
              <option value="PARENTLEDGER_BLUE">ParentLedger Blue</option>
              <option value="BOLD_CREATOR">Bold Creator</option>
              <option value="MINIMAL_LOWER_THIRD">Minimal Lower Third</option>
              <option value="HIGHLIGHTED_KEYWORDS">Highlighted Keywords</option>
              <option value="TEXT_MESSAGE_STYLE">Text Message Style</option>
            </select>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save brand settings"}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Feature toggles</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-[#5D6D7E]">
            Script generation may only mention enabled features.
          </p>
          {brand.features.map((feature, index) => (
            <div key={feature.key} className="flex items-center justify-between rounded-xl border border-[#E5EEF5] px-4 py-3">
              <div>
                <div className="font-medium">{feature.label}</div>
                <div className="text-xs text-[#5D6D7E]">{feature.key}</div>
              </div>
              <Switch
                checked={feature.enabled}
                onCheckedChange={(checked) => {
                  const features = [...brand.features];
                  features[index] = { ...feature, enabled: checked };
                  setBrand({ ...brand, features });
                }}
              />
            </div>
          ))}
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save brand settings"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
