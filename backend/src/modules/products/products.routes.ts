import { Router } from 'express';
import { z } from 'zod';
import * as service from './products.service';
import { getImages } from './products.store';
import { validate } from '../../shared/middleware/validate';
import { asyncHandler } from '../../shared/utils/async-handler';
import { sendSuccess } from '../../shared/utils/response';

const listQuery = z.object({
  q: z.string().trim().max(80).optional(),
  category: z.string().trim().max(120).optional(),
  sort: z.enum(['featured', 'name', 'price-asc', 'price-desc']).default('featured'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

const idParam = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid product id') });
const imageParams = idParam.extend({ n: z.coerce.number().int().min(0).max(2) });
const imageQuery = z.object({ size: z.enum(['thumb', 'full']).default('full') });

export const productsPublicRouter = Router();

productsPublicRouter.get(
  '/',
  validate(listQuery, 'query'),
  asyncHandler(async (_req, res) => {
    const { items, pagination, complete, updatedAt } = service.listProducts(res.locals.query as service.ProductListQuery);
    sendSuccess(res, items, 'OK', 200, { pagination, complete, updatedAt });
  }),
);

productsPublicRouter.get(
  '/categories',
  asyncHandler(async (_req, res) => sendSuccess(res, service.listCategories())),
);

productsPublicRouter.get(
  '/:id/images/:n',
  validate(imageParams, 'params'),
  validate(imageQuery, 'query'),
  (req, res) => {
    const { id, n } = res.locals.params as z.infer<typeof imageParams>;
    const { size } = res.locals.query as z.infer<typeof imageQuery>;
    const image = getImages(id)[n];
    if (!image) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    // The URL carries ?v=<hash>, so a changed image gets a new URL: browsers may keep it for a long time.
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    res.setHeader('ETag', image.etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.fresh) {
      res.status(304).end();
      return;
    }
    res.type('image/webp').send(size === 'thumb' ? image.thumb : image.full);
  },
);

productsPublicRouter.get(
  '/:id',
  validate(idParam, 'params'),
  asyncHandler(async (_req, res) => sendSuccess(res, service.getProduct(res.locals.params.id))),
);
