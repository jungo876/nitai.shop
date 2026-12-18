import { json, readJson, route } from "@/server/http";
import { enforceRateLimit } from "@/server/rate-limit";
import { destroySession, requireUser } from "@/server/auth/session";
import { deleteAccount } from "@/server/account";
import { deleteAccountSchema } from "@/lib/validations/account";

/** POST /api/account/delete { confirm: "DELETE" } -> deletes the logged-in customer's account and logs them out. */
export const POST = route(async (req) => {
  const user = await requireUser(req);
  await enforceRateLimit("auth", user.id);
  await readJson(req, deleteAccountSchema);
  const result = await deleteAccount(user.id);
  const res = json({ ok: true, ...result });
  await destroySession(req, res);
  return res;
});
