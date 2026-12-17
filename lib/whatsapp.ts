import crypto from "node:crypto";
import { env } from "./env";

const api = () => `https://graph.facebook.com/${env.waGraph()}/${env.waPhoneId()}/messages`;

async function send(payload: Record<string, unknown>) {
  const res = await fetch(api(), {
    method: "POST",
    headers: { Authorization: `Bearer ${env.waToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });
  if (!res.ok) {
    const err = await res.text();
    // 131047 = outside the 24-hour window: a template is needed instead.
    throw new Error(`WhatsApp send failed ${res.status}: ${err}`);
  }
  return res.json();
}

export const sendText = (to: string, body: string) =>
  send({ to, type: "text", text: { body: body.slice(0, 4096), preview_url: true } });

export const sendImage = (to: string, link: string, caption?: string) =>
  send({ to, type: "image", image: { link, caption: caption?.slice(0, 1024) } });

/** Up to 3 reply buttons. Button ids come back in the webhook as interactive.button_reply.id. */
export const sendButtons = (to: string, body: string, buttons: { id: string; title: string }[]) =>
  send({
    to,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: body.slice(0, 1024) },
      action: {
        buttons: buttons.slice(0, 3).map((b) => ({
          type: "reply",
          reply: { id: b.id, title: b.title.slice(0, 20) },
        })),
      },
    },
  });

/** Approved template message: the only way to start a chat outside the 24-hour window. */
export const sendTemplate = (to: string, name: string, params: string[] = [], lang = "en") =>
  send({
    to,
    type: "template",
    template: {
      name,
      language: { code: lang },
      components: params.length
        ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }]
        : [],
    },
  });

export const markRead = (messageId: string) =>
  send({ status: "read", message_id: messageId }).catch(() => undefined);

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifyMetaSignature(rawBody: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", env.metaAppSecret()).update(rawBody).digest("hex");
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

// ---- Incoming webhook shapes (only the parts we use) ----
export type WaMessage = {
  id: string;
  from: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  interactive?: {
    type: string;
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string };
  };
  button?: { payload: string; text: string };
  location?: { latitude: number; longitude: number; address?: string; name?: string };
};

export type WaWebhook = {
  entry?: {
    changes?: {
      value?: {
        contacts?: { wa_id: string; profile?: { name?: string } }[];
        messages?: WaMessage[];
      };
    }[];
  }[];
};
