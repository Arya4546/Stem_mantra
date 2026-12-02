import os from 'os';
import express, { Router, type Request, type Response } from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { prisma } from './database/prisma';
import { globalLimiter } from './config/rate-limit';
import { globalErrorHandler } from './shared/middleware/error-handler';
import { apiNotFound } from './shared/middleware/not-found';
import { requestLogger } from './shared/middleware/request-logger';
import { noStore, sameOriginOnly, shortPublicCache } from './shared/middleware/security';
import { assertAllRoutesGuarded, authenticate } from './shared/middleware/auth';
import { env } from './config/env';
import type { NextIntegration } from './next-app';

import { authRoutes } from './modules/auth/auth.routes';
import { mediaRoutes } from './modules/media/media.routes';
import { uploadRoutes } from './modules/uploads/uploads.routes';
import { galleryAdminRouter, galleryPublicRouter } from './modules/gallery/gallery.routes';
import { clientsAdminRouter, clientsPublicRouter } from './modules/clients/clients.routes';
import { testimonialsAdminRouter, testimonialsPublicRouter } from './modules/testimonials/testimonials.routes';
import { blogAdminRouter, blogPublicRouter } from './modules/blog/blog.routes';
import { enquiriesAdminRouter, enquiriesPublicRouter } from './modules/enquiries/enquiries.routes';
import { productsIntegrationRouter, productsPublicRouter } from './modules/products/products.routes';
import { usersAdminRouter } from './modules/users/users.routes';
import { rolesAdminRouter } from './modules/roles/roles.routes';
import { auditAdminRouter } from './modules/audit/audit.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';

export function createApp(next?: NextIntegration): express.Application {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(
    helmet({
      // Next.js injects inline scripts; a nonce-based CSP would disable static optimisation.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      frameguard: { action: 'sameorigin' },
      // HSTS is set by nginx in production (and must not be sent on http://localhost).
      strictTransportSecurity: false,
    }),
  );
  app.use(compression({ threshold: 1024 }));
  app.use(cookieParser());

  // ── Images uploaded by admins (streamed from Backblaze) ───────────────
  app.use('/media', mediaRoutes);

  // ── REST API ───────────────────────────────────────────────────────────
  const api = Router();
  api.use((_req, res, nextFn) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    nextFn();
  });
  api.use(requestLogger);
  api.use(globalLimiter);
  // Server-to-server (S-One pushes products, API key auth). Mounted before the 1 MB JSON parser
  // because it reads larger bodies (base64 images) itself, and only after the key was checked.
  api.use('/integrations/products', noStore, productsIntegrationRouter);
  api.use(express.json({ limit: '1mb' }));
  api.use(sameOriginOnly);

  api.get('/health', async (_req: Request, res: Response) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, message: 'ok', data: { uptime: Math.round(process.uptime()), instance: os.hostname() } });
    } catch {
      res.status(503).json({ success: false, message: 'database unavailable', data: null });
    }
  });

  api.use('/auth', noStore, authRoutes);

  // Public, read-mostly content (also used by the server-rendered pages)
  api.use('/public/gallery', shortPublicCache, galleryPublicRouter);
  api.use('/public/clients', shortPublicCache, clientsPublicRouter);
  api.use('/public/testimonials', shortPublicCache, testimonialsPublicRouter);
  api.use('/public/blog', shortPublicCache, blogPublicRouter);
  api.use('/public/products', shortPublicCache, productsPublicRouter);
  api.use('/public/enquiries', noStore, enquiriesPublicRouter);

  // Admin (every route requires a signed-in user)
  const admin = Router();
  admin.use(noStore, authenticate);
  // Every route inside these routers carries its own permission check (refuses to start otherwise).
  const adminRouters = {
    '/dashboard': dashboardRouter,
    '/uploads': uploadRoutes,
    '/gallery': galleryAdminRouter,
    '/clients': clientsAdminRouter,
    '/testimonials': testimonialsAdminRouter,
    '/blog': blogAdminRouter,
    '/enquiries': enquiriesAdminRouter,
    '/users': usersAdminRouter,
    '/roles': rolesAdminRouter,
    '/audit': auditAdminRouter,
  };
  assertAllRoutesGuarded(adminRouters);
  for (const [path, router] of Object.entries(adminRouters)) admin.use(path, router);
  api.use('/admin', admin);

  api.use(apiNotFound);
  api.use(globalErrorHandler);
  app.use('/api', api);

  // ── Everything else is the Next.js website ─────────────────────────────
  if (next) {
    app.use((req, res) => {
      void next.handle(req, res);
    });
  } else {
    app.use((_req, res) => {
      res.status(404).type('text/plain').send('Frontend is disabled (SERVE_FRONTEND=false)');
    });
  }

  return app;
}
