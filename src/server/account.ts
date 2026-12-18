import "server-only";
import { db } from "./db";
import { conflict, notFound } from "./http";
import { log } from "./logger";
import type { SessionUser } from "./auth/session";
import type { SetupInput } from "@/lib/validations/account";

export interface Profile extends SessionUser {
  business_profile: {
    shop_name: string | null;
    gst_number: string | null;
    pan_number: string | null;
    business_type: string | null;
  } | null;
  address: {
    address_line: string | null;
    landmark: string | null;
    city: string | null;
    state: string | null;
    pincode: string | null;
    phone_number: string | null;
  } | null;
}

export async function getProfile(user: SessionUser): Promise<Profile> {
  const sql = db();
  const [bp] = await sql`select shop_name, gst_number, pan_number, business_type from business_profiles where user_id = ${user.id}`;
  const [addr] = await sql`select address_line, landmark, city, state, pincode, phone_number from addresses where user_id = ${user.id}`;
  return {
    ...user,
    business_profile: bp ? { shop_name: bp.shop_name, gst_number: bp.gst_number, pan_number: bp.pan_number, business_type: bp.business_type } : null,
    address: addr
      ? { address_line: addr.address_line, landmark: addr.landmark, city: addr.city, state: addr.state, pincode: addr.pincode, phone_number: addr.phone_number }
      : null,
  };
}

/** Saves name, business details and the delivery address in one transaction. */
export async function saveProfile(userId: string, input: SetupInput) {
  await db().begin(async (tx) => {
    await tx`
      update users set name = ${input.name}, whatsapp_number = ${input.whatsapp_number}, is_profile_complete = true
      where id = ${userId}`;
    await tx`
      insert into business_profiles (user_id, shop_name, gst_number, pan_number, business_type)
      values (${userId}, ${input.shop_name}, ${input.gst_number}, ${input.pan_number}, ${input.business_type})
      on conflict (user_id) do update set
        shop_name = excluded.shop_name, gst_number = excluded.gst_number,
        pan_number = excluded.pan_number, business_type = excluded.business_type`;
    await tx`
      insert into addresses (user_id, address_line, landmark, city, state, pincode, is_default)
      values (${userId}, ${input.address_line}, ${input.landmark}, ${input.city}, ${input.state}, ${input.pincode}, true)
      on conflict (user_id) do update set
        address_line = excluded.address_line, landmark = excluded.landmark, city = excluded.city,
        state = excluded.state, pincode = excluded.pincode, is_default = true`;
  });
}

/**
 * Deletes a customer's account (Google Play requires this in the app, see /delete-account).
 *
 * Deleted at once: the login, name, WhatsApp number, shop/business details, GST/PAN,
 * delivery address, cart, wishlist, saved logins and login codes (the database removes
 * the linked rows with the user).
 * Kept: placed orders, because tax law requires billing records. They keep the name,
 * shop and address that were on the order, but are no longer linked to an account.
 * Unpaid checkouts are cancelled, which also frees any boxes they were holding.
 */
export async function deleteAccount(userId: string): Promise<{ orders_kept: number }> {
  const result = await db().begin(async (tx) => {
    const [u] = await tx`select id, phone_number, is_admin from users where id = ${userId} for update`;
    if (!u) throw notFound("Account not found.");
    if (u.is_admin) {
      throw conflict("This is an admin account. Remove its admin access first (Admin → Customers), then delete it.", "admin_account");
    }
    await tx`
      update orders set order_status = 'cancelled', payment_status = 'failed', cancelled_at = now(), cancel_reason = 'account_deleted'
      where user_id = ${userId} and order_status = 'pending_payment'`;
    const [{ kept }] = await tx`select count(*)::int as kept from orders where user_id = ${userId} and order_status <> 'cancelled'`;
    await tx`delete from otp_challenges where phone_number = ${u.phone_number}`;
    await tx`delete from users where id = ${userId}`;
    return { orders_kept: kept as number };
  });
  log.info("account_deleted", { ordersKept: result.orders_kept });
  return result;
}
