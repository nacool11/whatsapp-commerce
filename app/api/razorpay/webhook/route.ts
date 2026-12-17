import { NextRequest, NextResponse } from "next/server";
import { verifyRazorpayWebhook } from "@/lib/razorpay";
import { confirmOrder } from "@/lib/orders";
import { db } from "@/lib/db";

export const runtime = "nodejs";

// In Razorpay Dashboard > Webhooks, subscribe to "payment_link.paid".
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verifyRazorpayWebhook(raw, req.headers.get("x-razorpay-signature"))) {
    return new NextResponse("bad signature", { status: 401 });
  }
  const evt = JSON.parse(raw);
  if (evt.event === "payment_link.paid") {
    const link = evt.payload?.payment_link?.entity;
    const payment = evt.payload?.payment?.entity;
    const { data: order } = await db().from("orders").select("id").eq("razorpay_link_id", link?.id).maybeSingle();
    if (order) await confirmOrder(order.id, payment?.id);
  }
  return NextResponse.json({ ok: true });
}
