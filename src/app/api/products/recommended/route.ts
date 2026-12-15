import { assertUuid, notFound, route } from "@/server/http";
import { recommendedProducts } from "@/server/catalog";
import { publicJson } from "@/server/catalog-cache";

/** GET /api/products/recommended?productId= */
export const GET = route(async (req) => {
  const id = assertUuid(req.nextUrl.searchParams.get("productId"), "productId");
  const products = await recommendedProducts(id);
  if (!products) throw notFound("Product not found.");
  return publicJson(products);
});
