"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Copy, KeyRound, LogOut, Mail, MoreHorizontal, Pencil, Search, ShieldCheck, Trash2, UserCheck, UserPlus, UserX, Users } from "lucide-react";
import { ApiError, adminApi } from "@/lib/admin-api";
import { cn } from "@/lib/utils";
import { useAdmin } from "@/components/admin/AdminShell";
import { withinMyAccess, type RoleRow, type UserRow } from "@/components/admin/access";
import { formatDateTime, timeAgo, type FieldErrors } from "@/components/admin/format";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, PaginationBar, Select } from "@/components/admin/ui";
import type { Pagination } from "@/types/site";

const STATUS_TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "invited", label: "Invited" },
  { value: "inactive", label: "Deactivated" },
] as const;

interface LinkResult {
  emailSent: boolean;
  link: string | null;
}

function StatusBadge({ u }: { u: UserRow }) {
  if (u.status === "inactive") return <Badge tone="red">Deactivated</Badge>;
  if (u.status === "invited") return <Badge tone="amber">Invited</Badge>;
  if (u.locked) return <Badge tone="red">Locked</Badge>;
  return <Badge tone="green">Active</Badge>;
}

/** Shown when the email could not be sent and the server returned the link (Super Admin only). */
function LinkDialog({ link, onClose }: { link: string | null; onClose: () => void }) {
  return (
    <Modal open={link !== null} onOpenChange={(o) => !o && onClose()} title="Email could not be sent" description="Share this one-time link with the person directly (it expires and works only once)." size="md">
      <div className="space-y-3">
        <Input readOnly value={link ?? ""} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" aria-label="Sign-in link" />
        <Button
          icon={<Copy className="w-4 h-4" />}
          onClick={() => {
            if (!link) return;
            navigator.clipboard.writeText(link).then(
              () => toast.success("Link copied"),
              () => toast.error("Copy failed — select the text and copy it manually"),
            );
          }}
        >
          Copy link
        </Button>
        <p className="text-xs text-slate-500">Anyone with this link can set the password for this account. Send it only to that person.</p>
      </div>
    </Modal>
  );
}

function UserModal({
  open,
  editing,
  roles,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: UserRow | null;
  roles: RoleRow[];
  onClose: () => void;
  onSaved: (link: string | null) => void;
}) {
  const { user: me } = useAdmin();
  const [form, setForm] = useState({ fullName: "", email: "", roleId: "" });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const assignable = useMemo(() => roles.filter((r) => withinMyAccess(me, r)), [roles, me]);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm(
      editing
        ? { fullName: editing.fullName, email: editing.email, roleId: editing.role.id }
        : { fullName: "", email: "", roleId: assignable.find((r) => !r.isSuperAdmin)?.id ?? "" },
    );
  }, [open, editing, assignable]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      if (editing) {
        await adminApi.patch(`/admin/users/${editing.id}`, { fullName: form.fullName, roleId: form.roleId });
        toast.success("User updated");
        onSaved(null);
      } else {
        const { data, message } = await adminApi.post<LinkResult>("/admin/users", form);
        (data.emailSent ? toast.success : toast.warning)(message);
        onSaved(data.link);
      }
      onClose();
    } catch (err) {
      const apiErr = err as ApiError;
      setErrors(apiErr.fieldErrors);
      toast.error(apiErr.message);
    } finally {
      setSaving(false);
    }
  };

  const selected = roles.find((r) => r.id === form.roleId);
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? "Edit user" : "Invite a user"}
      description={editing ? editing.email : "They get an email with a link to choose their own password."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="user-form" loading={saving} disabled={!form.roleId || form.fullName.trim().length < 2 || (!editing && !form.email)}>
            {editing ? "Save" : "Send invitation"}
          </Button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} className="space-y-4">
        <Field label="Full name" htmlFor="u-name" error={errors.fullName} required>
          <Input id="u-name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} maxLength={100} autoComplete="off" invalid={!!errors.fullName} />
        </Field>
        {!editing && (
          <Field label="Email" htmlFor="u-email" error={errors.email} required>
            <Input id="u-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={150} autoComplete="off" invalid={!!errors.email} />
          </Field>
        )}
        <Field
          label="Role"
          htmlFor="u-role"
          error={errors.roleId}
          required
          hint={assignable.length < roles.length ? "Roles with permissions you don't have can't be assigned by you." : undefined}
        >
          <Select id="u-role" value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })} invalid={!!errors.roleId}>
            <option value="" disabled>
              Choose a role…
            </option>
            {assignable.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        {selected?.description && <p className="text-xs text-slate-500 -mt-2">{selected.description}</p>}
        {selected?.isSuperAdmin && (
          <p className="text-xs font-semibold text-amber-700 bg-amber-50 rounded-lg px-3 py-2">Super Admin has full access, including users, roles and the audit log.</p>
        )}
      </form>
    </Modal>
  );
}

export default function UsersPage() {
  const { user: me, can } = useAdmin();
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<(typeof STATUS_TABS)[number]["value"]>("all");
  const [roleId, setRoleId] = useState("");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<{ open: boolean; editing: UserRow | null }>({ open: false, editing: null });
  const [link, setLink] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "delete" | "deactivate" | "signout"; user: UserRow } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    try {
      const result = await adminApi.get<UserRow[]>("/admin/users", { q: search, status, roleId, page, limit: 25 });
      setRows(result.data);
      setPagination(result.pagination ?? null);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [search, status, roleId, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    adminApi
      .get<RoleRow[]>("/admin/roles")
      .then(({ data }) => setRoles(data))
      .catch(() => undefined);
  }, []);

  /** Mirrors the server's rules, so we only offer actions that will succeed. */
  const manageable = (u: UserRow) => {
    if (u.id === me.id) return false;
    if (u.role.isSuperAdmin && !me.role.isSuperAdmin) return false;
    const role = roles.find((r) => r.id === u.role.id);
    return role ? withinMyAccess(me, role) : me.role.isSuperAdmin;
  };

  const run = async (fn: () => Promise<{ message: string; data?: unknown }>) => {
    try {
      const { message, data } = await fn();
      const result = data as Partial<LinkResult> | undefined;
      if (result && result.emailSent === false) toast.warning(message);
      else toast.success(message);
      if (result?.link) setLink(result.link);
      await load();
    } catch (err) {
      toast.error((err as Error).message);
      throw err;
    }
  };

  const canUpdate = can("users.update");
  const canDelete = can("users.delete");

  return (
    <div>
      <PageHeader
        title="Users"
        description="People who can sign in to this admin. What each person can do comes from their role."
        actions={
          can("users.create") && (
            <Button icon={<UserPlus className="w-4 h-4" />} onClick={() => setModal({ open: true, editing: null })}>
              Invite user
            </Button>
          )
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-slate-100">
          <div className="flex rounded-xl bg-slate-100 p-1 text-sm overflow-x-auto max-w-full">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.value}
                onClick={() => {
                  setStatus(tab.value);
                  setPage(1);
                }}
                className={cn("px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-colors", status === tab.value ? "bg-white shadow-sm text-slate-900" : "text-slate-500 hover:text-slate-800")}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <Select
            value={roleId}
            onChange={(e) => {
              setRoleId(e.target.value);
              setPage(1);
            }}
            className="h-10 w-auto min-w-[150px]"
            aria-label="Filter by role"
          >
            <option value="">All roles</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
          <div className="relative flex-1 min-w-[200px] max-w-sm ml-auto">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" className="pl-9 h-10" aria-label="Search users" />
          </div>
        </div>

        {error && !rows ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : !rows ? (
          <LoadingBlock />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Users className="w-6 h-6" />} title="No users found" description={search || roleId || status !== "all" ? "Try another filter." : undefined} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((u) => {
              const mine = u.id === me.id;
              const allowed = manageable(u);
              const showMenu = allowed && (canUpdate || canDelete);
              return (
                <li key={u.id} className={cn("flex items-center gap-3 px-4 py-3", !u.isActive && "opacity-60")}>
                  <span className="w-10 h-10 rounded-full bg-gradient-to-br from-slate-600 to-slate-800 text-white font-bold flex items-center justify-center flex-shrink-0">
                    {u.fullName.charAt(0).toUpperCase()}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-800 truncate">{u.fullName}</span>
                      {mine && <Badge tone="blue">You</Badge>}
                      <StatusBadge u={u} />
                    </p>
                    <p className="text-xs text-slate-500 truncate">{u.email}</p>
                  </div>
                  <div className="hidden md:block text-right">
                    <Badge tone={u.role.isSuperAdmin ? "purple" : "slate"}>
                      {u.role.isSuperAdmin && <ShieldCheck className="w-3 h-3" />} {u.role.name}
                    </Badge>
                    <p className="text-xs text-slate-400 mt-1" title={u.lastLoginAt ? formatDateTime(u.lastLoginAt) : undefined}>
                      {u.lastLoginAt ? `Last sign-in ${timeAgo(u.lastLoginAt)}` : "Never signed in"}
                    </p>
                  </div>
                  {showMenu ? (
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label={`Actions for ${u.fullName}`}>
                          <MoreHorizontal className="w-5 h-5" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[230px] bg-white rounded-xl shadow-xl border border-slate-200 p-1.5">
                          {canUpdate && (
                            <>
                              <MenuItem icon={Pencil} onSelect={() => setModal({ open: true, editing: u })}>
                                Edit name or role
                              </MenuItem>
                              {u.isActive && (
                                <MenuItem icon={u.status === "invited" ? Mail : KeyRound} onSelect={() => void run(() => adminApi.post(`/admin/users/${u.id}/password-link`)).catch(() => undefined)}>
                                  {u.status === "invited" ? "Resend invitation" : "Send password reset link"}
                                </MenuItem>
                              )}
                              {u.isActive && u.status === "active" && (
                                <MenuItem icon={LogOut} onSelect={() => setConfirm({ kind: "signout", user: u })}>
                                  {u.locked ? "Unlock & sign out everywhere" : "Sign out everywhere"}
                                </MenuItem>
                              )}
                            </>
                          )}
                          {canDelete && (
                            <>
                              <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />
                              {u.isActive ? (
                                <MenuItem icon={UserX} onSelect={() => setConfirm({ kind: "deactivate", user: u })}>
                                  Deactivate
                                </MenuItem>
                              ) : (
                                <MenuItem icon={UserCheck} onSelect={() => void run(() => adminApi.patch(`/admin/users/${u.id}`, { isActive: true })).catch(() => undefined)}>
                                  Reactivate
                                </MenuItem>
                              )}
                              <MenuItem icon={Trash2} danger onSelect={() => setConfirm({ kind: "delete", user: u })}>
                                Delete permanently
                              </MenuItem>
                            </>
                          )}
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  ) : (
                    <span className="w-9" />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {pagination && <PaginationBar page={pagination.page} totalPages={pagination.totalPages} total={pagination.total} onPage={setPage} />}
      </Card>

      <UserModal open={modal.open} editing={modal.editing} roles={roles} onClose={() => setModal({ open: false, editing: null })} onSaved={(l) => { if (l) setLink(l); void load(); }} />
      <LinkDialog link={link} onClose={() => setLink(null)} />

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm?.kind === "delete"
            ? `Delete ${confirm.user.fullName}?`
            : confirm?.kind === "deactivate"
              ? `Deactivate ${confirm?.user.fullName}?`
              : `Sign ${confirm?.user.fullName ?? ""} out everywhere?`
        }
        description={
          confirm?.kind === "delete"
            ? "The account is removed for good. Their blog posts and audit history stay. To keep the account for later, deactivate it instead."
            : confirm?.kind === "deactivate"
              ? "They are signed out immediately and can't sign in until reactivated."
              : "Every session they have is ended immediately; they can sign in again with their password."
        }
        confirmLabel={confirm?.kind === "delete" ? "Delete" : confirm?.kind === "deactivate" ? "Deactivate" : "Sign out"}
        tone={confirm?.kind === "signout" ? "primary" : "danger"}
        onConfirm={async () => {
          if (!confirm) return;
          const id = confirm.user.id;
          if (confirm.kind === "delete") await run(() => adminApi.del(`/admin/users/${id}`));
          else if (confirm.kind === "deactivate") await run(() => adminApi.patch(`/admin/users/${id}`, { isActive: false }));
          else await run(() => adminApi.post(`/admin/users/${id}/sign-out`));
        }}
      />
    </div>
  );
}

function MenuItem({ icon: Icon, children, onSelect, danger }: { icon: typeof Pencil; children: React.ReactNode; onSelect: () => void; danger?: boolean }) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      className={cn(
        "flex items-center gap-2 px-3 py-2 text-sm rounded-lg outline-none cursor-pointer",
        danger ? "text-red-600 data-[highlighted]:bg-red-50" : "text-slate-700 data-[highlighted]:bg-slate-100",
      )}
    >
      <Icon className="w-4 h-4" /> {children}
    </DropdownMenu.Item>
  );
}
