"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { finishDeletingFiles } from "./remove-actions";

/** Retries deleting files left over from a removal (e.g. after a network error). */
export function FinishDeletingFiles({ count }: { count: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await finishDeletingFiles();
          if (r.error) toast.error(r.error);
          else toast.success(r.message ?? "Done.");
          router.refresh();
        })
      }
    >
      {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
      Finish deleting {count} file{count === 1 ? "" : "s"}
    </Button>
  );
}
