import { NextResponse, type NextRequest } from "next/server";
import { HttpError, clientIp, route } from "@/server/http";
import { log } from "@/server/logger";
import { enforceRateLimit } from "@/server/rate-limit";
import { confirmPayment } from "@/server/orders";

/**
 * POST /api/payment/callback — where Razorpay sends the customer back after paying
 * inside the Android app (checkout runs with `redirect: true` there, because pop-up
 * windows are unreliable in an app). Razorpay posts a form:
 *   success: razorpay_payment_id, razorpay_order_id, razorpay_signature
 *   failure: error[description], error[metadata][order_id], ...
 * The signature proves the request comes from Razorpay, so this route takes no
 * login and skips the same-site check (Razorpay's page is another site).
 * The customer always ends on a normal page, never on an error message in JSON.
 */
const go = (req: NextRequest, path: string) => NextResponse.redirect(new URL(path, req.nextUrl.origin), 303);
const field = (form: FormData | null, name: string) => {
  const v = form?.get(name);
  return typeof v === "string" ? v.trim().slice(0, 200) : "";
};

export const POST = route(
  async (req) => {
    let form: FormData | null = null;
    try {
      await enforceRateLimit("checkout", clientIp(req));
      form = await req.formData();
    } catch {
      return go(req, "/orders");
    }
    const paymentId = field(form, "razorpay_payment_id");
    const orderId = field(form, "razorpay_order_id");
    const signature = field(form, "razorpay_signature");

    if (!paymentId || !orderId || !signature) {
      const reason = field(form, "error[description]") || "The payment was not completed";
      log.info("payment_callback_failed", { reason: field(form, "error[reason]") || "unknown" });
      return go(req, `/checkout?payment_error=${encodeURIComponent(`${reason}. No money was taken for this attempt.`)}`);
    }

    try {
      const r = await confirmPayment({ razorpayOrderId: orderId, razorpayPaymentId: paymentId, signature, source: "callback" });
      return go(req, `/orders/${r.order_id}?placed=1`);
    } catch (err) {
      if (err instanceof HttpError && err.code === "payment_incomplete") {
        return go(req, `/checkout?payment_error=${encodeURIComponent(err.message)}`);
      }
      // Money may have been taken: never invite a second payment. The webhook and the
      // hourly check confirm the order, which then shows in My Orders.
      log.warn("payment_callback_unconfirmed", { razorpayOrderId: orderId, err });
      return go(req, "/orders?payment_pending=1");
    }
  },
  { csrf: false }
);

/** Someone opened the address directly or refreshed: show their orders. */
export const GET = route(async (req) => go(req, "/orders"));
