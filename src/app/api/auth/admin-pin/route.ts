import { clientIp, json, readJson, route } from "@/server/http";
import { enforceRateLimit } from "@/server/rate-limit";
import { confirmAdminPin } from "@/server/auth/session";
import { adminPinSchema } from "@/lib/validations/account";

/** POST /api/auth/admin-pin { pin } -> second login step for admins (see server/auth/admin-pin.ts). */
export const POST = route(async (req) => {
  await enforceRateLimit("auth", clientIp(req));
  const { pin } = await readJson(req, adminPinSchema);
  const res = json({ ok: true });
  await confirmAdminPin(req, res, pin);
  return res;
});
