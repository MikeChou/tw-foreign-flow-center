import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildSnapshot } from "@/lib/market";

export const dynamic = "force-dynamic";

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (url && key) {
    try {
      const supabase = createClient(url, key, { auth: { persistSession: false } });
      const { data, error } = await supabase
        .from("daily_snapshots")
        .select("payload")
        .order("trade_date", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!error && data?.payload) {
        const savedAt = Date.parse(data.payload.fetchedAt ?? "");
        const isFresh = Number.isFinite(savedAt) && Date.now() - savedAt < 36 * 60 * 60 * 1000;
        if (isFresh) {
          return NextResponse.json({ ...data.payload, dataOrigin: "歷史資料庫快照" }, { headers: { "Cache-Control": "no-store", "X-Dashboard-Source": "supabase" } });
        }
      }
    } catch { /* Fall back to official live sources when history is not configured yet. */ }
  }
  try {
    const data = await buildSnapshot();
    return NextResponse.json({ ...data, dataOrigin: "即時官方資料" }, { headers: { "Cache-Control": "no-store", "X-Dashboard-Source": "live" } });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "資料取得失敗";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
