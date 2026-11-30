import crypto from 'crypto';
import { prisma } from '../../database/prisma';
import { logger } from '../../config/logger';
import { AppError, HttpStatus } from '../../shared/errors/app-error';
import { comparePassword, DUMMY_PASSWORD_HASH, hashPassword, randomToken, sha256 } from '../../shared/utils/hash';
import { refreshExpiryDate, signAccessToken } from '../../shared/utils/tokens';
import { accessForRole, roleSelect } from '../../shared/middleware/auth';
import { accessToJson, type Scope } from '../../shared/permissions/catalogue';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: { id: string; name: string; isSuperAdmin: boolean };
}

/** The signed-in user plus everything the admin UI needs to show/hide features. */
export interface MeUser extends SessionUser {
  permissions: Record<string, Scope>;
}

const withRole = { accessRole: { select: roleSelect } } as const;

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export async function login(email: string, password: string, meta: ClientMeta): Promise<IssuedSession> {
  const user = await prisma.user.findUnique({ where: { email }, include: withRole });

  // Always run bcrypt so response time doesn't reveal whether the email exists.
  const passwordOk = await comparePassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);

  if (!user || !user.isActive) {
    throw AppError.unauthorized('Invalid email or password');
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    throw new AppError(
      `Too many failed attempts. This account is locked for ${minutes} more minute${minutes === 1 ? '' : 's'}.`,
      HttpStatus.LOCKED,
    );
  }

  if (!passwordOk) {
    const attempts = user.failedLoginAttempts + 1;
    const lock = attempts >= MAX_FAILED_ATTEMPTS;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: lock ? 0 : attempts,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      },
    });
    if (lock) logger.warn(`Account locked after ${MAX_FAILED_ATTEMPTS} failed logins`, { userId: user.id, ip: meta.ip });
    throw AppError.unauthorized('Invalid email or password');
  }

  const session = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    const refreshToken = randomToken();
    await tx.refreshToken.create({
      data: {
        tokenHash: sha256(refreshToken),
        familyId: crypto.randomUUID(),
        userId: user.id,
        expiresAt: refreshExpiryDate(),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
    });
    await tx.auditLog.create({
      data: { userId: user.id, action: 'login', entity: 'user', entityId: user.id, ip: meta.ip },
    });
    return {
      accessToken: signAccessToken({ sub: user.id, tv: user.tokenVersion }),
      refreshToken,
    };
  });

  return { ...session, user: toSessionUser(user) };
}

/**
 * Rotates the refresh token. Presenting an already-rotated token means it was copied:
 * the whole token family is revoked and the user has to sign in again.
 */
export async function refresh(rawToken: string | undefined, meta: ClientMeta): Promise<IssuedSession> {
  if (!rawToken) throw AppError.unauthorized();
  const expired = () => AppError.unauthorized('Your session has expired. Please sign in again.');

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: { user: { include: withRole } },
  });
  if (!stored) throw expired();

  if (stored.revokedAt) {
    // Committed on its own (outside any transaction) so the revocation sticks.
    await prisma.refreshToken.updateMany({
      where: { familyId: stored.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    logger.warn('Refresh token re-use detected — token family revoked', { userId: stored.userId, ip: meta.ip });
    throw expired();
  }
  if (stored.expiresAt < new Date() || !stored.user.isActive) throw expired();

  const next = randomToken();
  const rotated = await prisma.$transaction(async (tx) => {
    // Conditional revoke: if two refreshes race with the same token, only one wins.
    const { count } = await tx.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count !== 1) return false;
    const created = await tx.refreshToken.create({
      data: {
        tokenHash: sha256(next),
        familyId: stored.familyId,
        userId: stored.userId,
        expiresAt: refreshExpiryDate(),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
    });
    await tx.refreshToken.update({ where: { id: stored.id }, data: { replacedBy: created.id } });
    return true;
  });
  if (!rotated) throw expired();

  return {
    accessToken: signAccessToken({ sub: stored.user.id, tv: stored.user.tokenVersion }),
    refreshToken: next,
    user: toSessionUser(stored.user),
  };
}

export async function logout(rawToken: string | undefined, userId?: string): Promise<void> {
  if (!rawToken) return;
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(rawToken) } });
  if (!stored) return;
  await prisma.$transaction([
    prisma.refreshToken.updateMany({ where: { familyId: stored.familyId, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.auditLog.create({ data: { userId: userId ?? stored.userId, action: 'logout', entity: 'user', entityId: stored.userId } }),
  ]);
}

export async function getMe(userId: string): Promise<MeUser> {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: withRole });
  if (!user || !user.isActive) throw AppError.unauthorized();
  return { ...toSessionUser(user), permissions: accessToJson(accessForRole(user.accessRole)) };
}

/** Changing the password signs the user out everywhere else and issues a fresh session here. */
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  meta: ClientMeta,
): Promise<IssuedSession> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive) throw AppError.unauthorized();

  if (!(await comparePassword(currentPassword, user.passwordHash))) {
    throw AppError.unprocessable('Your current password is incorrect', { currentPassword: 'Incorrect password' });
  }

  const passwordHash = await hashPassword(newPassword);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordChangedAt: new Date(), tokenVersion: { increment: 1 } },
      include: withRole,
    });
    await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    const refreshToken = randomToken();
    await tx.refreshToken.create({
      data: {
        tokenHash: sha256(refreshToken),
        familyId: crypto.randomUUID(),
        userId: user.id,
        expiresAt: refreshExpiryDate(),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
    });
    await tx.auditLog.create({
      data: { userId: user.id, action: 'password_change', entity: 'user', entityId: user.id, ip: meta.ip },
    });
    return {
      accessToken: signAccessToken({ sub: updated.id, tv: updated.tokenVersion }),
      refreshToken,
      user: toSessionUser(updated),
    };
  });
}

// ── Invite / reset links ──────────────────────────────────────

async function findUsableToken(rawToken: string) {
  const token = await prisma.passwordToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: { user: { select: { id: true, email: true, fullName: true, isActive: true } } },
  });
  if (!token || token.usedAt || token.expiresAt < new Date() || !token.user.isActive) {
    throw AppError.badRequest('This link is invalid or has expired. Ask an administrator to send a new one.');
  }
  return token;
}

/** Shown on the set-password page before the user types anything. */
export async function inspectPasswordToken(rawToken: string) {
  const token = await findUsableToken(rawToken);
  return { email: token.user.email, fullName: token.user.fullName, purpose: token.purpose };
}

/**
 * Uses the link once: sets the password, signs the account out everywhere and invalidates every
 * other outstanding link. The user then signs in normally.
 */
export async function setPasswordWithToken(rawToken: string, newPassword: string, meta: ClientMeta): Promise<void> {
  const token = await findUsableToken(rawToken);
  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    // Conditional claim: two simultaneous submits of the same link can't both succeed.
    const { count } = await tx.passwordToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (count !== 1) throw AppError.badRequest('This link is invalid or has expired. Ask an administrator to send a new one.');

    await tx.passwordToken.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: new Date() } });
    await tx.user.update({
      where: { id: token.userId },
      data: {
        passwordHash,
        passwordSet: true,
        passwordChangedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
        tokenVersion: { increment: 1 },
      },
    });
    await tx.refreshToken.updateMany({ where: { userId: token.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.auditLog.create({
      data: {
        userId: token.userId,
        action: token.purpose === 'INVITE' ? 'accept_invite' : 'password_reset',
        entity: 'user',
        entityId: token.userId,
        summary: token.user.email,
        ip: meta.ip,
      },
    });
  });
}

/** Housekeeping: drop refresh tokens and password links that expired more than a day ago. */
export async function purgeExpiredRefreshTokens(): Promise<number> {
  const before = new Date(Date.now() - 24 * 3600 * 1000);
  const [refresh, links] = await prisma.$transaction([
    prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: before } } }),
    prisma.passwordToken.deleteMany({ where: { expiresAt: { lt: before } } }),
  ]);
  return refresh.count + links.count;
}

function toSessionUser(user: {
  id: string;
  email: string;
  fullName: string;
  accessRole: { id: string; name: string; isSuperAdmin: boolean };
}): SessionUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: { id: user.accessRole.id, name: user.accessRole.name, isSuperAdmin: user.accessRole.isSuperAdmin },
  };
}
