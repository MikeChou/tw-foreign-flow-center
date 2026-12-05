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
  const rows = ascendingRows.map((row: any, index: number) => {
    const includeRankings = index >= Math.max(0, ascendingRows.length - 20);
    return compactCoreSnapshot(row, includeRankings);
  });

  console.info("[history] Compact history query completed.", {
    supabaseProjectRef,
    rowCount: rows.length,
    firstDate: rows[0]?.trade_date ?? null,
    lastDate: rows[rows.length - 1]?.trade_date ?? null,
  });

  return NextResponse.json({
    configured: true,
    count: rows.length,
    rows,
    independentMarketHistory: true,
    marketHistoryWarning: null,
  }, { headers: { "Cache-Control": "no-store" } });
}
