"use client";

import { useState } from "react";
import type { ProductWithVariants } from "@/lib/types";
import { useProducts } from "@/lib/use-products";
import LoadError from "@/components/LoadError";
import LoadMoreButton from "@/components/LoadMoreButton";
import ProductCard from "@/components/ProductCard";
import { CATEGORIES, STORE_PAGE_SIZE } from "@/lib/types";

/** @param initial the first products of the "All" list, when they came with the page */
export default function StoreClient({ initial }: { initial: ProductWithVariants[] | null }) {
  const [activeCategory, setActiveCategory] = useState<string>("All");
  const isAll = activeCategory === "All";
  const { products, loading, error, hasMore, loadMore, loadingMore, moreFailed, retry } = useProducts(
    isAll ? "" : new URLSearchParams({ category: activeCategory }).toString(),
    STORE_PAGE_SIZE,
    isAll ? initial : null
  );

  return (
    <div className="min-h-screen bg-background pb-24">
      {/* Category Pills */}
      <div className="sticky top-14 md:top-16 z-30 bg-background/95 backdrop-blur-md border-b border-card-border">
        <div className="flex overflow-x-auto gap-2 px-4 py-3 scrollbar-hide">
          {["All", ...CATEGORIES].map((cat) => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold transition-all active:scale-95 ${
                activeCategory === cat
                  ? "bg-primary text-white shadow-sm"
                  : "bg-surface text-muted border border-card-border hover:text-foreground"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-3 py-5 sm:px-6 lg:px-8">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-lg font-bold text-foreground">
            {activeCategory === "All" ? "All Products" : activeCategory}
          </h1>
          <span className="text-xs text-muted">{products.length} products</span>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-56 rounded-2xl bg-card-bg border border-card-border animate-shimmer" />
            ))}
          </div>
        ) : error ? (
          <LoadError message={error} onRetry={retry} />
        ) : products.length === 0 ? (
          <div className="text-center py-16 bg-surface rounded-2xl border border-card-border border-dashed">
            <svg className="h-12 w-12 text-muted/30 mx-auto mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
            </svg>
            <p className="text-muted font-medium text-sm">No products found</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
              {products.map((product, index) => (
                <ProductCard key={product.id} product={product} index={index} eager={index < 4} />
              ))}
            </div>

            {hasMore && <LoadMoreButton label="Load More" loading={loadingMore} failed={moreFailed} onClick={loadMore} />}
          </>
        )}
      </div>
    </div>
  );
}
