"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import type { ProductWithVariants } from "@/lib/types";

interface Page {
  query: string;
  items: ProductWithVariants[];
  offset: number;
  hasMore: boolean;
  error: string | null;
}

/**
 * A product list with "load more", shared by the home, store, products and
 * search screens. Handles slow answers arriving out of order and failed
 * requests (common on weak mobile networks).
 *
 * @param query   filters in URL form, e.g. "category=Fungicide"; null = load nothing
 * @param initial products that came with the page for exactly this query, if any
 */
export function useProducts(query: string | null, pageSize: number, initial: ProductWithVariants[] | null = null) {
  const [page, setPage] = useState<Page | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const latestQuery = useRef(query);

  const current: Page | null =
    query === null
      ? null
      : page?.query === query
        ? page
        : initial
          ? { query, items: initial, offset: 0, hasMore: initial.length === pageSize, error: null }
          : null;

  const hasInitial = initial !== null;
  useEffect(() => {
    latestQuery.current = query;
    if (query === null || hasInitial) return;
    let active = true;
    api<ProductWithVariants[]>(url(query, pageSize, 0)).then((r) => {
      if (!active) return;
      const items = r.ok && Array.isArray(r.data) ? r.data : [];
      setMoreFailed(false);
      setPage({ query, items, offset: 0, hasMore: items.length === pageSize, error: r.ok ? null : r.error });
    });
    return () => {
      active = false;
    };
  }, [query, pageSize, hasInitial, attempt]);

  async function loadMore() {
    if (!current || loadingMore) return;
    setLoadingMore(true);
    setMoreFailed(false);
    const offset = current.offset + pageSize;
    const r = await api<ProductWithVariants[]>(url(current.query, pageSize, offset));
    setLoadingMore(false);
    if (latestQuery.current !== current.query) return; // the customer switched lists meanwhile
    if (!r.ok || !Array.isArray(r.data)) return setMoreFailed(true);
    // A product added since the first page shifts the rest, so one can come twice.
    const known = new Set(current.items.map((p) => p.id));
    setPage({
      ...current,
      items: [...current.items, ...r.data.filter((p) => !known.has(p.id))],
      offset,
      hasMore: r.data.length === pageSize,
    });
  }

  return {
    products: current?.items ?? [],
    loading: query !== null && current === null,
    error: current?.error ?? null,
    hasMore: current?.hasMore ?? false,
    loadMore,
    loadingMore,
    moreFailed,
    retry: () => {
      setPage(null);
      setAttempt((n) => n + 1);
    },
  };
}

function url(query: string, limit: number, offset: number) {
  return `/api/products?${query ? `${query}&` : ""}limit=${limit}&offset=${offset}`;
}
