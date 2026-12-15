"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { ProductWithVariants } from "@/lib/types";
import { HOME_CATEGORIES, STORE_PAGE_SIZE } from "@/lib/types";
import { useProducts } from "@/lib/use-products";
import LoadError from "@/components/LoadError";
import LoadMoreButton from "@/components/LoadMoreButton";
import ProductCard from "@/components/ProductCard";
import Link from "next/link";

function ProductsContent({ initial }: { initial: ProductWithVariants[] | null }) {
  const searchParams = useSearchParams();
  const homeCategory = searchParams.get("home_category");
  const search = searchParams.get("search")?.trim() || null;

  const filters = new URLSearchParams();
  if (homeCategory) filters.set("home_category", homeCategory);
  if (search) filters.set("search", search);
  const query = filters.toString();
  const { products, loading, error, hasMore, loadMore, loadingMore, moreFailed, retry } = useProducts(query, STORE_PAGE_SIZE, query ? null : initial);

  return (
    <div className="min-h-screen bg-background pb-24">
      {/* Header */}
      <div className="sticky top-[56px] md:top-[64px] z-30 bg-background/90 backdrop-blur-md border-b border-card-border">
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
      <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 pt-6">
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="h-56 rounded-2xl bg-card-bg border border-card-border animate-shimmer"
              />
            ))}
          </div>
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

/** @param initial the first products of the unfiltered list, when they came with the page */
export default function ProductsClient({ initial }: { initial: ProductWithVariants[] | null }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background pb-24">
          <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 pt-20">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="h-56 rounded-2xl bg-card-bg border border-card-border animate-shimmer"
                />
              ))}
            </div>
          </div>
        </div>
      }
    >
      <ProductsContent initial={initial} />
    </Suspense>
  );
}
