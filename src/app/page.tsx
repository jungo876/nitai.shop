import type { Metadata } from "next";
import { businessSchema, jsonLd } from "@/lib/seo";
import { loadHome, loadSettings } from "@/server/storefront";
import HomeClient from "./HomeClient";

export const revalidate = 300;
export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function HomePage() {
  const [home, settings] = await Promise.all([loadHome(), loadSettings()]);
  return (
    <>
      {settings && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(businessSchema(settings)) }} />}
      <HomeClient initial={home} />
    </>
  );
}
