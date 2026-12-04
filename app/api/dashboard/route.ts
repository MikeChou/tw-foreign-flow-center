import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildSnapshot, hasCurrentSnapshotSchema } from "@/lib/market";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // Use the server-only key for both cron writes and dashboard snapshot reads.
  // Never expose this key to the browser.
  const key = process.env.SUPABASE_SECRET_KEY;

  if (url && key) {
    try {
      const supabase = createClient(url, key, { auth: { persistSession: false } });
      const { data, error } = await supabase
        .from("daily_snapshots")
        .select("payload")
        .order("trade_date", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        console.error("[dashboard] Snapshot read failed; falling back to official live sources.", {
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
        });
      } else if (data?.payload) {
        const savedAt = Date.parse(data.payload.fetchedAt ?? "");
        const ageMs = Date.now() - savedAt;
        const isFresh = Number.isFinite(savedAt) && ageMs >= 0 && ageMs < 36 * 60 * 60 * 1000;
        // A snapshot can be fresh by age but stale by schema after a deployment.
        // Require the current schema so old OTC quote/industry results cannot mask the new parser.
        const listedMarket = Array.isArray(data?.payload?.foreignMarketFlows)
          ? data.payload.foreignMarketFlows.find((market: any) => market.market === "上市")
          : undefined;
        const hasStrategyData =
          hasCurrentSnapshotSchema(data.payload) &&
          Boolean(data.payload.tradeDate) &&
          data.payload.foreignCashNetShares?.asOf === data.payload.tradeDate &&
          data.payload.futuresNetOi?.asOf === data.payload.tradeDate &&
          data.payload.foreignCashNetShares?.value !== null &&
          data.payload.futuresNetOi?.value !== null &&
          listedMarket?.flowStatus === "available" &&
          listedMarket.asOf === data.payload.tradeDate &&
          listedMarket.stockCount > 0 &&
          Array.isArray(data?.payload?.foreignMarketFlows) &&
          data.payload.foreignMarketFlows.length === 2 &&
          Array.isArray(data?.payload?.topForeignBuys) &&
          Array.isArray(data?.payload?.topForeignSells) &&
          Array.isArray(data?.payload?.foreignSectorFlows);
        if (isFresh && hasStrategyData) {
          return NextResponse.json(
            { ...data.payload, dataOrigin: "歷史資料庫快照" },
            { headers: { "Cache-Control": "no-store", "X-Dashboard-Source": "supabase" } }
          );
        }
      }
    } catch (error: unknown) {
      console.error("[dashboard] Unexpected snapshot read error; falling back to official live sources.", {
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  try {
    const data = await buildSnapshot();
    return NextResponse.json(
      { ...data, dataOrigin: "即時官方資料（策略辨識資料）" },
      { headers: { "Cache-Control": "no-store", "X-Dashboard-Source": "live" } }
    );
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "資料取得失敗";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
