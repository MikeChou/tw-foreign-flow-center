import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.json({ configured: false, rows: [] });

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await supabase
    .from("daily_snapshots")
    .select("trade_date, overall, score, payload")
    .order("trade_date", { ascending: false })
    .limit(30);
  if (error) return NextResponse.json({ configured: true, rows: [], error: error.message }, { status: 502 });
  return NextResponse.json({ configured: true, rows: (data ?? []).reverse() }, { headers: { "Cache-Control": "no-store" } });
}
