# WhatsApp Commerce (Phase 1)

An AI shop assistant on WhatsApp: customers browse, see photos, choose size and quantity, give their address, and pay by UPI link or Cash on Delivery. Stock is deducted on confirmation, the seller gets alerts and a morning packing list, and every order is copied to a Google Sheet.

Stack: Next.js (App Router) on Vercel, Supabase (Postgres), WhatsApp Cloud API, Claude (tool use), Razorpay payment links.

## What works in Phase 1

| Customer side | Seller side |
| --- | --- |
| AI replies from your catalogue only (Hindi, English, Hinglish) | New-order alert on WhatsApp |
| Product photos on request | Low-stock alert |
| Asks for variant, quantity, address, payment method | Morning packing list (template, then reply `list`) |
| UPI/card payment link, auto-confirmed when paid | Orders mirrored to Google Sheet |
| COD orders confirmed with Yes / Cancel buttons | Handover: customer chats forwarded to you |
| `STOP` turns off offer messages | Reply to customers with `reply 91XXXXXXXXXX message` |

Not yet: Instagram comment-to-DM, Shiprocket labels and tracking updates, review requests, festival offers, resellers, revisit reminders. These are Phases 2–4 in the requirements doc.

## Setup

### 1. Supabase
1. Create a project, open the SQL editor, run `supabase/schema.sql`.
2. Edit and run `supabase/seed.sql` with your real products, or add them in the Table editor.
3. Copy the project URL and the service role key into `.env`.

### 2. Meta / WhatsApp Cloud API
1. At developers.facebook.com create an app of type **Business** and add the **WhatsApp** product.
2. Use the free test number first; add your own phone as a test recipient.
3. For production: add a real number that is **not** registered on the WhatsApp app, verify your business in Business Manager, and create a **System User** with a permanent token (`whatsapp_business_messaging`, `whatsapp_business_management`).
4. Webhook: Callback URL `https://<your-app>/api/whatsapp/webhook`, Verify token = `WA_VERIFY_TOKEN`. Subscribe to the `messages` field.
5. Create this **Utility** template (WhatsApp Manager › Message templates), name `packing_list_ready`, language English:
   > Good morning! {{1}} order(s) are ready to pack today. Reply LIST to get the packing list.
6. Copy Phone number ID, token and App secret into `.env`.

### 3. Razorpay
1. Dashboard › Webhooks › add `https://<your-app>/api/razorpay/webhook`, event `payment_link.paid`, set a secret.
2. Copy key id, key secret and webhook secret into `.env`. Use test mode first.

### 4. Google Sheet (optional)
1. Create a sheet with a tab named `Orders` and header row: Order, Time, Name, Phone, Items, Amount, Payment, Address, Status.
2. Create a Google Cloud service account, enable the Sheets API, download its JSON key, and share the sheet with its email as Editor.
3. `base64 -w0 key.json` → `GOOGLE_SERVICE_ACCOUNT_B64`; the sheet id from its URL → `GOOGLE_SHEET_ID`.

### 5. Run
```bash
cp .env.example .env.local   # fill it in
npm install
npm run dev                  # expose with ngrok/cloudflared to test webhooks locally
```
Deploy to Vercel, add the same env vars, and set `CRON_SECRET`. The cron in `vercel.json` runs at 08:00 IST.

## Owner commands (send from OWNER_WA_ID to the business number)
- `list`: packing list for all confirmed, unpacked orders
- `reply 919876543210 Your message`: answer a customer while the bot is paused
- `bot on 919876543210`: hand the chat back to the bot (it also resumes by itself after 24 hours)

The owner's own number must have messaged the business number in the last 24 hours to receive alerts as normal messages. Message the bot once each morning, or reply to the packing-list template.

## Files
- `lib/agent.ts`: system prompt and tools the AI can use
- `lib/inbound.ts`: routing for each incoming message (owner, buttons, STOP, handover, AI)
- `lib/orders.ts`: catalogue, order creation, confirmation, stock alerts
- `lib/packing.ts`: packing list
- `supabase/schema.sql`: tables and the `confirm_order` stock function
