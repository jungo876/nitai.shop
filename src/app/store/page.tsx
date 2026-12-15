import { loadFirstProducts } from "@/server/storefront";
import StoreClient from "./StoreClient";

export const revalidate = 300;

export default async function StorePage() {
  return <StoreClient initial={await loadFirstProducts()} />;
}
