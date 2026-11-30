/**
 * Roles = named permission sets. The Super Admin role is locked. Nobody (except a Super Admin) can
 * create or edit a role that holds permissions they don't have themselves, edit a role that is
 * more powerful than they are, or edit their own role.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma, type Tx } from '../../database/prisma';
import { AppError } from '../../shared/errors/app-error';
import { audit } from '../../shared/utils/audit';
import { accessForRole, roleSelect } from '../../shared/middleware/auth';
import { compileAccess, isSubset, type Grants } from '../../shared/permissions/catalogue';
import { loadActor, type Actor } from '../users/users.service';
import type { RoleCreateInput, RoleUpdateInput } from './roles.validators';

function assertGrantsWithin(actor: Actor, grants: Grants): void {
  if (!isSubset(compileAccess({ isSuperAdmin: false, permissions: grants }), actor.access)) {
    throw AppError.forbidden('You can only give a role permissions that you have yourself.');
  }
}

async function assertNameFree(tx: Tx, name: string, excludeId?: string): Promise<void> {
  const clash = await tx.accessRole.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw AppError.conflict('A role with this name already exists', { name: 'Already in use' });
}

const toDto = (r: Prisma.AccessRoleGetPayload<{ include: { _count: { select: { users: true } } } }>) => ({
  id: r.id,
  name: r.name,
  description: r.description,
  isSuperAdmin: r.isSuperAdmin,
  permissions: r.isSuperAdmin ? {} : (r.permissions as Record<string, string>),
  userCount: r._count.users,
  updatedAt: r.updatedAt,
});

export async function listRoles() {
  const rows = await prisma.accessRole.findMany({
    include: { _count: { select: { users: true } } },
    orderBy: [{ isSuperAdmin: 'desc' }, { name: 'asc' }],
  });
  return rows.map(toDto);
}

export async function createRole(req: Request, input: RoleCreateInput) {
  const role = await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'roles.manage');
    assertGrantsWithin(actor, input.permissions);
    await assertNameFree(tx, input.name);
    const created = await tx.accessRole.create({
      data: { name: input.name, description: input.description ?? null, permissions: input.permissions },
      include: { _count: { select: { users: true } } },
    });
    await audit(req, { action: 'create', entity: 'role', entityId: created.id, summary: `${created.name}: ${Object.keys(input.permissions).length} permissions` }, tx);
    return created;
  });
  return toDto(role);
}

export async function updateRole(req: Request, id: string, input: RoleUpdateInput) {
  const role = await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'roles.manage');
    const current = await tx.accessRole.findUnique({ where: { id }, select: { ...roleSelect, description: true } });
    if (!current) throw AppError.notFound('Role');
    if (current.isSuperAdmin) throw AppError.forbidden('The Super Admin role is locked.');
    if (!actor.access.superAdmin) {
      if (actor.roleId === id) throw AppError.forbidden('You can’t edit your own role.');
      if (!isSubset(accessForRole(current), actor.access)) throw AppError.forbidden('This role has permissions you don’t have, so you can’t edit it.');
    }
    if (input.permissions) assertGrantsWithin(actor, input.permissions);
    if (input.name !== undefined && input.name !== current.name) await assertNameFree(tx, input.name, id);

    const updated = await tx.accessRole.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.permissions ? { permissions: input.permissions } : {}),
        version: { increment: 1 },
      },
      include: { _count: { select: { users: true } } },
    });

    const summary = input.permissions ? describeChange(current.permissions as Grants, input.permissions) : 'details';
    await audit(req, { action: 'update', entity: 'role', entityId: id, summary: `${updated.name}: ${summary}` }, tx);
    return updated;
  });
  return toDto(role);
}

export async function deleteRole(req: Request, id: string) {
  await prisma.$transaction(async (tx) => {
    const actor = await loadActor(tx, req, 'roles.manage');
    const current = await tx.accessRole.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!current) throw AppError.notFound('Role');
    if (current.isSuperAdmin) throw AppError.forbidden('The Super Admin role is locked.');
    if (!actor.access.superAdmin && !isSubset(accessForRole(current), actor.access)) {
      throw AppError.forbidden('This role has permissions you don’t have, so you can’t delete it.');
    }
    if (current._count.users > 0) {
      throw AppError.conflict(`${current._count.users} user(s) still have this role. Give them another role first.`);
    }
    await tx.accessRole.delete({ where: { id } });
    await audit(req, { action: 'delete', entity: 'role', entityId: id, summary: current.name }, tx);
  });
}

function describeChange(before: Grants, after: Grants): string {
  const added = Object.keys(after).filter((k) => before[k as keyof Grants] !== after[k as keyof Grants]);
  const removed = Object.keys(before).filter((k) => !(k in after));
  const parts = [
    added.length ? `+${added.map((k) => `${k}${after[k as keyof Grants] !== 'all' ? `(${after[k as keyof Grants]})` : ''}`).join(' ')}` : '',
    removed.length ? `−${removed.join(' ')}` : '',
  ].filter(Boolean);
  return parts.join('; ') || 'no permission change';
}
