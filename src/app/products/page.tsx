import { loadFirstProducts } from "@/server/storefront";
import ProductsClient from "./ProductsClient";

export const revalidate = 300;

export default async function ProductsPage() {
  return <ProductsClient initial={await loadFirstProducts()} />;
}
