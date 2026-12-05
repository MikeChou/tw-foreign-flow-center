import { createClient } from "@supabase/supabase-js";
import Link from "next/link";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Metric = { value?: number | null; asOf?: string | null };
type Snapshot = { trade_date: string; payload: Record<string, Metric> | null };

const indicators = [
  ["foreignCashNetShares", "外資現貨買賣超（上市）"],
  ["otcForeignCashNetShares", "外資現貨買賣超（上櫃）"],
  ["combinedForeignCashNetShares", "外資現貨買賣超（上市＋上櫃）"],
  ["futuresNetOi", "外資臺指期淨未平倉"],
  ["securitiesLendingSellBalance", "借券賣出餘額"],
  ["marginShortBalance", "融券餘額"],
] as const;

export default async function DataQualityPage() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    return <main style={{ padding: 32 }}><h1>資料品質監控中心</h1><p>伺服器資料庫設定尚未完成。</p></main>;
  }

  const db = createClient(url, key, { auth: { persistSession: false } });
  const [{ data: core, error: coreError }, { data: markets, error: marketError },
    { data: indices, error: indexError }] = await Promise.all([
    db.from("daily_snapshots").select("trade_date,payload").order("trade_date", { ascending: true }),
    db.from("market_daily_snapshots").select("market,trade_date,flow_status,quote_status"),
    db.from("market_index_history").select("trade_date,taiex_close,otc_close,taiex_source_date,otc_source_date")
      .order("trade_date", { ascending: true }),
  ]);
  const error = coreError || marketError || indexError;
  if (error) {
    return <main style={{ padding: 32 }}><h1>資料品質監控中心</h1><p role="alert">讀取失敗：{error.message}</p></main>;
  }

  const snapshots = (core ?? []) as Snapshot[];
  const rows = markets ?? [];
  const indexRows = indices ?? [];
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
