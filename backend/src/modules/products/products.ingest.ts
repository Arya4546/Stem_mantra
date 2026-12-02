import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { b2 } from '../../shared/utils/b2-storage';
import { cache, CacheKeys } from '../../shared/utils/cache';
import { createUploadedAsset, releaseAssets } from '../media/media.service';
import { incomingProductSchema, MAX_IMAGES_PER_PRODUCT, type IncomingProduct } from './products.validators';

/**
 * Writes products pushed by S-One into the `products` / `product_images` tables.
 *
 * Images are re-encoded to WebP and stored in B2 like every other website image (served from
 * /media/…). A product whose image list didn't change since the last push is not re-processed.
 */

const UNCATEGORISED = 'Other';
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;

export type ItemStatus = 'created' | 'updated' | 'unchanged' | 'failed';

export interface ItemResult {
  id: string | null;
  status: ItemStatus;
  /** Validation problems (failed) or images that could not be used (other statuses). */
  errors?: string[];
}

export interface IngestSummary {
  received: number;
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  results: ItemResult[];
}

// ── Images ────────────────────────────────────────────────────────────────

const DATA_URL = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,([A-Za-z0-9+/=\s]+)$/i;

async function loadImageBytes(source: string): Promise<Buffer> {
  const data = DATA_URL.exec(source);
  if (data) {
    const buf = Buffer.from(data[1].replace(/\s/g, ''), 'base64');
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) throw new Error('image is empty or larger than 12 MB');
    return buf;
  }

  let url: URL;
  try {
    url = new URL(source);
  } catch {
    throw new Error('not a data:image/… URL or https URL');
  }
  // Only hosts we trust: the server must never be usable to fetch arbitrary (internal) addresses.
  if (url.protocol !== 'https:' || !env.PRODUCTS_IMAGE_HOSTS.includes(url.hostname.toLowerCase())) {
    throw new Error(`image URLs must be https on ${env.PRODUCTS_IMAGE_HOSTS.join(', ') || '(no host allowed)'}`);
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: 'error' });
  if (!res.ok) throw new Error(`image download answered HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) throw new Error('image is larger than 12 MB');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) throw new Error('image is empty or larger than 12 MB');
  return buf;
}

const hashSources = (list: string[]) => (list.length ? crypto.createHash('sha1').update(list.join('\n')).digest('hex') : null);

/** Encodes and stores the images; returns the new media ids (in order) and per-image problems. */
async function storeImages(productId: string, sources: string[]): Promise<{ mediaIds: string[]; errors: string[] }> {
  const mediaIds: string[] = [];
  const errors: string[] = [];
  for (const [i, source] of sources.entries()) {
    try {
      const buffer = await loadImageBytes(source);
      const media = await createUploadedAsset({ buffer, originalName: `product-${productId}-${i + 1}`, purpose: 'product', userId: null });
      mediaIds.push(media.id);
    } catch (err) {
      errors.push(`images[${i}]: ${(err as Error).message}`);
    }
  }
  return { mediaIds, errors };
}

/** Removes media rows (and their B2 objects) that are no longer attached to a product. */
async function discardMedia(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const keys = await prisma.$transaction((tx) => releaseAssets(tx, ids));
  await b2.removeMany(keys);
}

// ── Products ──────────────────────────────────────────────────────────────

const toDecimal = (n: number | null) => (n === null ? null : new Prisma.Decimal(n));
const sameAmount = (a: Prisma.Decimal | null, b: number | null) => (a === null ? b === null : b !== null && a.equals(b));

function fieldsOf(p: IncomingProduct) {
  return {
    name: p.name,
    sku: p.sku || null,
    category: p.category || UNCATEGORISED,
    brand: p.brand || null,
    description: p.description || null,
    unit: p.unit || null,
  };
}

async function ingestOne(p: IncomingProduct): Promise<ItemResult> {
  const existing = await prisma.product.findUnique({
    where: { id: p.id },
    select: { name: true, sku: true, category: true, brand: true, description: true, unit: true, price: true, gstPercent: true, imagesHash: true },
  });

  const fields = fieldsOf(p);
  const sources = p.images?.filter((s) => s.trim() !== '').slice(0, MAX_IMAGES_PER_PRODUCT);
  const sourcesHash = sources ? hashSources(sources) : undefined;
  // `images` left out = keep the stored ones; same list as last time = nothing to do.
  const imagesChanged = sources !== undefined && (!existing || sourcesHash !== existing.imagesHash);

  if (existing && !imagesChanged) {
    const same =
      (Object.keys(fields) as (keyof typeof fields)[]).every((k) => existing[k] === fields[k]) &&
      sameAmount(existing.price, p.sellingPrice) &&
      sameAmount(existing.gstPercent, p.gstPercent);
    if (same) return { id: p.id, status: 'unchanged' };
  }

  let stored: { mediaIds: string[]; errors: string[] } | null = null;
  if (imagesChanged) stored = await storeImages(p.id, sources!);

  const data = {
    ...fields,
    price: toDecimal(p.sellingPrice),
    gstPercent: toDecimal(p.gstPercent),
    ...(stored && {
      imageCount: stored.mediaIds.length,
      // Remember the list only when every image worked, so a re-push retries the failed ones.
      imagesHash: stored.errors.length === 0 ? (sourcesHash ?? null) : null,
    }),
  };

  let replaced: string[] = [];
  let created = false;
  try {
    replaced = await prisma.$transaction(async (tx) => {
      // Two pushes of the same product at once are applied one after the other.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`product:${p.id}`}))`;
      created = (await tx.product.count({ where: { id: p.id } })) === 0;
      await tx.product.upsert({ where: { id: p.id }, create: { id: p.id, ...data }, update: data });
      if (!stored) return [];

      const old = await tx.productImage.findMany({ where: { productId: p.id }, select: { mediaId: true } });
      await tx.productImage.deleteMany({ where: { productId: p.id } });
      if (stored.mediaIds.length) {
        await tx.productImage.createMany({ data: stored.mediaIds.map((mediaId, position) => ({ productId: p.id, mediaId, position })) });
      }
      return old.map((o) => o.mediaId);
    });
  } catch (err) {
    if (stored) await discardMedia(stored.mediaIds);
    throw err;
  }
  await discardMedia(replaced);

  const result: ItemResult = { id: p.id, status: created ? 'created' : 'updated' };
  if (stored?.errors.length) result.errors = stored.errors;
  return result;
}

/** Validates and stores each product. Never throws for a bad item: it is reported as failed. */
export async function ingestProducts(items: unknown[]): Promise<IngestSummary> {
  const results: ItemResult[] = [];
  const valid = new Map<string, IncomingProduct>();
  const order: string[] = [];

  for (const [i, item] of items.entries()) {
    const parsed = incomingProductSchema.safeParse(item);
    if (!parsed.success) {
      const rawId = item && typeof item === 'object' && 'id' in item ? String((item as { id: unknown }).id).slice(0, 64) : null;
      results.push({
        id: rawId,
        status: 'failed',
        errors: parsed.error.issues.map((issue) => `products[${i}].${issue.path.join('.') || '(item)'}: ${issue.message}`),
      });
      continue;
    }
    // The same id twice in one request: the last one wins.
    if (!valid.has(parsed.data.id)) order.push(parsed.data.id);
    valid.set(parsed.data.id, parsed.data);
  }

  // One at a time: image processing is CPU heavy and the VPS is shared.
  for (const id of order) {
    try {
      results.push(await ingestOne(valid.get(id)!));
    } catch (err) {
      logger.error('Product ingest failed', { productId: id, error: (err as Error).message });
      results.push({ id, status: 'failed', errors: ['could not be saved, please retry'] });
    }
  }

  const count = (s: ItemStatus) => results.filter((r) => r.status === s).length;
  const summary = { received: items.length, created: count('created'), updated: count('updated'), unchanged: count('unchanged'), failed: count('failed'), results };
  if (summary.created || summary.updated) cache.invalidate(CacheKeys.products);
  return summary;
}

/** Deletes products and their images. Returns the ids that existed. */
export async function deleteProducts(ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  const { deleted, mediaIds } = await prisma.$transaction(async (tx) => {
    const rows = await tx.product.findMany({ where: { id: { in: unique } }, select: { id: true, images: { select: { mediaId: true } } } });
    if (rows.length === 0) return { deleted: [] as string[], mediaIds: [] as string[] };
    await tx.product.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } }); // product_images cascade
    return { deleted: rows.map((r) => r.id), mediaIds: rows.flatMap((r) => r.images.map((i) => i.mediaId)) };
  });
  await discardMedia(mediaIds);
  if (deleted.length) cache.invalidate(CacheKeys.products);
  return deleted;
}
