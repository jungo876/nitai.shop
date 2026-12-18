import Link from "next/link";
import { PolicyPage } from "@/components/PolicyPage";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "/delete-account",
  "Delete your account",
  "How to delete your NCK Agro account (website and Android app), what is deleted and what is kept for tax records."
);

/** Public page required by Google Play: how a customer deletes their NCK Agro account, with or without the app. */
export default function DeleteAccountPage() {
  return (
    <PolicyPage title="Delete your NCK Agro account" updated="18 December 2026">
      <p>
        You can delete your NCK Agro account at any time. This applies to the website www.nitai.shop and the NCK Agro Android
        app (both use the same account).
      </p>

      <h2>Delete it yourself (takes a minute)</h2>
      <ul>
        <li>
          Open the NCK Agro app or <Link href="/account">www.nitai.shop/account</Link> and log in with your mobile number.
        </li>
        <li>
          At the bottom of the <strong>Account</strong> page, tap <strong>Delete my account</strong>, then{" "}
          <strong>Yes, delete it</strong>.
        </li>
      </ul>
      <p>The account is deleted immediately.</p>

      <h2>Can&apos;t log in? Ask us</h2>
      <p>
        Call, WhatsApp or email us (details below) from your registered mobile number and say &quot;Please delete my
        account&quot;. We delete it within 7 days and confirm to you.
      </p>

      <h2>What is deleted</h2>
      <ul>
        <li>Your login and your mobile and WhatsApp numbers on the account</li>
        <li>Your name, shop / business details, GST and PAN numbers</li>
        <li>Your delivery address</li>
        <li>Your cart, wishlist, saved logins and login codes</li>
      </ul>

      <h2>What is kept, and for how long</h2>
      <p>
        Orders you already placed (items, amounts, and the name, shop, phone and address on each order) are kept because
        Indian tax and accounting law requires us to keep billing records, usually for 8 years. They are no longer linked to
        any account and are deleted when the legal period ends. Orders that are on their way will still be delivered.
        Payment records are also kept by Razorpay under its own rules. See our <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </PolicyPage>
  );
}
