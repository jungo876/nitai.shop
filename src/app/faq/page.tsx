import { PolicyPage } from "@/components/PolicyPage";
import { jsonLd, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "/faq",
  "Questions about orders, prices and delivery",
  "How to buy pesticides and fertilisers from NCK Agro: box prices, payment, Cash on Delivery, delivery times, cancellations and damaged items."
);

/** Keep these answers in step with the terms, shipping and refund pages. */
const FAQ: Array<[question: string, answer: string]> = [
  [
    "What does NCK Agro sell?",
    "NCK Agro is a wholesale supplier of agro inputs in India: insecticides, fungicides, herbicides, plant growth regulators and fertilisers from many brands. You can browse by product, category or brand.",
  ],
  [
    "Who can buy from NCK Agro?",
    "Retailers, dealers, distributors and farmers who are at least 18 years old. If you resell insecticides or other regulated products, you must hold the licence the law requires.",
  ],
  [
    "How do wholesale box prices work?",
    "Every product shows a price per unit for each pack size. Many products also have bulk offers: when you buy the number of boxes shown in an offer, the price per unit is lower.",
  ],
  [
    "How do I place an order?",
    "Log in with your mobile number, choose a pack size and the number of boxes, add them to your cart and check out. If online ordering is closed, call or message us on WhatsApp and we will take your order.",
  ],
  [
    "How can I pay? Is Cash on Delivery available?",
    "You can pay the full amount online through Razorpay (UPI, card, net banking or wallet). When Cash on Delivery is offered at checkout, you pay a small advance online and the balance when the goods are delivered.",
  ],
  [
    "Where do you deliver?",
    "Within India, to addresses our transport partners can reach. If we cannot deliver to your pincode, we contact you and refund your payment in full.",
  ],
  [
    "How long does delivery take?",
    "Orders are dispatched within 1–3 working days after payment, or after the Cash on Delivery advance, is received. Delivery usually takes 3–10 working days after dispatch, depending on distance and transport.",
  ],
  [
    "Can I cancel my order?",
    "Yes, before it is dispatched: contact us with your order number and we refund everything you paid online. After dispatch an order can no longer be cancelled.",
  ],
  [
    "What if an item arrives damaged, wrong or missing?",
    "Tell us within 48 hours of delivery, with your order number and photos of the product and packaging. After checking, we replace the item or refund its price.",
  ],
  [
    "How much of a product should I use on my crop?",
    "Always follow the label and leaflet from the manufacturer. They are the authority on dosage, crops and safety. If you need help choosing a product, contact us on WhatsApp.",
  ],
];

export default function FaqPage() {
  const schema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })),
  };
  return (
    <PolicyPage title="Frequently asked questions" updated="15 December 2026">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(schema) }} />
      {FAQ.map(([question, answer]) => (
        <section key={question}>
          <h2>{question}</h2>
          <p className="mt-1.5">{answer}</p>
        </section>
      ))}
    </PolicyPage>
  );
}
