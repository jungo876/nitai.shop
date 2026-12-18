import type { ProductWithVariants } from "./types";

/** Sold out: marked so by the admin, or every pack size has stock tracked and none left. */
export function isSoldOut(p: Pick<ProductWithVariants, "status" | "product_variants">): boolean {
  if (p.status === "out_of_stock") return true;
  const v = p.product_variants ?? [];
  return v.length > 0 && v.every((x) => x.available_boxes === 0);
}

/** Short note for one pack size, e.g. "Only 3 boxes left"; null when there is nothing to say. */
export function stockNote(available: number | null | undefined): string | null {
  if (available === null || available === undefined) return null;
  if (available === 0) return "Out of stock";
  if (available <= 10) return `Only ${available} box${available === 1 ? "" : "es"} left`;
  return null;
}
