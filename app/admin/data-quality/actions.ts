"use server";

import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { GET as runIndexAudit } from "@/app/api/admin/index-audit-range/route";
import { POST as persistDataQualityAudit } from "@/app/api/admin/data-quality/route";

function requireCronSecret() {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("伺服器排程授權尚未設定。");
  return secret;
}

function internalRequest(path: string, method: "GET" | "POST" = "GET") {
  // Invoke the route handler in-process. This avoids an HTTP round-trip
  // through the Vercel SSO-protected deployment URL from a Server Action.
  return new NextRequest(new URL(path, "http://internal.local"), {
    method,
    headers: { authorization: `Bearer ${requireCronSecret()}` },
  });
}

async function readJson(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new Error(`伺服器回應格式異常（HTTP ${response.status}），請稍後重試。`);
  }
  return response.json();
}

function isRedirectError(error: unknown) {
  return !!error && typeof error === "object" && "digest" in error &&
    String((error as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT");
}

/** Execute one bounded history-audit batch; the page offers the next cursor. */
export async function runHistoryAuditBatch(formData: FormData) {
  let result: any;
  try {
    const year = Number(formData.get("year") ?? 2023);
    const month = Number(formData.get("month") ?? 12);
    const endYear = Number(formData.get("endYear") ?? new Date().getUTCFullYear());
    const endMonth = Number(formData.get("endMonth") ?? new Date().getUTCMonth() + 1);
    const params = new URLSearchParams({
      year: String(year), month: String(month),
      endYear: String(endYear), endMonth: String(endMonth), limit: "6",
    });
    const response = await runIndexAudit(internalRequest(`/api/admin/index-audit-range?${params}`));
    result = await readJson(response);
    if (!response.ok) {
      redirect(`/admin/data-quality?historyError=${encodeURIComponent(result.error ?? "歷史核對失敗")}`);
    }
  } catch (error) {
    if (isRedirectError(error)) throw error;
    const message = error instanceof Error ? error.message : "歷史核對失敗";
    redirect(`/admin/data-quality?historyError=${encodeURIComponent(message)}`);
  }

  const cursor = result.nextCursor;
  const report = (result.reports ?? []).map((item: any) => {
    const markets = [item.results?.taiex, item.results?.otc].filter(Boolean);
    const counts = markets.reduce((sum: number, market: any) => sum +
      (market.missingDates?.length ?? 0) + (market.valueDifferences?.length ?? 0) +
      (market.sourceDateMismatches?.length ?? 0) + (market.storedOnlyDates?.length ?? 0), 0);
    return `${item.period}:${item.status}:${counts}`;
  }).join(";");
  const query = new URLSearchParams({
    history: result.status,
    processed: String(result.processedMonths),
    report,
    ...(cursor ? { year: String(cursor.year), month: String(cursor.month),
      endYear: String(Number(formData.get("endYear") ?? new Date().getUTCFullYear())),
      endMonth: String(Number(formData.get("endMonth") ?? new Date().getUTCMonth() + 1)) } : { complete: "1" }),
  });
  redirect(`/admin/data-quality?${query.toString()}`);
}

/** Run the read-only audit and persist its findings to the issue lifecycle ledger. */
export async function persistCurrentAudit() {
  let result: any;
  try {
    const response = await persistDataQualityAudit(internalRequest("/api/admin/data-quality", "POST"));
    result = await readJson(response);
    if (!response.ok) {
      redirect(`/admin/data-quality?persistError=${encodeURIComponent(result.error ?? "異常寫入失敗")}`);
    }
  } catch (error) {
    if (isRedirectError(error)) throw error;
    const message = error instanceof Error ? error.message : "異常追蹤寫入失敗";
    redirect(`/admin/data-quality?persistError=${encodeURIComponent(message)}`);
  }
  const counts = result.counts ?? {};
  const query = new URLSearchParams({
    persisted: String(result.persistedIssues ?? 0),
    created: String(counts.created ?? 0),
    updated: String(counts.updated ?? 0),
    resolved: String(counts.resolved ?? 0),
    failed: String(counts.failed ?? 0),
    ...(result.truncated ? { truncated: "1" } : {}),
  });
  redirect(`/admin/data-quality?${query.toString()}`);
}
