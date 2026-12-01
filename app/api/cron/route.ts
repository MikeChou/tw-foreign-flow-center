import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildSnapshot } from "@/lib/market";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Supabase 尚未設定；未寫入歷史資料。" }, { status: 503 });
  }
  try {
    const snap = await buildSnapshot();
    if (!snap.tradeDate || snap.overall === "unavailable") {
      return NextResponse.json({ error: "關鍵資料不足或無法確認交易日，未寫入。", snapshot: snap }, { status: 502 });
    }
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const { error } = await supabase.from("daily_snapshots").upsert(
      { trade_date: snap.tradeDate, payload: snap, overall: snap.overall, score: snap.score, fetched_at: snap.fetchedAt },
      { onConflict: "trade_date" }
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, tradeDate: snap.tradeDate, overall: snap.overall, score: snap.score, fetchedAt: snap.fetchedAt });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "排程執行失敗";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
