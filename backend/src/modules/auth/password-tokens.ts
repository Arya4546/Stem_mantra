/**
 * Single-use "set your password" links for invited users and admin-triggered resets.
 * The raw token only ever exists in the email; the database stores its SHA-256 hash.
 * The link puts the token in the URL fragment (#token=…), so it is never sent to the server in a
 * page request, never written to access logs and never leaked through the Referer header.
 */
import type { PasswordTokenPurpose } from '@prisma/client';
import type { Tx } from '../../database/prisma';
import { env } from '../../config/env';
import { escapeHtml, sendMail, type MailResult } from '../../shared/utils/mailer';
import { randomToken, sha256 } from '../../shared/utils/hash';

export const TOKEN_TTL_HOURS: Record<PasswordTokenPurpose, number> = { INVITE: 72, RESET: 2 };

/** Creates a new link and invalidates any earlier unused link for the same user. */
export async function issuePasswordToken(
  tx: Tx,
  userId: string,
  purpose: PasswordTokenPurpose,
  createdById: string | null,
): Promise<string> {
  const now = new Date();
  await tx.passwordToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  const raw = randomToken(32);
  await tx.passwordToken.create({
    data: {
      tokenHash: sha256(raw),
      userId,
      purpose,
      createdById,
      expiresAt: new Date(now.getTime() + TOKEN_TTL_HOURS[purpose] * 3600_000),
    },
  });
  return raw;
}

export function passwordLink(raw: string): string {
  return `${env.SITE_URL.replace(/\/+$/, '')}/set-password#token=${raw}`;
}

export function sendPasswordEmail(
  to: { email: string; fullName: string },
  purpose: PasswordTokenPurpose,
  link: string,
  invitedBy?: string,
): Promise<MailResult> {
  const hours = TOKEN_TTL_HOURS[purpose];
  const name = escapeHtml(to.fullName);
  const subject = purpose === 'INVITE' ? 'You have been invited to the STEMmantra website admin' : 'Reset your STEMmantra admin password';
  const intro =
    purpose === 'INVITE'
      ? `${invitedBy ?? 'An administrator'} has invited you to manage the STEMmantra website.`
      : 'An administrator started a password reset for your STEMmantra website admin account.';
  const action = purpose === 'INVITE' ? 'Set your password' : 'Choose a new password';
  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:16px;padding:32px">
<tr><td>
<p style="font-size:16px;margin:0 0 12px">Hi ${name},</p>
<p style="font-size:15px;line-height:1.6;margin:0 0 24px">${escapeHtml(intro)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#f97316;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">${action}</a></p>
<p style="font-size:13px;line-height:1.6;color:#64748b;margin:0">This link works once and expires in ${hours} hours. If you weren't expecting this email, you can ignore it.</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `Hi ${to.fullName},\n\n${intro}\n\n${action}: ${link}\n\nThis link works once and expires in ${hours} hours. If you weren't expecting this email, you can ignore it.`;
  return sendMail({ to: [to.email], subject, html, text });
}
