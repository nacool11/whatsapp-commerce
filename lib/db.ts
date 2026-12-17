import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";

let client: SupabaseClient | null = null;

/** Service-role client. Server only: never import this from a client component. */
export function db(): SupabaseClient {
  if (!client) {
    client = createClient(env.supabaseUrl(), env.supabaseKey(), {
      auth: { persistSession: false },
    });
  }
  return client;
}

export type Address = {
  name?: string;
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  phone?: string;
};

export type Customer = {
  id: string;
  wa_id: string;
  name: string | null;
  address: Address | null;
  marketing_opt_in: boolean;
  handover_until: string | null;
};

export async function upsertCustomer(waId: string, profileName?: string): Promise<Customer> {
  const { data: existing } = await db().from("customers").select("*").eq("wa_id", waId).maybeSingle();
  if (existing) {
    if (!existing.name && profileName) {
      await db().from("customers").update({ name: profileName }).eq("id", existing.id);
      existing.name = profileName;
    }
    return existing as Customer;
  }
  const { data, error } = await db()
    .from("customers")
    .insert({ wa_id: waId, name: profileName ?? null })
    .select("*")
    .single();
  if (error) throw error;
  return data as Customer;
}

/** Stores an incoming message. Returns false if this WhatsApp message id was already seen (webhook retry). */
export async function logIncoming(customerId: string, body: string, waMessageId: string): Promise<boolean> {
  const { error } = await db()
    .from("messages")
    .insert({ customer_id: customerId, direction: "in", body, wa_message_id: waMessageId });
  if (error?.code === "23505") return false;
  if (error) throw error;
  return true;
}

export async function logOutgoing(customerId: string, body: string) {
  await db().from("messages").insert({ customer_id: customerId, direction: "out", body });
}

export async function recentMessages(customerId: string, limit = 20) {
  const { data } = await db()
    .from("messages")
    .select("direction, body, created_at")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).reverse() as { direction: "in" | "out"; body: string }[];
}

export const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
