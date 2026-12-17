import { google } from "googleapis";

/**
 * Appends one row per order to the seller's Google Sheet ("Orders" tab).
 * Optional: does nothing unless GOOGLE_SERVICE_ACCOUNT_B64 and GOOGLE_SHEET_ID are set.
 * Share the sheet with the service account's email as Editor.
 */
export async function appendOrderRow(row: (string | number)[]) {
  const b64 = process.env.GOOGLE_SERVICE_ACCOUNT_B64;
  const sheetId = process.env.GOOGLE_SHEET_ID;
  if (!b64 || !sheetId) return;
  const creds = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  const auth = new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: "Orders!A1",
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [row] },
  });
}
