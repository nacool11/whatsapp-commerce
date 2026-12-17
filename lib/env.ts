function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

export const env = {
  supabaseUrl: () => need("SUPABASE_URL"),
  supabaseKey: () => need("SUPABASE_SERVICE_ROLE_KEY"),
  waPhoneId: () => need("WA_PHONE_NUMBER_ID"),
  waToken: () => need("WA_ACCESS_TOKEN"),
  waVerifyToken: () => need("WA_VERIFY_TOKEN"),
  metaAppSecret: () => need("META_APP_SECRET"),
  waGraph: () => process.env.WA_GRAPH_VERSION || "v23.0",
  ownerWaId: () => need("OWNER_WA_ID"),
  anthropicModel: () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
  rzpKeyId: () => need("RAZORPAY_KEY_ID"),
  rzpKeySecret: () => need("RAZORPAY_KEY_SECRET"),
  rzpWebhookSecret: () => need("RAZORPAY_WEBHOOK_SECRET"),
  brand: () => process.env.BRAND_NAME || "our store",
  cronSecret: () => need("CRON_SECRET"),
};
