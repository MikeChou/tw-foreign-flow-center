"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";

function getBaseUrl() {
  const host = process.env.VERCEL_URL || process.env.NEXT_PUBLIC_APP_URL?.replace(/^https?:\/\//, "");
  if (!host) throw new Error("找不到目前部署網址。");
  return `https://${host}`;
}

async function requestHeaders() {
  const incoming = await headers();
  return { cookie: incoming.get("cookie") ?? "" };
}

function requireCronSecret() {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("伺服器排程授權尚未設定。");
  return secret;
}

/** Execute one bounded history-audit batch; the page offers the next cursor. */
export async function runHistoryAuditBatch(formData: FormData) {
  const year = Number(formData.get("year") ?? 2023);
  const month = Number(formData.get("month") ?? 12);
  const endYear = Number(formData.get("endYear") ?? new Date().getUTCFullYear());
  const endMonth = Number(formData.get("endMonth") ?? new Date().getUTCMonth() + 1);
  const url = new URL("/api/admin/index-audit-range", getBaseUrl());
  url.searchParams.set("year", String(year));
  url.searchParams.set("month", String(month));
  url.searchParams.set("endYear", String(endYear));
  url.searchParams.set("endMonth", String(endMonth));
  url.searchParams.set("limit", "6");
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${requireCronSecret()}`, ...(await requestHeaders()) },
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) {
    redirect(`/admin/data-quality?historyError=${encodeURIComponent(result.error ?? "歷史核對失敗")}`);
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
    ...(cursor ? { year: String(cursor.year), month: String(cursor.month), endYear: String(endYear), endMonth: String(endMonth) } : { complete: "1" }),
  });
  redirect(`/admin/data-quality?${query.toString()}`);
}

/** Run the read-only audit and persist its findings to the issue ledger. */
export async function persistCurrentAudit() {
  const response = await fetch(new URL("/api/admin/data-quality", getBaseUrl()), {
    method: "POST",
    headers: { authorization: `Bearer ${requireCronSecret()}`, ...(await requestHeaders()) },
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) {
    redirect(`/admin/data-quality?persistError=${encodeURIComponent(result.error ?? "異常寫入失敗")}`);
  }
  redirect(`/admin/data-quality?persisted=${encodeURIComponent(String(result.persistedIssues ?? 0))}`);
}
