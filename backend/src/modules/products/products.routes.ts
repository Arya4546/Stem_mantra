import crypto from 'crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import * as service from './products.service';
import { deleteProducts, ingestProducts } from './products.ingest';
import { deleteManySchema, ingestBodySchema, productIdParam } from './products.validators';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../database/prisma';
import { AppError, HttpStatus } from '../../shared/errors/app-error';
import { validate } from '../../shared/middleware/validate';
import { asyncHandler } from '../../shared/utils/async-handler';
import { clientIp } from '../../shared/utils/request-info';
import { sendSuccess } from '../../shared/utils/response';

// ── Public (website) ──────────────────────────────────────────────────────

const listQuery = z.object({
  q: z.string().trim().max(80).optional(),
  category: z.string().trim().max(120).optional(),
  sort: z.enum(['featured', 'name', 'price-asc', 'price-desc']).default('featured'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

export const productsPublicRouter = Router();

productsPublicRouter.get(
  '/',
  validate(listQuery, 'query'),
  asyncHandler(async (_req, res) => {
    const { items, pagination, updatedAt } = await service.listProducts(res.locals.query as service.ProductListQuery);
    sendSuccess(res, items, 'OK', 200, { pagination, complete: true, updatedAt });
  }),
);

productsPublicRouter.get(
  '/categories',
  asyncHandler(async (_req, res) => sendSuccess(res, await service.listCategories())),
);

productsPublicRouter.get(
  '/:id',
  validate(productIdParam, 'params'),
  asyncHandler(async (_req, res) => sendSuccess(res, await service.getProduct(res.locals.params.id))),
);

// ── Integration: S-One pushes products here ───────────────────────────────

const digest = (value: string) => crypto.createHash('sha256').update(value).digest();

/** Machine-to-machine auth: the shared key in the X-API-Key header (compared in constant time). */
function requireIngestKey(req: Request, _res: Response, next: NextFunction): void {
  if (!env.PRODUCTS_INGEST_API_KEY) {
    next(new AppError('Product import is not configured on this server.', HttpStatus.SERVICE_UNAVAILABLE));
    return;
  }
  const sent = req.get('x-api-key') ?? '';
  if (!sent || !crypto.timingSafeEqual(digest(sent), digest(env.PRODUCTS_INGEST_API_KEY))) {
    logger.warn('Product import: rejected API key', { ip: clientIp(req) });
    next(new AppError('Invalid or missing API key.', HttpStatus.UNAUTHORIZED));
    return;
  }
  next();
}

/** Failed keys count, successful pushes don't: guessing is slow, a full catalogue push is not. */
const keyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many failed attempts. Please try again later.', data: null },
});

/** Writes an audit row (no signed-in user: shown as "system" in the audit log). */
async function auditIntegration(req: Request, action: string, summary: string, entityId: string | null = null) {
  await prisma.auditLog
    .create({ data: { userId: null, action, entity: 'product', entityId, summary: summary.slice(0, 300), ip: clientIp(req) ?? null } })
    .catch((err: Error) => logger.error('Product import: audit failed', { error: err.message }));
}

export const productsIntegrationRouter = Router();
productsIntegrationRouter.use(keyLimiter, requireIngestKey);

/**
 * Create or update products. Body: { "products": [ … up to 50 … ] } or one product object.
 * Answers 200 with a per-item result (check `failed`); 422 when no item could be saved.
 */
productsIntegrationRouter.post(
  '/',
  // Base64 images make these bodies large; the global 1 MB limit applies everywhere else.
  express.json({ limit: '19mb' }),
  validate(ingestBodySchema),
  asyncHandler(async (req, res) => {
    const { products } = req.body as { products: unknown[] };
    const summary = await ingestProducts(products);
    if (summary.created || summary.updated || summary.failed) {
      await auditIntegration(
        req,
        'import',
        `S-One push: ${summary.created} created, ${summary.updated} updated, ${summary.unchanged} unchanged, ${summary.failed} failed`,
      );
    }
    const noneSaved = summary.failed === summary.received;
    sendSuccess(
      res,
      summary,
      summary.failed ? (noneSaved ? 'No product was saved' : 'Some products were not saved') : 'OK',
      noneSaved ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.OK,
    );
  }),
);

/** Delete several products: { "ids": ["12", "13"] } */
productsIntegrationRouter.post(
  '/delete',
  express.json({ limit: '100kb' }),
  validate(deleteManySchema),
  asyncHandler(async (req, res) => {
    const deleted = await deleteProducts((req.body as z.infer<typeof deleteManySchema>).ids);
    if (deleted.length) await auditIntegration(req, 'delete', `S-One removed ${deleted.length} product(s): ${deleted.join(', ')}`);
    sendSuccess(res, { deleted });
  }),
);

productsIntegrationRouter.delete(
  '/:id',
  validate(productIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof productIdParam>;
    const deleted = await deleteProducts([id]);
    if (deleted.length === 0) throw new AppError('Product not found', HttpStatus.NOT_FOUND);
    await auditIntegration(req, 'delete', `S-One removed product ${id}`, id);
    sendSuccess(res, { deleted });
  }),
);
