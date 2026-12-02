import { z } from 'zod';

/**
 * One product as S-One sends it. Same field names as S-One's own products API, so its existing
 * export code can push the objects unchanged.
 */

export const PRODUCT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_IMAGES_PER_PRODUCT = 3;
export const MAX_PRODUCTS_PER_REQUEST = 50;

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
    .pipe(z.string().max(max, `must be at most ${max} characters`));

const amount = (max: number) =>
  z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > max) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `must be a number between 0 and ${max}` });
        return z.NEVER;
      }
      return Math.round(n * 100) / 100;
    });

export const incomingProductSchema = z.object({
  id: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .pipe(z.string().regex(PRODUCT_ID, 'id may only contain letters, digits, "-" and "_" (max 64)')),
  name: text(300).pipe(z.string().min(1, 'name is required')),
  sku: text(120),
  category: text(120),
  brand: text(120),
  description: text(20_000),
  unit: text(40),
  sellingPrice: amount(9_999_999_999),
  gstPercent: amount(100),
  /**
   * Base64 data URLs (data:image/png;base64,…) or https URLs on an allowed host. Only the first
   * three are used. Leave the field out to keep the stored images; send [] to remove them.
   */
  images: z
    .array(z.string().max(20_000_000))
    .max(10)
    .nullish()
    .transform((v) => (v === null ? [] : v)),
});
export type IncomingProduct = z.infer<typeof incomingProductSchema>;

/**
 * Accepts `{ "products": [ … ] }` (also S-One's page format `{ ok, products, nextCursor }`) or a
 * single product object. Items are validated one by one so one bad row doesn't reject the batch.
 */
export const ingestBodySchema = z.union([
  z.object({ products: z.array(z.unknown()).min(1).max(MAX_PRODUCTS_PER_REQUEST) }).passthrough(),
  z
    .object({ id: z.unknown() })
    .passthrough()
    .transform((one) => ({ products: [one as unknown] })),
]);

export const productIdParam = z.object({ id: z.string().regex(PRODUCT_ID, 'Invalid product id') });

export const deleteManySchema = z.object({
  ids: z.array(z.string().regex(PRODUCT_ID, 'Invalid product id')).min(1).max(500),
});
