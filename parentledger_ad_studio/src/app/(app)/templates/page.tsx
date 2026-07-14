import { TEMPLATE_DEFS } from "@/lib/constants";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default function TemplatesPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[#148F77]">Templates</p>
        <h1 className="h-display text-4xl">Remotion compositions</h1>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {TEMPLATE_DEFS.map((t) => (
          <Card key={t.key}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>{t.name}</CardTitle>
                <Badge>{t.compositionId}</Badge>
              </div>
              <CardDescription>{t.description}</CardDescription>
            </CardHeader>
            <CardContent className="text-sm text-[#5D6D7E]">
              1080×1920 · 30fps · typed composition props · safe-zone friendly captions
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
