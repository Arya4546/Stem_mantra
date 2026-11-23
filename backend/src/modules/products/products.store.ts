import crypto from 'crypto';
import sharp from 'sharp';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { fetchCatalogue, isConfigured, SourceError, type RawProduct } from './products.source';

/**
 * In-memory copy of the S-One catalogue.
 *
 * Reading all pages from S-One takes about a minute, so visitors never wait for it: the catalogue is
 * loaded in the background at start-up and refreshed on a timer. If a refresh fails, the last good
 * copy keeps being served. Images (base64 or URLs in S-One) are re-encoded to small WebP files once,
 * then served from memory by our own /api/public/products/:id/images/:n route.
 */

export interface StoredImage {
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  etag: string;
}

export interface StoredProduct {
  id: string;
  name: string;
  sku: string;
  category: string;
  brand: string;
  description: string;
  unit: string;
  price: number | null;
  gstPercent: number | null;
  imageCount: number;
  /** Lower-cased name + sku + category + brand, for search. */
  haystack: string;
}

export interface Snapshot {
  products: StoredProduct[];
  byId: Map<string, StoredProduct>;
  categories: { name: string; count: number }[];
  fetchedAt: number;
  /** False while the very first load is still running (partial data). */
  complete: boolean;
}

const UNCATEGORISED = 'Other';
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGES_PER_PRODUCT = 3;
const MAX_ACTIVE_MS = 30_000;

let snapshot: Snapshot | null = null;
const images = new Map<string, { sourceHash: string; items: StoredImage[] }>();
let running: Promise<void> | null = null;
let lastError: string | null = null;

export const getSnapshot = (): Snapshot | null => snapshot;
export const getImages = (productId: string): StoredImage[] => images.get(productId)?.items ?? [];
export const getStatus = () => ({
  configured: isConfigured(),
  loaded: snapshot !== null,
  complete: snapshot?.complete ?? false,
  products: snapshot?.products.length ?? 0,
  fetchedAt: snapshot?.fetchedAt ?? null,
  lastError,
});

// ── Images ───────────────────────────────────────────────────────────────

async function loadImageBytes(source: string): Promise<Buffer | null> {
  const data = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(source);
  if (data) {
    const buf = Buffer.from(data[1].replace(/\s/g, ''), 'base64');
    return buf.length > 0 && buf.length <= MAX_IMAGE_BYTES ? buf : null;
  }
  if (/^https:\/\//i.test(source)) {
    const res = await fetch(source, { signal: AbortSignal.timeout(MAX_ACTIVE_MS), redirect: 'follow' });
    if (!res.ok) return null;
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_IMAGE_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length <= MAX_IMAGE_BYTES ? buf : null;
  }
  return null;
}

async function encode(source: string): Promise<StoredImage | null> {
  try {
    const input = await loadImageBytes(source);
    if (!input) return null;
    const base = () => sharp(input, { failOn: 'error', limitInputPixels: 60_000_000, animated: false }).rotate();
    const full = await base().resize({ width: 1100, height: 1100, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    const thumb = await base().resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    return {
      full: full.data,
      thumb,
      width: full.info.width,
      height: full.info.height,
      etag: `"${crypto.createHash('sha1').update(full.data).digest('hex').slice(0, 16)}"`,
    };
  } catch (err) {
    logger.warn('S-One product image skipped', { error: (err as Error).message });
    return null;
  }
}

async function prepareImages(productId: string, sources: string[]): Promise<void> {
  const list = sources.filter((s) => s.length > 0).slice(0, MAX_IMAGES_PER_PRODUCT);
  if (list.length === 0) {
    images.delete(productId);
    return;
  }
  const sourceHash = crypto.createHash('sha1').update(list.join('\n')).digest('hex');
  if (images.get(productId)?.sourceHash === sourceHash) return; // unchanged since the last sync

  const items: StoredImage[] = [];
  for (const source of list) {
    const img = await encode(source);
    if (img) items.push(img);
  }
  if (items.length > 0) images.set(productId, { sourceHash, items });
  else images.delete(productId);
}

// ── Catalogue ─────────────────────────────────────────────────────────────

function toStored(raw: RawProduct): StoredProduct {
  const category = raw.category || UNCATEGORISED;
  return {
    id: raw.id,
    name: raw.name,
    sku: raw.sku,
    category,
    brand: raw.brand,
    description: raw.description,
    unit: raw.unit,
    price: raw.sellingPrice,
    gstPercent: raw.gstPercent,
    imageCount: getImages(raw.id).length,
    haystack: `${raw.name} ${raw.sku} ${category} ${raw.brand}`.toLowerCase(),
  };
}

function build(products: StoredProduct[], complete: boolean): Snapshot {
  const counts = new Map<string, number>();
  for (const p of products) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  return {
    products,
    byId: new Map(products.map((p) => [p.id, p])),
    categories: [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
    fetchedAt: Date.now(),
    complete,
  };
}

/** Reads the whole catalogue from S-One. Only one run at a time; a second call joins the first. */
export function refreshCatalogue(): Promise<void> {
  if (!isConfigured()) return Promise.resolve();
  if (running) return running;

  running = (async () => {
    const started = Date.now();
    const firstLoad = snapshot === null;
    const collected = new Map<string, StoredProduct>();
    try {
      const total = await fetchCatalogue(async (page, isLast) => {
        for (const raw of page) {
          await prepareImages(raw.id, raw.images);
          collected.set(raw.id, toStored(raw));
        }
        // First load: show what has arrived so far. Later refreshes swap in one complete copy at the end.
        if (firstLoad || isLast) snapshot = build([...collected.values()], isLast);
      });

      // Drop images of products that no longer exist in S-One.
      for (const id of [...images.keys()]) if (!collected.has(id)) images.delete(id);
      lastError = null;
      logger.info(`✔ S-One catalogue synced: ${total} products in ${Math.round((Date.now() - started) / 1000)}s`);
    } catch (err) {
      lastError = (err as Error).message;
      // A first load that failed half-way keeps its partial data but is flagged incomplete so it retries soon.
      logger.error('S-One catalogue sync failed', { error: lastError });
      throw err;
    } finally {
      running = null;
    }
  })();
  return running;
}

const RETRY_AFTER_FAILURE_MS = 60_000;

/** Starts the background refresh loop; returns a function that stops it. */
export function startCatalogueSync(): () => void {
  if (!isConfigured()) {
    logger.warn('S_ONE_API_KEY is not set — the Products page is disabled');
    return () => undefined;
  }
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const loop = async (): Promise<void> => {
    let delay = env.PRODUCTS_REFRESH_MINUTES * 60_000;
    try {
      await refreshCatalogue();
    } catch (err) {
      // A rejected key will not fix itself in a minute; check less often.
      delay = err instanceof SourceError && !err.retryable ? 10 * 60_000 : RETRY_AFTER_FAILURE_MS;
    }
    if (!stopped) {
      timer = setTimeout(() => void loop(), delay);
      timer.unref();
    }
  };
  void loop();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
