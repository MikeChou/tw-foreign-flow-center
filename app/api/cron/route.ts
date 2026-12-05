import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { fetchLatestOfficialIndexCloses } from "@/lib/market-index";
import {
  buildSnapshot,
  isSnapshotReadyForDailyArchive,
  shouldPreserveExistingMarketSnapshot,
  shouldPreserveExistingSnapshot,
} from "@/lib/market";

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
      hasUrl: Boolean(url), hasSecretKey: Boolean(key),
    });
    return NextResponse.json({ error: "Supabase 尚未設定；未寫入歷史資料。" }, { status: 503 });
  }

  try {
    const snap = await buildSnapshot();
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const marketArchives: Array<Record<string, unknown>> = [];
    const marketArchiveErrors: Array<Record<string, unknown>> = [];

    // Keep the independent official index archive current as well as backfilled.
    // TWSE and TPEx may publish on different source dates, so each series is
    // merged into its own date row without clearing the other market's value.
    const indexArchives: Array<Record<string, unknown>> = [];
    const latestIndices = await fetchLatestOfficialIndexCloses();
    for (const item of [
      { market: "TWSE", point: latestIndices.taiex, valueColumn: "taiex_close", dateColumn: "taiex_source_date", sourceColumn: "taiex_source", source: "TWSE MI_5MINS_HIST" },
      { market: "TPEx", point: latestIndices.otc, valueColumn: "otc_close", dateColumn: "otc_source_date", sourceColumn: "otc_source", source: "TPEx indexInfo/inx" },
    ] as const) {
      if (!item.point) {
        indexArchives.push({ market: item.market, saved: false, reason: "官方來源目前沒有可用的最新收盤資料。" });
        continue;
      }
      const { data: oldIndex, error: indexReadError } = await supabase
        .from("market_index_history").select("*")
        .eq("trade_date", item.point.date).maybeSingle();
      if (indexReadError) {
        marketArchiveErrors.push({ market: item.market, tradeDate: item.point.date, error: indexReadError.message, code: indexReadError.code });
        continue;
      }
      const indexRow: Record<string, unknown> = {
        trade_date: item.point.date,
        taiex_close: oldIndex?.taiex_close ?? null,
        otc_close: oldIndex?.otc_close ?? null,
        taiex_source_date: oldIndex?.taiex_source_date ?? null,
        otc_source_date: oldIndex?.otc_source_date ?? null,
        taiex_source: oldIndex?.taiex_source ?? null,
        otc_source: oldIndex?.otc_source ?? null,
        fetched_at: snap.fetchedAt,
      };
      indexRow[item.valueColumn] = item.point.close;
      indexRow[item.dateColumn] = item.point.date;
      indexRow[item.sourceColumn] = item.source;
      const { error: indexWriteError } = await supabase.from("market_index_history").upsert(
        indexRow, { onConflict: "trade_date" },
      );
      if (indexWriteError) {
        marketArchiveErrors.push({ market: item.market, tradeDate: item.point.date, error: indexWriteError.message, code: indexWriteError.code });
        continue;
      }
      indexArchives.push({ market: item.market, tradeDate: item.point.date, close: item.point.close, saved: true });
    }

    // Each market is saved by its own official source date. A missing OTC
    // response never blocks the listed market's archive, and vice versa.
    for (const market of snap.foreignMarketFlows ?? []) {
      const flowStatus = market.flowStatus
        ?? (!market.asOf && market.stockCount === 0 ? "unavailable" : market.stockCount === 0 ? "empty" : "available");
      if (!market.asOf || flowStatus === "unavailable") {
        marketArchives.push({ market: market.market, saved: false, reason: "沒有可辨識的官方資料日期，不建立空白紀錄。" });
        continue;
      }
      const { data: oldRow, error: readError } = await supabase
        .from("market_daily_snapshots").select("payload")
        .eq("market", market.market).eq("trade_date", market.asOf).maybeSingle();
      if (readError) {
        marketArchiveErrors.push({ market: market.market, tradeDate: market.asOf, error: readError.message, code: readError.code });
        continue;
      }
      if (oldRow?.payload && shouldPreserveExistingMarketSnapshot(oldRow.payload, market)) {
        marketArchives.push({ market: market.market, tradeDate: market.asOf, saved: false, preserved: true });
        continue;
      }
      const { error: writeError } = await supabase.from("market_daily_snapshots").upsert({
        market: market.market, trade_date: market.asOf, payload: market,
        flow_status: flowStatus, quote_status: market.quoteStatus ?? null, fetched_at: snap.fetchedAt,
      }, { onConflict: "market,trade_date" });
      if (writeError) {
        marketArchiveErrors.push({ market: market.market, tradeDate: market.asOf, error: writeError.message, code: writeError.code });
        continue;
      }
      marketArchives.push({
        market: market.market, tradeDate: market.asOf, saved: true, flowStatus,
        quoteStatus: market.quoteStatus ?? null, stockCount: market.stockCount, pricedStockCount: market.pricedStockCount,
      });
    }

    // The primary daily direction record depends on listed T86 + TAIFEX only.
    if (!isSnapshotReadyForDailyArchive(snap)) {
      return NextResponse.json({
        ok: marketArchiveErrors.length === 0,
        partial: marketArchiveErrors.length > 0,
        coreSaved: false,
        reason: "上市現貨與台指期尚未取得同一交易日；個別市場快照已分開處理。",
        listedDate: snap.foreignCashNetShares.asOf,
        futuresDate: snap.futuresNetOi.asOf,
        marketArchives, marketArchiveErrors, indexArchives,
      }, { status: marketArchiveErrors.length ? 207 : 200 });
    }

    // Quality gate: never archive a finite core indicator against a different
    // source date. Unavailable values remain null and are reported as warnings
    // by the audit endpoint; they are never silently converted to zero.
    const coreIndicators = [
      "foreignCashNetShares",
      "otcForeignCashNetShares",
      "combinedForeignCashNetShares",
      "futuresNetOi",
      "securitiesLendingSellBalance",
      "marginShortBalance",
    ] as const;
    const qualityGateErrors = coreIndicators.flatMap((field) => {
      const metric = snap[field];
      if (metric.value === null || metric.value === undefined) return [];
      if (!Number.isFinite(metric.value) || metric.asOf !== snap.tradeDate) {
        return [{
          indicator: field,
          value: metric.value,
          sourceDate: metric.asOf ?? null,
          expectedDate: snap.tradeDate,
          reason: !Number.isFinite(metric.value) ? "non_finite_value" : "source_date_mismatch",
        }];
      }
      return [];
    });
    if (qualityGateErrors.length) {
      return NextResponse.json({
        ok: false,
        coreSaved: false,
        qualityGate: { status: "blocked", errors: qualityGateErrors },
        reason: "核心指標數值或來源日期未通過品質閘門；保留既有核心快照，不寫入本次資料。",
        marketArchives, marketArchiveErrors, indexArchives,
      }, { status: 207 });
    }

    const { data: existing, error: coreReadError } = await supabase
      .from("daily_snapshots").select("payload")
      .eq("trade_date", snap.tradeDate).maybeSingle();
    if (coreReadError) {
      return NextResponse.json({
        ok: false, coreSaved: false,
        error: "無法檢查同日核心快照，為避免覆蓋較完整資料，本次未寫入。",
        marketArchives, marketArchiveErrors, indexArchives,
      }, { status: 503 });
    }
    if (existing?.payload && shouldPreserveExistingSnapshot(existing.payload, snap)) {
      return NextResponse.json({
        ok: marketArchiveErrors.length === 0, partial: marketArchiveErrors.length > 0,
        skipped: true, coreSaved: true, tradeDate: snap.tradeDate, marketArchives, marketArchiveErrors, indexArchives,
      }, { status: marketArchiveErrors.length ? 207 : 200 });
    }

    const { error: coreWriteError } = await supabase.from("daily_snapshots").upsert({
      trade_date: snap.tradeDate, payload: snap, overall: snap.overall,
      score: snap.score, fetched_at: snap.fetchedAt,
    }, { onConflict: "trade_date" });
    if (coreWriteError) {
      return NextResponse.json({
        ok: false, coreSaved: false, error: coreWriteError.message, code: coreWriteError.code,
        marketArchives, marketArchiveErrors, indexArchives,
      }, { status: 500 });
    }
    return NextResponse.json({
      ok: marketArchiveErrors.length === 0,
      partial: marketArchiveErrors.length > 0,
      coreSaved: true, tradeDate: snap.tradeDate, overall: snap.overall, score: snap.score,
      fetchedAt: snap.fetchedAt, marketArchives, marketArchiveErrors, indexArchives,
    }, { status: marketArchiveErrors.length ? 207 : 200 });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "排程執行失敗";
    console.error("[cron] Unexpected error.", { message, stack: e instanceof Error ? e.stack : undefined });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
