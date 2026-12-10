"use client";

import { ROLE_TEMPLATES } from "@/lib/auth/role-templates";
import { useActionState, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Eye, LockKeyhole, ShieldAlert, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import type { Permission } from "@/lib/auth/permissions";
import { groupByModule, type PermissionInfo } from "@/lib/auth/role-utils";
import { visibleNav, WORKER_TABS } from "@/components/app-shell/nav";
import {
  createRole,
  duplicateRole,
  setRoleActive,
  setRolePermissions,
  updateRole,
} from "./actions";

// ---------------------------------------------------------------- create

export function CreateRoleForm({
  roles,
}: {
  roles: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState(createRole, undefined);
  return (
    <form action={action} className="grid gap-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="role-name"
          label="Name"
          error={fieldError(state, "name")}
        >
          <Input
            name="name"
            placeholder="e.g. House manager"
            maxLength={60}
            required
          />
        </FormField>
        <FormField
          id="role-base"
          label="Uses"
          hint="Manager workspace: roster, records and settings their permissions allow. Worker app: their own shifts on a phone."
          error={fieldError(state, "base_role")}
        >
          <NativeSelect name="base_role" defaultValue="coordinator">
            <option value="coordinator">Manager workspace</option>
            <option value="support_worker">Worker app</option>
          </NativeSelect>
        </FormField>
      </div>
      <FormField
        id="role-description"
        label="Description (optional)"
        error={fieldError(state, "description")}
      >
        <Textarea
          name="description"
          rows={2}
          maxLength={300}
          placeholder="What this role is for"
        />
      </FormField>
      <FormField
        id="role-copy"
        label="Start from"
        hint="Copies a template's or another role's permissions (only ones you hold yourself). You can change them next."
      >
        <NativeSelect name="copy_from" defaultValue="">
          <option value="">No permissions (choose them next)</option>
          <optgroup label="Templates">
            {ROLE_TEMPLATES.map((t) => (
              <option key={t.key} value={`template:${t.key}`}>
                {t.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Your roles">
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </optgroup>
        </NativeSelect>
      </FormField>
      <FormFeedback state={state} />
      <div>
        <SubmitButton pending={pending}>Create role</SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- details

export function RoleDetailsForm({
  roleId,
  name,
  description,
  canRename,
}: {
  roleId: string;
  name: string;
  description: string | null;
  canRename: boolean;
}) {
  const [state, action, pending] = useActionState(
    updateRole.bind(null, roleId),
    undefined,
  );
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormField
        id="role-name"
        label="Name"
        hint={canRename ? undefined : "Built-in roles keep their name."}
        error={fieldError(state, "name")}
      >
        <Input
          name="name"
          defaultValue={name}
          readOnly={!canRename}
          maxLength={60}
          required
        />
      </FormField>
      <FormField
        id="role-description"
        label="Description"
        error={fieldError(state, "description")}
      >
        <Textarea
          name="description"
          defaultValue={description ?? ""}
          rows={2}
          maxLength={300}
        />
      </FormField>
      <FormFeedback state={state} />
      <div>
        <SubmitButton pending={pending}>Save details</SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- actions

export function RoleActions({
  roleId,
  name,
  active,
  isSystem,
  memberCount,
}: {
  roleId: string;
  name: string;
  active: boolean;
  isSystem: boolean;
  memberCount: number;
}) {
  const router = useRouter();
  const [copyName, setCopyName] = useState(`${name} (copy)`);
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmDialog
        trigger={<Button variant="outline">Duplicate</Button>}
        title={`Duplicate ${name}`}
        description="Creates a new custom role with the same permissions. Nobody is moved to it."
        confirmLabel="Duplicate"
        onConfirm={async () => {
          const r = await duplicateRole(roleId, copyName);
          if (r.error) toast.error(r.error);
          else if (r.data?.id) router.push(`/settings/roles/${r.data.id}`);
        }}
      >
        <FormField id="copy-name" label="New role name">
          <Input
            value={copyName}
            onChange={(e) => setCopyName(e.target.value)}
            maxLength={60}
          />
        </FormField>
      </ConfirmDialog>
      {!isSystem &&
        (active ? (
          <ConfirmDialog
            trigger={
              <Button variant="outline" disabled={pending}>
                Deactivate
              </Button>
            }
            title={`Deactivate ${name}?`}
            description={
              memberCount > 0
                ? `${memberCount} ${memberCount === 1 ? "person has" : "people have"} this role. Move them to another role first.`
                : "It can no longer be given to anyone. You can reactivate it later."
            }
            confirmLabel="Deactivate"
            destructive
            onConfirm={async () => {
              const r = await setRoleActive(roleId, false);
              if (r.error) toast.error(r.error);
              else toast.success("Role deactivated");
            }}
          />
        ) : (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await setRoleActive(roleId, true);
                if (r.error) toast.error(r.error);
                else toast.success("Role reactivated");
              })
            }
          >
            Reactivate
          </Button>
        ))}
    </div>
  );
}

// ---------------------------------------------------------------- matrix + preview

export function PermissionMatrix({
  roleId,
  roleName,
  baseRole,
  catalogue,
  initial,
  grantable,
  lockedReason,
}: {
  roleId: string;
  roleName: string;
  baseRole: "administrator" | "coordinator" | "support_worker";
  catalogue: PermissionInfo[];
  initial: Permission[];
  /** Permissions this editor may add or remove (the database checks again). */
  grantable: Permission[];
  /** When set, the matrix is read-only and this explains why. */
  lockedReason: string | null;
}) {
  const [selected, setSelected] = useState<Set<Permission>>(
    () => new Set(initial),
  );
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState<Set<Permission>>(() => new Set(initial));
  const groups = useMemo(() => groupByModule(catalogue), [catalogue]);
  const canEdit = (k: Permission) => !lockedReason && grantable.includes(k);
  const byKey = useMemo(
    () => new Map(catalogue.map((p) => [p.key, p])),
    [catalogue],
  );

  const added = [...selected].filter((k) => !saved.has(k));
  const removed = [...saved].filter((k) => !selected.has(k));
  const dirty = added.length + removed.length > 0;

  const toggle = (k: Permission, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });
  const setGroup = (keys: Permission[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (!canEdit(k)) continue;
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });

  const save = () =>
    start(async () => {
      const keys = [...selected];
      const r = await setRolePermissions(roleId, keys);
      if (r.error) toast.error(r.error);
      else {
        setSaved(new Set(keys));
        toast.success(r.message ?? "Saved");
      }
    });

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
      <div className="grid gap-4">
        {lockedReason && (
          <p className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
            <LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden />
            {lockedReason}
          </p>
        )}
        {groups.map((g) => {
          const keys = g.permissions.map((p) => p.key);
          const editable = keys.filter(canEdit);
          const allOn = keys.every((k) => selected.has(k));
          return (
            <fieldset key={g.module} className="rounded-lg border">
              <legend className="sr-only">{g.module}</legend>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
                <h3 className="font-medium" aria-hidden>
                  {g.module}
                </h3>
                {editable.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setGroup(editable, !allOn)}
                  >
                    {allOn ? "Clear all" : "Select all"}
                    <span className="sr-only"> in {g.module}</span>
                  </Button>
                )}
              </div>
              <ul className="divide-y">
                {g.permissions.map((p) => {
                  const id = `perm-${p.key}`;
                  const disabled = !canEdit(p.key);
                  return (
                    <li
                      key={p.key}
                      className="flex items-start gap-3 px-4 py-3"
                    >
                      <input
                        id={id}
                        type="checkbox"
                        className="mt-1 size-4 shrink-0 accent-primary"
                        checked={selected.has(p.key)}
                        disabled={disabled}
                        onChange={(e) => toggle(p.key, e.target.checked)}
                        aria-describedby={`${id}-desc`}
                      />
                      <div className="grid gap-0.5">
                        <label
                          htmlFor={id}
                          className="flex flex-wrap items-center gap-2 text-sm font-medium"
                        >
                          {p.label}
                          {p.sensitive && (
                            <Badge variant="outline" className="gap-1">
                              <ShieldAlert className="size-3" aria-hidden />{" "}
                              Sensitive
                            </Badge>
                          )}
                          {p.selfService && (
                            <Badge variant="secondary">Self-service</Badge>
                          )}
                        </label>
                        <p
                          id={`${id}-desc`}
                          className="text-sm text-muted-foreground"
                        >
                          {p.description}
                          {disabled &&
                            !lockedReason &&
                            " You can't grant this because you don't hold it yourself."}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          );
        })}
        {!lockedReason && (
          <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 shadow-sm">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {dirty
                ? `${added.length} to add, ${removed.length} to remove`
                : "No unsaved changes"}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!dirty || pending}
                onClick={() => setSelected(new Set(saved))}
              >
                Undo changes
              </Button>
              <ConfirmDialog
                trigger={
                  <Button disabled={!dirty || pending}>Save permissions</Button>
                }
                title={`Change what ${roleName} can do?`}
                description="Everyone with this role gets the new permissions the next time they load a page."
                confirmLabel="Save permissions"
                onConfirm={save}
              >
                <div className="grid max-h-64 gap-3 overflow-y-auto text-sm">
                  {added.length > 0 && (
                    <div>
                      <p className="font-medium">Adds</p>
                      <ul className="list-disc pl-5">
                        {added.map((k) => (
                          <li key={k}>
                            {byKey.get(k)?.label}
                            {byKey.get(k)?.sensitive && " (sensitive)"}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {removed.length > 0 && (
                    <div>
                      <p className="font-medium">Removes</p>
                      <ul className="list-disc pl-5">
                        {removed.map((k) => (
                          <li key={k}>{byKey.get(k)?.label}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </ConfirmDialog>
            </div>
          </div>
        )}
      </div>
      <RolePreview
        roleName={roleName}
        baseRole={baseRole}
        permissions={[...selected]}
        catalogue={catalogue}
      />
    </div>
  );
}

/**
 * "Preview as role": what someone with this role would see, computed from the
 * permissions on screen. It never signs anyone in as the role or changes the
 * viewer's own access.
 */
function RolePreview({
  roleName,
  baseRole,
  permissions,
  catalogue,
}: {
  roleName: string;
  baseRole: "administrator" | "coordinator" | "support_worker";
  permissions: Permission[];
  catalogue: PermissionInfo[];
}) {
  const holder = { permissions };
  const menu = visibleNav(holder.permissions);
  const can = catalogue.filter((p) => permissions.includes(p.key));
  const worker = baseRole === "support_worker";
  return (
    <aside
      className="grid content-start gap-4 rounded-lg border p-4 xl:sticky xl:top-4"
      aria-labelledby="preview-title"
    >
      <div className="grid gap-1">
        <h3 id="preview-title" className="flex items-center gap-2 font-medium">
          <Eye className="size-4" aria-hidden /> Preview as {roleName}
        </h3>
        <p className="text-xs text-muted-foreground">
          Updates as you tick boxes. It shows what this role would see; your own
          access does not change.
        </p>
      </div>
      <div className="grid gap-1.5 text-sm">
        <p className="font-medium">Experience</p>
        <p className="flex items-center gap-2 text-muted-foreground">
          {worker ? (
            <>
              <Smartphone className="size-4" aria-hidden /> Worker app, with
              tabs: {WORKER_TABS.map((t) => t.label).join(", ")}
            </>
          ) : (
            "Manager workspace"
          )}
        </p>
      </div>
      <div className="grid gap-1.5 text-sm">
        <p className="font-medium">Menu</p>
        <ul className="grid gap-1">
          {menu.map((e) => {
            const Icon = e.icon;
            return (
              <li
                key={e.kind === "link" ? e.href : e.id}
                className="grid gap-0.5 text-muted-foreground"
              >
                <span className="flex items-center gap-2">
                  <Icon className="size-4" aria-hidden /> {e.label}
                </span>
                {e.kind === "group" && (
                  <span className="pl-6 text-xs">
                    {e.children.map((c) => c.label).join(", ")}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <div className="grid gap-1.5 text-sm">
        <p className="font-medium">Can</p>
        {can.length ? (
          <ul className="grid gap-1 text-muted-foreground">
            {can.map((p) => (
              <li key={p.key}>{p.label}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            Only their own profile, notifications and anything assigned to them.
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Everyone can always see their own profile and notifications. Workers
        only ever see shifts assigned to them and the participants on those
        shifts.
      </p>
    </aside>
  );
}
