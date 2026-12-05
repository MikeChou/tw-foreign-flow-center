import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { fetchTaiwanIndexMonth, fetchOtcIndexMonth } from "@/lib/market-index";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function nextMonth(year: number, month: number) {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}
function monthText(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}
function monthStart(year: number, month: number) {
  return `${monthText(year, month)}-01`;
}

/** Bounded, read-only monthly audit. Call repeatedly with nextCursor until complete. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const params = req.nextUrl.searchParams;
  let year = Number(params.get("year") ?? "2023");
  let month = Number(params.get("month") ?? "12");
  const endYear = Number(params.get("endYear") ?? new Date().getUTCFullYear());
  const endMonth = Number(params.get("endMonth") ?? new Date().getUTCMonth() + 1);
  const limit = Number(params.get("limit") ?? "3");
  if (![year, month, endYear, endMonth, limit].every(Number.isInteger) ||
      year < 2010 || endYear > 2100 || month < 1 || month > 12 ||
      endMonth < 1 || endMonth > 12 || limit < 1 || limit > 6 ||
      monthText(year, month) > monthText(endYear, endMonth)) {
    return NextResponse.json({ error: "Invalid range. limit must be 1..6 months." }, { status: 400 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return NextResponse.json({ error: "Supabase server configuration is missing." }, { status: 503 });

  const client = createClient(url, key, { auth: { persistSession: false } });
  const reports: Array<Record<string, unknown>> = [];
  try {
    for (let i = 0; i < limit && monthText(year, month) <= monthText(endYear, endMonth); i += 1) {
      const next = nextMonth(year, month);
      const from = monthStart(year, month);
      const to = monthStart(next.year, next.month);
      const [{ data, error }, taiwan, otc] = await Promise.all([
        client.from("market_index_history")
          .select("trade_date,taiex_close,otc_close,taiex_source_date,otc_source_date")
          .gte("trade_date", from).lt("trade_date", to).order("trade_date", { ascending: true }),
        fetchTaiwanIndexMonth(year, month),
        fetchOtcIndexMonth(year, month),
      ]);
      if (error) throw new Error(`${monthText(year, month)} database: ${error.message}`);
      const stored = new Map((data ?? []).map(row => [row.trade_date, row]));
      const compare = (market: "taiex" | "otc", points: Array<{date:string;close:number}>) => {
        const close = market === "taiex" ? "taiex_close" : "otc_close";
        const source = market === "taiex" ? "taiex_source_date" : "otc_source_date";
        const dates = new Set(points.map(p => p.date));
        const missing: string[] = [];
        const valueDifferences: Array<Record<string, unknown>> = [];
        const sourceDateMismatches: string[] = [];
        for (const p of points) {
          const row = stored.get(p.date);
          const actual = row?.[close];
          if (typeof actual !== "number") missing.push(p.date);
          else if (Math.abs(actual - p.close) > 0.005) valueDifferences.push({
            date: p.date, official: p.close, stored: actual,
            difference: Number((actual - p.close).toFixed(6)),
          });
          if (row?.[source] !== p.date) sourceDateMismatches.push(p.date);
        }
        const storedOnlyDates = [...stored.entries()]
          .filter(([date, row]) => !dates.has(date) && row?.[close] != null)
          .map(([date]) => date);
        return { officialCount: points.length, storedCount: points.length - missing.length,
          missingDates: missing, valueDifferences, sourceDateMismatches, storedOnlyDates };
      };
      const taiex = compare("taiex", taiwan);
      const otcResult = compare("otc", otc);
      const mismatch = [taiex, otcResult].some(x => x.missingDates.length ||
        x.valueDifferences.length || x.sourceDateMismatches.length || x.storedOnlyDates.length);
      reports.push({ period: monthText(year, month), status: mismatch ? "differences_found" : "matched",
        results: { taiex, otc: otcResult } });
      ({ year, month } = next);
    }
    const complete = monthText(year, month) > monthText(endYear, endMonth);
    return NextResponse.json({
      auditType: "official_monthly_range_read_only",
      status: reports.some(r => r.status === "differences_found") ? "differences_found" : "matched",
      range: { start: params.get("year") ? monthText(Number(params.get("year")), Number(params.get("month"))) : "2023-12",
        end: monthText(endYear, endMonth) },
      processedMonths: reports.length, complete,
      nextCursor: complete ? null : { year, month },
      reports,
      note: "唯讀核對，不會修復、覆寫或刪除歷史資料。每次最多核對六個月份，依 nextCursor 續跑。",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "歷史指數核對失敗";
    console.error("[index-audit-range] failed", { year, month, message });
    return NextResponse.json({ error: message, processedMonths: reports.length, reports }, { status: 502 });
  }
}
