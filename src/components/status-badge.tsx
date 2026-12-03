import { cn } from "@/lib/utils";
import { label, STATUS_TONE, type Tone } from "@/lib/domain";

const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground border-border",
  success: "bg-success/10 text-success border-success/25",
  warning: "bg-warning/15 text-[oklch(0.45_0.1_70)] border-warning/30",
  danger: "bg-destructive/10 text-destructive border-destructive/25",
  info: "bg-primary/10 text-primary border-primary/25",
};

export function StatusBadge({ value, tone, children }: { value?: string; tone?: Tone; children?: React.ReactNode }) {
  const t = tone ?? (value ? STATUS_TONE[value] : undefined) ?? "neutral";
  return (
    <span className={cn("inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONE_CLASS[t])}>
      {children ?? label(value)}
    </span>
  );
}
