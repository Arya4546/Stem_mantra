import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { anySignedIn } from '../../shared/middleware/auth';
import { asyncHandler } from '../../shared/utils/async-handler';
import { sendSuccess } from '../../shared/utils/response';
import { scopeOf, type Permission } from '../../shared/permissions/catalogue';

export const dashboardRouter = Router();

/** null = no access to that module (the section is hidden in the admin). */
function scoped<T>(req: Request, perm: Permission, build: (scope: string) => T): T | null {
  const scope = scopeOf(req.user!.access, perm);
  return scope ? build(scope) : null;
}

const enquiryWhere = (scope: string): Prisma.EnquiryWhereInput => (scope === 'all' ? {} : { type: scope as 'CONTACT' | 'DEMO' });
const postWhere = (req: Request, scope: string): Prisma.BlogPostWhereInput => (scope === 'own' ? { authorId: req.user!.id } : {});

// Every signed-in admin can open the dashboard; each number/list is included only with the matching permission.
dashboardRouter.get(
  '/',
  anySignedIn,
  asyncHandler(async (req, res) => {
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    const enq = scoped(req, 'enquiries.view', enquiryWhere);
    const posts = scoped(req, 'blog.view', (s) => postWhere(req, s));
    const none = Promise.resolve(null);

    const [photos, galleryTypes, clients, testimonials, published, drafts, newEnquiries, enquiriesThisWeek, failedEmails, recentEnquiries, recentActivity] =
      await Promise.all([
        scoped(req, 'gallery.view', () => prisma.galleryImage.count()) ?? none,
        scoped(req, 'gallery.view', () => prisma.galleryCategory.count()) ?? none,
        scoped(req, 'clients.view', () => prisma.client.count()) ?? none,
        scoped(req, 'testimonials.view', () => prisma.testimonial.count()) ?? none,
        posts ? prisma.blogPost.count({ where: { ...posts, status: 'PUBLISHED' } }) : none,
        posts ? prisma.blogPost.count({ where: { ...posts, status: 'DRAFT' } }) : none,
        enq ? prisma.enquiry.count({ where: { ...enq, status: 'NEW' } }) : none,
        enq ? prisma.enquiry.count({ where: { ...enq, createdAt: { gte: weekAgo } } }) : none,
        enq ? prisma.enquiry.count({ where: { ...enq, emailStatus: 'FAILED' } }) : none,
        enq
          ? prisma.enquiry.findMany({
              where: enq,
              orderBy: { createdAt: 'desc' },
              take: 6,
              select: { id: true, type: true, name: true, organization: true, status: true, createdAt: true },
            })
          : none,
        // Activity comes from the audit log, which only the Super Admin may see.
        req.user!.access.superAdmin
          ? prisma.auditLog.findMany({
              orderBy: { createdAt: 'desc' },
              take: 8,
              select: { id: true, action: true, entity: true, summary: true, createdAt: true, user: { select: { fullName: true } } },
            })
          : none,
      ]);

    sendSuccess(res, {
      counts: { photos, galleryTypes, clients, testimonials, posts: published, drafts, newEnquiries, enquiriesThisWeek, failedEmails },
      recentEnquiries,
      recentActivity,
    });
  }),
);

/** Lightweight badge counts for the admin sidebar. */
dashboardRouter.get(
  '/badges',
  anySignedIn,
  asyncHandler(async (req, res) => {
    const enq = scoped(req, 'enquiries.view', enquiryWhere);
    const newEnquiries = enq ? await prisma.enquiry.count({ where: { ...enq, status: 'NEW' } }) : 0;
    sendSuccess(res, { newEnquiries });
  }),
);
