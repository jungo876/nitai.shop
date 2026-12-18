import { notFound } from "next/navigation";
import { loadBrand } from "@/server/storefront";
import BrandView from "./BrandView";

// Built on the first visit to a brand, then kept (no brand pages are built in advance).
export const revalidate = 300;
export async function generateStaticParams() {
  return [];
}

export default async function BrandPage({ params }: { params: Promise<{ id: string }> }) {
  const brand = await loadBrand((await params).id);
  if (!brand) notFound();
  return <BrandView company={brand.company} products={brand.products} />;
}
