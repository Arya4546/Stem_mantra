import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { prisma } from '../../database/prisma';
import { AppError } from '../errors/app-error';
import { COOKIE, verifyAccessToken } from '../utils/tokens';
import { compileAccess, scopeOf, type Access, type Permission } from '../permissions/catalogue';

// Parsed permissions per role version. A role edit bumps its version, so stale entries are never read.
const accessCache = new Map<string, Access>();

export function accessForRole(role: { id: string; version: number; isSuperAdmin: boolean; permissions: unknown }): Access {
  const key = `${role.id}:${role.version}`;
  let access = accessCache.get(key);
  if (!access) {
    if (accessCache.size > 500) accessCache.clear();
    access = compileAccess(role);
    accessCache.set(key, access);
  }
  return access;
}

export const roleSelect = { id: true, name: true, version: true, isSuperAdmin: true, permissions: true } as const;

/**
 * Verifies the access-token cookie and re-reads the user and their role on every request (one query),
 * so deactivating a user, changing their role or editing a role takes effect immediately.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token: string | undefined = req.cookies?.[COOKIE.access];
    if (!token) throw AppError.unauthorized();

    const payload = verifyAccessToken(token);
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, fullName: true, isActive: true, tokenVersion: true, accessRole: { select: roleSelect } },
    });
    if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
      throw AppError.unauthorized('Your session has expired. Please sign in again.');
    }

    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: { id: user.accessRole.id, name: user.accessRole.name, isSuperAdmin: user.accessRole.isSuperAdmin },
      access: accessForRole(user.accessRole),
    };
    next();
  } catch (err) {
    next(err);
  }
}

// ── Guards ───────────────────────────────────────────────────
// Every admin route must carry exactly one of these; assertAllRoutesGuarded() refuses to start the
// server otherwise, so a new endpoint can't be shipped open by accident.

const GUARD = Symbol('permission-guard');
type Guarded = RequestHandler & { [GUARD]: string };

function guard(label: string, check: (req: Request) => boolean): Guarded {
  const fn = ((req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(AppError.unauthorized());
    if (!check(req)) return next(AppError.forbidden());
    next();
  }) as Guarded;
  fn[GUARD] = label;
  return fn;
}

/** Passes when the user holds ANY of the listed permissions (with any scope; services apply the scope). */
export function requirePermission(...perms: Permission[]): RequestHandler {
  return guard(perms.join('|'), (req) => perms.some((p) => scopeOf(req.user!.access, p) !== null));
}

/** Only the locked Super Admin role (used for the audit log). */
export const requireSuperAdmin: RequestHandler = guard('super-admin', (req) => req.user!.access.superAdmin);

/** Explicitly open to every signed-in admin (the dashboard filters its own content). */
export const anySignedIn: RequestHandler = guard('signed-in', () => true);

/** Marks a custom handler that does its own permission check. */
export function customGuard(label: string, check: (req: Request) => boolean): RequestHandler {
  return guard(label, check);
}

interface Layer {
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] };
}

export function assertAllRoutesGuarded(routers: Record<string, Router>): void {
  const open: string[] = [];
  for (const [base, router] of Object.entries(routers)) {
    for (const layer of (router as unknown as { stack: Layer[] }).stack) {
      if (!layer.route) continue;
      const guarded = layer.route.stack.some((s) => typeof s.handle === 'function' && GUARD in (s.handle as object));
      if (!guarded) open.push(`${Object.keys(layer.route.methods).join(',').toUpperCase()} /api/admin${base}${layer.route.path}`);
    }
  }
  if (open.length) throw new Error(`Admin routes without a permission check:\n  ${open.join('\n  ')}`);
}
