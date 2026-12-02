import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildSnapshot, isSnapshotReadyForDailyArchive, shouldPreserveExistingSnapshot } from "@/lib/market";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    console.warn("[cron] Authorization failed.");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    console.error("[cron] Supabase server configuration is missing.", {
      hasUrl: Boolean(url),
      hasSecretKey: Boolean(key),
    });
    return NextResponse.json({ error: "Supabase 尚未設定；未寫入歷史資料。" }, { status: 503 });
  }

  try {
    console.info("[cron] Building daily market snapshot.");
    const snap = await buildSnapshot();

    if (!isSnapshotReadyForDailyArchive(snap)) {
      const marketStatus = snap.foreignMarketFlows.map((market) => ({
        market: market.market, status: market.flowStatus, asOf: market.asOf, stockCount: market.stockCount,
      }));
      console.warn("[cron] Snapshot not stored because same-day market inputs are incomplete.", {
        tradeDate: snap.tradeDate,
        listedDate: snap.foreignCashNetShares.asOf,
        otcDate: snap.otcForeignCashNetShares.asOf,
        futuresDate: snap.futuresNetOi.asOf,
        combinedDate: snap.foreignFlowBreadth.asOf,
        marketStatus,
      });
      return NextResponse.json(
        {
          error: "上市、上櫃與期貨關鍵資料未全部取得同一交易日；本次不寫入歷史資料，避免污染策略序列。",
          tradeDate: snap.tradeDate, marketStatus,
          listedDate: snap.foreignCashNetShares.asOf,
          otcDate: snap.otcForeignCashNetShares.asOf,
          futuresDate: snap.futuresNetOi.asOf,
        },
        { status: 502 }
      );
    }

    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const { data: existingRow, error: existingReadError } = await supabase
      .from("daily_snapshots")
      .select("payload")
      .eq("trade_date", snap.tradeDate)
      .maybeSingle();

    if (existingReadError) {
      // Without the previous row, we cannot guarantee that a retry won't
      // overwrite a more complete same-day snapshot. Fail safely.
      console.error("[cron] Existing same-day snapshot could not be checked; skipping write to protect stored data.", {
        message: existingReadError.message,
        code: existingReadError.code,
        tradeDate: snap.tradeDate,
      });
      return NextResponse.json(
        { error: "無法檢查同日舊快照，為避免覆蓋較完整資料，本次未寫入。" },
        { status: 503 }
      );
    } else if (existingRow?.payload && shouldPreserveExistingSnapshot(existingRow.payload, snap)) {
      console.warn("[cron] Keeping the more complete same-day snapshot; the new fetch was degraded.", {
        tradeDate: snap.tradeDate,
        fetchedAt: snap.fetchedAt,
      });
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "同一資料日已有較完整快照，保留原資料。",
        tradeDate: snap.tradeDate,
        fetchedAt: snap.fetchedAt,
      });
    }

    const { error } = await supabase.from("daily_snapshots").upsert(
      {
        trade_date: snap.tradeDate,
        payload: snap,
        overall: snap.overall,
        score: snap.score,
        fetched_at: snap.fetchedAt,
      },
      { onConflict: "trade_date" }
    );

    if (error) {
      console.error("[cron] Supabase upsert failed.", {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint,
        tradeDate: snap.tradeDate,
      });
      return NextResponse.json(
        { error: error.message, code: error.code, details: error.details, hint: error.hint },
        { status: 500 }
      );
    }

    console.info("[cron] Daily snapshot saved successfully.", { tradeDate: snap.tradeDate });
    return NextResponse.json({
      ok: true,
      tradeDate: snap.tradeDate,
      overall: snap.overall,
      score: snap.score,
      fetchedAt: snap.fetchedAt,
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "排程執行失敗";
    console.error("[cron] Unexpected error while saving daily snapshot.", {
      message,
      stack: e instanceof Error ? e.stack : undefined,
    });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
