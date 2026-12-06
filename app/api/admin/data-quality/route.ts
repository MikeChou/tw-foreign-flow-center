import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getNextIssueStatus, getSafeFirstSeenAt, getStaleOpenIssueKeys, isCompleteDataQualityAudit, shouldReopenResolvedIssue } from "@/lib/data-quality-lifecycle";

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
          dates: missingDates,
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
          dates: unavailableDates,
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
        dates: indexOnlyDates,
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
        dates: coreWithoutIndexDates,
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
    const existingIssues = new Map<string, { status: string; first_seen_at: string; last_seen_at: string }>();
    // Read current identities before writing. This both makes counts auditable
    // and lets a genuinely recurring resolved issue be reopened without
    // overwriting acknowledged / investigating / wont_fix human decisions.
    for (let offset = 0; offset < rows.length; offset += 200) {
      const keys = rows.slice(offset, offset + 200).map((row) => row.issue_key);
      const { data, error } = await client.from("data_quality_issues")
        .select("issue_key,status,first_seen_at,last_seen_at").in("issue_key", keys);
      if (error) {
        console.error("[data-quality] Existing issue lookup failed.", { message: error.message });
        return NextResponse.json({
          error: "無法核對既有異常紀錄；本次未寫入，來源資料未被修改。",
          code: error.code ?? null,
        }, { status: 503 });
      }
      for (const item of data ?? []) existingIssues.set(item.issue_key, { status: item.status, first_seen_at: item.first_seen_at, last_seen_at: item.last_seen_at });
    }

    // Fetch every currently-open audit issue before any write. If this read is
    // incomplete, fail closed: absence from a partial list must never resolve it.
    const openIssues: Array<{ issue_key: string }> = [];
    for (let offset = 0; ; offset += 200) {
      const { data, error } = await client.from("data_quality_issues")
        .select("issue_key").eq("source", "data-quality-audit").eq("status", "open")
        .order("issue_key", { ascending: true }).range(offset, offset + 199);
      if (error) {
        console.error("[data-quality] Open issue lookup failed.", { message: error.message });
        return NextResponse.json({
          error: "無法完整讀取待追蹤異常；本次未寫入或結案。",
          code: error.code ?? null,
        }, { status: 503 });
      }
      openIssues.push(...(data ?? []));
      if ((data ?? []).length < 200) break;
    }

    const upsertRows = rows.map((row) => {
      const prior = existingIssues.get(row.issue_key);
      const firstSeenAt = getSafeFirstSeenAt(prior?.first_seen_at, prior?.last_seen_at, now);
      const nextStatus = getNextIssueStatus(prior?.status);
      if (!shouldReopenResolvedIssue(prior?.status)) {
        // Always include status explicitly: relying on an omitted column during
        // upsert can apply the database default ("open") to a human-managed row.
        // Preserve first_seen_at and any human-owned lifecycle state.
        return { ...row, first_seen_at: firstSeenAt, status: nextStatus };
      }
      // A previously resolved issue has genuinely reappeared: reopen it.
      return {
        ...row,
        first_seen_at: firstSeenAt,
        status: nextStatus,
        resolved_at: null,
        resolution_note: null,
        updated_at: now,
      };
    });
    if (upsertRows.length) {
      const { error } = await client.from("data_quality_issues")
        .upsert(upsertRows, { onConflict: "issue_key", ignoreDuplicates: false });
      if (error) {
        console.error("[data-quality] Issue persistence failed.", { message: error.message });
        return NextResponse.json({
          error: "異常追蹤資料表尚未就緒或寫入失敗；來源資料未被修改。",
          code: error.code ?? null,
        }, { status: 503 });
      }
    }

    const updated = rows.filter((row) => existingIssues.has(row.issue_key)).length;
    const created = rows.length - updated;
    const observedIssues = Number(audit.issueCount?.total ?? findings.length);
    const truncated = Boolean(audit.issueCount?.truncated);
    const completeAudit = isCompleteDataQualityAudit({
      truncated,
      observed: observedIssues,
      returned: Number(audit.issueCount?.returned ?? -1),
      persisted: rows.length,
    });

    let resolved = 0;
    let resolutionFailed = 0;
    if (completeAudit) {
      const currentKeys = new Set(rows.map((row) => row.issue_key));
      const staleOpenKeys = getStaleOpenIssueKeys(
        openIssues.map((row) => row.issue_key),
        currentKeys,
        completeAudit,
      );
      for (let offset = 0; offset < staleOpenKeys.length; offset += 200) {
        const batch = staleOpenKeys.slice(offset, offset + 200);
        const { data, error } = await client.from("data_quality_issues")
          .update({
            status: "resolved",
            resolved_at: now,
            resolution_note: "完整資料品質稽核未再觀察到此異常；系統自動結案。",
            updated_at: now,
          })
          .eq("source", "data-quality-audit").eq("status", "open")
          .in("issue_key", batch).select("issue_key");
        if (error) {
          resolutionFailed += batch.length;
          console.error("[data-quality] Automatic resolution failed.", { message: error.message, batchSize: batch.length });
        } else {
          resolved += (data ?? []).length;
        }
      }
    }
    const resolutionSkipped = !completeAudit;
    const failed = resolutionFailed;
    return NextResponse.json({
      status: failed ? "partially_persisted" : "persisted",
      auditStatus: audit.status,
      observedIssues,
      returnedFindings: findings.length,
      persistedIssues: rows.length,
      counts: { created, updated, resolved, failed },
      truncated,
      completeAudit,
      resolutionSkipped,
      resolutionSkippedReason: resolutionSkipped
        ? "稽核結果遭截斷或回傳筆數未與觀察總數完全相符；本次不執行自動結案。"
        : failed
          ? "完整稽核已完成，但部分結案更新失敗；請重試並檢查錯誤紀錄。"
          : null,
      generatedAt: now,
      note: "只有完整且未截斷的稽核才會將消失的 open 異常結案；acknowledged、investigating、wont_fix 等人工狀態不會被自動覆寫。已結案異常若再次出現會重新開啟。",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "異常追蹤寫入失敗";
    console.error("[data-quality] Issue persistence failed.", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
