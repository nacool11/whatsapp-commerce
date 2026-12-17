import { NextRequest, NextResponse, after } from "next/server";
import { verifyMetaSignature, type WaWebhook } from "@/lib/whatsapp";
import { handleInbound } from "@/lib/inbound";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const maxDuration = 60;

// Meta calls this once when you save the webhook URL.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === env.waVerifyToken()) {
    return new NextResponse(p.get("hub.challenge"), { status: 200 });
  }
  return new NextResponse("forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"))) {
    return new NextResponse("bad signature", { status: 401 });
  }
  const body = JSON.parse(raw) as WaWebhook;

  // Answer Meta at once; do the work after the response is sent.
  after(async () => {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const v = change.value;
        const names = new Map((v?.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
        for (const m of v?.messages ?? []) {
          try {
            await handleInbound(m, names.get(m.from));
          } catch (e) {
            console.error("inbound failed", m.id, e);
          }
        }
      }
    }
  });

  return NextResponse.json({ ok: true });
}
