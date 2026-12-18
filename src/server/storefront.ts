import "server-only";
import { HOME_PAGE_SIZE, STORE_PAGE_SIZE, type Banner, type Company, type ProductWithVariants } from "@/lib/types";
import type { PublicSettings } from "@/context/SettingsContext";
import { getCompany, listBanners, listCompanies, listProducts } from "./catalog";
import { log } from "./logger";
import { getStoreSettings, publicSettings } from "./settings";

/** Next.js stops the whole build when one page takes over 60 seconds, so give up on a silent database well before. */
const BUILD_LIMIT_MS = 20_000;

function withinBuildLimit<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The database did not answer during the build.")), BUILD_LIMIT_MS);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/**
 * The first screenful of the public pages, so they arrive with the products
 * already in them instead of loading them afterwards. The pages are rebuilt at
 * most every 5 minutes, and right after an admin saves (see catalog-cache.ts).
 *
 * null means "not available": the page then loads its data in the browser.
 */
async function load<T>(query: () => Promise<unknown>): Promise<T | null> {
  const building = process.env.NEXT_PHASE === "phase-production-build";
  // CI and local builds must not need (or read) the real database. Netlify's
  // build does read it, so the first visitor after a deploy gets a full page.
  if (building && !process.env.NETLIFY) return null;
  try {
    return JSON.parse(JSON.stringify(await (building ? withinBuildLimit(query()) : query()))) as T;
  } catch (err) {
    // Outside the build, let it fail: Next.js keeps showing the last good page.
    if (!building) throw err;
    log.warn("storefront_build_without_data", { err });
    return null;
  }
}

export interface HomeData {
  companies: Company[];
  topProducts: ProductWithVariants[];
  products: ProductWithVariants[];
  banners: Banner[];
}

export const loadSettings = () => load<PublicSettings>(async () => publicSettings(await getStoreSettings()));

export const loadHome = () =>
  load<HomeData>(async () => {
    const [companies, top, products, banners] = await Promise.all([
      listCompanies(),
      listProducts({ topSelling: true, limit: 10 }),
      listProducts({ limit: HOME_PAGE_SIZE }),
      listBanners(),
    ]);
    return { companies, topProducts: top.length ? top : products.slice(0, 5), products, banners };
  });

export const loadFirstProducts = () => load<ProductWithVariants[]>(() => listProducts({ limit: STORE_PAGE_SIZE }));

export const loadBrands = () => load<(Company & { product_count: number })[]>(listCompanies);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One brand with all its products; null if it does not exist. */
export async function loadBrand(id: string) {
  if (!UUID.test(id)) return null;
  return load<{ company: Company; products: ProductWithVariants[] }>(async () => {
    const [company, products] = await Promise.all([getCompany(id), listProducts({ companyId: id, limit: 200 })]);
    return company && { company, products };
  });
}
