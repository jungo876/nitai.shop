import { describe, expect, it } from "vitest";
import { DEFAULT_DESCRIPTION, businessSchema, productTitle } from "@/lib/seo";

const settings = {
  store_name: "NCK Agro", support_phone: "9876543210", whatsapp_number: null, support_email: "support@nitai.shop",
  business_address: "Main Road\n Howrah, West Bengal", store_status: "open" as const, closed_message: null,
  cod_enabled: true, cod_advance_percent: 10, min_order_amount: 0,
};

describe("search result texts", () => {
  it("uses the most detailed product title that fits", () => {
    expect(productTitle("Targa", ["250 ml", "1 L"], "Dhanuka")).toBe("Targa (250 ml, 1 L) – Dhanuka | NCK Agro");
    expect(productTitle("Paracare (Paraquat Dichloride 24% SL)", ["250 ml", "500 ml", "1 litre", "5 litre"], "Plantcare Chemicals"))
      .toBe("Paracare (Paraquat Dichloride 24% SL) – Plantcare Chemicals");
    expect(productTitle("Zinc", [], null)).toBe("Zinc | NCK Agro");
  });
  it("never cuts the product name", () => {
    const long = "A very long product name that goes on and on past any sensible title length";
    expect(productTitle(long, ["1 L"], "Brand")).toBe(long);
  });
  it("the default description is not cut off", () => {
    expect(DEFAULT_DESCRIPTION.length).toBeLessThanOrEqual(160);
  });
});

describe("business details for search engines", () => {
  it("a shop with an address", () => {
    expect(businessSchema(settings)).toMatchObject({
      "@type": "WholesaleStore", telephone: "+919876543210", email: "support@nitai.shop",
      address: { streetAddress: "Main Road, Howrah, West Bengal", addressCountry: "IN" },
    });
  });
  it("claims nothing that is not filled in", () => {
    const s = JSON.parse(JSON.stringify(businessSchema({ ...settings, business_address: null, support_phone: null, support_email: null })));
    expect(s["@type"]).toBe("Organization");
    for (const key of ["address", "telephone", "email", "contactPoint"]) expect(s).not.toHaveProperty(key);
  });
});
