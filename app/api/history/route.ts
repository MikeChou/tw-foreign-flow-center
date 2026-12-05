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
    return NextResponse.json({ configured: false, count: 0, rows: [], error: "Supabase server configuration is missing." },
      { headers: { "Cache-Control": "no-store" } });
  }
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const supabaseProjectRef = (() => {
    try { return new URL(url).hostname.split(".")[0]; }
    catch { return "invalid-url"; }
  })();
  const { data: coreRows, error: coreError } = await supabase
    .from("daily_snapshots").select("trade_date, overall, score, payload")
    .order("trade_date", { ascending: false }).limit(800);
  if (coreError) {
    return NextResponse.json({ configured: true, count: 0, rows: [], error: coreError.message, code: coreError.code },
      { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  const { data: marketRows, error: marketError } = await supabase
    .from("market_daily_snapshots").select("market, trade_date, payload")
    .order("trade_date", { ascending: false }).limit(1600);
  if (marketError) {
    console.warn("[history] Independent market history unavailable; apply the updated Supabase schema.", {
      message: marketError.message, code: marketError.code,
    });
  }

  const rowsByDate = new Map<string, any>();
  const ascendingCore = [...(coreRows ?? [])].reverse();
  for (let i = 0; i < ascendingCore.length; i++) {
    const row = ascendingCore[i];
    const includeRankings = i >= Math.max(0, ascendingCore.length - 20);
    rowsByDate.set(row.trade_date, compactCoreSnapshot(row, includeRankings));
  }
  const { count: exactCoreCount, error: exactCountError } = await supabase
    .from("daily_snapshots").select("trade_date", { count: "exact", head: true });
  console.info("[history] Core snapshot query completed.", {
    supabaseProjectRef,
    exactCoreCount,
    exactCountError: exactCountError?.message ?? null,
    rowCount: coreRows?.length ?? 0,
    dates: (coreRows ?? []).map((row: any) => row.trade_date),
  });

  const independent = marketRows ?? [];

  // Reconcile dates from independent market history against the core history
  // table. This targeted fallback prevents a transient/inconsistent broad
  // history read from downgrading a real core record to "unavailable".
  const missingCoreDates = [...new Set(independent.map((row: any) => String(row.trade_date)))]
    .filter((date) => !rowsByDate.has(date));
  if (missingCoreDates.length > 0) {
    const { data: recoveredCoreRows, error: recoveryError } = await supabase
      .from("daily_snapshots")
      .select("trade_date, overall, score, payload")
      .in("trade_date", missingCoreDates);

    console.info("[history] Targeted core snapshot reconciliation.", {
      requestedDates: missingCoreDates,
      recoveredDates: (recoveredCoreRows ?? []).map((row: any) => row.trade_date),
      error: recoveryError?.message ?? null,
    });

    for (const row of recoveredCoreRows ?? []) {
      rowsByDate.set(row.trade_date, compactCoreSnapshot(row, false));
    }
  }
  const rankedMarketDates = new Set<string>();
  const rankedCounts: Record<string, number> = { "上市": 0, "上櫃": 0 };
  for (const row of independent) {
    const name = String(row.market), count = rankedCounts[name];
    if (count === undefined) continue;
    if (count < 20) rankedMarketDates.add(`${name}:${row.trade_date}`);
    rankedCounts[name] = count + 1;
  }
  for (const row of [...independent].reverse()) {
    const date = String(row.trade_date), name = String(row.market);
    const snapshot = compactMarketSnapshot(row.payload ?? {}, rankedMarketDates.has(`${name}:${date}`));
    const existing = rowsByDate.get(date) ?? { trade_date: date, overall: "unavailable", score: null, payload: {} };
    const oldMarkets = Array.isArray(existing.payload.foreignMarketFlows) ? existing.payload.foreignMarketFlows : [];
    rowsByDate.set(date, {
      ...existing,
      payload: {
        ...existing.payload,
        foreignMarketFlows: [
          ...oldMarkets.filter((market: any) => market.market !== name),
          snapshot,
        ].sort((a: any, b: any) => a.market.localeCompare(b.market)),
      },
    });
  }
  const rows = [...rowsByDate.values()].sort((a, b) => a.trade_date.localeCompare(b.trade_date));
  return NextResponse.json({
    configured: true, count: rows.length, rows,
    independentMarketHistory: !marketError,
    marketHistoryWarning: marketError?.message ?? null,
  }, { headers: { "Cache-Control": "no-store" } });
}
