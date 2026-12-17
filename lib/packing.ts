import { db, rupees } from "./db";
import { formatAddress } from "./orders";
import type { Address } from "./db";

/** Text list of every confirmed order not yet packed, oldest first. */
export async function packingListText(): Promise<{ count: number; text: string }> {
  const { data } = await db()
    .from("orders")
    .select("order_number, payment_method, amount_paise, shipping_address, customers(wa_id), order_items(product_name, variant_label, qty)")
    .eq("status", "confirmed")
    .order("confirmed_at", { ascending: true });
  const orders = data ?? [];
  if (!orders.length) return { count: 0, text: "No orders waiting to be packed. 🎉" };

  const totals = new Map<string, number>();
  const blocks = orders.map((o: any) => {
    for (const i of o.order_items) {
      const k = `${i.product_name} ${i.variant_label}`;
      totals.set(k, (totals.get(k) ?? 0) + i.qty);
    }
    return (
      `#${o.order_number} · ${o.payment_method === "cod" ? `COD ${rupees(o.amount_paise)}` : "Paid"}\n` +
      o.order_items.map((i: any) => `  ${i.product_name} ${i.variant_label} × ${i.qty}`).join("\n") +
      `\n  ${formatAddress(o.shipping_address as Address)} · +${o.customers.wa_id}`
    );
  });

  const pickList = [...totals.entries()].map(([k, q]) => `• ${k}: ${q}`).join("\n");
  return {
    count: orders.length,
    text: `📦 Packing list: ${orders.length} order(s)\n\nPick:\n${pickList}\n\n${blocks.join("\n\n")}`,
  };
}
