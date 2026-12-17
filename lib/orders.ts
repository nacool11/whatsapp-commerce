import { db, rupees, logOutgoing, type Address, type Customer } from "./db";
import { sendButtons, sendText } from "./whatsapp";
import { createPaymentLink } from "./razorpay";
import { appendOrderRow } from "./sheets";
import { env } from "./env";

export type CatalogItem = {
  product_id: string;
  product: string;
  description: string | null;
  image_count: number;
  variants: { variant_id: string; label: string; price: string; in_stock: number }[];
};

export async function listCatalog(query?: string): Promise<CatalogItem[]> {
  let q = db()
    .from("products")
    .select("id, name, description, price_paise, image_urls, variants(id, label, price_paise, stock, active)")
    .eq("active", true);
  if (query) q = q.or(`name.ilike.%${query.replace(/[%,()]/g, "")}%,description.ilike.%${query.replace(/[%,()]/g, "")}%`);
  const { data, error } = await q.limit(30);
  if (error) throw error;
  return (data ?? []).map((p: any) => ({
    product_id: p.id,
    product: p.name,
    description: p.description,
    image_count: p.image_urls?.length ?? 0,
    variants: (p.variants ?? [])
      .filter((v: any) => v.active)
      .map((v: any) => ({
        variant_id: v.id,
        label: v.label,
        price: rupees(v.price_paise ?? p.price_paise),
        in_stock: v.stock,
      })),
  }));
}

export async function productImages(productId: string): Promise<{ name: string; urls: string[] }> {
  const { data } = await db().from("products").select("name, image_urls").eq("id", productId).single();
  return { name: data?.name ?? "", urls: data?.image_urls ?? [] };
}

type Line = { variant_id: string; qty: number };

/** Creates the order, then sends a payment link (online) or COD confirm buttons. */
export async function createOrder(customer: Customer, lines: Line[], method: "online" | "cod") {
  if (!customer.address) return { ok: false, error: "No delivery address saved yet. Ask for it first." };
  if (!lines.length) return { ok: false, error: "No items." };

  const ids = lines.map((l) => l.variant_id);
  const { data: variants, error } = await db()
    .from("variants")
    .select("id, label, price_paise, stock, active, products(name, price_paise)")
    .in("id", ids);
  if (error) throw error;

  const items = [];
  for (const l of lines) {
    const v: any = variants?.find((x) => x.id === l.variant_id);
    if (!v || !v.active) return { ok: false, error: `Unknown variant ${l.variant_id}` };
    if (v.stock < l.qty) return { ok: false, error: `Only ${v.stock} left of ${v.products.name} ${v.label}` };
    items.push({
      variant_id: v.id,
      product_name: v.products.name as string,
      variant_label: v.label as string,
      qty: l.qty,
      unit_price_paise: (v.price_paise ?? v.products.price_paise) as number,
    });
  }
  const amount = items.reduce((s, i) => s + i.qty * i.unit_price_paise, 0);

  const { data: order, error: oErr } = await db()
    .from("orders")
    .insert({
      customer_id: customer.id,
      status: method === "cod" ? "awaiting_cod_confirm" : "pending_payment",
      payment_method: method,
      amount_paise: amount,
      shipping_address: customer.address,
    })
    .select("id, order_number")
    .single();
  if (oErr) throw oErr;
  await db().from("order_items").insert(items.map((i) => ({ ...i, order_id: order.id })));

  const summary =
    items.map((i) => `• ${i.product_name} (${i.variant_label}) × ${i.qty} = ${rupees(i.qty * i.unit_price_paise)}`).join("\n") +
    `\nTotal: ${rupees(amount)}\nDeliver to: ${formatAddress(customer.address)}`;

  if (method === "online") {
    const link = await createPaymentLink({
      amountPaise: amount,
      orderId: order.id,
      orderNumber: order.order_number,
      customerName: customer.name,
      customerPhone: customer.wa_id,
    });
    await db().from("orders").update({ razorpay_link_id: link.id }).eq("id", order.id);
    const msg = `Order #${order.order_number}\n${summary}\n\nPay by UPI, card or netbanking here (valid 24 hours):\n${link.url}`;
    await sendText(customer.wa_id, msg);
    await logOutgoing(customer.id, msg);
  } else {
    const msg = `Order #${order.order_number} (Cash on Delivery)\n${summary}\n\nPlease confirm so we can pack it.`;
    await sendButtons(customer.wa_id, msg, [
      { id: `cod_yes:${order.id}`, title: "Yes, confirm" },
      { id: `cod_no:${order.id}`, title: "Cancel order" },
    ]);
    await logOutgoing(customer.id, msg);
  }
  return { ok: true, order_number: order.order_number, total: rupees(amount), sent_to_customer: true };
}

/** Takes stock, notifies customer + owner, mirrors to the sheet. Safe to call twice. */
export async function confirmOrder(orderId: string, paymentId?: string) {
  if (paymentId) await db().from("orders").update({ razorpay_payment_id: paymentId }).eq("id", orderId);
  const { data: ok, error } = await db().rpc("confirm_order", { p_order: orderId });
  if (error) throw error;

  const { data: order } = await db()
    .from("orders")
    .select("*, customers(id, wa_id, name), order_items(product_name, variant_label, qty, unit_price_paise, variant_id)")
    .eq("id", orderId)
    .single();
  if (!order) return;
  const cust = order.customers as { id: string; wa_id: string; name: string | null };

  if (!ok) {
    if (order.status === "confirmed") return; // already done (webhook retry)
    const msg = `Sorry, an item in order #${order.order_number} just went out of stock. We'll contact you shortly.`;
    await sendText(cust.wa_id, msg);
    await sendText(env.ownerWaId(), `⚠️ Order #${order.order_number} could not be confirmed: stock ran out. Customer: +${cust.wa_id}`);
    return;
  }

  const items = order.order_items as { product_name: string; variant_label: string; qty: number; variant_id: string }[];
  const msg = `✅ Order #${order.order_number} confirmed. We'll message you here when it ships.`;
  await sendText(cust.wa_id, msg);
  await logOutgoing(cust.id, msg);

  await sendText(
    env.ownerWaId(),
    `🛍️ New order #${order.order_number} (${order.payment_method === "cod" ? "COD" : "Paid"}) ${rupees(order.amount_paise)}\n` +
      items.map((i) => `• ${i.product_name} ${i.variant_label} × ${i.qty}`).join("\n") +
      `\n${cust.name ?? ""} +${cust.wa_id}`
  ).catch(() => undefined); // owner may be outside the 24h window

  await appendOrderRow([
    order.order_number,
    new Date().toISOString(),
    cust.name ?? "",
    `+${cust.wa_id}`,
    items.map((i) => `${i.product_name} ${i.variant_label} x${i.qty}`).join("; "),
    order.amount_paise / 100,
    order.payment_method,
    formatAddress(order.shipping_address as Address),
    "confirmed",
  ]).catch((e) => console.error("sheet append failed", e));

  await alertLowStock(items.map((i) => i.variant_id));
}

export async function cancelOrder(orderId: string) {
  const { data } = await db()
    .from("orders")
    .update({ status: "cancelled" })
    .eq("id", orderId)
    .in("status", ["pending_payment", "awaiting_cod_confirm"])
    .select("order_number")
    .maybeSingle();
  return data?.order_number as number | undefined;
}

async function alertLowStock(variantIds: string[]) {
  const { data } = await db()
    .from("variants")
    .select("label, stock, low_stock_at, products(name)")
    .in("id", variantIds);
  const low = (data ?? []).filter((v: any) => v.stock <= v.low_stock_at);
  if (low.length) {
    await sendText(
      env.ownerWaId(),
      "📉 Low stock:\n" + low.map((v: any) => `• ${v.products.name} ${v.label}: ${v.stock} left`).join("\n")
    ).catch(() => undefined);
  }
}

export function formatAddress(a: Address | null) {
  if (!a) return "";
  return [a.name, a.line1, a.line2, a.landmark, `${a.city}, ${a.state} ${a.pincode}`, a.phone].filter(Boolean).join(", ");
}
