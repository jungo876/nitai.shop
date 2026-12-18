import "server-only";
import type { NextRequest } from "next/server";
import { hmacSha256Hex, safeEqualHex } from "../crypto";
import { db } from "../db";
import { env, sessionSecret } from "../env";
import { badRequest, HttpError, tooManyRequests } from "../http";
import { log } from "../logger";

/**
 * Second login step for admins: a secret PIN, asked after the phone code.
 *
 * - The PIN is the ADMIN_PIN setting (Netlify → Environment variables). While it
 *   is not set, admins log in with the phone code alone.
 * - A correct PIN is remembered in an httpOnly cookie that fits only that login
 *   and that PIN: logging in again, or changing the PIN, asks for it again.
 * - Wrong PINs are counted in admin_activity_logs, so the limit holds across
 *   server instances and the owner can see them in the activity log.
 */
export const ADMIN_PIN_COOKIE = "nck_pin";
export const PIN_RULES = { MAX_WRONG: 5, WINDOW_MINUTES: 60 } as const;
const WRONG_PIN = "Wrong Admin PIN";

export function adminPinRequired(): boolean {
  return env().ADMIN_PIN !== undefined;
}

/** Cookie value proving that this login (session token) has passed the current PIN. */
export function adminPinProof(sessionToken: string): string {
  return hmacSha256Hex(sessionSecret(), `admin-pin:${env().ADMIN_PIN}:${sessionToken}`);
}

export function hasAdminPin(req: NextRequest, sessionToken: string): boolean {
  return safeEqualHex(req.cookies.get(ADMIN_PIN_COOKIE)?.value ?? "", adminPinProof(sessionToken));
}

/** Throws unless `pin` is right and this admin has not used up the wrong tries. */
export async function checkAdminPin(userId: string, pin: string): Promise<void> {
  const expected = env().ADMIN_PIN ?? "";
  if (!/^\d{6,12}$/.test(expected)) {
    // Admin stays closed until the setting is corrected; the shop itself keeps working.
    throw new HttpError(503, "ADMIN_PIN in Netlify must be 6 to 12 digits. Correct it there and publish again.", "admin_pin_misconfigured");
  }
  const hash = (value: string) => hmacSha256Hex(sessionSecret(), `admin-pin-check:${value}`);
  const correct = safeEqualHex(hash(pin), hash(expected));

  const wrongBefore = await db().begin(async (tx) => {
    // One try at a time per admin, so parallel guesses cannot slip past the limit.
    await tx`select id from users where id = ${userId} for update`;
    const [row] = await tx`
      select count(*) as wrong from admin_activity_logs
      where admin_user_id = ${userId} and action = ${WRONG_PIN}
        and created_at > now() - make_interval(mins => ${PIN_RULES.WINDOW_MINUTES})`;
    const wrong = Number(row.wrong);
    if (!correct && wrong < PIN_RULES.MAX_WRONG) {
      await tx`insert into admin_activity_logs (admin_user_id, action, entity_type) values (${userId}, ${WRONG_PIN}, 'Login')`;
    }
    return wrong;
  });

  if (wrongBefore >= PIN_RULES.MAX_WRONG) {
    throw tooManyRequests("Too many wrong PINs. Please try again in an hour.", PIN_RULES.WINDOW_MINUTES * 60);
  }
  if (!correct) {
    const left = PIN_RULES.MAX_WRONG - wrongBefore - 1;
    log.warn("admin_pin_wrong", { userId, left });
    throw badRequest(left > 0 ? `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.` : "Wrong PIN. Please try again in an hour.");
  }
}
