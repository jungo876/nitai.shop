import { loadBrands } from "@/server/storefront";
import BrandsClient from "./BrandsClient";

export const revalidate = 300;

export default async function CompaniesPage() {
  return <BrandsClient initial={await loadBrands()} />;
}
