import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { fetchTaiwanIndexMonth, fetchOtcIndexMonth } from "@/lib/market-index";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function monthBounds(year: number, month: number) {
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const next = new Date(Date.UTC(year, month, 1));
  const to = next.toISOString().slice(0, 10);
  return { from, to };
}

/** Official monthly comparison only. This endpoint never writes source data. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const year = Number(req.nextUrl.searchParams.get("year"));
  const month = Number(req.nextUrl.searchParams.get("month"));
  if (!Number.isInteger(year) || year < 2010 || year > 2100 ||
      !Number.isInteger(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: "請提供有效的 year 與 month。" }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Supabase server configuration is missing." }, { status: 503 });
  }

  try {
    const [{ data: stored, error }, officialTaiwan, officialOtc] = await Promise.all([
      createClient(url, key, { auth: { persistSession: false } })
        .from("market_index_history")
        .select("trade_date,taiex_close,otc_close,taiex_source_date,otc_source_date")
        .gte("trade_date", monthBounds(year, month).from)
        .lt("trade_date", monthBounds(year, month).to)
        .order("trade_date", { ascending: true }),
      fetchTaiwanIndexMonth(year, month),
      fetchOtcIndexMonth(year, month),
    ]);
    if (error) throw new Error(`market_index_history: ${error.message}`);

    const storedByDate = new Map((stored ?? []).map((row) => [row.trade_date, row]));
    const compare = (
      market: "taiex" | "otc",
      official: Array<{ date: string; close: number }>,
    ) => {
      const closeField = market === "taiex" ? "taiex_close" : "otc_close";
      const sourceDateField = market === "taiex" ? "taiex_source_date" : "otc_source_date";
      const officialDates = new Set(official.map((point) => point.date));
      const missing = official.filter((point) => !storedByDate.has(point.date) ||
        storedByDate.get(point.date)?.[closeField] == null);
      const differences = official.flatMap((point) => {
        const row = storedByDate.get(point.date);
        const actual = row?.[closeField];
        if (typeof actual !== "number" || Math.abs(actual - point.close) > 0.005) {
          return [{ date: point.date, official: point.close, stored: actual ?? null,
            difference: typeof actual === "number" ? Number((actual - point.close).toFixed(6)) : null }];
        }
        return [];
      });
      const sourceDateMismatches = official.filter((point) =>
        storedByDate.get(point.date)?.[sourceDateField] !== point.date);
      const extra = [...storedByDate.entries()]\n        .filter(([date, row]) => !officialDates.has(date) && row?.[closeField] != null)\n        .map(([date]) => date);
      return {
        officialCount: official.length,
        storedCount: official.filter((point) => storedByDate.get(point.date)?.[closeField] != null).length,
        missingDates: missing.map((point) => point.date),
        valueDifferences: differences,
        sourceDateMismatches: sourceDateMismatches.map((point) => point.date),
        storedOnlyDates: extra,
      };
    };

    const taiex = compare("taiex", officialTaiwan);
    const otc = compare("otc", officialOtc);
    const hasDifferences = [taiex, otc].some((result) =>
      result.missingDates.length || result.valueDifferences.length ||
      result.sourceDateMismatches.length || result.storedOnlyDates.length);
    return NextResponse.json({
      auditType: "official_monthly_read_only",
      status: hasDifferences ? "differences_found" : "matched",
      period: `${year}-${String(month).padStart(2, "0")}`,
      generatedAt: new Date().toISOString(),
      tolerance: 0.005,
      sources: { taiex: "TWSE MI_5MINS_HIST", otc: "TPEx indexInfo/inx" },
      results: { taiex, otc },
      note: "只讀官方資料比對；不會新增、修改或刪除正式歷史資料。",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "官方歷史比對失敗";
    console.error("[index-audit] Monthly official comparison failed.", { year, month, message });
    return NextResponse.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
