import { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { env } from '../../config/env';
import { AppError, HttpStatus } from '../../shared/errors/app-error';
import { cache, CacheKeys } from '../../shared/utils/cache';
import { paginationMeta } from '../../shared/utils/response';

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

const CACHE_TTL_MS = 60_000;

const productSelect = {
  id: true,
  name: true,
  sku: true,
  category: true,
  brand: true,
  description: true,
  unit: true,
  price: true,
  gstPercent: true,
  updatedAt: true,
  images: {
    orderBy: { position: 'asc' },
    select: { media: { select: { url: true, thumbUrl: true, width: true, height: true } } },
  },
} satisfies Prisma.ProductSelect;
type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

// Tie-breakers keep paging stable when many products share a price or name.
const ORDER: Record<ProductSort, Prisma.ProductOrderByWithRelationInput[]> = {
  // Products with a photo first (they look best), then A–Z.
  featured: [{ imageCount: 'desc' }, { name: 'asc' }, { id: 'asc' }],
  name: [{ name: 'asc' }, { id: 'asc' }],
  'price-asc': [{ price: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }],
  'price-desc': [{ price: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }],
};

function toPublic(p: ProductRow): PublicProduct {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    category: p.category,
    brand: p.brand,
    description: p.description,
    unit: p.unit,
    // Purchase price, stock levels and other internal fields are never stored or exposed.
    price: env.PRODUCTS_SHOW_PRICE && p.price !== null ? p.price.toNumber() : null,
    gstPercent: env.PRODUCTS_SHOW_PRICE && p.gstPercent !== null ? p.gstPercent.toNumber() : null,
    images: p.images.map(({ media }) => ({
      url: media.url,
      thumbUrl: media.thumbUrl ?? media.url,
      width: media.width ?? 0,
      height: media.height ?? 0,
    })),
  };
}

export interface ProductListQuery {
  q?: string;
  category?: string;
  sort: ProductSort;
  page: number;
  limit: number;
}

function whereFor(query: ProductListQuery): Prisma.ProductWhereInput {
  const terms = (query.q ?? '').split(/\s+/).filter(Boolean).slice(0, 8);
  const where: Prisma.ProductWhereInput = {};
  if (query.category) where.category = query.category;
  // Every word must appear in the name, SKU, category or brand.
  if (terms.length) {
    where.AND = terms.map((t) => ({
      OR: (['name', 'sku', 'category', 'brand'] as const).map((field) => ({ [field]: { contains: t, mode: 'insensitive' } })),
    }));
  }
  return where;
}

export function listProducts(query: ProductListQuery) {
  const load = async () => {
      const where = whereFor(query);
      const [rows, total, latest] = await Promise.all([
        prisma.product.findMany({
          where,
          select: productSelect,
          orderBy: ORDER[query.sort],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        prisma.product.count({ where }),
        prisma.product.aggregate({ _max: { updatedAt: true } }),
      ]);
      return {
        items: rows.map(toPublic),
        pagination: paginationMeta(query.page, query.limit, total),
        updatedAt: latest._max.updatedAt?.toISOString() ?? null,
      };
  };
  // Free-text searches are not cached: their number is unbounded.
  if (query.q) return load();
  return cache.wrap(`${CacheKeys.products}list:${JSON.stringify(query)}`, load, CACHE_TTL_MS);
}

export function listCategories() {
  return cache.wrap(
    `${CacheKeys.products}categories`,
    async () => {
      const groups = await prisma.product.groupBy({ by: ['category'], _count: { _all: true } });
      const categories = groups
        .map((g) => ({ name: g.category, count: g._count._all }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
      return { categories, total: categories.reduce((sum, c) => sum + c.count, 0), complete: true };
    },
    CACHE_TTL_MS,
  );
}

export async function getProduct(id: string): Promise<PublicProduct> {
  const product = await cache.wrap(
    `${CacheKeys.products}one:${id}`,
    () => prisma.product.findUnique({ where: { id }, select: productSelect }),
    CACHE_TTL_MS,
  );
  if (!product) throw new AppError('Product not found', HttpStatus.NOT_FOUND);
  return toPublic(product);
}
