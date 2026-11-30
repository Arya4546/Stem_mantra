import type { Request } from 'express';
import { AppError } from '../errors/app-error';
import { allows, scopeIntersect, scopeOf, type Permission, type RecordAttrs, type Scope } from './catalogue';

/** The user's scope for `perm`; throws 403 when they don't have it. */
export function needScope(req: Request, perm: Permission): Scope {
  const scope = req.user ? scopeOf(req.user.access, perm) : null;
  if (!scope) throw AppError.forbidden();
  return scope;
}

/** Combined scope of several permissions (e.g. view ∩ delete); throws 403 when they don't overlap. */
export function needScopes(req: Request, ...perms: Permission[]): Scope {
  let scope: Scope | null = 'all';
  for (const p of perms) scope = scope && scopeIntersect(scope, needScope(req, p));
  if (!scope) throw AppError.forbidden();
  return scope;
}

/** Throws 403 unless the user may do `perm` on a record with these attributes. */
export function ensureAllowed(req: Request, perm: Permission, attrs: RecordAttrs, message?: string): void {
  if (!req.user || !allows(req.user.access, req.user.id, perm, attrs)) throw AppError.forbidden(message);
}

export function can(req: Request, perm: Permission, attrs?: RecordAttrs): boolean {
  if (!req.user) return false;
  return attrs ? allows(req.user.access, req.user.id, perm, attrs) : scopeOf(req.user.access, perm) !== null;
}
