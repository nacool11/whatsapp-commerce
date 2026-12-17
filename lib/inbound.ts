import { db, upsertCustomer, logIncoming, logOutgoing } from "./db";
import { handleCustomerTurn } from "./agent";
import { confirmOrder, cancelOrder } from "./orders";
import { packingListText } from "./packing";
import { sendText, markRead, type WaMessage } from "./whatsapp";
import { env } from "./env";

function messageText(m: WaMessage): string | null {
  if (m.type === "text") return m.text?.body ?? null;
  if (m.type === "interactive") return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null;
  if (m.type === "button") return m.button?.text ?? null;
  if (m.type === "location" && m.location)
    return `[shared location: ${m.location.address ?? ""} ${m.location.latitude},${m.location.longitude}]`;
  return `[sent a ${m.type} message]`;
}

/** Commands the owner can send from OWNER_WA_ID. */
async function handleOwner(m: WaMessage) {
  const text = (m.text?.body ?? "").trim();
  const lower = text.toLowerCase();

  if (lower === "list" || lower === "packing") {
    const { text: list } = await packingListText();
    return sendText(env.ownerWaId(), list);
  }

  let match = text.match(/^bot on\s+\+?(\d{8,15})$/i);
  if (match) {
    await db().from("customers").update({ handover_until: null }).eq("wa_id", match[1]);
    return sendText(env.ownerWaId(), `Bot is back on for +${match[1]}.`);
  }

  match = text.match(/^reply\s+\+?(\d{8,15})\s+([\s\S]+)$/i);
  if (match) {
    const [, to, body] = match;
    const { data: c } = await db().from("customers").select("id").eq("wa_id", to).maybeSingle();
    await sendText(to, body);
    if (c) await logOutgoing(c.id, `[owner] ${body}`);
    return sendText(env.ownerWaId(), `Sent to +${to}.`);
  }

  return sendText(
    env.ownerWaId(),
    'Commands:\n• "list": packing list\n• "reply 91XXXXXXXXXX message": answer a customer\n• "bot on 91XXXXXXXXXX": give the chat back to the bot'
  );
}

export async function handleInbound(m: WaMessage, profileName?: string) {
  if (m.from === env.ownerWaId()) return handleOwner(m);

  const customer = await upsertCustomer(m.from, profileName);
  const text = messageText(m) ?? "";
  const fresh = await logIncoming(customer.id, text, m.id);
  if (!fresh) return; // webhook retry
  await markRead(m.id);

  // COD confirm / cancel buttons: handled directly, no AI needed.
  const btn = m.interactive?.button_reply?.id;
  if (btn?.startsWith("cod_yes:")) return confirmOrder(btn.slice(8));
  if (btn?.startsWith("cod_no:")) {
    const n = await cancelOrder(btn.slice(7));
    const msg = n ? `Order #${n} cancelled. Message us anytime if you change your mind.` : "That order can't be changed now.";
    await sendText(customer.wa_id, msg);
    return logOutgoing(customer.id, msg);
  }

  // Opt-out from marketing, any time.
  if (/^\s*(stop|unsubscribe)\s*$/i.test(text)) {
    await db().from("customers").update({ marketing_opt_in: false }).eq("id", customer.id);
    const msg = "Done. You won't get offer messages from us. Order updates will still come here.";
    await sendText(customer.wa_id, msg);
    return logOutgoing(customer.id, msg);
  }

  // Owner has taken over: forward to owner, bot stays quiet.
  if (customer.handover_until && new Date(customer.handover_until) > new Date()) {
    return sendText(env.ownerWaId(), `💬 ${customer.name ?? ""} +${customer.wa_id}:\n${text}`).catch(() => undefined);
  }

  await handleCustomerTurn(customer);
}
