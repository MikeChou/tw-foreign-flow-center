import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // Read history on the server with the same secret key used by the cron writer.
  // The key never leaves this route; the public response contains market snapshots only.
  const key = process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    return NextResponse.json(
      { configured: false, count: 0, rows: [], error: "Supabase server configuration is missing." },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data, error, count } = await supabase
    .from("daily_snapshots")
    .select("trade_date, overall, score, payload", { count: "exact" })
    .order("trade_date", { ascending: false })
    .limit(90);

  if (error) {
    console.error("[history] Supabase read failed.", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
    return NextResponse.json(
      { configured: true, count: 0, rows: [], error: error.message, code: error.code },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { configured: true, count: count ?? 0, rows: (data ?? []).reverse() },
    { headers: { "Cache-Control": "no-store" } }
  );
}
