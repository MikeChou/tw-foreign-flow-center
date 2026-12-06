import { createClient } from "@supabase/supabase-js";
import Link from "next/link";
import { runHistoryAuditBatch, persistCurrentAudit } from "./actions";
import AuditSubmitButton from "./AuditSubmitButton";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Metric = { value?: number | null; asOf?: string | null };
type Snapshot = { trade_date: string; payload: Record<string, Metric> | null };
type MarketRow = { market: string; trade_date: string; flow_status: string | null; quote_status: string | null };
type IndexRow = { trade_date: string; taiex_close: number | null; otc_close: number | null; taiex_source_date: string | null; otc_source_date: string | null };
type IssueRow = { id: string; code: string; severity: string; status: string; market: string | null; indicator: string | null; trade_date: string | null; detail: string | null; first_seen_at: string; last_seen_at: string };

const indicators = [
  ["foreignCashNetShares", "外資現貨買賣超（上市）"],
  ["otcForeignCashNetShares", "外資現貨買賣超（上櫃）"],
  ["combinedForeignCashNetShares", "外資現貨買賣超（上市＋上櫃）"],
  ["futuresNetOi", "外資臺指期淨未平倉"],
  ["securitiesLendingSellBalance", "借券賣出餘額"],
  ["marginShortBalance", "融券餘額"],
] as const;

const PAGE_SIZE = 100;

/** Read bounded pages so a growing history table cannot time out one unbounded SELECT. */
async function readInBatches<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await read(offset, offset + PAGE_SIZE - 1);
    if (error) return { rows: [], error: error.message };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return { rows, error: null };
  }
}

export default async function DataQualityPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    return <main style={{ padding: 32 }}><h1>資料品質監控中心</h1><p>伺服器資料庫設定尚未完成。</p></main>;
  }

  const db = createClient(url, key, { auth: { persistSession: false } });
  // Run each table scan sequentially to avoid multiplying database load.
  // Each query returns at most 100 rows; market rows omit the unused JSON payload.
  const coreResult = await readInBatches<Snapshot>((from, to) => db.from("daily_snapshots")
    .select("trade_date,payload").order("trade_date", { ascending: true }).range(from, to));
  const marketResult = coreResult.error ? { rows: [] as MarketRow[], error: null as string | null } :
    await readInBatches<MarketRow>((from, to) => db.from("market_daily_snapshots")
      .select("market,trade_date,flow_status,quote_status")
      .order("trade_date", { ascending: true }).order("market", { ascending: true }).range(from, to));
  const indexResult = coreResult.error || marketResult.error
    ? { rows: [] as IndexRow[], error: null as string | null }
    : await readInBatches<IndexRow>((from, to) => db.from("market_index_history")
      .select("trade_date,taiex_close,otc_close,taiex_source_date,otc_source_date")
      .order("trade_date", { ascending: true }).range(from, to));
  const failed = [coreResult, marketResult, indexResult].find(result => result.error);
  if (failed?.error) {
    return <main style={{ padding: 32 }}><h1>資料品質監控中心</h1><p role="alert">讀取失敗：{failed.error}</p><p>系統已採分批讀取；請稍後重試，若持續發生將進一步檢查資料庫負載。</p></main>;
  }

  const snapshots = coreResult.rows;
  const rows = marketResult.rows;
  const indexRows = indexResult.rows;
  const { data: issueRowsData, error: issueReadError } = await db.from("data_quality_issues")
    .select("id,code,severity,status,market,indicator,trade_date,detail,first_seen_at,last_seen_at")
    .order("last_seen_at", { ascending: false }).limit(100);
  const issueRows = (issueRowsData ?? []) as IssueRow[];
  const metricRows = indicators.map(([key, label]) => {
    const available = snapshots.filter(row => {
      const value = row.payload?.[key]?.value;
      return typeof value === "number" && Number.isFinite(value) &&
        row.payload?.[key]?.asOf === row.trade_date;
    }).length;
    return { key, label, available, unavailable: snapshots.length - available };
  });
  const marketRows = ["上市", "上櫃"].map(market => {
    const subset = rows.filter(row => row.market === market);
    return {
      market, total: subset.length,
      flowUnavailable: subset.filter(row => row.flow_status !== "available").length,
      quoteUnavailable: subset.filter(row => row.quote_status !== "available").length,
    };
  });
  const indexDateMismatch = indexRows.filter(row =>
    (row.taiex_close != null && row.taiex_source_date !== row.trade_date) ||
    (row.otc_close != null && row.otc_source_date !== row.trade_date)).length;
  const fmt = (value: number) => value.toLocaleString("zh-TW");

  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: "32px 20px", fontFamily: "system-ui,sans-serif", color: "#172033" }}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
        <div><p style={{ color: "#64748b", marginBottom: 4 }}>台股外資籌碼監測中心</p><h1 style={{ margin: 0 }}>資料品質與可信度監控中心</h1></div>
        <Link href="/" style={{ color: "#2563eb" }}>返回監測中心</Link>
      </header>
      <p style={{ color: "#64748b" }}>資料即時讀取；缺值不視為 0。頁面唯讀，不會修復或覆寫來源資料。</p>
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12, margin: "24px 0" }}>
        <article style={{ border: "1px solid #e2e8f0", borderRadius: 12, padding: 16 }}><small>核心快照</small><h2>{fmt(snapshots.length)}</h2><p>{snapshots[0]?.trade_date ?? "—"} 至 {snapshots.at(-1)?.trade_date ?? "—"}</p></article>
        <article style={{ border: "1px solid #e2e8f0", borderRadius: 12, padding: 16 }}><small>指數歷史</small><h2>{fmt(indexRows.length)}</h2><p>來源日期錯配：{fmt(indexDateMismatch)}</p></article>
        {marketRows.map(row => <article key={row.market} style={{ border: "1px solid #e2e8f0", borderRadius: 12, padding: 16 }}><small>{row.market}快照</small><h2>{fmt(row.total)}</h2><p>籌碼不可用：{fmt(row.flowUnavailable)}</p><p>報價不可用：{fmt(row.quoteUnavailable)}</p></article>)}
      </section>

      <section style={{ border: "1px solid #cbd5e1", borderRadius: 12, padding: 16, margin: "24px 0" }}>
        <h2 style={{ marginTop: 0 }}>歷史官方指數核對</h2>
        <p>從 2023 年 12 月開始，每次最多執行六個月份；系統會保留續跑月份，不會修改歷史資料。</p>
        {searchParams?.historyError && <p role="alert">核對失敗：{String(searchParams.historyError)}</p>}
        {searchParams?.history && <p>最近一批：{String(searchParams.history)}，已處理 {String(searchParams.processed ?? "0")} 個月份。</p>}
        {searchParams?.report && <p style={{ color: "#475569", fontSize: 13 }}>月份差異摘要（月份：結果：差異筆數）：{String(searchParams.report)}</p>}
        {searchParams?.complete === "1" && <p>指定期間已全部核對完成。</p>}
        <form action={runHistoryAuditBatch} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end" }}>
          <label>起始年<input name="year" type="number" min="2010" max="2100" defaultValue={String(searchParams?.year ?? "2023")} style={{ display: "block", padding: 8, width: 100 }} /></label>
          <label>起始月<input name="month" type="number" min="1" max="12" defaultValue={String(searchParams?.month ?? "12")} style={{ display: "block", padding: 8, width: 80 }} /></label>
          <label>結束年<input name="endYear" type="number" min="2010" max="2100" defaultValue={String(searchParams?.endYear ?? new Date().getUTCFullYear())} style={{ display: "block", padding: 8, width: 100 }} /></label>
          <label>結束月<input name="endMonth" type="number" min="1" max="12" defaultValue={String(searchParams?.endMonth ?? new Date().getUTCMonth() + 1)} style={{ display: "block", padding: 8, width: 80 }} /></label>
          <button type="submit" style={{ padding: "10px 16px", borderRadius: 8, border: 0, background: "#1d4ed8", color: "white" }}>執行下一批（最多六個月）</button>
        </form>
      </section>
      <section style={{ border: "1px solid #cbd5e1", borderRadius: 12, padding: 16, margin: "24px 0" }}>
        <h2 style={{ marginTop: 0 }}>異常追蹤</h2>
        <p>執行唯讀稽核，並將目前發現的異常寫入追蹤表；不會修改任何來源快照。</p>
        {searchParams?.persistError && <p role="alert">寫入失敗：{String(searchParams.persistError)}</p>}
        {searchParams?.persisted !== undefined && <div aria-live="polite">
          <p>本次異常稽核結果：共寫入／更新 {String(searchParams.persisted)} 筆。</p>
          <ul>
            <li>新增：{String(searchParams.created ?? "—")} 筆</li>
            <li>更新：{String(searchParams.updated ?? "—")} 筆</li>
            <li>結案：{String(searchParams.resolved ?? "0")} 筆（僅完整稽核才會自動結案）</li>
            <li>失敗：{String(searchParams.failed ?? "0")} 筆</li>
          </ul>
          {searchParams?.truncated === "1" && <p role="status">注意：本次稽核結果有截斷，系統不會依此結果自動結案。</p>}
        </div>}
        <form action={persistCurrentAudit}>
          <AuditSubmitButton />
        </form>
      </section>
      <section style={{ border: "1px solid #cbd5e1", borderRadius: 12, padding: 16, margin: "24px 0" }}>
        <h2 style={{ marginTop: 0 }}>異常追蹤紀錄（最近 100 筆）</h2>
        {issueReadError ? <p role="alert">異常紀錄讀取失敗：{issueReadError.message}</p> :
          issueRows.length === 0 ? <p>目前追蹤表沒有紀錄；可先執行上方品質稽核。</p> :
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["交易日","異常代碼","嚴重度","市場","指標","處理狀態","最近發現","說明"].map(x =>
              <th key={x} style={{ textAlign: "left", padding: 10, borderBottom: "2px solid #cbd5e1", whiteSpace: "nowrap" }}>{x}</th>)}</tr></thead>
            <tbody>{issueRows.map(issue => <tr key={issue.id}>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0", whiteSpace: "nowrap" }}>{issue.trade_date ?? "—"}</td>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0" }}>{issue.code}</td>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0" }}>{issue.severity}</td>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0" }}>{issue.market ?? "—"}</td>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0" }}>{issue.indicator ?? "—"}</td>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0" }}>{issue.status}</td>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0", whiteSpace: "nowrap" }}>{new Date(issue.last_seen_at).toLocaleString("zh-TW")}</td>
              <td style={{ padding: 10, borderBottom: "1px solid #e2e8f0", minWidth: 220 }}>{issue.detail ?? "—"}</td>
            </tr>)}</tbody>
          </table></div>}
      </section>
      <h2>六項核心指標完整度</h2>
      <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{["指標","可用","不可用","覆蓋率"].map(x => <th key={x} style={{ textAlign: "left", padding: 12, borderBottom: "2px solid #cbd5e1" }}>{x}</th>)}</tr></thead>
        <tbody>{metricRows.map(row => <tr key={row.key}>
          <td style={{ padding: 12, borderBottom: "1px solid #e2e8f0" }}>{row.label}</td>
          <td style={{ padding: 12, borderBottom: "1px solid #e2e8f0" }}>{fmt(row.available)}</td>
          <td style={{ padding: 12, borderBottom: "1px solid #e2e8f0" }}>{fmt(row.unavailable)}</td>
          <td style={{ padding: 12, borderBottom: "1px solid #e2e8f0" }}>{snapshots.length ? (row.available / snapshots.length * 100).toFixed(2) + "%" : "—"}</td>
        </tr>)}</tbody>
      </table></div>
      <footer style={{ marginTop: 28, color: "#64748b", fontSize: 13 }}>管理頁面依 Vercel SSO 保護（all_except_custom_domains）；請使用受保護的 Vercel deployment 網址。此頁不輸出任何伺服器密鑰。</footer>
    </main>
  );
}
