import Anthropic from "@anthropic-ai/sdk";
import { db, recentMessages, logOutgoing, type Customer, type Address } from "./db";
import { listCatalog, productImages, createOrder } from "./orders";
import { sendImage, sendText } from "./whatsapp";
import { env } from "./env";

const anthropic = new Anthropic();

const tools: Anthropic.Messages.Tool[] = [
  {
    name: "list_products",
    description:
      "Search the store catalogue. Returns products with their variants (size/colour), prices and stock. Call this before quoting any price or availability.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Optional words to filter by, e.g. 'rose' or 'oud'" } },
    },
  },
  {
    name: "send_product_photos",
    description: "Sends the product's photos to the customer on WhatsApp.",
    input_schema: {
      type: "object",
      properties: { product_id: { type: "string" } },
      required: ["product_id"],
    },
  },
  {
    name: "save_customer_details",
    description: "Saves the customer's name and full delivery address. Call once you have all address fields.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        line1: { type: "string", description: "House/flat, street" },
        line2: { type: "string" },
        landmark: { type: "string" },
        city: { type: "string" },
        state: { type: "string" },
        pincode: { type: "string", description: "6-digit Indian PIN code" },
        phone: { type: "string", description: "Only if different from their WhatsApp number" },
      },
      required: ["name", "line1", "city", "state", "pincode"],
    },
  },
  {
    name: "create_order",
    description:
      "Creates the order after the customer has confirmed items, quantities, address and payment method. Sends them a payment link (online) or Cash-on-Delivery confirm buttons automatically.",
    input_schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { variant_id: { type: "string" }, qty: { type: "integer", minimum: 1 } },
            required: ["variant_id", "qty"],
          },
        },
        payment_method: { type: "string", enum: ["online", "cod"] },
      },
      required: ["items", "payment_method"],
    },
  },
  {
    name: "set_marketing_opt_in",
    description: "Records whether the customer agreed to receive offers and new-launch messages on WhatsApp. Only call after they clearly say yes or no.",
    input_schema: {
      type: "object",
      properties: { opted_in: { type: "boolean" } },
      required: ["opted_in"],
    },
  },
  {
    name: "handover_to_human",
    description:
      "Hands the chat to the owner. Use when the customer asks for a person, is upset, asks something not in the catalogue or policies, wants a custom/bulk/reseller deal, or reports a problem with an order.",
    input_schema: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
    },
  },
];

function systemPrompt(c: Customer) {
  return `You are the WhatsApp shopping assistant for ${env.brand()}, an Indian perfume brand. You only help with this store: products, prices, stock, ordering, delivery and order questions. Politely decline anything else.

How to sell:
- Reply in the customer's language and tone (English, Hindi or Hinglish). Keep messages short, like a helpful shop owner on WhatsApp. No markdown headings.
- Always call list_products before stating a price or whether something is in stock. Never invent products, prices, offers or delivery dates.
- Offer to send photos with send_product_photos when they ask about a product.
- Collect, one or two questions at a time: which product and variant (size/colour), quantity, full delivery address with PIN code, and payment method (online: UPI/card via link, or Cash on Delivery).
- Before create_order, show a short summary (items, quantity, total, address, payment method) and wait for the customer to say yes.
- After an order, ask once if they'd like WhatsApp messages about offers and new launches; record the answer with set_marketing_opt_in.
- If you are unsure, or they want a human, use handover_to_human and tell them the owner will reply soon.
- If asked, say you are an automated assistant and they can ask for a person anytime.

Customer on file: name=${c.name ?? "unknown"}; saved address=${c.address ? JSON.stringify(c.address) : "none"}; marketing opt-in=${c.marketing_opt_in}.`;
}

async function runTool(name: string, input: any, c: Customer): Promise<unknown> {
  switch (name) {
    case "list_products":
      return listCatalog(input.query);
    case "send_product_photos": {
      const { name: pname, urls } = await productImages(input.product_id);
      if (!urls.length) return { sent: 0, note: "No photos for this product" };
      for (const [i, url] of urls.slice(0, 4).entries()) {
        await sendImage(c.wa_id, url, i === 0 ? pname : undefined);
      }
      await logOutgoing(c.id, `[sent ${Math.min(urls.length, 4)} photos of ${pname}]`);
      return { sent: Math.min(urls.length, 4) };
    }
    case "save_customer_details": {
      const { name: n, ...addr } = input as Address & { name: string };
      if (!/^\d{6}$/.test(String(addr.pincode))) return { ok: false, error: "PIN code must be 6 digits" };
      const address = { name: n, ...addr };
      await db().from("customers").update({ name: n, address }).eq("id", c.id);
      c.name = n;
      c.address = address;
      return { ok: true };
    }
    case "create_order":
      return createOrder(c, input.items, input.payment_method);
    case "set_marketing_opt_in":
      await db()
        .from("customers")
        .update({ marketing_opt_in: input.opted_in, opt_in_at: new Date().toISOString(), opt_in_source: "whatsapp_chat" })
        .eq("id", c.id);
      return { ok: true };
    case "handover_to_human": {
      const until = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      await db().from("customers").update({ handover_until: until }).eq("id", c.id);
      await sendText(
        env.ownerWaId(),
        `🙋 Customer needs you: ${c.name ?? ""} +${c.wa_id}\nReason: ${input.reason}\nReply to them on the business number. Send "bot on ${c.wa_id}" here to hand back.`
      ).catch(() => undefined);
      return { ok: true };
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

/** Runs one customer turn: reads recent chat, lets the model call tools, sends the final reply. */
export async function handleCustomerTurn(c: Customer) {
  const history = await recentMessages(c.id, 20);
  const messages: Anthropic.Messages.MessageParam[] = [];
  for (const m of history) {
    const role = m.direction === "in" ? "user" : "assistant";
    const last = messages.at(-1);
    if (last && last.role === role && typeof last.content === "string") last.content += `\n${m.body}`;
    else messages.push({ role, content: m.body });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length) return;

  for (let step = 0; step < 8; step++) {
    const res = await anthropic.messages.create({
      model: env.anthropicModel(),
      max_tokens: 800,
      system: systemPrompt(c),
      tools,
      messages,
    });

    const toolUses = res.content.filter((b): b is Anthropic.Messages.ToolUseBlock => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || !toolUses.length) {
      const text = res.content
        .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (text) {
        await sendText(c.wa_id, text);
        await logOutgoing(c.id, text);
      }
      return;
    }

    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.Messages.ToolResultBlockParam[] = [];
    for (const t of toolUses) {
      let out: unknown;
      try {
        out = await runTool(t.name, t.input, c);
      } catch (e) {
        console.error("tool failed", t.name, e);
        out = { error: "Something went wrong. Apologise and offer to connect the owner." };
      }
      results.push({ type: "tool_result", tool_use_id: t.id, content: JSON.stringify(out) });
    }
    messages.push({ role: "user", content: results });
  }
}
