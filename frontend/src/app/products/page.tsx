import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import FadeIn from "@/components/animations/FadeIn";
import { SITE_URL, absoluteUrl, orEmpty, siteApi } from "@/lib/site-api";
import type { ProductSort } from "@/types/site";
import ProductsExplorer from "./ProductsExplorer";

// The catalogue lives in S-One and is kept fresh by the backend.
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const TITLE = "Products | Robotics, STEM & Electronics Kits, Sensors & Components – STEMmantra";
const DESCRIPTION =
  "Browse STEMmantra's catalogue of robotics kits, development boards, sensors, drone parts, tools and electronic components used in STEM, ATL and robotics labs. Enquire for school and bulk orders.";
const SORTS: ProductSort[] = ["featured", "name", "price-asc", "price-desc"];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function readFilters(sp: SearchParams) {
  const sort = one(sp.sort) as ProductSort;
  return {
    q: one(sp.q).trim().slice(0, 80),
    category: one(sp.category).trim().slice(0, 120),
    sort: SORTS.includes(sort) ? sort : ("featured" as ProductSort),
    productId: one(sp.p).trim(),
  };
}

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const { q, category, productId } = readFilters(searchParams);
  const product = productId ? await orEmpty(siteApi.product(productId), null, "product meta") : null;

  const title = product ? `${product.name} | STEMmantra Products` : category && !q ? `${category} | STEMmantra Products` : TITLE;
  const description = product ? (product.description ?? `${product.name} (${product.category}) from STEMmantra. Enquire for pricing, availability and bulk orders.`).slice(0, 200) : DESCRIPTION;
  const image = product?.images[0]?.url;

  return {
    title: { absolute: title },
    description,
    keywords: "STEMmantra products, robotics kits, Arduino, sensors, STEM lab equipment, ATL lab components, electronic components India",
    // Every variation (search, category, product) points at the one canonical listing page.
    alternates: { canonical: `${SITE_URL}/products` },
    // Search result pages are thin duplicates; keep them out of the index but let crawlers follow links.
    robots: q ? { index: false, follow: true } : undefined,
    openGraph: {
      title,
      description,
      url: `${SITE_URL}/products`,
      type: "website",
      ...(image ? { images: [absoluteUrl(image)] } : {}),
    },
  };
}

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const { q, category, sort, productId } = readFilters(searchParams);

  const [list, cats, product] = await Promise.all([
    orEmpty(siteApi.products({ q, category, sort }), null, "products"),
    orEmpty(siteApi.productCategories(), null, "product categories"),
    productId ? orEmpty(siteApi.product(productId), null, "product") : Promise.resolve(null),
  ]);

  const products = list?.products ?? [];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "STEMmantra Products",
    url: `${SITE_URL}/products`,
    description: DESCRIPTION,
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: list?.pagination.total ?? 0,
      itemListElement: products.slice(0, 24).map((p, i) => ({
        "@type": "ListItem",
        position: i + 1,
        item: {
          "@type": "Product",
          name: p.name,
          sku: p.sku ?? undefined,
          category: p.category,
          brand: p.brand ? { "@type": "Brand", name: p.brand } : undefined,
          description: p.description ?? undefined,
          image: p.images[0] ? absoluteUrl(p.images[0].url) : undefined,
          ...(p.price !== null
            ? { offers: { "@type": "Offer", price: p.price, priceCurrency: "INR", url: `${SITE_URL}/products` } }
            : {}),
        },
      })),
    },
  };

  return (
    <>
      <Header />
      <main className="min-h-screen bg-transparent pt-20">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

        <section className="relative overflow-hidden bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 py-16 md:py-24">
          <div className="absolute inset-0 z-0">
            <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-orange-500/10 rounded-full blur-[100px] translate-x-1/2 -translate-y-1/2" />
            <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-teal-500/10 rounded-full blur-[100px] -translate-x-1/2 translate-y-1/2" />
          </div>
          <div className="container mx-auto px-4 md:px-8 lg:px-16 relative z-10 text-center">
            <FadeIn className="max-w-4xl mx-auto">
              <h1 className="text-3xl sm:text-4xl md:text-6xl font-extrabold text-white mb-5 leading-tight">
                Robotics, STEM &amp; Electronics{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 to-teal-400">Products</span>
              </h1>
              <p className="text-base md:text-xl text-gray-300 max-w-2xl mx-auto leading-relaxed">
                Kits, development boards, sensors, drone parts, tools and components from the labs we build. Find what you need and enquire for school and bulk orders.
              </p>
              {cats && (
                <p className="mt-8 inline-flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm font-semibold text-gray-300">
                  <span><span className="text-white text-lg font-black">{cats.total.toLocaleString("en-IN")}+</span> products</span>
                  <span><span className="text-white text-lg font-black">{cats.categories.length}</span> categories</span>
                </p>
              )}
            </FadeIn>
          </div>
        </section>

        <ProductsExplorer
          initialItems={products}
          initialTotal={list?.pagination.total ?? 0}
          initialTotalPages={list?.pagination.totalPages ?? 1}
          initialCategories={cats?.categories ?? []}
          initialFilters={{ q, category, sort }}
          initialProduct={product}
          initialUnavailable={list === null}
        />

        <section className="pb-20 px-4 md:px-8 lg:px-16">
          <div className="max-w-5xl mx-auto rounded-[2rem] md:rounded-[3rem] bg-gradient-to-br from-gray-900 to-gray-800 p-8 sm:p-12 md:p-16 text-center shadow-2xl">
            <h2 className="text-2xl md:text-4xl font-bold text-white mb-4">Can&apos;t find what you&apos;re looking for?</h2>
            <p className="text-base md:text-lg text-gray-300 mb-8 max-w-2xl mx-auto">
              Tell us what your lab or classroom needs. We supply complete STEM, robotics and ATL lab setups, and can source specific components.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-4">
              <Link href="/contact" className="px-8 py-4 bg-orange-500 hover:bg-orange-600 text-white font-bold rounded-xl shadow-lg shadow-orange-500/30 transition-all">
                Get a quote
              </Link>
              <Link href="/programs" className="px-8 py-4 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-xl border border-white/10 transition-all">
                Explore lab programs
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
