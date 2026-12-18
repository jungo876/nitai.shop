"use client";

import { Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { ProductWithVariants } from "@/lib/types";
import { HOME_CATEGORIES, STORE_PAGE_SIZE } from "@/lib/types";
import { useProducts } from "@/lib/use-products";
import { InlineScript } from "@/components/InlineScript";
import LoadError from "@/components/LoadError";
import LoadMoreButton from "@/components/LoadMoreButton";
import ProductCard from "@/components/ProductCard";
import Link from "next/link";

function Skeleton() {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <div key={i} className="h-56 rounded-2xl bg-card-bg border border-card-border animate-shimmer" />
      ))}
    </div>
  );
}

/** The part of the address that chooses the list: /products?home_category=…&search=… */
interface Filter {
  homeCategory: string | null;
  search: string | null;
}

// Full page loads arrive with the unfiltered list. If the address asks for another one,
// show the loading boxes instead until the page has read the address.
const WAIT_IF_FILTERED = `{const q=new URLSearchParams(location.search);if(q.get("home_category")||(q.get("search")||"").trim())document.currentScript.parentElement.dataset.wait=""}`;

/** Reports the filter in the address. Separate so that only this part waits for the browser. */
function ReadFilter({ onChange }: { onChange: (f: Filter) => void }) {
  const params = useSearchParams();
  const homeCategory = params.get("home_category") || null;
  const search = params.get("search")?.trim() || null;
  // Before the next paint, so the unfiltered list is never seen first.
  useLayoutEffect(() => onChange({ homeCategory, search }), [homeCategory, search, onChange]);
  return null;
}

/** @param initial the first products of the unfiltered list, when they came with the page */
export default function ProductsClient({ initial }: { initial: ProductWithVariants[] | null }) {
  const [{ homeCategory, search }, setFilter] = useState<Filter>({ homeCategory: null, search: null });
  const root = useRef<HTMLDivElement>(null);
  const onFilter = useCallback((f: Filter) => {
    root.current?.removeAttribute("data-wait");
    setFilter(f);
  }, []);

  const filters = new URLSearchParams();
  if (homeCategory) filters.set("home_category", homeCategory);
  if (search) filters.set("search", search);
  const query = filters.toString();
  const { products, loading, error, hasMore, loadMore, loadingMore, moreFailed, retry } = useProducts(query, STORE_PAGE_SIZE, query ? null : initial);

  return (
    <div ref={root} suppressHydrationWarning className="group/page min-h-screen bg-background pb-24">
      <InlineScript html={WAIT_IF_FILTERED} />
      <Suspense fallback={null}>
        <ReadFilter onChange={onFilter} />
      </Suspense>
      <div className="hidden group-data-[wait]/page:block mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 pt-20">
        <Skeleton />
      </div>

      {/* Header */}
      <div className="group-data-[wait]/page:hidden sticky top-[56px] md:top-[64px] z-30 bg-background/90 backdrop-blur-md border-b border-card-border">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 py-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex items-center justify-center h-9 w-9 rounded-full bg-surface border border-card-border text-muted hover:text-foreground transition-colors shrink-0"
              aria-label="Back to home"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
              </svg>
            </Link>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-foreground truncate">
                {search ? `Results for “${search}”` : homeCategory || "All Products"}
              </h1>
              {homeCategory && (
                <p className="text-xs text-muted">
                  Showing products in {homeCategory}
                </p>
              )}
            </div>
          </div>

          {/* Category pills */}
          {homeCategory && (
            <div className="flex gap-2 mt-3 overflow-x-auto scrollbar-hide pb-1">
              <Link
                href="/products"
                className="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border border-card-border text-muted hover:text-foreground hover:border-primary/30 transition-all"
              >
                All
              </Link>
              {HOME_CATEGORIES.map((cat) => (
                <Link
                  key={cat}
                  href={`/products?home_category=${encodeURIComponent(cat)}`}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                    homeCategory === cat
                      ? "bg-primary text-white border border-primary"
                      : "border border-card-border text-muted hover:text-foreground hover:border-primary/30"
                  }`}
                >
                  {cat}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Products */}
      <div className="group-data-[wait]/page:hidden mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 pt-6">
        {loading ? (
          <Skeleton />
        ) : error ? (
          <LoadError message={error} onRetry={retry} />
        ) : products.length === 0 ? (
          <div className="text-center py-20 bg-surface rounded-3xl border border-card-border border-dashed">
            <div className="text-4xl mb-4">📦</div>
            <p className="text-foreground font-semibold text-lg">No products available</p>
            <p className="text-muted text-sm mt-1">
              {homeCategory
                ? `No products found in "${homeCategory}"`
                : "No products found"}
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-2 mt-6 px-6 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover transition-colors"
            >
              ← Back to Home
            </Link>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
              {products.map((product, index) => (
                <ProductCard key={product.id} product={product} index={index} eager={index < 4} />
              ))}
            </div>

            {hasMore && <LoadMoreButton label="See More Products" loading={loadingMore} failed={moreFailed} onClick={loadMore} />}
          </>
        )}
      </div>
    </div>
  );
}
