import { env } from '../../config/env';
import { AppError, HttpStatus } from '../../shared/errors/app-error';
import { paginationMeta } from '../../shared/utils/response';
import { getImages, getSnapshot, type Snapshot, type StoredProduct } from './products.store';
import { isConfigured } from './products.source';

export type ProductSort = 'featured' | 'name' | 'price-asc' | 'price-desc';

export interface PublicProduct {
  id: string;
  name: string;
  sku: string | null;
  category: string;
  brand: string | null;
  description: string | null;
  unit: string | null;
  price: number | null;
  gstPercent: number | null;
  images: { url: string; thumbUrl: string; width: number; height: number }[];
}

const byName = (a: StoredProduct, b: StoredProduct) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true });

const SORTERS: Record<ProductSort, (a: StoredProduct, b: StoredProduct) => number> = {
  // Products with a photo first (they look best), then A–Z.
  featured: (a, b) => Number(b.imageCount > 0) - Number(a.imageCount > 0) || byName(a, b),
  name: byName,
  'price-asc': (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || byName(a, b),
  'price-desc': (a, b) => (b.price ?? -1) - (a.price ?? -1) || byName(a, b),
};

function requireSnapshot(): Snapshot {
  const snap = getSnapshot();
  if (snap) return snap;
  throw new AppError(
    isConfigured() ? 'The product catalogue is loading. Please try again in a moment.' : 'Products are not available right now.',
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

function toPublic(p: StoredProduct): PublicProduct {
  const stored = getImages(p.id);
  return {
    id: p.id,
    name: p.name,
    sku: p.sku || null,
    category: p.category,
    brand: p.brand || null,
    description: p.description || null,
    unit: p.unit || null,
    // Purchase price, stock levels and other internal fields are never exposed.
    price: env.PRODUCTS_SHOW_PRICE ? p.price : null,
    gstPercent: env.PRODUCTS_SHOW_PRICE ? p.gstPercent : null,
    images: stored.map((img, i) => {
      const v = img.etag.replace(/"/g, '');
      return {
        url: `/api/public/products/${encodeURIComponent(p.id)}/images/${i}?v=${v}`,
        thumbUrl: `/api/public/products/${encodeURIComponent(p.id)}/images/${i}?size=thumb&v=${v}`,
        width: img.width,
        height: img.height,
      };
    }),
  };
}

export interface ProductListQuery {
  q?: string;
  category?: string;
  sort: ProductSort;
  page: number;
  limit: number;
}

export function listProducts(query: ProductListQuery) {
  const snap = requireSnapshot();
  const terms = (query.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);

  let items = snap.products;
  if (query.category) items = items.filter((p) => p.category === query.category);
  if (terms.length) items = items.filter((p) => terms.every((t) => p.haystack.includes(t)));

  const sorted = [...items].sort(SORTERS[query.sort]);
  const start = (query.page - 1) * query.limit;
  return {
    items: sorted.slice(start, start + query.limit).map(toPublic),
    pagination: paginationMeta(query.page, query.limit, sorted.length),
    complete: snap.complete,
    updatedAt: new Date(snap.fetchedAt).toISOString(),
  };
}

export function listCategories() {
  const snap = requireSnapshot();
  return { categories: snap.categories, total: snap.products.length, complete: snap.complete };
}

export function getProduct(id: string): PublicProduct {
  const product = requireSnapshot().byId.get(id);
  if (!product) throw new AppError('Product not found', HttpStatus.NOT_FOUND);
  return toPublic(product);
}
