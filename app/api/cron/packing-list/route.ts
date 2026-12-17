import { NextRequest, NextResponse } from "next/server";
import { packingListText } from "@/lib/packing";
import { sendTemplate } from "@/lib/whatsapp";
import { env } from "@/lib/env";

export const runtime = "nodejs";

/**
 * Runs every morning (see vercel.json). WhatsApp only allows business-started messages
 * through approved templates, so this sends the "packing_list_ready" template with the
 * order count; the owner replies "list" and gets the full list as a normal reply.
 */
export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${env.cronSecret()}`) {
    return new NextResponse("unauthorized", { status: 401 });
  }
  const { count } = await packingListText();
  if (count > 0) await sendTemplate(env.ownerWaId(), "packing_list_ready", [String(count)]);
  return NextResponse.json({ ok: true, count });
}
