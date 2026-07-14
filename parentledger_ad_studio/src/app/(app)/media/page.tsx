"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

const CATEGORIES = [
  "APP_SCREENSHOTS",
  "SCREEN_RECORDINGS",
  "LOGOS",
  "ICONS",
  "BACKGROUNDS",
  "RECEIPTS",
  "CALENDAR",
  "MESSAGES",
  "EXPENSES",
  "DOCUMENTS",
  "EXCHANGE_CHECK_IN",
  "OTHER",
];

export default function MediaPage() {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [uploading, setUploading] = useState(false);
  const [redactionAck, setRedactionAck] = useState(false);

  const { data, refetch } = useQuery({
    queryKey: ["media", q, category],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (category) params.set("category", category);
      const res = await fetch(`/api/media?${params}`);
      return res.json();
    },
  });

  async function onUpload(file: File) {
    if (!redactionAck) {
      toast.error("Confirm the redaction checklist before uploading");
      return;
    }
    setUploading(true);
    const form = new FormData();
    form.append("file", file);
    form.append("category", category || "OTHER");
    form.append("redacted", "true");
    form.append("tags", "upload");
    const res = await fetch("/api/media", { method: "POST", body: form });
    setUploading(false);
    if (!res.ok) {
      const json = await res.json();
      toast.error(json.error || "Upload failed");
      return;
    }
    toast.success("Uploaded");
    refetch();
  }

  async function remove(id: string) {
    if (!confirm("Delete this media asset?")) return;
    await fetch(`/api/media?id=${id}`, { method: "DELETE" });
    refetch();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[#148F77]">Media Library</p>
        <h1 className="h-display text-4xl">Assets</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Upload</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-xl bg-[#FEF9E7] p-4 text-sm text-[#7D6608]">
            Redaction checklist before upload: remove parent names, child names, phone numbers,
            addresses, schools, case numbers, and identifying profile photos. Prefer fictional or
            redacted screenshots. Default AI generation uses textual descriptions — do not send
            private screenshot contents to AI unless you intentionally enable visual analysis later.
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={redactionAck}
              onChange={(e) => setRedactionAck(e.target.checked)}
            />
            I confirm this media is fictional or redacted.
          </label>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-2">
              <Label>Category</Label>
              <select
                className="h-11 w-full rounded-xl border border-[#D6EAF8] px-3"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">All / Other</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>File</Label>
              <Input
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.mp4,.mov,.mp3,.wav,.svg"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUpload(file);
                }}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex gap-3">
        <Input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {(data?.assets || []).map(
          (asset: {
            id: string;
            originalName: string;
            category: string;
            mimeType: string;
            width?: number;
            height?: number;
            url: string;
            isBrandAsset: boolean;
          }) => (
            <Card key={asset.id}>
              <CardContent className="space-y-3 p-4">
                <div className="aspect-video overflow-hidden rounded-xl bg-[#F4F8FB]">
                  {asset.mimeType.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={asset.url} alt={asset.originalName} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-[#5D6D7E]">
                      {asset.mimeType}
                    </div>
                  )}
                </div>
                <div className="font-medium">{asset.originalName}</div>
                <div className="flex flex-wrap gap-2">
                  <Badge>{asset.category}</Badge>
                  {asset.isBrandAsset ? <Badge variant="success">Brand</Badge> : null}
                </div>
                <div className="text-xs text-[#5D6D7E]">
                  {asset.width && asset.height ? `${asset.width}×${asset.height}` : "—"}
                </div>
                <Button size="sm" variant="destructive" onClick={() => remove(asset.id)}>
                  Delete
                </Button>
              </CardContent>
            </Card>
          ),
        )}
      </div>
    </div>
  );
}
