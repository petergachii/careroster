"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { runStep, type StepKind } from "../actions";

/**
 * Runs checking, importing or rolling back in chunks. Progress comes from
 * the database: the next row to check, or how many rows are left. Leaving the page
 * pauses it; opening the import again carries on where it stopped.
 */
export function StepRunner({
  batchId,
  kind,
  total,
  done: initialDone = 0,
  label,
  reason,
}: {
  batchId: string;
  kind: StepKind;
  total: number;
  done?: number;
  label: string;
  reason?: string;
}) {
  const router = useRouter();
  const [processed, setProcessed] = useState(initialDone);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const running = useRef(false);

  useEffect(() => {
    if (running.current) return;
    running.current = true;
    let cancelled = false;
    (async () => {
      let cursor = 1;
      let count = initialDone;
      for (;;) {
        if (cancelled) return;
        const r = await runStep(batchId, kind, cursor, reason);
        if (!r.ok) {
          setError(r.error ?? "Something went wrong.");
          running.current = false;
          return;
        }
        if (r.done) {
          setProcessed(total);
          router.refresh();
          return;
        }
        if (kind === "validate" && r.next) {
          count = r.next - 1;
          cursor = r.next;
        } else if (typeof r.remaining === "number") {
          count = Math.max(0, total - r.remaining);
        }
        setProcessed(count);
      }
    })();
    return () => {
      cancelled = true;
      running.current = false;
    };
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid gap-2" role="status" aria-live="polite">
      <progress className="upload-progress h-2 w-full" value={processed} max={Math.max(total, 1)} aria-label={label} />
      <p className="text-sm text-muted-foreground">
        {label}: {Math.min(processed, total).toLocaleString("en-AU")} of {total.toLocaleString("en-AU")} rows. Keep this page open.
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription className="grid gap-2">
            <span>{error}</span>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11 justify-self-start sm:min-h-8"
              onClick={() => {
                setError(null);
                setAttempt((a) => a + 1);
              }}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
