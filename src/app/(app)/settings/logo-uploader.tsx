"use client";

import { useRef, useState, useTransition } from "react";
import { ImageUp, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { setOrganisationLogo } from "./actions";

const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/**
 * Uploads straight from the browser to Supabase Storage. Storage policies
 * only accept files under this organisation's folder from its administrators.
 */
export function LogoUploader({ organisationId, currentUrl }: { organisationId: string; currentUrl: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState(currentUrl);
  const [pending, start] = useTransition();

  const upload = (file: File) => {
    const ext = TYPES[file.type];
    if (!ext) return toast.error("Use a PNG, JPG or WebP image.");
    if (file.size > 1024 * 1024) return toast.error("The logo must be 1 MB or smaller.");
    start(async () => {
      const path = `${organisationId}/logo-${Date.now()}.${ext}`;
      const { error } = await createClient().storage.from("organisation-logos").upload(path, file, { contentType: file.type });
      if (error) return void toast.error("Upload failed. Please try again.");
      const r = await setOrganisationLogo(path);
      if (r.error) return void toast.error(r.error);
      setPreview(URL.createObjectURL(file));
      toast.success("Logo updated");
    });
  };

  return (
    <div className="grid gap-4">
      <div className="grid h-32 place-items-center rounded-lg border border-dashed bg-muted/40">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="Organisation logo" className="max-h-24 max-w-[80%] object-contain" />
        ) : (
          <span className="text-sm text-muted-foreground">No logo yet</span>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        aria-label="Choose logo file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f);
          e.target.value = "";
        }}
      />
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => input.current?.click()}>
          {pending ? <Loader2 className="animate-spin" /> : <ImageUp />} {preview ? "Replace" : "Upload"}
        </Button>
        {preview && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await setOrganisationLogo(null);
                if (r.error) return void toast.error(r.error);
                setPreview(null);
              })
            }
          >
            <Trash2 /> Remove
          </Button>
        )}
      </div>
    </div>
  );
}
