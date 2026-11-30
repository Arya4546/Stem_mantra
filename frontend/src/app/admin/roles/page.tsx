"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, KeyRound, Lock, Pencil, Plus, ShieldCheck, Trash2, Users } from "lucide-react";
import { ApiError, adminApi } from "@/lib/admin-api";
import { cn } from "@/lib/utils";
import { useAdmin, type Scope } from "@/components/admin/AdminShell";
import { holds, withinMyAccess, type CatalogueModule, type RoleRow } from "@/components/admin/access";
import type { FieldErrors } from "@/components/admin/format";
import { Badge, Button, Card, ConfirmDialog, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea } from "@/components/admin/ui";

type Grants = Record<string, Scope>;

// ── Permission rules (the server checks the same ones) ───────────────────────

const covers = (a: Scope, b: Scope) => a === "all" || a === b;

/** Tick / untick an action, keeping the set valid: actions need View, View must reach as far as its actions. */
function toggle(grants: Grants, mod: CatalogueModule, action: string, on: boolean): Grants {
  const next = { ...grants };
  const key = `${mod.key}.${action}`;
  const scopedAction = mod.actions.find((a) => a.key === action)?.scoped;
  if (!on) {
    delete next[key];
    if (action === "view") for (const a of mod.actions) delete next[`${mod.key}.${a.key}`];
  } else {
    const view = next[`${mod.key}.view`];
    next[key] = scopedAction && view ? view : "all";
    if (action !== "view" && !view) next[`${mod.key}.view`] = "all";
  }
  return withRoleView(next);
}

/** Change the scope of one action; View widens if needed, narrower View narrows its actions. */
function rescope(grants: Grants, mod: CatalogueModule, action: string, scope: Scope): Grants {
  const next = { ...grants, [`${mod.key}.${action}`]: scope };
  const viewKey = `${mod.key}.view`;
  if (action === "view") {
    for (const a of mod.actions) {
      const k = `${mod.key}.${a.key}`;
      if (a.key !== "view" && a.scoped && next[k] && !covers(scope, next[k])) next[k] = scope;
    }
  } else if (next[viewKey] && !covers(next[viewKey], scope)) {
    next[viewKey] = "all";
  }
  return next;
}

/** Managing users or roles needs to see the roles. */
function withRoleView(g: Grants): Grants {
  const needs = Object.keys(g).some((k) => (k.startsWith("users.") && k !== "users.view") || k === "roles.manage");
  return needs && !g["roles.view"] ? { ...g, "roles.view": "all" } : g;
}

// ── Editor ──────────────────────────────────────────────────────────────────

function RoleEditor({
  open,
  initial,
  catalogue,
  onClose,
  onSaved,
}: {
  open: boolean;
  initial: { id?: string; name: string; description: string; permissions: Grants } | null;
  catalogue: CatalogueModule[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { user: me } = useAdmin();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [grants, setGrants] = useState<Grants>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !initial) return;
    setName(initial.name);
    setDescription(initial.description);
    setGrants(initial.permissions);
    setErrors({});
  }, [open, initial]);

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const body = { name, description, permissions: grants };
      if (initial?.id) await adminApi.patch(`/admin/roles/${initial.id}`, body);
      else await adminApi.post("/admin/roles", body);
      toast.success(initial?.id ? "Role saved — applies to its users right away" : "Role created");
      onSaved();
      onClose();
    } catch (err) {
      const apiErr = err as ApiError;
      setErrors(apiErr.fieldErrors);
      toast.error(apiErr.message);
    } finally {
      setSaving(false);
    }
  };

  const count = Object.keys(grants).length;
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={initial?.id ? `Edit role: ${initial.name}` : "New role"}
      description="Tick what this role may do. Changes apply to everyone with the role on their next click."
      size="xl"
      footer={
        <>
          <span className="mr-auto self-center text-sm text-slate-500">{count} permission{count === 1 ? "" : "s"}</span>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving} onClick={() => void save()} disabled={name.trim().length < 2}>
            {initial?.id ? "Save role" : "Create role"}
          </Button>
        </>
      }
    >
      <div className="grid sm:grid-cols-2 gap-4 mb-5">
        <Field label="Name" htmlFor="r-name" error={errors.name} required>
          <Input id="r-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Blog writer" invalid={!!errors.name} />
        </Field>
        <Field label="Description" htmlFor="r-desc" error={errors.description}>
          <Textarea id="r-desc" rows={1} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="What is this role for?" />
        </Field>
      </div>

      {errors.permissions || Object.keys(errors).some((k) => k.startsWith("permissions.")) ? (
        <p className="mb-3 text-sm font-semibold text-red-600">{errors.permissions ?? Object.entries(errors).find(([k]) => k.startsWith("permissions."))?.[1]}</p>
      ) : null}

      <div className="space-y-3">
        {catalogue.map((mod) => {
          const viewOn = Boolean(grants[`${mod.key}.view`]);
          return (
            <div key={mod.key} className={cn("rounded-xl border p-3 sm:p-4 transition-colors", viewOn ? "border-orange-200 bg-orange-50/40" : "border-slate-200")}>
              <div className="flex flex-col lg:flex-row lg:items-start gap-3">
                <div className="lg:w-56 flex-shrink-0">
                  <p className="font-semibold text-slate-900">{mod.label}</p>
                  <p className="text-xs text-slate-500 leading-snug">{mod.description}</p>
                </div>
                <div className="flex flex-wrap gap-2 flex-1">
                  {mod.actions.map((a) => {
                    const key = `${mod.key}.${a.key}`;
                    const on = Boolean(grants[key]);
                    // You can't hand out what you don't have (the server refuses it too).
                    const mine = holds(me, key);
                    const showScope = on && a.scoped && mod.scopes;
                    return (
                      <div key={key} className={cn("rounded-lg border bg-white px-3 py-2 min-w-[130px]", on ? "border-orange-300" : "border-slate-200", !mine && !on && "opacity-50")}>
                        <label className={cn("flex items-center gap-2 text-sm font-medium", mine ? "cursor-pointer" : "cursor-not-allowed")}>
                          <input
                            type="checkbox"
                            className="w-4 h-4 accent-orange-500"
                            checked={on}
                            disabled={!mine && !on}
                            onChange={(e) => setGrants(toggle(grants, mod, a.key, e.target.checked))}
                          />
                          {a.label}
                        </label>
                        {showScope && (
                          <Select
                            size="sm"
                            value={grants[key]}
                            onChange={(e) => setGrants(rescope(grants, mod, a.key, e.target.value as Scope))}
                            className="mt-1.5"
                            aria-label={`${mod.label} ${a.label} scope`}
                          >
                            {mod.scopes!.map((s) => (
                              <option key={s.key} value={s.key} disabled={!holds(me, key, s.key)}>
                                {s.label}
                              </option>
                            ))}
                          </Select>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
        <div className="rounded-xl border border-dashed border-slate-300 p-3 sm:p-4 flex items-center gap-3 text-sm text-slate-500">
          <Lock className="w-4 h-4 flex-shrink-0" /> The audit log is visible only to the Super Admin role and can’t be granted.
        </div>
      </div>
    </Modal>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────

function summary(role: RoleRow, catalogue: CatalogueModule[]): string {
  if (role.isSuperAdmin) return "Everything, including users, roles and the audit log";
  const mods = catalogue.filter((m) => role.permissions[`${m.key}.view`]).map((m) => {
    const writes = m.actions.filter((a) => a.key !== "view" && role.permissions[`${m.key}.${a.key}`]).length;
    const scope = role.permissions[`${m.key}.view`];
    const scopeLabel = scope !== "all" ? ` (${m.scopes?.find((s) => s.key === scope)?.label.toLowerCase() ?? scope})` : "";
    return `${m.label}${writes ? "" : " (view)"}${scopeLabel}`;
  });
  return mods.length ? mods.join(" · ") : "No access yet";
}

export default function RolesPage() {
  const { user: me, can } = useAdmin();
  const [roles, setRoles] = useState<RoleRow[] | null>(null);
  const [catalogue, setCatalogue] = useState<CatalogueModule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ open: boolean; initial: { id?: string; name: string; description: string; permissions: Grants } | null }>({ open: false, initial: null });
  const [deleting, setDeleting] = useState<RoleRow | null>(null);
  const canManage = can("roles.manage");

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([adminApi.get<RoleRow[]>("/admin/roles"), adminApi.get<CatalogueModule[]>("/admin/roles/catalogue")]);
      setRoles(r.data);
      setCatalogue(c.data);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error && !roles) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!roles) return <LoadingBlock />;

  const editable = (r: RoleRow) => canManage && !r.isSuperAdmin && (me.role.isSuperAdmin || (r.id !== me.role.id && withinMyAccess(me, r)));

  return (
    <div>
      <PageHeader
        title="Roles & permissions"
        description="A role is a set of permissions. Give each user one role. Edits apply immediately to everyone who has it."
        actions={
          canManage && (
            <Button icon={<Plus className="w-4 h-4" />} onClick={() => setEditor({ open: true, initial: { name: "", description: "", permissions: {} } })}>
              New role
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {roles.map((r) => (
          <Card key={r.id} className="p-5 flex flex-col">
            <div className="flex items-start gap-3">
              <span className={cn("w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0", r.isSuperAdmin ? "bg-violet-100 text-violet-600" : "bg-orange-50 text-orange-600")}>
                {r.isSuperAdmin ? <ShieldCheck className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-900 flex items-center gap-2 flex-wrap">
                  {r.name}
                  {r.isSuperAdmin && <Badge tone="purple">Locked</Badge>}
                  {r.id === me.role.id && <Badge tone="blue">Your role</Badge>}
                </p>
                {r.description && <p className="text-sm text-slate-500 mt-0.5">{r.description}</p>}
              </div>
            </div>
            <p className="text-xs text-slate-600 mt-4 leading-relaxed flex-1">{summary(r, catalogue)}</p>
            <div className="flex items-center gap-1 mt-4 pt-3 border-t border-slate-100">
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 mr-auto">
                <Users className="w-3.5 h-3.5" /> {r.userCount} user{r.userCount === 1 ? "" : "s"}
              </span>
              {editable(r) && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Pencil className="w-4 h-4" />}
                  onClick={() => setEditor({ open: true, initial: { id: r.id, name: r.name, description: r.description ?? "", permissions: r.permissions } })}
                >
                  Edit
                </Button>
              )}
              {canManage && !r.isSuperAdmin && withinMyAccess(me, r) && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Copy className="w-4 h-4" />}
                  onClick={() => setEditor({ open: true, initial: { name: `${r.name} (copy)`.slice(0, 60), description: r.description ?? "", permissions: r.permissions } })}
                >
                  Duplicate
                </Button>
              )}
              {editable(r) && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="hover:text-red-600 hover:bg-red-50"
                  icon={<Trash2 className="w-4 h-4" />}
                  disabled={r.userCount > 0}
                  title={r.userCount > 0 ? "Give its users another role first" : undefined}
                  onClick={() => setDeleting(r)}
                  aria-label={`Delete ${r.name}`}
                />
              )}
            </div>
          </Card>
        ))}
      </div>

      <RoleEditor open={editor.open} initial={editor.initial} catalogue={catalogue} onClose={() => setEditor({ open: false, initial: null })} onSaved={() => void load()} />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete the role “${deleting?.name ?? ""}”?`}
        description="This can't be undone."
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await adminApi.del(`/admin/roles/${deleting.id}`);
            toast.success("Role deleted");
            await load();
          } catch (err) {
            toast.error((err as Error).message);
            throw err;
          }
        }}
      />
    </div>
  );
}
