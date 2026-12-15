/** Shared SEO helpers (safe for server and client code). */
import type { Metadata } from "next";
import type { PublicSettings } from "@/context/SettingsContext";

export const SITE_NAME = "NCK Agro";

/** Public site address, e.g. https://www.nitai.shop (from APP_URL; no trailing slash). */
export function siteUrl(): string {
  return (process.env.APP_URL || "https://www.nitai.shop").replace(/\/$/, "");
}

export const DEFAULT_DESCRIPTION =
  "Buy insecticides, fungicides, herbicides and fertilisers at wholesale prices. " +
  "Bulk box rates for retailers, dealers and farmers. Cash on Delivery across India.";

/** Shown when a link is shared (WhatsApp, Facebook) and the page has no picture of its own. */
export const SHARE_IMAGE = "/opengraph-image";

/** Google shows roughly this many characters of a title. */
const MAX_TITLE = 65;

/** Title, description and address of a public page. `title` is without the site name. */
export function pageMetadata(path: string, title: string, description: string): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", siteName: SITE_NAME, locale: "en_IN", url: path, title, description, images: [SHARE_IMAGE] },
  };
}

/** The most detailed product title that Google will not cut off. The product name always stays whole. */
export function productTitle(name: string, packs: string[], brand?: string | null): string {
  const site = ` | ${SITE_NAME}`;
  const withBrand = brand ? `${name} – ${brand}` : name;
  const options = [
    `${name}${packs.length ? ` (${packs.join(", ")})` : ""}${brand ? ` – ${brand}` : ""}${site}`,
    withBrand + site,
    withBrand,
    name + site,
  ];
  return options.find((t) => t.length <= MAX_TITLE) ?? name;
}

/** Who we are and how to reach us, for Google and AI search. Contact details come from Admin → Settings. */
export function businessSchema(s: PublicSettings | null) {
  const telephone = s?.support_phone ? `+91${s.support_phone}` : undefined;
  return {
    "@context": "https://schema.org",
    // A shop needs an address; without one we are only an organization.
    "@type": s?.business_address ? "WholesaleStore" : "Organization",
    "@id": `${siteUrl()}/#organization`,
    name: s?.store_name || SITE_NAME,
    url: siteUrl(),
    logo: `${siteUrl()}/icon`,
    image: `${siteUrl()}${SHARE_IMAGE}`,
    description: DEFAULT_DESCRIPTION,
    telephone,
    email: s?.support_email || undefined,
    address: s?.business_address
      ? { "@type": "PostalAddress", streetAddress: s.business_address.replace(/\s*\n\s*/g, ", "), addressCountry: "IN" }
      : undefined,
    areaServed: { "@type": "Country", name: "India" },
    contactPoint: telephone ? { "@type": "ContactPoint", contactType: "customer service", telephone, areaServed: "IN" } : undefined,
  };
}

/** One-line plain-text summary for meta descriptions (max ~160 chars). */
export function metaDescription(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[,.;:\s]+$/, "") + "…";
}

/** JSON for a <script type="application/ld+json"> tag, safe against "</script>" injection. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
