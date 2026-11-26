"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { AlertCircle, Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, MessageSquare, Package, Phone, RefreshCw, Search, X } from "lucide-react";
import { SITE_CONFIG } from "@/lib/constants";
import type { ProductCategory, ProductItem, ProductSort } from "@/types/site";

const PAGE_SIZE = 24;
/** Pages that load automatically while scrolling; after that a button is shown so the footer stays reachable. */
const AUTO_PAGES = 3;
const MAX_RETRIES = 12;

const SORT_OPTIONS: { value: ProductSort; label: string }[] = [
  { value: "featured", label: "Featured" },
  { value: "name", label: "Name (A–Z)" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
];

/** Styled dropdown (the browser's native <select> popup can't be themed). */
function Select({ label, value, options, onChange, className = "", menuClassName = "" }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  className?: string;
  menuClassName?: string;
}) {
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={label}
        className={`group flex items-center justify-between gap-3 py-3.5 pl-4 pr-3 rounded-2xl border border-gray-200 bg-white shadow-sm text-gray-800 text-left hover:border-orange-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 data-[state=open]:border-orange-400 data-[state=open]:ring-2 data-[state=open]:ring-orange-200 transition ${className}`}
      >
        <span className="truncate">{current?.label}</span>
        <ChevronDown className="w-4 h-4 shrink-0 text-gray-400 transition-transform group-data-[state=open]:rotate-180" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className={`z-50 min-w-[var(--radix-dropdown-menu-trigger-width)] max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-2xl border border-gray-100 bg-white p-1.5 shadow-xl shadow-gray-900/10 ${menuClassName}`}
        >
          <Menu.RadioGroup value={value} onValueChange={onChange}>
            {options.map((o) => (
              <Menu.RadioItem
                key={o.value}
                value={o.value}
                className="flex cursor-pointer select-none items-center justify-between gap-4 rounded-xl px-3 py-2.5 text-sm text-gray-700 outline-none data-[highlighted]:bg-orange-50 data-[highlighted]:text-orange-700 data-[state=checked]:font-semibold data-[state=checked]:text-orange-600"
              >
                <span>{o.label}</span>
                <Menu.ItemIndicator><Check className="w-4 h-4" /></Menu.ItemIndicator>
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const formatPrice = (n: number) => inr.format(n);

interface Filters {
  q: string;
  category: string;
  sort: ProductSort;
}

interface Props {
  initialItems: ProductItem[];
  initialTotal: number;
  initialTotalPages: number;
  initialCategories: ProductCategory[];
  initialFilters: Filters;
  initialProduct: ProductItem | null;
  /** The server could not read the catalogue (it is still loading): the browser keeps trying. */
  initialUnavailable: boolean;
}

async function load(filters: Filters, page: number, signal: AbortSignal) {
  const qs = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(page) });
  if (filters.q) qs.set("q", filters.q);
  if (filters.category) qs.set("category", filters.category);
  if (filters.sort !== "featured") qs.set("sort", filters.sort);
  const res = await fetch(`/api/public/products?${qs}`, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as {
    data: ProductItem[];
    meta: { pagination: { total: number; totalPages: number } };
  };
  return { items: body.data, total: body.meta.pagination.total, totalPages: body.meta.pagination.totalPages };
}

function mergeUnique(existing: ProductItem[], incoming: ProductItem[]) {
  const seen = new Set(existing.map((p) => p.id));
  return [...existing, ...incoming.filter((p) => !seen.has(p.id))];
}

// ── Pieces ───────────────────────────────────────────────────────────────

function Placeholder({ name, className = "" }: { name: string; className?: string }) {
  return (
    <div
      role="img"
      aria-label={`${name} (photo coming soon)`}
      className={`flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-orange-50 via-white to-teal-50 text-orange-300 ${className}`}
    >
      <Package className="w-1/4 h-1/4 min-w-8 min-h-8" strokeWidth={1.5} />
    </div>
  );
}

function Price({ product, large = false }: { product: ProductItem; large?: boolean }) {
  if (product.price === null) {
    return <p className={`font-semibold text-gray-500 ${large ? "text-lg" : "text-sm"}`}>Price on request</p>;
  }
  return (
    <p className="flex flex-wrap items-baseline gap-x-1.5">
      <span className={`font-extrabold text-gray-900 ${large ? "text-3xl" : "text-lg"}`}>{formatPrice(product.price)}</span>
      {product.unit && <span className="text-xs text-gray-500">/ {product.unit}</span>}
      {product.gstPercent ? <span className="text-xs text-gray-500">+ {product.gstPercent}% GST</span> : null}
    </p>
  );
}

function ProductCard({ product, onOpen }: { product: ProductItem; onOpen: () => void }) {
  const image = product.images[0];
  return (
    <article className="group relative bg-white rounded-2xl sm:rounded-3xl border border-gray-100 shadow-sm hover:shadow-lg hover:border-orange-200 transition-all duration-300 flex flex-col overflow-hidden">
      <div className="relative aspect-square bg-gray-50">
        {image ? (
          <Image
            src={image.thumbUrl}
            alt={product.name}
            fill
            unoptimized
            loading="lazy"
            sizes="(min-width: 1280px) 22vw, (min-width: 768px) 30vw, 46vw"
            className="object-contain p-3 sm:p-4 group-hover:scale-105 transition-transform duration-500"
          />
        ) : (
          <Placeholder name={product.name} className="absolute inset-0" />
        )}
      </div>
      <div className="p-3 sm:p-5 flex flex-col flex-1 gap-1.5">
        <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wide text-teal-600 truncate">{product.category}</p>
        <h3 className="text-sm sm:text-base font-bold text-gray-900 leading-snug line-clamp-2 break-words" title={product.name}>
          {/* The button stretches over the whole card, so the entire card is the click target. */}
          <button type="button" onClick={onOpen} className="text-left after:absolute after:inset-0 after:content-[''] focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-orange-400 focus-visible:after:rounded-2xl">
            {product.name}
          </button>
        </h3>
        {product.sku && <p className="text-xs text-gray-400 truncate">SKU {product.sku}</p>}
        <div className="mt-auto pt-2">
          <Price product={product} />
        </div>
      </div>
    </article>
  );
}

function SkeletonGrid({ count = 8 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} aria-hidden className="bg-white rounded-2xl sm:rounded-3xl border border-gray-100 overflow-hidden animate-pulse">
          <div className="aspect-square bg-gray-100" />
          <div className="p-3 sm:p-5 space-y-2.5">
            <div className="h-3 w-1/3 bg-gray-100 rounded" />
            <div className="h-4 w-4/5 bg-gray-100 rounded" />
            <div className="h-4 w-1/2 bg-gray-100 rounded" />
          </div>
        </div>
      ))}
    </>
  );
}

function ProductDialog({ product, onClose }: { product: ProductItem | null; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const productId = product?.id;
  useEffect(() => setIndex(0), [productId]);

  const images = product?.images ?? [];
  const current = images[Math.min(index, Math.max(images.length - 1, 0))];
  const step = (d: number) => setIndex((i) => (i + d + images.length) % images.length);
  const enquiry = product ? `/contact?product=${encodeURIComponent(product.name)}${product.sku ? `&sku=${encodeURIComponent(product.sku)}` : ""}` : "/contact";

  return (
    <Dialog.Root open={product !== null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[150] bg-black/60 backdrop-blur-sm data-[state=open]:animate-fade-in" />
        <Dialog.Content
          data-lenis-prevent
          className="fixed z-[151] inset-x-0 bottom-0 max-h-[92dvh] rounded-t-3xl md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-[calc(100%-3rem)] md:max-w-4xl md:max-h-[88vh] md:rounded-3xl overflow-y-auto overscroll-contain bg-white shadow-2xl focus:outline-none"
        >
          {product && (
            <div className="grid md:grid-cols-2">
              {/* Photos */}
              <div className="bg-gray-50 p-4 sm:p-6 md:p-8 md:rounded-l-3xl">
                <div className="relative aspect-square w-full max-w-md mx-auto">
                  {current ? (
                    <Image
                      key={current.url}
                      src={current.url}
                      alt={`${product.name}${images.length > 1 ? ` – photo ${index + 1} of ${images.length}` : ""}`}
                      fill
                      unoptimized
                      sizes="(min-width: 768px) 400px, 90vw"
                      className="object-contain"
                    />
                  ) : (
                    <Placeholder name={product.name} className="absolute inset-0 rounded-2xl" />
                  )}
                  {images.length > 1 && (
                    <>
                      <button type="button" onClick={() => step(-1)} aria-label="Previous photo" className="absolute left-0 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 shadow flex items-center justify-center text-gray-700 hover:bg-white">
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                      <button type="button" onClick={() => step(1)} aria-label="Next photo" className="absolute right-0 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 shadow flex items-center justify-center text-gray-700 hover:bg-white">
                        <ChevronRight className="w-5 h-5" />
                      </button>
                    </>
                  )}
                </div>
                {images.length > 1 && (
                  <div className="mt-4 flex justify-center gap-2">
                    {images.map((img, i) => (
                      <button
                        key={img.url}
                        type="button"
                        onClick={() => setIndex(i)}
                        aria-label={`Show photo ${i + 1}`}
                        aria-current={i === index}
                        className={`relative w-14 h-14 rounded-xl bg-white overflow-hidden border-2 ${i === index ? "border-orange-500" : "border-transparent hover:border-gray-300"}`}
                      >
                        <Image src={img.thumbUrl} alt="" fill unoptimized sizes="56px" className="object-contain p-1" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Details */}
              <div className="p-5 sm:p-6 md:p-8 flex flex-col">
                <Dialog.Close className="absolute right-3 top-3 sm:right-4 sm:top-4 w-10 h-10 rounded-full bg-white/90 md:bg-transparent hover:bg-gray-100 flex items-center justify-center text-gray-600 shadow md:shadow-none" aria-label="Close">
                  <X className="w-5 h-5" />
                </Dialog.Close>

                <p className="text-xs font-semibold uppercase tracking-wide text-teal-600 pr-10">{product.category}</p>
                <Dialog.Title className="mt-1 text-xl sm:text-2xl font-extrabold text-gray-900 leading-snug break-words pr-8">{product.name}</Dialog.Title>

                <div className="mt-4">
                  <Price product={product} large />
                </div>

                <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  {product.sku && (
                    <div>
                      <dt className="text-gray-400">SKU</dt>
                      <dd className="font-semibold text-gray-800 break-words">{product.sku}</dd>
                    </div>
                  )}
                  {product.brand && (
                    <div>
                      <dt className="text-gray-400">Brand</dt>
                      <dd className="font-semibold text-gray-800 break-words">{product.brand}</dd>
                    </div>
                  )}
                  {product.unit && (
                    <div>
                      <dt className="text-gray-400">Sold per</dt>
                      <dd className="font-semibold text-gray-800">{product.unit}</dd>
                    </div>
                  )}
                </dl>

                <Dialog.Description asChild>
                  <p className="mt-5 text-gray-600 leading-relaxed whitespace-pre-line break-words">
                    {product.description ?? "Contact us for specifications, availability, bulk pricing and delivery details."}
                  </p>
                </Dialog.Description>

                <div className="mt-auto pt-6 flex flex-col sm:flex-row gap-3">
                  <Link href={enquiry} className="flex-1 inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold shadow-lg shadow-orange-600/25 transition-colors">
                    <MessageSquare className="w-4 h-4" /> Enquire about this product
                  </Link>
                  <a href={`tel:${SITE_CONFIG.contact.phone.replace(/\s/g, "")}`} className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl border border-gray-200 text-gray-800 font-semibold hover:bg-gray-50 transition-colors">
                    <Phone className="w-4 h-4" /> Call us
                  </a>
                </div>
                <p className="mt-3 text-xs text-gray-400">Prices and availability may change. Bulk and school orders: please enquire.</p>
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ── Main component ────────────────────────────────────────────────────────

export default function ProductsExplorer({
  initialItems,
  initialTotal,
  initialTotalPages,
  initialCategories,
  initialFilters,
  initialProduct,
  initialUnavailable,
}: Props) {
  const [items, setItems] = useState(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [totalPages, setTotalPages] = useState(initialTotalPages);
  const [page, setPage] = useState(1);
  const [categories, setCategories] = useState(initialCategories);
  const [category, setCategory] = useState(initialFilters.category);
  const [sort, setSort] = useState<ProductSort>(initialFilters.sort);
  const [qInput, setQInput] = useState(initialFilters.q);
  const [q, setQ] = useState(initialFilters.q);
  const [loading, setLoading] = useState(initialUnavailable);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<ProductItem | null>(initialProduct);

  const filters: Filters = { q, category, sort };
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const generation = useRef(0); // bumps on every new filter set; late answers for old filters are dropped
  const controller = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout>>();
  const sentinel = useRef<HTMLDivElement>(null);
  const resultsTop = useRef<HTMLDivElement>(null);
  const firstRun = useRef(true);

  // Debounce the search box
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  /** Loads page 1 for the current filters and replaces the list. */
  const reload = useCallback(async () => {
    controller.current?.abort();
    clearTimeout(retryTimer.current);
    const ctl = new AbortController();
    controller.current = ctl;
    const gen = ++generation.current;
    inFlight.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const r = await load(filtersRef.current, 1, ctl.signal);
      if (gen !== generation.current) return;
      setItems(r.items);
      setTotal(r.total);
      setTotalPages(r.totalPages);
      setPage(1);
      retries.current = 0;
      inFlight.current = false;
      setLoading(false);
    } catch (err) {
      if ((err as Error).name === "AbortError" || gen !== generation.current) return;
      inFlight.current = false;
      // The catalogue may still be loading after a restart (HTTP 503): try again every few seconds.
      if (retries.current < MAX_RETRIES) {
        retries.current += 1;
        retryTimer.current = setTimeout(() => void reload(), 5000);
      } else {
        setItems([]);
        setLoading(false);
        setFailed(true);
      }
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (inFlight.current) return;
    const gen = generation.current;
    const next = page + 1;
    inFlight.current = true;
    setLoading(true);
    try {
      const r = await load(filtersRef.current, next, new AbortController().signal);
      if (gen !== generation.current) return;
      setItems((cur) => mergeUnique(cur, r.items));
      setTotal(r.total);
      setTotalPages(r.totalPages);
      setPage(next);
    } catch {
      if (gen === generation.current) setFailed(true);
    } finally {
      if (gen === generation.current) {
        inFlight.current = false;
        setLoading(false);
      }
    }
  }, [page]);

  // Filters changed (not on first render: the server already rendered that state)
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      if (initialUnavailable) void reload();
      return;
    }
    void reload();
  }, [q, category, sort, reload, initialUnavailable]);

  // Category list (only needed when the server could not provide it)
  useEffect(() => {
    if (categories.length > 0) return;
    let cancelled = false;
    const attempt = async (n: number) => {
      try {
        const res = await fetch("/api/public/products/categories");
        if (!res.ok) throw new Error();
        const body = (await res.json()) as { data: { categories: ProductCategory[] } };
        if (!cancelled) setCategories(body.data.categories);
      } catch {
        if (!cancelled && n < MAX_RETRIES) setTimeout(() => void attempt(n + 1), 5000);
      }
    };
    void attempt(0);
    return () => {
      cancelled = true;
    };
  }, [categories.length]);

  useEffect(
    () => () => {
      controller.current?.abort();
      clearTimeout(retryTimer.current);
    },
    [],
  );

  // Keep the address bar shareable: ?q=…&category=…&sort=…&p=<product id>
  useEffect(() => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (category) qs.set("category", category);
    if (sort !== "featured") qs.set("sort", sort);
    if (opened) qs.set("p", opened.id);
    const query = qs.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }, [q, category, sort, opened]);

  // Infinite scroll for the first few pages, then a button
  const hasMore = page < totalPages;
  const autoLoad = hasMore && page < AUTO_PAGES && !failed;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !autoLoad || loading) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [autoLoad, loading, loadMore, items.length]);

  const filtered = q !== "" || category !== "";
  const clearFilters = () => {
    setQInput("");
    setQ("");
    setCategory("");
  };
  const pickCategory = (name: string) => {
    setCategory(name);
    resultsTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const allCount = categories.reduce((n, c) => n + c.count, 0);

  return (
    <section className="py-10 md:py-16 px-4 md:px-8 lg:px-16">
      <div className="w-full mx-auto max-w-7xl">
        {/* Toolbar */}
        <div ref={resultsTop} className="scroll-mt-28 flex flex-col md:flex-row gap-3 md:items-center mb-6">
          <div className="relative flex-1">
            <Search className="w-5 h-5 text-gray-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="product-search" className="sr-only">Search products</label>
            <input
              id="product-search"
              type="search"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Search by name, SKU or category"
              maxLength={80}
              autoComplete="off"
              className="w-full pl-12 pr-11 py-3.5 rounded-2xl border border-gray-200 bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-transparent [&::-webkit-search-cancel-button]:hidden"
            />
            {qInput && (
              <button type="button" onClick={() => setQInput("")} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-500">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 md:flex">
            {/* Categories: a dropdown on phones/tablets, a side list on desktop */}
            <div className="lg:hidden">
              <Select
                label="Category"
                value={category}
                onChange={setCategory}
                className="w-full md:w-56"
                menuClassName="md:min-w-56"
                options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c.name, label: `${c.name} (${c.count})` }))]}
              />
            </div>
            <div className="col-span-1 lg:col-span-2">
              <Select
                label="Sort by"
                value={sort}
                onChange={(v) => setSort(v as ProductSort)}
                className="w-full md:w-52"
                options={SORT_OPTIONS}
              />
            </div>
          </div>
        </div>

        <div className="lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-8">
          {/* Category list (desktop) */}
          <aside className="hidden lg:block">
            <nav aria-label="Product categories" className="sticky top-28 max-h-[calc(100vh-8rem)] overflow-y-auto rounded-3xl bg-white border border-gray-100 shadow-sm p-3">
              <p className="px-3 pt-2 pb-3 text-xs font-bold uppercase tracking-[0.15em] text-gray-400">Categories</p>
              <ul className="space-y-0.5">
                {[{ name: "", count: allCount, label: "All products" }, ...categories.map((c) => ({ ...c, label: c.name }))].map((c) => (
                  <li key={c.name || "all"}>
                    <button
                      type="button"
                      onClick={() => pickCategory(c.name)}
                      aria-current={category === c.name}
                      className={`w-full flex items-center justify-between gap-3 text-left px-3 py-2 rounded-xl text-sm transition-colors ${
                        category === c.name ? "bg-orange-50 text-orange-700 font-bold" : "text-gray-700 hover:bg-gray-50"
                      }`}
                    >
                      <span className="truncate">{c.label}</span>
                      {c.count > 0 && <span className="text-xs text-gray-400 tabular-nums">{c.count}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          {/* Results */}
          <div className="min-w-0" aria-busy={loading}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4 min-h-8" aria-live="polite">
              <p className="text-sm text-gray-500">
                {failed && items.length === 0 ? "" : loading && items.length === 0 ? "Loading products…" : `${total.toLocaleString("en-IN")} ${total === 1 ? "product" : "products"}${category ? ` in ${category}` : ""}${q ? ` for “${q}”` : ""}`}
              </p>
              {filtered && (
                <button type="button" onClick={clearFilters} className="text-sm font-semibold text-orange-600 hover:text-orange-700 hover:underline underline-offset-4">
                  Clear filters
                </button>
              )}
            </div>

            {failed && items.length === 0 ? (
              <div className="text-center py-16 px-4 bg-white rounded-3xl border border-gray-100">
                <AlertCircle className="w-10 h-10 text-orange-400 mx-auto mb-3" />
                <h2 className="text-xl font-bold text-gray-900">We couldn&apos;t load the products</h2>
                <p className="mt-2 text-gray-500">Please try again in a moment, or contact us and we&apos;ll help you directly.</p>
                <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
                  <button type="button" onClick={() => { retries.current = 0; void reload(); }} className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-orange-600 text-white font-bold hover:bg-orange-700">
                    <RefreshCw className="w-4 h-4" /> Try again
                  </button>
                  <Link href="/contact" className="inline-flex items-center justify-center px-6 py-3 rounded-xl border border-gray-200 font-semibold text-gray-800 hover:bg-gray-50">Contact us</Link>
                </div>
              </div>
            ) : items.length === 0 && !loading ? (
              <div className="text-center py-16 px-4 bg-white rounded-3xl border border-gray-100">
                <Search className="w-10 h-10 text-gray-300 mx-auto mb-3" />
                <h2 className="text-xl font-bold text-gray-900">No products found</h2>
                <p className="mt-2 text-gray-500">Try a different word or category. Looking for something specific? Tell us and we&apos;ll source it.</p>
                <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
                  {filtered && <button type="button" onClick={clearFilters} className="px-6 py-3 rounded-xl bg-gray-900 text-white font-semibold hover:bg-black">Clear filters</button>}
                  <Link href="/contact" className="px-6 py-3 rounded-xl border border-gray-200 font-semibold text-gray-800 hover:bg-gray-50">Ask us</Link>
                </div>
              </div>
            ) : (
              <div className={`grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3 sm:gap-5 transition-opacity ${loading && page === 1 && items.length > 0 ? "opacity-50" : ""}`}>
                {items.map((p) => (
                  <ProductCard key={p.id} product={p} onOpen={() => setOpened(p)} />
                ))}
                {loading && (page > 1 || items.length === 0) && <SkeletonGrid count={items.length === 0 ? 8 : 4} />}
              </div>
            )}

            {/* Infinite scroll trigger, then an explicit button */}
            {items.length > 0 && hasMore && (
              <div className="mt-10 flex flex-col items-center gap-3">
                {autoLoad ? (
                  <div ref={sentinel} className="h-10 flex items-center justify-center text-gray-400">
                    {loading && <Loader2 className="w-6 h-6 animate-spin" aria-label="Loading more products" />}
                  </div>
                ) : (
                  <>
                    <p className="text-sm text-gray-500">
                      Showing {items.length.toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setFailed(false); void loadMore(); }}
                      disabled={loading}
                      className="inline-flex items-center gap-2 px-8 py-3.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white font-bold rounded-xl shadow-sm transition-colors"
                    >
                      {loading && <Loader2 className="w-4 h-4 animate-spin" />} Show more products
                    </button>
                  </>
                )}
                {failed && <p className="text-sm text-red-600">Couldn&apos;t load more. Please try again.</p>}
              </div>
            )}
            {items.length > 0 && !hasMore && total > PAGE_SIZE && (
              <p className="mt-10 text-center text-sm text-gray-400">You&apos;ve seen all {total.toLocaleString("en-IN")} products.</p>
            )}
          </div>
        </div>
      </div>

      <ProductDialog product={opened} onClose={() => setOpened(null)} />
    </section>
  );
}
