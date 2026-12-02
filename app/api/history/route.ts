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

  const ascendingRows = (data ?? []).reverse();
  const rows = ascendingRows.map((row, index) => {
    const payload = row.payload ?? {};
    const includeStockRankings = index >= Math.max(0, ascendingRows.length - 20);

    const foreignMarketFlows = includeStockRankings
      ? (payload.foreignMarketFlows ?? []).map((market: any) => ({
          market: market.market,
          asOf: market.asOf,
          topBuys: (market.topBuys ?? []).map((stock: any) => ({
            market: stock.market,
            code: stock.code,
            name: stock.name,
            industry: stock.industry,
            netShares: stock.netShares,
          })),
          topSells: (market.topSells ?? []).map((stock: any) => ({
            market: stock.market,
            code: stock.code,
            name: stock.name,
            industry: stock.industry,
            netShares: stock.netShares,
          })),
          unmatchedStocks: (market.unmatchedStocks ?? []).map((issue: any) => ({
            market: issue.market,
            code: issue.code,
            name: issue.name,
            industry: issue.industry,
            netShares: issue.netShares,
            reasonCode: issue.reasonCode,
            reason: issue.reason,
          })),
          pricedStockCodes: market.pricedStockCodes ?? [],
        }))
      : undefined;

    const foreignSectorFlows = (payload.foreignSectorFlows ?? []).map((sector: any) => ({
      market: sector.market,
      industry: sector.industry,
      stockCount: sector.stockCount,
      netBuyCount: sector.netBuyCount,
      netSellCount: sector.netSellCount,
      netFlatCount: sector.netFlatCount,
      netBuyRatio: sector.netBuyRatio,
      netShares: sector.netShares,
      estimatedNetAmount: sector.estimatedNetAmount,
      pricedStockCount: sector.pricedStockCount,
    }));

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
        foreignFlowBreadth: payload.foreignFlowBreadth
          ? { asOf: payload.foreignFlowBreadth.asOf }
          : undefined,
        foreignSectorFlows,
        ...(foreignMarketFlows ? { foreignMarketFlows } : {}),
      },
    };
  });

  return NextResponse.json(
    { configured: true, count: count ?? 0, rows },
    { headers: { "Cache-Control": "no-store" } }
  );
}
