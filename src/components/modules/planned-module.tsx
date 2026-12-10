import type { LucideIcon } from "lucide-react";
import { Construction } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * A destination for a module that isn't built yet. It says so plainly, shows
 * no records (real or sample), and lists what the module will do, so nobody
 * mistakes it for a working feature or records something here.
 */
export function PlannedModule({
  title,
  icon: Icon,
  summary,
  planned,
  meanwhile,
  crumb,
}: {
  title: string;
  icon: LucideIcon;
  summary: string;
  planned: string[];
  meanwhile: string;
  crumb: string;
}) {
  return (
    <>
      <PageHeader title={title} description={summary} crumbs={[{ label: crumb }, { label: title }]} />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Construction className="size-4" aria-hidden /> Not available yet
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          <p>
            <strong>{title}</strong> is being built. Nothing can be recorded here yet, and nothing you enter elsewhere appears here.
          </p>
          <div className="grid gap-2">
            <p className="flex items-center gap-2 font-medium">
              <Icon className="size-4" aria-hidden /> What it will do
            </p>
            <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
              {planned.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
          <p className="rounded-md border bg-muted/40 p-3">
            <strong>Until then:</strong> {meanwhile}
          </p>
        </CardContent>
      </Card>
    </>
  );
}
