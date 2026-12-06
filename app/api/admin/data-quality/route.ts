import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Row = Record<string, any>;

const INDICATORS = [
  ["listed_cash", "foreignCashNetShares"],
  ["otc_cash", "otcForeignCashNetShares"],
  ["combined_cash", "combinedForeignCashNetShares"],
  ["futures", "futuresNetOi"],
  ["securities_lending", "securitiesLendingSellBalance"],
  ["margin", "marginShortBalance"],
] as const;

async function readAll<T extends Row>(
  query: any,
  label: string,
): Promise<T[]> {
  const pageSize = 200;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw new Error(`${label}: ${error.message}`);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

/**
 * Read-only data quality audit. It never updates or repairs source records.
 * Access is restricted to the existing server-side CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Supabase server configuration is missing." }, { status: 503 });
  }

  try {
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    // Scan bounded pages sequentially: never run three full-history scans concurrently.
    // The audit does not use market payloads or source labels, so omit those large fields.
    const core = await readAll<Row>(
      supabase.from("daily_snapshots")
        .select("trade_date,payload")
        .order("trade_date", { ascending: true }),
      "daily_snapshots",
    );
    const markets = await readAll<Row>(
      supabase.from("market_daily_snapshots")
        .select("market,trade_date,flow_status,quote_status")
        .order("trade_date", { ascending: true }).order("market", { ascending: true }),
      "market_daily_snapshots",
    );
    const indices = await readAll<Row>(
      supabase.from("market_index_history")
        .select("trade_date,taiex_close,otc_close,taiex_source_date,otc_source_date")
        .order("trade_date", { ascending: true }),
      "market_index_history",
    );

    const issues: Array<Record<string, unknown>> = [];
    let totalErrors = 0;
    let totalWarnings = 0;
    let totalIssues = 0;
    const indicatorSummary = INDICATORS.map(([id, field]) => {
      let available = 0;
      let unavailable = 0;
      let invalid = 0;
      let dateMismatch = 0;
      for (const row of core) {
        const metric = row.payload?.[field];
        const value = metric?.value;
        const hasValue = typeof value === "number" && Number.isFinite(value);
        if (hasValue) available += 1;
        else {
          unavailable += 1;
          totalWarnings += 1;
          totalIssues += 1;
          if (value !== null && value !== undefined) invalid += 1;
          if (issues.length < 200) issues.push({
            code: "INDICATOR_UNAVAILABLE",
            severity: "warning",
            date: row.trade_date,
            indicator: id,
            detail: "指標值不可用；保留缺值，不以 0 代替。",
          });
        }
        if (metric?.asOf && metric.asOf !== row.trade_date) {
          dateMismatch += 1;
          totalErrors += 1;
          totalIssues += 1;
          if (issues.length < 200) issues.push({
            code: "INDICATOR_DATE_MISMATCH",
            severity: "error",
            date: row.trade_date,
            indicator: id,
            sourceDate: metric.asOf,
            detail: "指標來源日期與核心快照交易日不一致。",
          });
        }
        if (hasValue && !metric?.asOf) {
          dateMismatch += 1;
          totalErrors += 1;
          totalIssues += 1;
          if (issues.length < 200) issues.push({
            code: "INDICATOR_SOURCE_DATE_MISSING",
            severity: "error",
            date: row.trade_date,
            indicator: id,
            detail: "有數值但缺少來源日期。",
          });
        }
      }
      return { indicator: id, total: core.length, available, unavailable, invalid, dateMismatch };
    });

    const indexDateSet = new Set(indices.map((row) => row.trade_date));
    const coreDateSet = new Set(core.map((row) => row.trade_date));
    const indexOnlyDates = indices
      .filter((row) => !coreDateSet.has(row.trade_date) && (row.taiex_close !== null || row.otc_close !== null))
      .map((row) => row.trade_date);
    const coreWithoutIndexDates = core
      .filter((row) => !indexDateSet.has(row.trade_date))
      .map((row) => row.trade_date);

    let indexDateMismatch = 0;
    for (const row of indices) {
      for (const [field, sourceDateField] of [
        ["taiex_close", "taiex_source_date"],
        ["otc_close", "otc_source_date"],
      ] as const) {
        if (row[field] !== null && row[field] !== undefined && row[sourceDateField] !== row.trade_date) {
          indexDateMismatch += 1;
          totalErrors += 1;
          totalIssues += 1;
          if (issues.length < 200) issues.push({
            code: "INDEX_SOURCE_DATE_MISMATCH",
            severity: "error",
            date: row.trade_date,
            field,
            sourceDate: row[sourceDateField],
            detail: "指數來源日期與資料列交易日不一致。",
          });
        }
      }
    }

    const marketSummary = ["上市", "上櫃"].map((market) => {
      const rows = markets.filter((row) => row.market === market);
      const marketDateSet = new Set(rows.map((row) => row.trade_date));
      const missingDates = core
        .filter((row) => !marketDateSet.has(row.trade_date))
        .map((row) => row.trade_date);
      const unavailableDates = rows
        .filter((row) => row.flow_status !== "available")
        .map((row) => row.trade_date);
      const quoteUnavailable = rows.filter((row) => row.quote_status !== "available").length;

      if (missingDates.length) {
        totalWarnings += missingDates.length;
        totalIssues += missingDates.length;
        if (issues.length < 200) issues.push({
          code: "MARKET_SNAPSHOT_MISSING",
          severity: "warning",
          market,
          count: missingDates.length,
          dates: missingDates.slice(0, 50),
          detail: "核心交易日缺少對應的上市／上櫃籌碼快照。",
        });
      }
      if (unavailableDates.length) {
        totalWarnings += unavailableDates.length;
        totalIssues += unavailableDates.length;
        if (issues.length < 200) issues.push({
          code: "MARKET_FLOW_UNAVAILABLE",
          severity: "warning",
          market,
          count: unavailableDates.length,
          dates: unavailableDates.slice(0, 50),
          detail: "該市場當日籌碼流量不可用；報價完整度另行統計，不以報價缺失代替籌碼缺失。",
        });
      }

      return {
        market,
        total: rows.length,
        available: rows.length - unavailableDates.length,
        unavailable: unavailableDates.length,
        missingSnapshots: missingDates.length,
        quoteAvailable: rows.length - quoteUnavailable,
        quoteUnavailable,
      };
    });

    if (indexOnlyDates.length) {
      // Persist one dated lifecycle row per session, and count the same unit.
      totalIssues += indexOnlyDates.length;
      if (issues.length < 200) issues.push({
        code: "INDEX_ONLY_SESSIONS",
        severity: "info",
        count: indexOnlyDates.length,
        dates: indexOnlyDates.slice(0, 50),
        detail: "官方指數有資料但沒有核心籌碼快照；這是有效交易日錨點，不視為錯誤。",
      });
    }
    if (coreWithoutIndexDates.length) {
      totalWarnings += coreWithoutIndexDates.length;
      totalIssues += coreWithoutIndexDates.length;
      if (issues.length < 200) issues.push({
        code: "CORE_WITHOUT_INDEX",
        severity: "warning",
        count: coreWithoutIndexDates.length,
        dates: coreWithoutIndexDates.slice(0, 50),
        detail: "核心快照缺少同日官方指數資料。",
      });
    }

    // Count dated aggregate members, not merely the number of grouped display
    // objects. This keeps truncation honest when POST expands dates to rows.
    const returnedIssueRows = issues.reduce((count, issue) => {
      const dates = Array.isArray(issue.dates) ? issue.dates : [];
      return count + (issue.date ? 1 : dates.length || 1);
    }, 0);
    const status = totalErrors > 0 ? "failed" : totalWarnings > 0 ? "warning" : "passed";

    return NextResponse.json({
      auditType: "read_only",
      status,
      generatedAt: new Date().toISOString(),
      coverage: {
        coreSnapshots: { count: core.length, firstDate: core[0]?.trade_date ?? null, lastDate: core.at(-1)?.trade_date ?? null },
        marketSnapshots: marketSummary,
        indexHistory: { count: indices.length, firstDate: indices[0]?.trade_date ?? null, lastDate: indices.at(-1)?.trade_date ?? null },
      },
      indicators: indicatorSummary,
      indexChecks: { sourceDateMismatch: indexDateMismatch, indexOnlySessions: indexOnlyDates, coreWithoutIndexDates },
      issueCount: { errors: totalErrors, warnings: totalWarnings, total: totalIssues, returned: returnedIssueRows, truncated: totalIssues > returnedIssueRows },
      issues,
      note: "唯讀稽核；本 API 不會修復、覆寫或刪除任何歷史資料。",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "資料品質稽核失敗";
    console.error("[data-quality] Read-only audit failed.", { message });
    return NextResponse.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}


/** Persist the current read-only audit findings into the issue lifecycle ledger. */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return NextResponse.json({ error: "Supabase server configuration is missing." }, { status: 503 });

  try {
    const auditResponse = await GET(req);
    if (!auditResponse.ok) {
      const body = await auditResponse.json();
      return NextResponse.json({ error: "Audit failed; no issues were persisted.", audit: body },
        { status: auditResponse.status });
    }
    const audit = await auditResponse.json();
    const findings = Array.isArray(audit.issues) ? audit.issues as Array<Record<string, unknown>> : [];
    const { createHash } = await import("node:crypto");
    const now = new Date().toISOString();

    // Expand aggregate findings into one lifecycle row per trading date.
    // Without this, every date in an aggregate (e.g. MARKET_FLOW_UNAVAILABLE)
    // shared an empty-date issue_key and later findings overwrote earlier dates.
    const datedFindings = findings.flatMap((issue) => {
      const dates = Array.isArray(issue.dates)
        ? [...new Set(issue.dates.filter((date): date is string => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)))]
        : [];
      if (issue.date || dates.length === 0) return [issue];
      return dates.map((date) => ({ ...issue, date, aggregateDates: dates }));
    });

    const rows = datedFindings.map((issue) => {
      const identity = [
        issue.code ?? "UNKNOWN",
        issue.date ?? "",
        issue.indicator ?? "",
        issue.market ?? "",
        issue.field ?? "",
        issue.sourceDate ?? "",
      ].join("|");
      const issueKey = createHash("sha256").update(identity).digest("hex");
      return {
        issue_key: issueKey,
        code: String(issue.code ?? "UNKNOWN"),
        severity: ["info", "warning", "error", "critical"].includes(String(issue.severity))
          ? issue.severity : "warning",
        source: "data-quality-audit",
        market: issue.market ?? null,
        indicator: issue.indicator ?? null,
        trade_date: issue.date ?? null,
        original_value: issue.value === undefined ? null : issue.value,
        evidence: issue,
        detail: typeof issue.detail === "string" ? issue.detail : null,
        last_seen_at: now,
      };
    });
    const client = createClient(url, key, { auth: { persistSession: false } });
    const existingKeys = new Set<string>();
    // Read existing identities before the upsert so the result can distinguish
    // newly-created rows from refreshed rows. Fail closed if this read fails:
    // reporting guessed counts would make the audit trail misleading.
    for (let offset = 0; offset < rows.length; offset += 200) {
      const keys = rows.slice(offset, offset + 200).map((row) => row.issue_key);
      const { data, error } = await client.from("data_quality_issues")
        .select("issue_key").in("issue_key", keys);
      if (error) {
        console.error("[data-quality] Existing issue lookup failed.", { message: error.message });
        return NextResponse.json({
          error: "無法核對既有異常紀錄；本次未寫入，來源資料未被修改。",
          code: error.code ?? null,
        }, { status: 503 });
      }
      for (const item of data ?? []) existingKeys.add(item.issue_key);
    }

    if (rows.length) {
      const { error } = await client.from("data_quality_issues")
        .upsert(rows, { onConflict: "issue_key", ignoreDuplicates: false });
      if (error) {
        console.error("[data-quality] Issue persistence failed.", { message: error.message });
        return NextResponse.json({
          error: "異常追蹤資料表尚未就緒或寫入失敗；來源資料未被修改。",
          code: error.code ?? null,
        }, { status: 503 });
      }
    }
    const updated = rows.filter((row) => existingKeys.has(row.issue_key)).length;
    const created = rows.length - updated;
    const truncated = Boolean(audit.issueCount?.truncated);
    return NextResponse.json({
      status: "persisted",
      auditStatus: audit.status,
      observedIssues: audit.issueCount?.total ?? findings.length,
      returnedFindings: findings.length,
      persistedIssues: rows.length,
      counts: { created, updated, resolved: 0, failed: 0 },
      truncated,
      resolutionSkipped: true,
      resolutionSkippedReason: truncated
        ? "稽核結果遭截斷；不能以未出現在部分結果中的異常推定已解決。"
        : "目前尚未啟用經完整稽核確認的自動結案程序；保留人工處理狀態。",
      generatedAt: now,
      note: "只新增／更新異常追蹤紀錄，不修改任何來源快照；既有處理狀態不由此流程覆寫。",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "異常追蹤寫入失敗";
    console.error("[data-quality] Issue persistence failed.", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
