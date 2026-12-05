import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

function compactMarketSnapshot(market: any, includeRankings: boolean) {
  return {
    market: market.market,
    asOf: market.asOf,
    topBuys: includeRankings ? (market.topBuys ?? []).map((stock: any) => ({
      market: stock.market, code: stock.code, name: stock.name, industry: stock.industry, netShares: stock.netShares,
    })) : [],
    topSells: includeRankings ? (market.topSells ?? []).map((stock: any) => ({
      market: stock.market, code: stock.code, name: stock.name, industry: stock.industry, netShares: stock.netShares,
    })) : [],
    sectors: (market.sectors ?? []).map((sector: any) => ({
      market: sector.market, industry: sector.industry, stockCount: sector.stockCount,
      netBuyCount: sector.netBuyCount, netSellCount: sector.netSellCount, netFlatCount: sector.netFlatCount,
      netBuyRatio: sector.netBuyRatio, netShares: sector.netShares,
      estimatedNetAmount: sector.estimatedNetAmount, pricedStockCount: sector.pricedStockCount,
    })),
    unmatchedStocks: includeRankings ? (market.unmatchedStocks ?? []).map((issue: any) => ({
      market: issue.market, code: issue.code, name: issue.name, industry: issue.industry,
      netShares: issue.netShares, reasonCode: issue.reasonCode, reason: issue.reason,
    })) : [],
    pricedStockCodes: includeRankings ? (market.pricedStockCodes ?? []) : [],
  };
}


function compactCoreSnapshot(row: any, includeRankings: boolean) {
  const payload = row.payload ?? {};
  return {
    trade_date: row.trade_date,
    overall: row.overall,
    score: row.score,
    payload: {
      score: payload.score,
      scoreModelVersion: payload.scoreModelVersion,
      overall: payload.overall,
      foreignCashNetShares: payload.foreignCashNetShares,
      otcForeignCashNetShares: payload.otcForeignCashNetShares,
      combinedForeignCashNetShares: payload.combinedForeignCashNetShares,
      futuresNetOi: payload.futuresNetOi,
      securitiesLendingSellBalance: payload.securitiesLendingSellBalance,
      marginShortBalance: payload.marginShortBalance,
      marketIndex: payload.marketIndex,
      foreignFlowBreadth: payload.foreignFlowBreadth ? { asOf: payload.foreignFlowBreadth.asOf } : undefined,
      foreignSectorFlows: (payload.foreignSectorFlows ?? []).map((sector: any) => ({
        market: sector.market, industry: sector.industry, stockCount: sector.stockCount,
        netBuyCount: sector.netBuyCount, netSellCount: sector.netSellCount, netFlatCount: sector.netFlatCount,
        netBuyRatio: sector.netBuyRatio, netShares: sector.netShares,
        estimatedNetAmount: sector.estimatedNetAmount, pricedStockCount: sector.pricedStockCount,
      })),
      foreignMarketFlows: (payload.foreignMarketFlows ?? []).map((market: any) => compactMarketSnapshot(market, includeRankings)),
    },
  };
}

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    return NextResponse.json(
      { configured: false, count: 0, rows: [], error: "Supabase server configuration is missing." },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const supabaseProjectRef = (() => {
    try { return new URL(url).hostname.split(".")[0]; }
    catch { return "invalid-url"; }
  })();

  // Read a database-side compact projection instead of transferring full raw
  // stock-ranking JSON for every historical trading day.
  const { data: coreRows, error } = await supabase
    .from("history_snapshots_compact")
    .select("trade_date, overall, score, payload")
    .order("trade_date", { ascending: false })
    .limit(800);

  if (error) {
    console.error("[history] Compact history query failed.", {
      supabaseProjectRef,
      message: error.message,
      code: error.code,
    });
    return NextResponse.json(
      { configured: true, count: 0, rows: [], error: error.message, code: error.code },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  const ascendingRows = [...(coreRows ?? [])].reverse();
  const firstDate = ascendingRows[0]?.trade_date ?? "2023-12-01";
  const { data: indexRows, error: indexError } = await supabase
    .from("market_index_history")
    .select("trade_date, taiex_close, otc_close, taiex_source_date, otc_source_date, taiex_source, otc_source")
    .order("trade_date", { ascending: true })
    .limit(900);

  if (indexError) {
    console.error("[history] Official dual-market index history query failed.", {
      message: indexError.message,
      code: indexError.code,
    });
  }

  const { data: indexAnchorRow, error: indexAnchorError } = await supabase
    .from("market_index_history")
    .select("trade_date, taiex_close, otc_close, taiex_source_date, otc_source_date, taiex_source, otc_source")
    .lt("trade_date", firstDate)
    .order("trade_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (indexAnchorError) {
    console.error("[history] Previous official index anchor query failed.", {
      message: indexAnchorError.message,
      code: indexAnchorError.code,
    });
  }

  const indexByDate = new Map<string, any>(
    (indexRows ?? []).map((row: any) => [row.trade_date, row]),
  );
  const rows = ascendingRows.map((row: any, index: number) => {
    const includeRankings = index >= Math.max(0, ascendingRows.length - 20);
    const compact = compactCoreSnapshot(row, includeRankings);
    const officialIndex = indexByDate.get(row.trade_date);
    return {
      ...compact,
      payload: {
        ...compact.payload,
        // Never fall back to the legacy index field: it was populated from
        // the first row of the monthly response and can be a false close.
        marketIndex: {
          value: officialIndex?.taiex_close === null || officialIndex?.taiex_close === undefined
            ? null : Number(officialIndex.taiex_close),
          asOf: officialIndex?.taiex_source_date ?? null,
          unit: "點",
          source: officialIndex?.taiex_source ?? "TWSE official daily index archive",
          note: officialIndex?.taiex_source_date
            ? "由獨立官方指數歷史表提供，依交易日精確配對。"
            : "加權指數歷史資料尚未補齊；不沿用舊快照中未可靠配對的指數欄位。",
          signal: "neutral",
        },
        otcMarketIndex: {
          value: officialIndex?.otc_close === null || officialIndex?.otc_close === undefined
            ? null : Number(officialIndex.otc_close),
          asOf: officialIndex?.otc_source_date ?? null,
          unit: "點",
          source: officialIndex?.otc_source ?? "TPEx official OTC index archive",
          note: officialIndex?.otc_source_date
            ? "由獨立官方指數歷史表提供，依交易日精確配對。"
            : "櫃買指數歷史資料尚未補齊；不以其他日期的指數值代替。",
          signal: "neutral",
        },
      },
    };
  });

  // Keep official index sessions even when an entire core snapshot is absent.
  // These rows carry no fabricated investor-flow values; they only preserve
  // the true trading-session sequence for next-session and five-session returns.
  const coreDateSet = new Set(ascendingRows.map((row: any) => String(row.trade_date)));
  const indexOnlyRows = (indexRows ?? [])
    .filter((row: any) => String(row.trade_date) >= firstDate && !coreDateSet.has(String(row.trade_date)))
    .filter((row: any) => row.taiex_close !== null || row.otc_close !== null)
    .map((row: any) => ({
      trade_date: String(row.trade_date),
      overall: "unavailable",
      score: null,
      indexAnchorOnly: true,
      payload: {
        score: null,
        overall: "unavailable",
        indexAnchorOnly: true,
        marketIndex: {
          value: row.taiex_close === null || row.taiex_close === undefined ? null : Number(row.taiex_close),
          asOf: row.taiex_source_date ?? null,
          unit: "點",
          source: row.taiex_source ?? "TWSE official daily index archive",
          note: "當日缺少核心籌碼快照；僅保留官方指數，供交易日報酬期間計算。",
          signal: "neutral",
        },
        otcMarketIndex: {
          value: row.otc_close === null || row.otc_close === undefined ? null : Number(row.otc_close),
          asOf: row.otc_source_date ?? null,
          unit: "點",
          source: row.otc_source ?? "TPEx official OTC index archive",
          note: "當日缺少核心籌碼快照；僅保留官方指數，供交易日報酬期間計算。",
          signal: "neutral",
        },
      },
    }));

  console.info("[history] Compact history query completed.", {
    supabaseProjectRef,
    rowCount: rows.length,
    indexOnlyCount: indexOnlyRows.length,
    indexOnlyDates: indexOnlyRows.map((row: any) => row.trade_date),
    firstDate: rows[0]?.trade_date ?? null,
    lastDate: rows[rows.length - 1]?.trade_date ?? null,
  });

  const anchor = indexAnchorRow ? {
    trade_date: indexAnchorRow.trade_date,
    overall: "unavailable",
    score: null,
    indexAnchorOnly: true,
    payload: {
      score: null,
      overall: "unavailable",
      indexAnchorOnly: true,
      marketIndex: {
        value: indexAnchorRow.taiex_close === null ? null : Number(indexAnchorRow.taiex_close),
        asOf: indexAnchorRow.taiex_source_date,
        unit: "點",
        source: indexAnchorRow.taiex_source ?? "TWSE official daily index archive",
        note: "僅作為第一個研究交易日前一交易日的指數報酬計算錨點，不計入外資快照。",
        signal: "neutral",
      },
      otcMarketIndex: {
        value: indexAnchorRow.otc_close === null ? null : Number(indexAnchorRow.otc_close),
        asOf: indexAnchorRow.otc_source_date,
        unit: "點",
        source: indexAnchorRow.otc_source ?? "TPEx official OTC index archive",
        note: "僅作為第一個研究交易日前一交易日的指數報酬計算錨點，不計入外資快照。",
        signal: "neutral",
      },
    },
  } : null;
  const outputRows = [
    ...(anchor ? [anchor] : []),
    ...rows,
    ...indexOnlyRows,
  ].sort((a: any, b: any) => String(a.trade_date).localeCompare(String(b.trade_date)));

  return NextResponse.json({
    configured: true,
    count: rows.length,
    rows: outputRows,
    independentMarketHistory: true,
    marketHistoryWarning: null,
  }, { headers: { "Cache-Control": "no-store" } });
}
