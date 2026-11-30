import { prisma } from './prisma';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { hashPassword } from '../shared/utils/hash';

/** Created by the roles migration (fixed id). */
export const SUPER_ADMIN_ROLE_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Creates the default Super Admin from ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_FULL_NAME on first start
 * (same behaviour and credentials as the LMS). Runs only when there is no active Super Admin.
 */
export async function seedSuperAdmin(): Promise<void> {
  const role = await prisma.accessRole.findFirst({ where: { isSuperAdmin: true }, select: { id: true } });
  const roleId = role?.id ?? SUPER_ADMIN_ROLE_ID;
  if (!role) {
    await prisma.accessRole.create({
      data: { id: roleId, name: 'Super Admin', description: 'Full access. Cannot be edited.', isSuperAdmin: true },
    });
  }

  const existing = await prisma.user.findFirst({ where: { roleId, isActive: true }, select: { email: true } });
  if (existing) {
    logger.info(`✔ Super admin present (${existing.email})`);
    return;
  }

  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const byEmail = await prisma.user.findUnique({ where: { email } });
  if (byEmail) {
    await prisma.user.update({ where: { id: byEmail.id }, data: { roleId, role: 'SUPER_ADMIN', isActive: true } });
    logger.info(`✔ Promoted ${email} to super admin`);
    return;
  }

  await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(env.ADMIN_PASSWORD),
      fullName: env.ADMIN_FULL_NAME,
      role: 'SUPER_ADMIN',
      roleId,
    },
  });
  logger.info(`✔ Super admin created: ${email}`);
}
