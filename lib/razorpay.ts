import crypto from "node:crypto";
import { env } from "./env";

/** Creates a Razorpay payment link (customer can pay by UPI, card or netbanking). */
export async function createPaymentLink(opts: {
  amountPaise: number;
  orderId: string;
  orderNumber: number;
  customerName?: string | null;
  customerPhone: string;
}) {
  const auth = Buffer.from(`${env.rzpKeyId()}:${env.rzpKeySecret()}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/payment_links", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: opts.amountPaise,
      currency: "INR",
      reference_id: opts.orderId,
      description: `${env.brand()} order #${opts.orderNumber}`,
      customer: { name: opts.customerName ?? undefined, contact: `+${opts.customerPhone}` },
      notify: { sms: false, email: false }, // we send the link on WhatsApp ourselves
      reminder_enable: false,
      expire_by: Math.floor(Date.now() / 1000) + 24 * 3600,
      notes: { order_id: opts.orderId },
    }),
  });
  if (!res.ok) throw new Error(`Razorpay link failed ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { id: string; short_url: string };
  return { id: json.id, url: json.short_url };
}

export function verifyRazorpayWebhook(rawBody: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac("sha256", env.rzpWebhookSecret()).update(rawBody).digest("hex");
  return signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
