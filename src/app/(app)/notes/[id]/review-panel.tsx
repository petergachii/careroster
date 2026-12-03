"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { reviewNote } from "../actions";

export function ReviewPanel({ noteId }: { noteId: string }) {
  const [comment, setComment] = useState("");
  const [pending, start] = useTransition();
  const act = (decision: "approve" | "return") =>
    start(async () => {
      const r = await reviewNote({ noteId, decision, comment });
      if (r.error) toast.error(r.error);
      else toast.success(r.message);
    });
  return (
    <div className="grid gap-3">
      <FormField id="review-comment" label="Comment" hint="Required when returning: say exactly what needs clarifying.">
        <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending} onClick={() => act("approve")}>
          Approve
        </Button>
        <Button variant="outline" disabled={pending || comment.trim().length < 5} onClick={() => act("return")}>
          Return for clarification
        </Button>
      </div>
    </div>
  );
}
