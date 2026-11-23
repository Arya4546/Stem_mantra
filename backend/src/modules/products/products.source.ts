import { z } from 'zod';
import { env } from '../../config/env';
import { logger } from '../../config/logger';

/**
 * Reads the product catalogue from S-One (read-only API, X-API-Key header).
 * The key stays on the server; browsers only ever talk to our own /api/public/products.
 */

const text = z.string().nullish().transform((v) => (v ?? '').trim());
const num = z.union([z.number(), z.string()]).nullish().transform((v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
});

const rawProductSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  name: text,
  sku: text,
  category: text,
  brand: text,
  description: text,
  unit: text,
  sellingPrice: num,
  gstPercent: num,
  images: z.array(z.string()).nullish().transform((v) => v ?? []),
});
export type RawProduct = z.infer<typeof rawProductSchema>;

const pageSchema = z.object({
  ok: z.literal(true),
  products: z.array(z.unknown()),
  nextCursor: z.string().nullish(),
});

const PAGE_SIZE = 50; // API maximum
const MAX_PAGES = 200; // 10,000 products — a guard against a cursor loop
const REQUEST_TIMEOUT_MS = 60_000;

export class SourceError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export const isConfigured = (): boolean => Boolean(env.S_ONE_API_KEY);

async function fetchPage(cursor: string | null): Promise<z.infer<typeof pageSchema>> {
  const url = new URL(env.S_ONE_API_URL);
  url.searchParams.set('limit', String(PAGE_SIZE));
  url.searchParams.set('images', '1'); // must be repeated on every page (see the API doc)
  if (cursor) url.searchParams.set('cursor', cursor);

  let lastError: Error = new Error('unknown');
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'X-API-Key': env.S_ONE_API_KEY ?? '', accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.status === 401 || res.status === 403) {
        throw new SourceError(`S-One rejected the API key (HTTP ${res.status})`, false);
      }
      if (!res.ok) throw new SourceError(`S-One answered HTTP ${res.status}`, true);
      const parsed = pageSchema.safeParse(await res.json());
      if (!parsed.success) throw new SourceError('S-One returned an unexpected response', true);
      return parsed.data;
    } catch (err) {
      lastError = err as Error;
      if (err instanceof SourceError && !err.retryable) throw err;
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  throw new SourceError(`S-One request failed: ${lastError.message}`, true);
}

/**
 * Walks every page. `onPage` receives the products of each page as soon as it arrives, so the very
 * first load (about a minute for ~900 products) can already show data.
 */
export async function fetchCatalogue(onPage: (products: RawProduct[], isLast: boolean) => Promise<void>): Promise<number> {
  let cursor: string | null = null;
  const seenCursors = new Set<string>();
  let total = 0;
  let skipped = 0;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await fetchPage(cursor);
    const products: RawProduct[] = [];
    for (const item of body.products) {
      const p = rawProductSchema.safeParse(item);
      // Rows without an id or a name cannot be shown; skip them rather than failing the whole sync.
      if (p.success && p.data.name) products.push(p.data);
      else skipped++;
    }
    total += products.length;

    cursor = body.nextCursor ?? null;
    // An empty page with a cursor is NOT the end (API doc): only a missing cursor is.
    const isLast = !cursor || seenCursors.has(cursor);
    if (cursor) seenCursors.add(cursor);
    await onPage(products, isLast);
    if (isLast) break;
  }
  if (skipped > 0) logger.warn(`S-One: skipped ${skipped} product rows without an id or name`);
  return total;
}
