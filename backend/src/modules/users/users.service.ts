/**
 * Admin user directory.
 *
 * Escalation rules (checked again inside the transaction with the actor's *current* role, under a
 * lock, so two admins acting at the same moment can't race past them):
 *  - nobody can change, deactivate or delete their own account here (Settings is for that)
 *  - only a Super Admin can touch a Super Admin, or give out the Super Admin role
 *  - everyone else can only manage users whose role is within their own permissions, and can only
 *    assign roles that are within their own permissions
 *  - the last active Super Admin can never be removed, demoted or deactivated
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma, type Tx } from '../../database/prisma';
import { AppError } from '../../shared/errors/app-error';
import { audit } from '../../shared/utils/audit';
import { hashPassword, randomToken } from '../../shared/utils/hash';
import { paginationMeta } from '../../shared/utils/response';
import { accessForRole, roleSelect } from '../../shared/middleware/auth';
import { isSubset, scopeOf, type Access, type Permission } from '../../shared/permissions/catalogue';
import { issuePasswordToken, passwordLink, sendPasswordEmail } from '../auth/password-tokens';
import type { UserCreateInput, UserListQuery, UserUpdateInput } from './users.validators';

/** Serialises every user/role mutation (pg advisory lock, released at commit). */
const ADMIN_LOCK_KEY = 72_310_001;

export async function lockAdminChanges(tx: Tx): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK_KEY}::bigint)`;
}

export interface Actor {
  id: string;
  roleId: string;
  fullName: string;
  access: Access;
}

/** Locks, then re-reads the acting user so the checks use their role as it is right now. */
export async function loadActor(tx: Tx, req: Request, perm: Permission): Promise<Actor> {
  await lockAdminChanges(tx);
  const actor = await tx.user.findUnique({
    where: { id: req.user!.id },
    select: { id: true, fullName: true, isActive: true, accessRole: { select: roleSelect } },
  });
  if (!actor?.isActive) throw AppError.unauthorized();
  const access = accessForRole(actor.accessRole);
  if (!scopeOf(access, perm)) throw AppError.forbidden();
  return { id: actor.id, roleId: actor.accessRole.id, fullName: actor.fullName, access };
}

type RoleRow = { id: string; name: string; version: number; isSuperAdmin: boolean; permissions: Prisma.JsonValue };

export function assertCanAssign(actor: Actor, role: RoleRow): void {
  if (role.isSuperAdmin && !actor.access.superAdmin) throw AppError.forbidden('Only a Super Admin can give out the Super Admin role.');
  if (!isSubset(accessForRole(role), actor.access)) {
    throw AppError.forbidden(`The role "${role.name}" has permissions you don't have, so you can't assign it.`);
  }
}

function assertCanManage(actor: Actor, target: { id: string; accessRole: RoleRow }): void {
  if (target.id === actor.id) throw AppError.forbidden('You can’t change your own account here. Use Settings instead.');
  if (target.accessRole.isSuperAdmin && !actor.access.superAdmin) throw AppError.forbidden('Only a Super Admin can manage a Super Admin.');
  if (!isSubset(accessForRole(target.accessRole), actor.access)) {
    throw AppError.forbidden('This user has permissions you don’t have, so you can’t manage them.');
  }
}

async function assertAnotherSuperAdmin(tx: Tx, excludingUserId: string): Promise<void> {
  const others = await tx.user.count({
    where: { id: { not: excludingUserId }, isActive: true, accessRole: { isSuperAdmin: true } },
  });
  if (others === 0) throw AppError.conflict('This is the last active Super Admin. Make someone else Super Admin first.');
}

const userSelect = {
  id: true,
  email: true,
  fullName: true,
  isActive: true,
  passwordSet: true,
  lockedUntil: true,
  lastLoginAt: true,
  createdAt: true,
  accessRole: { select: { id: true, name: true, isSuperAdmin: true } },
} as const;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function toDto(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    isActive: u.isActive,
    status: !u.isActive ? 'inactive' : !u.passwordSet ? 'invited' : 'active',
    locked: Boolean(u.lockedUntil && u.lockedUntil > new Date()),
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    role: u.accessRole,
  };
}

const loadTarget = async (tx: Tx, id: string) => {
  const target = await tx.user.findUnique({ where: { id }, include: { accessRole: { select: roleSelect } } });
  if (!target) throw AppError.notFound('User');
  return target;
};

/** Keeps the deprecated enum column meaningful for the previous release during a deploy. */
const legacyRole = (role: RoleRow): 'SUPER_ADMIN' | 'EDITOR' => (role.isSuperAdmin ? 'SUPER_ADMIN' : 'EDITOR');

/** Sign-in links are shown in the admin only to a Super Admin, and only when the email could not be sent. */
async function deliverLink(
  req: Request,
  user: { email: string; fullName: string },
  purpose: 'INVITE' | 'RESET',
  raw: string,
  invitedBy?: string,
) {
  const link = passwordLink(raw);
  const result = await sendPasswordEmail(user, purpose, link, invitedBy);
  const emailSent = result === 'SENT';
  return { emailSent, link: !emailSent && req.user!.access.superAdmin ? link : null };
}

// ── Queries ──────────────────────────────────────────────────

export async function listUsers(query: UserListQuery) {
  const where: Prisma.UserWhereInput = {
    ...(query.q
      ? { OR: [{ fullName: { contains: query.q, mode: 'insensitive' } }, { email: { contains: query.q, mode: 'insensitive' } }] }
      : {}),
    ...(query.roleId ? { roleId: query.roleId } : {}),
    ...(query.status === 'active' ? { isActive: true, passwordSet: true } : {}),
    ...(query.status === 'invited' ? { isActive: true, passwordSet: false } : {}),
    ...(query.status === 'inactive' ? { isActive: false } : {}),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.user.count({ where }),
  ]);
  return { items: rows.map(toDto), pagination: paginationMeta(query.page, query.limit, total) };
}

export async function getUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: userSelect });
  if (!user) throw AppError.notFound('User');
  return toDto(user);
}

// ── Mutations ────────────────────────────────────────────────

export async function createUser(req: Request, input: UserCreateInput) {
  // Unusable until the invite is accepted (nobody knows this password).
  const placeholderHash = await hashPassword(randomToken());

  const { user, raw, invitedBy } = await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'users.create');
    const role = await tx.accessRole.findUnique({ where: { id: input.roleId }, select: roleSelect });
    if (!role) throw AppError.badRequest('Choose a valid role', { roleId: 'Role not found' });
    assertCanAssign(actor, role);

    if (await tx.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
      throw AppError.conflict('A user with this email already exists', { email: 'Already in use' });
    }

    const created = await tx.user.create({
      data: {
        email: input.email,
        fullName: input.fullName,
        passwordHash: placeholderHash,
        passwordSet: false,
        roleId: role.id,
        role: legacyRole(role),
      },
      select: userSelect,
    });
    const token = await issuePasswordToken(tx, created.id, 'INVITE', actor.id);
    await audit(req, { action: 'invite', entity: 'user', entityId: created.id, summary: `${created.email} as ${role.name}` }, tx);
    return { user: created, raw: token, invitedBy: actor.fullName };
  });

  const delivery = await deliverLink(req, user, 'INVITE', raw, invitedBy);
  return { user: toDto(user), ...delivery };
}

export async function updateUser(req: Request, id: string, input: UserUpdateInput) {
  const updated = await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'users.update');
    const target = await loadTarget(tx, id);
    assertCanManage(actor, target);

    const changes: string[] = [];
    const data: Prisma.UserUncheckedUpdateInput = {};
    let signOut = false;

    if (input.fullName !== undefined && input.fullName !== target.fullName) {
      data.fullName = input.fullName;
      changes.push('name');
    }

    if (input.roleId !== undefined && input.roleId !== target.roleId) {
      const role = await tx.accessRole.findUnique({ where: { id: input.roleId }, select: roleSelect });
      if (!role) throw AppError.badRequest('Choose a valid role', { roleId: 'Role not found' });
      assertCanAssign(actor, role);
      if (target.accessRole.isSuperAdmin && !role.isSuperAdmin) await assertAnotherSuperAdmin(tx, target.id);
      data.roleId = role.id;
      data.role = legacyRole(role);
      changes.push(`role ${target.accessRole.name} → ${role.name}`);
    }

    if (input.isActive !== undefined && input.isActive !== target.isActive) {
      if (!scopeOf(actor.access, 'users.delete')) throw AppError.forbidden('You need the Deactivate permission for this.');
      if (!input.isActive && target.accessRole.isSuperAdmin) await assertAnotherSuperAdmin(tx, target.id);
      data.isActive = input.isActive;
      signOut = !input.isActive;
      changes.push(input.isActive ? 'reactivated' : 'deactivated');
    }

    if (!changes.length) return tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });

    if (signOut) {
      data.tokenVersion = { increment: 1 };
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.passwordToken.updateMany({ where: { userId: id, usedAt: null }, data: { usedAt: new Date() } });
    }
    const row = await tx.user.update({ where: { id }, data, select: userSelect });
    await audit(req, { action: 'update', entity: 'user', entityId: id, summary: `${row.email}: ${changes.join(', ')}` }, tx);
    return row;
  });
  return toDto(updated);
}

/** Invite again (not yet accepted) or send a password-reset link. */
export async function sendPasswordLink(req: Request, id: string) {
  const { target, raw, purpose, invitedBy } = await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'users.update');
    const target = await loadTarget(tx, id);
    assertCanManage(actor, target);
    if (!target.isActive) throw AppError.badRequest('Reactivate this user first.');
    const purpose = target.passwordSet ? ('RESET' as const) : ('INVITE' as const);
    const raw = await issuePasswordToken(tx, id, purpose, actor.id);
    await audit(req, { action: purpose === 'INVITE' ? 'resend_invite' : 'send_reset', entity: 'user', entityId: id, summary: target.email }, tx);
    return { target, raw, purpose, invitedBy: actor.fullName };
  });
  return { purpose, ...(await deliverLink(req, target, purpose, raw, invitedBy)) };
}

/** Signs the user out of every device and clears a login lock. */
export async function signOutEverywhere(req: Request, id: string) {
  await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'users.update');
    const target = await loadTarget(tx, id);
    assertCanManage(actor, target);
    await tx.user.update({
      where: { id },
      data: { tokenVersion: { increment: 1 }, failedLoginAttempts: 0, lockedUntil: null },
    });
    await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(req, { action: 'sign_out_everywhere', entity: 'user', entityId: id, summary: target.email }, tx);
  });
}

/** Permanent delete. Their blog posts and audit entries stay (author is cleared). */
export async function deleteUser(req: Request, id: string) {
  await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'users.delete');
    const target = await loadTarget(tx, id);
    assertCanManage(actor, target);
    if (target.accessRole.isSuperAdmin) await assertAnotherSuperAdmin(tx, target.id);
    await tx.user.delete({ where: { id } });
    await audit(req, { action: 'delete', entity: 'user', entityId: id, summary: `${target.email} (${target.accessRole.name})` }, tx);
  });
}
