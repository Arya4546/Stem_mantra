/**
 * The complete list of permissions in the admin. Roles store a subset of these; the API refuses
 * anything that is not listed here, so a role can never hold a permission the code doesn't check.
 *
 * Permission = "<module>.<action>". Some actions also carry a scope (attribute-based rule):
 *   blog       all | own                → own = only posts the user wrote (author_id)
 *   enquiries  all | CONTACT | DEMO     → only one enquiry type
 * Everything else is "all".
 *
 * The audit log is not a grantable permission: only the Super Admin role can see it.
 */
import { z } from 'zod';

export type Scope = 'all' | 'own' | 'CONTACT' | 'DEMO';

interface ModuleDef {
  key: string;
  label: string;
  description: string;
  actions: readonly { key: string; label: string; scoped?: boolean }[];
  /** Allowed scopes for the scoped actions (first = broadest). */
  scopes?: readonly { key: Scope; label: string }[];
}

export const MODULES = [
  {
    key: 'gallery',
    label: 'Gallery',
    description: 'Photos and gallery types',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'create', label: 'Create' },
      { key: 'update', label: 'Edit' },
      { key: 'delete', label: 'Delete' },
    ],
  },
  {
    key: 'clients',
    label: 'Clients',
    description: 'School and partner logos',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'create', label: 'Create' },
      { key: 'update', label: 'Edit' },
      { key: 'delete', label: 'Delete' },
    ],
  },
  {
    key: 'testimonials',
    label: 'Testimonials',
    description: 'Quotes shown on the website',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'create', label: 'Create' },
      { key: 'update', label: 'Edit' },
      { key: 'delete', label: 'Delete' },
    ],
  },
  {
    key: 'blog',
    label: 'Blog',
    description: 'Posts. Publishing (or editing a live post) needs the Publish permission.',
    actions: [
      { key: 'view', label: 'View', scoped: true },
      { key: 'create', label: 'Create' },
      { key: 'update', label: 'Edit', scoped: true },
      { key: 'delete', label: 'Delete', scoped: true },
      { key: 'publish', label: 'Publish', scoped: true },
    ],
    scopes: [
      { key: 'all', label: 'All posts' },
      { key: 'own', label: 'Own posts only' },
    ],
  },
  {
    key: 'enquiries',
    label: 'Enquiries',
    description: 'Contact and demo requests (contain personal data)',
    actions: [
      { key: 'view', label: 'View', scoped: true },
      { key: 'update', label: 'Update status', scoped: true },
      { key: 'delete', label: 'Delete', scoped: true },
    ],
    scopes: [
      { key: 'all', label: 'All enquiries' },
      { key: 'CONTACT', label: 'Contact only' },
      { key: 'DEMO', label: 'Demo requests only' },
    ],
  },
  {
    key: 'users',
    label: 'Users',
    description: 'Admin accounts. Nobody can give out more access than they have.',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'create', label: 'Invite' },
      { key: 'update', label: 'Edit' },
      { key: 'delete', label: 'Deactivate / delete' },
    ],
  },
  {
    key: 'roles',
    label: 'Roles',
    description: 'Create and edit roles',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'manage', label: 'Manage' },
    ],
  },
] as const satisfies readonly ModuleDef[];

type Mod = (typeof MODULES)[number];
export type Permission = { [M in Mod as M['key']]: `${M['key']}.${M['actions'][number]['key']}` }[Mod['key']];

interface PermissionInfo {
  module: string;
  action: string;
  scopes: readonly Scope[];
}

const INFO = new Map<string, PermissionInfo>();
for (const m of MODULES as readonly ModuleDef[]) {
  for (const a of m.actions) {
    INFO.set(`${m.key}.${a.key}`, {
      module: m.key,
      action: a.key,
      scopes: a.scoped && m.scopes ? m.scopes.map((s) => s.key) : ['all'],
    });
  }
}

export const ALL_PERMISSIONS = [...INFO.keys()] as Permission[];

export function isPermission(value: string): value is Permission {
  return INFO.has(value);
}

/** Does scope `a` cover everything scope `b` covers? */
export function scopeCovers(a: Scope, b: Scope): boolean {
  return a === 'all' || a === b;
}

/** Intersection of two scopes (null = nothing). */
export function scopeIntersect(a: Scope, b: Scope): Scope | null {
  if (a === 'all') return b;
  if (b === 'all') return a;
  return a === b ? a : null;
}

export type Grants = Partial<Record<Permission, Scope>>;

// ── Compiled access (what a request carries) ────────────────────────────────

export interface Access {
  superAdmin: boolean;
  grants: ReadonlyMap<Permission, Scope>;
}

/** The scope this access has for a permission, or null when it has none. */
export function scopeOf(access: Access, perm: Permission): Scope | null {
  if (access.superAdmin) return 'all';
  return access.grants.get(perm) ?? null;
}

export interface RecordAttrs {
  /** blog: author id */
  ownerId?: string | null;
  /** enquiries: CONTACT | DEMO */
  type?: string;
}

/** Attribute check: may `userId` with `access` perform `perm` on a record with these attributes? */
export function allows(access: Access, userId: string, perm: Permission, attrs: RecordAttrs = {}): boolean {
  const scope = scopeOf(access, perm);
  if (!scope) return false;
  switch (scope) {
    case 'all':
      return true;
    case 'own':
      return attrs.ownerId != null && attrs.ownerId === userId;
    default:
      return attrs.type === scope;
  }
}

/** Is every permission in `inner` also held, with at least the same reach, by `outer`? */
export function isSubset(inner: Access, outer: Access): boolean {
  if (outer.superAdmin) return true;
  if (inner.superAdmin) return false;
  for (const [perm, scope] of inner.grants) {
    const held = outer.grants.get(perm);
    if (!held || !scopeCovers(held, scope)) return false;
  }
  return true;
}

export const NO_ACCESS: Access = { superAdmin: false, grants: new Map() };

/**
 * Reads a role's stored permissions. Unknown keys or scopes (e.g. a permission removed in a later
 * release) are ignored instead of granting anything.
 */
export function compileAccess(role: { isSuperAdmin: boolean; permissions: unknown }): Access {
  if (role.isSuperAdmin) return { superAdmin: true, grants: new Map() };
  const grants = new Map<Permission, Scope>();
  if (role.permissions && typeof role.permissions === 'object' && !Array.isArray(role.permissions)) {
    for (const [key, scope] of Object.entries(role.permissions as Record<string, unknown>)) {
      const info = INFO.get(key);
      if (info && typeof scope === 'string' && info.scopes.includes(scope as Scope)) grants.set(key as Permission, scope as Scope);
    }
  }
  return { superAdmin: false, grants };
}

export function accessToJson(access: Access): Record<string, Scope> {
  if (access.superAdmin) return Object.fromEntries(ALL_PERMISSIONS.map((p) => [p, 'all' as Scope]));
  return Object.fromEntries(access.grants);
}

// ── Validation of a role's permission set (create / edit role) ──────────────

/**
 * Accepts { "blog.update": "own", … } and enforces the rules:
 *  - only listed permissions and scopes
 *  - any action needs the module's View permission
 *  - an action can't reach further than View (e.g. edit all posts but view only own)
 *  - users.* needs roles.view (to pick a role); managing roles needs roles.view
 */
export const grantsSchema = z
  .record(z.string(), z.string())
  .superRefine((value, ctx) => {
    for (const [perm, scope] of Object.entries(value)) {
      const info = INFO.get(perm);
      if (!info) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [perm], message: `Unknown permission: ${perm}` });
        continue;
      }
      if (!info.scopes.includes(scope as Scope)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [perm], message: `Invalid scope "${scope}" for ${perm}` });
        continue;
      }
      if (info.action === 'view') continue;
      const view = value[`${info.module}.view`] as Scope | undefined;
      if (!view) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [perm], message: `${perm} needs ${info.module}.view` });
      } else if (info.scopes.length > 1 && !scopeCovers(view, scope as Scope)) {
        // Only scoped actions are compared (e.g. Create has no scope: new posts are always your own).
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [perm],
          message: `${perm} can't reach further than ${info.module}.view`,
        });
      }
    }
    const needsRoles = Object.keys(value).some((p) => p.startsWith('users.') && p !== 'users.view') || 'roles.manage' in value;
    if (needsRoles && !('roles.view' in value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['roles.view'], message: 'Managing users or roles needs roles.view' });
    }
  })
  .transform((value) => value as Grants);

/** Catalogue sent to the admin UI (role editor). */
export function catalogueDto() {
  return (MODULES as readonly ModuleDef[]).map((m) => ({
    key: m.key,
    label: m.label,
    description: m.description,
    actions: m.actions.map((a) => ({ key: a.key, label: a.label, scoped: Boolean(a.scoped && m.scopes) })),
    scopes: m.scopes ?? null,
  }));
}
