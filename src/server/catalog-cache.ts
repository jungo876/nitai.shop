import "server-only";
import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { log } from "./logger";

/**
 * Shop data that is the same for every visitor (products, brands, banners, store
 * settings) is kept on Netlify's CDN, close to customers: the server runs in the
 * USA and the database is in Mumbai, so every uncached request takes about a second.
 *
 * Saving in the admin panel clears the copies (catalogChanged). Changes made
 * directly in the database show after about a minute, or on the second visit.
 * Cart, checkout and orders never use these copies.
 */
const TAG = "catalog";

/** Only for data any visitor may see. Never use it for a response that depends on who is asking. */
export function publicJson<T>(data: T) {
  return NextResponse.json(data, {
    headers: {
      "Cache-Control": "public, max-age=30",
      "Netlify-CDN-Cache-Control": "public, durable, max-age=60, stale-while-revalidate=86400",
      // Without this, Netlify ignores ?search=, ?category=… and mixes up the answers.
      "Netlify-Vary": "query",
      "Netlify-Cache-Tag": TAG,
    },
  });
}

/** Call after any admin change to products, brands, banners or store settings. */
export function catalogChanged() {
  try {
    revalidateTag(TAG, { expire: 0 });
    revalidatePath("/products/[id]", "page");
  } catch (err) {
    // The change itself is saved; shoppers just see it a little later.
    log.warn("catalog_cache_clear_failed", { err });
  }
}
