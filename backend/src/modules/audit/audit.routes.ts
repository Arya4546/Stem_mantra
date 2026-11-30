/** Audit log — Super Admin only (not a grantable permission). */
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { validate } from '../../shared/middleware/validate';
import { requireSuperAdmin } from '../../shared/middleware/auth';
import { asyncHandler } from '../../shared/utils/async-handler';
import { paginationMeta, sendPaginated, sendSuccess } from '../../shared/utils/response';
import { pageQuery, uuid } from '../../shared/utils/schemas';

const dateQ = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .optional();

const auditQuery = z.object({
  q: z.string().trim().max(100).optional(),
  userId: uuid.optional(),
  entity: z.string().trim().max(60).optional(),
  action: z.string().trim().max(60).optional(),
  from: dateQ,
  to: dateQ,
  ...pageQuery,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
type AuditQuery = z.infer<typeof auditQuery>;

export const auditAdminRouter = Router();

auditAdminRouter.get(
  '/',
  requireSuperAdmin,
  validate(auditQuery, 'query'),
  asyncHandler(async (_req, res) => {
    const query = res.locals.query as AuditQuery;
    const where: Prisma.AuditLogWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.entity ? { entity: query.entity } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(`${query.from}T00:00:00Z`) } : {}),
              ...(query.to ? { lt: new Date(new Date(`${query.to}T00:00:00Z`).getTime() + 86_400_000) } : {}),
            },
          }
        : {}),
      ...(query.q ? { OR: [{ summary: { contains: query.q, mode: 'insensitive' } }, { ip: { contains: query.q } }] } : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          action: true,
          entity: true,
          entityId: true,
          summary: true,
          ip: true,
          createdAt: true,
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);
    sendPaginated(res, items, paginationMeta(query.page, query.limit, total));
  }),
);

/** Values for the filter dropdowns. */
auditAdminRouter.get(
  '/facets',
  requireSuperAdmin,
  asyncHandler(async (_req, res) => {
    const [entities, actions, users] = await prisma.$transaction([
      prisma.auditLog.findMany({ distinct: ['entity'], select: { entity: true }, orderBy: { entity: 'asc' } }),
      prisma.auditLog.findMany({ distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' } }),
      prisma.user.findMany({ select: { id: true, fullName: true, email: true }, orderBy: { fullName: 'asc' } }),
    ]);
    sendSuccess(res, { entities: entities.map((e) => e.entity), actions: actions.map((a) => a.action), users });
  }),
);
