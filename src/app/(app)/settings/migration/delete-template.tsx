"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { deleteTemplate } from "./actions";

export function DeleteTemplate({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8">
          Delete<span className="sr-only"> template {name}</span>
        </Button>
      }
      title={`Delete the template "${name}"?`}
      description="Imports already done with it aren't affected."
      confirmLabel="Delete template"
      destructive
      onConfirm={async () => {
        const r = await deleteTemplate(id);
        if (r.ok) toast.success("Template deleted");
        else toast.error(r.error ?? "Couldn't delete the template");
      }}
    />
  );
}
