import { CircleAlert, FileText, History } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  STATUS_LABELS,
  STATUS_TONES,
  effectiveStatus,
  formatBytes,
  missingCategories,
  type DocumentCategory,
  type EmployeeDocument,
} from "@/lib/documents";
import { formatDate, formatDateTime } from "@/lib/format";
import type { DocumentEvent } from "./data";
import { AccessHistory, DocumentFileActions, DraftActions, ReplaceButton, ReviewActions, UploadPanel } from "./document-actions";
import type { Evidence } from "./upload-form";

const EVENT_LABELS: Record<string, string> = {
  uploaded: "Uploaded",
  submitted: "Submitted",
  review_started: "Review started",
  approved: "Approved",
  rejected: "Rejected",
  replacement_requested: "Replacement requested",
  superseded: "Superseded",
  details_changed: "Details changed",
  imported: "Imported",
};

export type WorkspaceAccess = {
  /** The signed-in person is this employee. */
  self: boolean;
  /** May upload for this employee as a manager (documents.upload). */
  upload: boolean;
  /** May review (documents.review); the database still blocks reviewing your own. */
  review: boolean;
  /** May see restricted categories. */
  restricted: boolean;
  /** May see who opened each document (audit.view). */
  audit?: boolean;
  userId: string;
};

export function DocumentsWorkspace({
  organisationId,
  employeeId,
  employeeUserId,
  timezone,
  today,
  categories,
  documents,
  events,
  names,
  evidence,
  access,
}: {
  organisationId: string;
  employeeId: string;
  employeeUserId: string | null;
  timezone: string;
  today: string;
  categories: DocumentCategory[];
  documents: EmployeeDocument[];
  events: DocumentEvent[];
  names: Record<string, string | null>;
  evidence: Evidence[];
  access: WorkspaceAccess;
}) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const uploadable = categories.filter(
    (c) => c.active && ((access.self && c.employee_can_upload) || (access.upload && (!c.restricted || access.restricted))),
  );
  const visibleCategories = categories.filter(
    (c) => (access.self && c.employee_can_view) || (!access.self && (!c.restricted || access.restricted)) || documents.some((d) => d.category_id === c.id),
  );
  const missing = missingCategories(categories, documents, today).filter((c) => visibleCategories.includes(c));
  const who = (id: string | null) =>
    !id ? "someone" : id === access.userId ? "you" : (names[id] ?? (id === employeeUserId ? "the employee" : "a manager"));

  const sections = visibleCategories
    .map((c) => ({ c, docs: documents.filter((d) => d.category_id === c.id) }))
    .filter((s) => s.docs.length || s.c.active);
  const withDocs = sections.filter((s) => s.docs.length);
  const empty = sections.filter((s) => !s.docs.length);

  return (
    <div className="grid gap-6">
      {missing.length > 0 && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertDescription>
            Missing required documents: {missing.map((c) => c.name).join(", ")}.
          </AlertDescription>
        </Alert>
      )}

      {uploadable.length > 0 && (
        <UploadPanel organisationId={organisationId} employeeId={employeeId} categories={uploadable} evidence={evidence} />
      )}

      {withDocs.length === 0 && (
        <p className="text-sm text-muted-foreground">No documents yet.</p>
      )}

      {withDocs.map(({ c, docs }) => {
        const current = docs.filter((d) => d.status !== "superseded");
        const previous = docs.filter((d) => d.status === "superseded");
        return (
          <Card key={c.id}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <FileText className="size-4 text-primary" aria-hidden /> {c.name}
                {c.required && <StatusBadge tone="neutral">Required</StatusBadge>}
                {c.restricted && <StatusBadge tone="neutral">Restricted</StatusBadge>}
              </CardTitle>
              {c.description && <CardDescription>{c.description}</CardDescription>}
            </CardHeader>
            <CardContent className="grid gap-3">
              {current.map((d) => {
                const st = effectiveStatus(d, c.reminder_days, today);
                const docEvents = events.filter((e) => e.document_id === d.id);
                const replacementWaiting = docs.some((x) => x.replaces_id === d.id && ["draft", "submitted", "under_review"].includes(x.status));
                const canReplace =
                  !replacementWaiting &&
                  ["approved", "rejected"].includes(d.status) &&
                  c.active &&
                  ((access.self && c.employee_can_upload) || (access.upload && (!c.restricted || access.restricted)));
                return (
                  <div key={d.id} id={`doc-${d.id}`} className="grid gap-2 rounded-lg border p-3 text-sm scroll-mt-20">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="grid gap-0.5">
                        <span className="font-medium break-all">
                          {d.file_name} <span className="font-normal text-muted-foreground">· v{d.version} · {formatBytes(d.size_bytes)}</span>
                        </span>
                        <span className="text-muted-foreground">
                          {[
                            d.issued_on && `Issued ${formatDate(d.issued_on)}`,
                            c.expiry_rule !== "none" && (d.expires_on ? `Expires ${formatDate(d.expires_on)}` : "No expiry date"),
                            d.reference_number && `Ref ${d.reference_number}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        <span className="text-muted-foreground">
                          {d.source_path ? "Imported" : "Uploaded"} by {who(d.uploaded_by)} on {formatDateTime(d.uploaded_at, timezone)}
                        </span>
                      </div>
                      <StatusBadge tone={STATUS_TONES[st]}>{STATUS_LABELS[st]}</StatusBadge>
                    </div>
                    {d.source_path && (
                      <p className="text-muted-foreground">
                        From another system: <span className="break-all">{d.source_path}</span>.{" "}
                        {d.status === "imported" &&
                          "Check it's the right person, category and dates before verifying. It hasn't been scanned for malware; its file type was checked."}
                      </p>
                    )}
                    {d.notes && <p className="whitespace-pre-wrap text-muted-foreground">{d.notes}</p>}
                    {d.review_reason && ["rejected", "approved"].includes(d.status) && (
                      <p className={d.status === "rejected" ? "text-destructive" : "text-muted-foreground"}>
                        {d.status === "rejected" ? "Not accepted: " : "Review note: "}
                        {d.review_reason}
                      </p>
                    )}
                    {d.replacement_requested_at && (
                      <p className="text-[oklch(0.45_0.1_70)]">New version requested: {d.replacement_reason}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <DocumentFileActions id={d.id} name={d.file_name} />
                      {d.status === "draft" && d.uploaded_by === access.userId && <DraftActions doc={d} />}
                      {/* Reviews happen on the employee's page; never on your own profile. */}
                      {access.review && !access.self && d.status !== "draft" && (
                        <ReviewActions doc={d} replacementWaiting={replacementWaiting} />
                      )}
                      {canReplace && <ReplaceButton doc={d} organisationId={organisationId} category={c} evidence={evidence} />}
                    </div>
                    {access.audit && d.status !== "draft" && <AccessHistory id={d.id} />}
                    {docEvents.length > 0 && (
                      <details className="text-muted-foreground">
                        <summary className="flex cursor-pointer items-center gap-1 text-xs">
                          <History className="size-3" aria-hidden /> History
                        </summary>
                        <ol className="mt-2 grid gap-1 border-l pl-3 text-xs">
                          {docEvents.map((e) => (
                            <li key={e.id}>
                              {formatDateTime(e.created_at, timezone)} · {EVENT_LABELS[e.action] ?? e.action} by {who(e.actor_user_id)}
                              {e.reason && ` · ${e.reason}`}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </div>
                );
              })}
              {previous.length > 0 && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground">Previous versions ({previous.length})</summary>
                  <ul className="mt-2 grid gap-2">
                    {previous.map((d) => (
                      <li key={d.id} id={`doc-${d.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed p-2">
                        <span>
                          v{d.version} · {d.file_name}{" "}
                          <span className="text-muted-foreground">
                            · replaced {formatDate(d.superseded_at?.slice(0, 10))}
                          </span>
                        </span>
                        <span className="flex flex-wrap gap-2">
                          <DocumentFileActions id={d.id} name={d.file_name} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </CardContent>
          </Card>
        );
      })}

      {empty.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing uploaded yet for: {empty.map((s) => s.c.name).join(", ")}.
        </p>
      )}
      {byId.size === 0 && <p className="text-sm text-muted-foreground">No document categories are set up.</p>}
    </div>
  );
}
