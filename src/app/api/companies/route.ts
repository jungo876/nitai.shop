import { json, readJson, route } from "@/server/http";
import { requireAdmin } from "@/server/auth/session";
import { listCompanies } from "@/server/catalog";
import { catalogChanged, publicJson } from "@/server/catalog-cache";
import { createCompany } from "@/server/admin/products";
import { logAdminAction } from "@/server/audit";
import { companySchema } from "@/lib/validations/product";

/** GET /api/companies -> all brands (with visible product counts); ?fresh=true skips the cache (admin pages) */
export const GET = route(async (req) => {
  const companies = await listCompanies();
  return req.nextUrl.searchParams.get("fresh") === "true" ? json(companies) : publicJson(companies);
});

/** POST /api/companies (admin) */
export const POST = route(async (req) => {
  const admin = await requireAdmin(req);
  const input = await readJson(req, companySchema);
  const company = await createCompany(input);
  catalogChanged();
  await logAdminAction(admin.id, "Company Created", "Company", company.id, { name: company.name });
  return json(company, { status: 201 });
});
