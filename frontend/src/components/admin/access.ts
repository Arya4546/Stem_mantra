import type { AdminUser, Scope } from "./AdminShell";

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  isSuperAdmin: boolean;
  permissions: Record<string, Scope>;
  userCount: number;
  updatedAt: string;
}

export interface CatalogueModule {
  key: string;
  label: string;
  description: string;
  actions: { key: string; label: string; scoped: boolean }[];
  scopes: { key: Scope; label: string }[] | null;
}

export interface UserRow {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  status: "active" | "invited" | "inactive";
  locked: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  role: { id: string; name: string; isSuperAdmin: boolean };
}

const covers = (held: Scope, wanted: Scope) => held === "all" || held === wanted;

/** Same rule as the server: can `me` hand out / manage something with these permissions? */
export function withinMyAccess(me: AdminUser, role: { isSuperAdmin: boolean; permissions: Record<string, Scope> }): boolean {
  if (me.role.isSuperAdmin) return true;
  if (role.isSuperAdmin) return false;
  return Object.entries(role.permissions).every(([perm, scope]) => {
    const held = me.permissions[perm];
    return Boolean(held && covers(held, scope));
  });
}

export function holds(me: AdminUser, perm: string, scope: Scope = "all"): boolean {
  if (me.role.isSuperAdmin) return true;
  const held = me.permissions[perm];
  return Boolean(held && covers(held, scope));
}
