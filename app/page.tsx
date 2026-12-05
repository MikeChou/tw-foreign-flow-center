"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ExternalLink, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import type { ForeignFlowBreadth, ForeignMarketFlowSnapshot, ForeignSectorFlow, ForeignStockFlow, UnmatchedQuoteStock } from "@/lib/market";
import { buildStrategyBrief } from "@/lib/strategy";
import {
  analyzeCashFuturesAlignment,
  analyzeSixIndicatorIndexRelationships,
  backtestAlignedCashFuturesSignals,
  countRecentDirections,
  hasRepeatedIndexCloseValues,
  summarizeMetricTrend,
} from "@/lib/analysis";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type Metric = {
  value: number | null;
  unit: string;
  asOf: string | null;
  source: string;
  note: string;
  signal: string;
};

type HistoryMetric = {
  value?: number | null;
  asOf?: string | null;
  unit?: string;
  signal?: string;
  note?: string;
};

type HistoryRankedStock = Pick<ForeignStockFlow,"market"|"code"|"name"|"industry"|"netShares">;
type HistoryMarketFlow = {
  market:"上市"|"上櫃";
  asOf:string|null;
  topBuys:HistoryRankedStock[];
  topSells:HistoryRankedStock[];
  sectors?:ForeignSectorFlow[];
  unmatchedStocks?:UnmatchedQuoteStock[];
  pricedStockCodes?:string[];
};

type HistoryPayload = {
  score?: number | null;
  scoreModelVersion?: string;
  overall?: string;
  foreignCashNetShares?: HistoryMetric;
  otcForeignCashNetShares?: HistoryMetric;
  combinedForeignCashNetShares?: HistoryMetric;
  futuresNetOi?: HistoryMetric;
  securitiesLendingSellBalance?: HistoryMetric;
  marginShortBalance?: HistoryMetric;
  marketIndex?: HistoryMetric;
  otcMarketIndex?: HistoryMetric;
  foreignFlowBreadth?: { asOf?: string | null };
  foreignMarketFlows?: HistoryMarketFlow[];
  foreignSectorFlows?: ForeignSectorFlow[];
};

type HistoryRow = {
  trade_date: string;
  indexAnchorOnly?: boolean;
  overall: string;
  score: number | null;
  payload?: HistoryPayload;
};

type DashboardData = {
  dataOrigin?: string;
  tradeDate: string | null;
  fetchedAt: string;
  foreignCashNetShares: Metric;
  otcForeignCashNetShares: Metric;
  combinedForeignCashNetShares: Metric;
  futuresNetOi: Metric;
  securitiesLendingSellBalance: Metric;
  marginShortBalance: Metric;
  marketIndex: Metric;
  otcMarketIndex: Metric;
  foreignFlowBreadth?: ForeignFlowBreadth;
  foreignMarketFlows?: ForeignMarketFlowSnapshot[];
  topForeignBuys?: ForeignStockFlow[];
  topForeignSells?: ForeignStockFlow[];
  foreignSectorFlows?: ForeignSectorFlow[];
  overall: string;
  score: number | null;
  scoreModelVersion: string;
  reasons: string[];
  cautions: string[];
  sources: { label: string; url: string }[];
};

type TrendKey =
  | "score"
  | "foreignCashNetShares"
  | "otcForeignCashNetShares"
  | "combinedForeignCashNetShares"
  | "futuresNetOi"
  | "securitiesLendingSellBalance"
  | "marginShortBalance"
  | "marketIndex"
  | "otcMarketIndex";

type TrendOption = {
  key: TrendKey;
  label: string;
  unit: string;
  divisor: number;
  digits: number;
  description: string;
  color: string;
};

const TREND_OPTIONS: TrendOption[] = [
  {
    key: "score",
    label: "方向分數",
    unit: "分",
    divisor: 1,
    digits: 0,
    description: "新版三市場等權方向分數；上市現貨、上櫃現貨與台指期各占 1/3，舊版歷史分數不混合比較。",
    color: "#72aaff",
  },
  {
    key: "foreignCashNetShares",
    label: "外資現貨",
    unit: "億股",
    divisor: 100000000,
    digits: 2,
    description: "上市外陸資買賣超股數；正值為淨買超，負值為淨賣超。",
    color: "#35c98b",
  },
  {
    key: "otcForeignCashNetShares",
    label: "上櫃外資現貨",
    unit: "億股",
    divisor: 100000000,
    digits: 2,
    description: "上櫃外陸資買賣超股數；正值為淨買超，負值為淨賣超。",
    color: "#9edb75",
  },
  {
    key: "combinedForeignCashNetShares",
    label: "上市＋上櫃外資現貨",
    unit: "億股",
    divisor: 100000000,
    digits: 2,
    description: "僅在上市與上櫃資料日期一致時合併；日期不同則不產生合計值。",
    color: "#40c5b8",
  },
  {
    key: "futuresNetOi",
    label: "台指期淨額",
    unit: "口",
    divisor: 1,
    digits: 0,
    description: "外資及陸資台股期貨未平倉淨額；正值為淨多，負值為淨空。",
    color: "#f3bd58",
  },
  {
    key: "securitiesLendingSellBalance",
    label: "借券賣出",
    unit: "億股",
    divisor: 100000000,
    digits: 2,
    description: "全市場借券賣出餘額；不是外資專屬部位，增加也不能單獨證明看空。",
    color: "#c39aff",
  },
  {
    key: "marginShortBalance",
    label: "融券餘額",
    unit: "萬張",
    divisor: 10000,
    digits: 2,
    description: "上市市場融券餘額總量；不能辨認外資融券部位。",
    color: "#ff8f9b",
  },
  {
    key: "marketIndex",
    label: "加權指數",
    unit: "點",
    divisor: 1,
    digits: 2,
    description: "證交所集中市場加權指數收盤值；依官方歷史資料的實際交易日期呈現。",
    color: "#65d4dc",
  },
  {
    key: "otcMarketIndex",
    label: "櫃買指數",
    unit: "點",
    divisor: 1,
    digits: 2,
    description: "櫃買中心櫃買指數收盤值；依官方歷史資料的實際交易日期呈現。",
    color: "#b28bff",
  },
];

const LABELS: Record<string, string> = {
  bullish: "偏多",
  neutral: "中性",
  bearish: "偏空",
  unavailable: "資料不足",
};

const RANGES = [7, 30, 60, 90, 180, 365, 730];

function fmt(value: number | null | undefined) {
  return value === null || value === undefined ? "資料尚未取得" : value.toLocaleString("zh-TW");
}

function formatDate(value: string | null | undefined) {
  if (!value) return "日期未提供";
  return value;
}

function rawTrendValue(row: HistoryRow, key: TrendKey): number | null {
  if (key === "score") {
    return row.payload?.scoreModelVersion === "three-market-equal-v1"
      ? row.score ?? row.payload.score ?? null
      : null;
  }
  const metric = row.payload?.[key];
  return metric?.value ?? null;
}

function trendDate(row: HistoryRow, key: TrendKey) {
  if (key === "score") return row.trade_date;
  return row.payload?.[key]?.asOf || row.trade_date;
}

function scaledValue(value: number | null, option: TrendOption): number | null {
  return value === null ? null : value / option.divisor;
}

function formatTrendValue(value: number | null, option: TrendOption) {
  if (value === null) return "—";
  return `${value.toLocaleString("zh-TW", {
    minimumFractionDigits: option.digits,
    maximumFractionDigits: option.digits,
  })} ${option.unit}`;
}

function signedValue(value: number | null, divisor: number, digits: number, unit: string) {
  if (value === null) return "尚待更多資料";
  const scaled = value / divisor;
  const sign = scaled > 0 ? "+" : "";
  return `${sign}${scaled.toLocaleString("zh-TW", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} ${unit}`;
}

function sampleRangeText(summary: { count: number; required: number; fromDate: string | null; toDate: string | null }) {
  if (summary.count === 0) return "目前沒有有效資料";
  const dates = summary.fromDate === summary.toDate
    ? summary.toDate
    : `${summary.fromDate} 至 ${summary.toDate}`;
  return `${summary.count}/${summary.required} 筆有效資料｜${dates}`;
}

function formatEstimatedFlow(value: number | null) {
  if (value === null) return "未估算";
  const abs = Math.abs(value);
  const scaled = abs >= 100000000 ? `${(abs / 100000000).toFixed(2)} 億元`
    : abs >= 10000 ? `${(abs / 10000).toFixed(0)} 萬元`
    : `${Math.round(abs).toLocaleString("zh-TW")} 元`;
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${scaled}`;
}

function formatDailyChange(value: number | null) {
  if (value === null) return "股價日變動未配對";
  return `股價 ${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function confidenceLabel(value: string) {
  if (value === "high") return "較高";
  if (value === "medium") return "中等";
  if (value === "low") return "低／待累積";
  return "資料不足";
}

function correlationText(summary: { count: number; minimumSamples: number; coefficient: number | null }) {
  if (summary.count < summary.minimumSamples) {
    return `尚需 ${summary.minimumSamples - summary.count} 組有效配對，達到門檻後才顯示相關係數。`;
  }
  if (summary.coefficient === null) {
    return "樣本數已達門檻，但資料沒有足夠變異，無法計算相關係數。";
  }
  if (summary.coefficient > 0) return "正相關：兩項數值在樣本中傾向同方向變動；不代表因果關係。";
  if (summary.coefficient < 0) return "負相關：兩項數值在樣本中傾向反方向變動；不代表因果關係。";
  return "線性相關接近零；仍可能存在非線性或其他時間關係。";
}

function DirectionArrow({ value }: { value: number | null }) {
  if (value === null || value === 0) return null;
  const isPositive = value > 0;
  return (
    <span
      className={`direction-arrow ${isPositive ? "direction-up" : "direction-down"}`}
      aria-hidden="true"
    >
      {isPositive ? "▲" : "▼"}
    </span>
  );
}

function MetricCard({ title, m, desc }: { title: string; m: Metric; desc: string }) {
  return (
    <div className="metric">
      <div className="label">{title}</div>
      <div className="value">{fmt(m.value)}</div>
      <div className="unit">{m.unit}　{m.asOf ? `｜${m.asOf}` : ""}</div>
      <div className="muted" style={{ marginTop: 9 }}>{desc}</div>
      <div className="muted" style={{ marginTop: 6, opacity: 0.78 }}>{m.note}</div>
    </div>
  );
}

export default function Home() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyCount, setHistoryCount] = useState(0);
  const [historyConfigured, setHistoryConfigured] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [range, setRange] = useState(30);
  const [trendKey, setTrendKey] = useState<TrendKey>("score");

  const loadDashboard = useCallback(async () => {
    setErr("");
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      if (!response.ok) throw new Error("官方資料暫時無法取得，請稍後重試。");
      setData(await response.json());
    } catch (error: unknown) {
      setErr(error instanceof Error ? error.message : "資料讀取失敗。");
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryError("");
    try {
      const response = await fetch("/api/history", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "歷史資料暫時無法讀取。");
      setHistory(result.rows ?? []);
      setHistoryCount(result.count ?? result.rows?.length ?? 0);
      setHistoryConfigured(Boolean(result.configured));
    } catch (error: unknown) {
      setHistoryError(error instanceof Error ? error.message : "歷史資料讀取失敗。");
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([loadDashboard(), loadHistory()]);
    setLoading(false);
  }, [loadDashboard, loadHistory]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const selectedOption = TREND_OPTIONS.find((option) => option.key === trendKey) ?? TREND_OPTIONS[0];
  const visibleRows = useMemo(
    () => history.filter((row) => !row.indexAnchorOnly).slice(-range),
    [history, range],
  );

  const series = useMemo(
    () =>
      visibleRows.map((row) => {
        const raw = rawTrendValue(row, trendKey);
        return {
          date: trendDate(row, trendKey),
          value: scaledValue(raw, selectedOption),
          raw,
          tradeDate: row.trade_date,
          overall: row.overall,
          score: row.score,
        };
      }),
    [visibleRows, trendKey, selectedOption],
  );

  const validPoints = series.filter((point) => point.value !== null);
  const latestPoint = validPoints[validPoints.length - 1];
  const previousPoint = validPoints.length > 1 ? validPoints[validPoints.length - 2] : undefined;
  const delta =
    latestPoint && previousPoint && latestPoint.value !== null && previousPoint.value !== null
      ? latestPoint.value - previousPoint.value
      : null;

  const recentRows = [...visibleRows].reverse().slice(0, 10);
  const directionCounts = countRecentDirections(
    history.filter((row) => row.payload?.scoreModelVersion === "three-market-equal-v1"),
    7,
  );
  const cashFuturesAlignment = analyzeCashFuturesAlignment(
    data?.foreignCashNetShares.value ?? null,
    data?.futuresNetOi.value ?? null,
  );
  const cashMomentum = summarizeMetricTrend(history, "foreignCashNetShares", 5);
  const futuresMomentum = summarizeMetricTrend(history, "futuresNetOi", 5);
  const lendingMomentum = summarizeMetricTrend(history, "securitiesLendingSellBalance", 5);
  const marginMomentum = summarizeMetricTrend(history, "marginShortBalance", 5);
  const indexMomentum = summarizeMetricTrend(history, "marketIndex", 5);
  const otcIndexMomentum = summarizeMetricTrend(history, "otcMarketIndex", 5);
  const taiexHistorySuspect = useMemo(
    () => hasRepeatedIndexCloseValues(history, 4, "marketIndex"),
    [history],
  );
  const otcHistorySuspect = useMemo(
    () => hasRepeatedIndexCloseValues(history, 4, "otcMarketIndex"),
    [history],
  );
  const indexHistorySuspect = trendKey === "marketIndex"
    ? taiexHistorySuspect
    : trendKey === "otcMarketIndex" ? otcHistorySuspect : false;
  const taiexHistoryCount = history.filter((row) => typeof row.payload?.marketIndex?.value === "number").length;
  const otcHistoryCount = history.filter((row) => typeof row.payload?.otcMarketIndex?.value === "number").length;
  const sixIndicatorRelationships = useMemo(
    () => analyzeSixIndicatorIndexRelationships(history, 20),
    [history],
  );
  const strategyBrief = useMemo(
    () => data ? buildStrategyBrief({
      cash: data.combinedForeignCashNetShares,
      futures: data.futuresNetOi,
      breadth: data.foreignFlowBreadth,
      sectors: data.foreignSectorFlows,
      marketFlows: data.foreignMarketFlows,
      topBuys: data.topForeignBuys,
      topSells: data.topForeignSells,
      history,
    }) : null,
    [data, history],
  );
  const currentQuoteIssues = useMemo(
    () => (data?.foreignMarketFlows ?? [])
      .flatMap((market) => market.unmatchedStocks ?? [])
      .filter((issue) => issue.reasonCode !== "date-mismatch" && issue.reasonCode !== "source-unavailable")
      .sort((a, b) =>
        Math.abs(b.netShares) - Math.abs(a.netShares)
        || a.market.localeCompare(b.market)
        || a.code.localeCompare(b.code)
      ),
    [data],
  );
  const visibleCurrentQuoteIssues = currentQuoteIssues.slice(0, 10);
  const overflowCurrentQuoteIssues = currentQuoteIssues.slice(10);
  const historicalQuoteIssues = strategyBrief?.persistence.quoteIssues ?? [];
  const visibleHistoricalQuoteIssues = historicalQuoteIssues.slice(0, 10);
  const overflowHistoricalQuoteIssues = historicalQuoteIssues.slice(10);
  const listedMarket = data?.foreignMarketFlows?.find((market) => market.market === "上市");
  const otcMarket = data?.foreignMarketFlows?.find((market) => market.market === "上櫃");
  const coreDatesAligned = Boolean(
    data?.foreignCashNetShares.asOf && data?.futuresNetOi.asOf &&
    data.foreignCashNetShares.asOf === data.futuresNetOi.asOf
  );
  const scoreDatesAligned = Boolean(
    data?.foreignCashNetShares.asOf && data?.otcForeignCashNetShares.asOf && data?.futuresNetOi.asOf &&
    data.foreignCashNetShares.asOf === data.otcForeignCashNetShares.asOf &&
    data.foreignCashNetShares.asOf === data.futuresNetOi.asOf
  );
  const scoreStatusLabel = !scoreDatesAligned
    ? "資料日期未對齊"
    : data?.score === null ? "資料不足" : LABELS[data?.overall ?? "unavailable"] ?? "資料不足";
  const crossMarketDatesAligned = Boolean(
    listedMarket?.asOf && otcMarket?.asOf && listedMarket.asOf === otcMarket.asOf
  );
  const rollingResearch = useMemo(
    () => [20, 60].map((days) => ({
      days,
      cash: summarizeMetricTrend(history, "foreignCashNetShares", days),
      futures: summarizeMetricTrend(history, "futuresNetOi", days),
      lending: summarizeMetricTrend(history, "securitiesLendingSellBalance", days),
      margin: summarizeMetricTrend(history, "marginShortBalance", days),
      index: summarizeMetricTrend(history, "marketIndex", days),
      otcIndex: summarizeMetricTrend(history, "otcMarketIndex", days),
    })),
    [history],
  );
  const signalBacktest = useMemo(
    () => backtestAlignedCashFuturesSignals(history, 20),
    [history],
  );

  return (
    <main className="wrap">
      <header className="top">
        <div className="brand">
          <div className="logo">籌</div>
          <div>
            <div className="eyebrow">TAIWAN MARKET INTELLIGENCE</div>
            <h1 className="title">台股外資籌碼監測中心</h1>
            <div className="sub">用公開資料拆解外資現貨、期貨與借券動向</div>
          </div>
        </div>
        <button className="refresh" onClick={refreshAll} disabled={loading}>
          <RefreshCw size={14} style={{ verticalAlign: "middle", marginRight: 7 }} />
          {loading ? "更新中…" : "重新整理畫面"}
        </button>
      </header>

      {loading && !data ? (
        <div className="panel loading"><Activity size={24} /><p>正在讀取證交所與期交所最新資料…</p></div>
      ) : null}
      {err && !data ? <div className="panel error">{err}</div> : null}

      {data ? (
        <>
          <section className="daily-brief panel">
            <div className="daily-brief-heading">
              <div>
                <div className="eyebrow">DAILY MARKET BRIEF</div>
                <h2>今日市場快報</h2>
                <p>三項籌碼等權評分｜上市現貨、上櫃現貨、台指期各占 1/3｜{scoreDatesAligned ? `共同資料日：${data.foreignCashNetShares.asOf}` : `日期待對齊：上市 ${data.foreignCashNetShares.asOf ?? "未取得"}／上櫃 ${data.otcForeignCashNetShares.asOf ?? "未取得"}／期貨 ${data.futuresNetOi.asOf ?? "未取得"}`}</p>
              </div>
              <div className="daily-brief-score">
                <span className="score-model-title">三項籌碼綜合評分</span>
                <span className={`status ${data.overall}`}>{scoreStatusLabel}</span>
                <strong>{data.score === null ? "—" : data.score}<small>{data.score === null ? "" : " / 100"}</small></strong>
                <small className="score-model-note">三項各占 1/3；日期不一致或資料缺漏時不計分</small>
              </div>
            </div>
            <div className="daily-brief-metrics">
              <article><span>上市外資現貨</span><strong><DirectionArrow value={data.foreignCashNetShares.value} />{data.foreignCashNetShares.value === null ? "資料不足" : `${data.foreignCashNetShares.value > 0 ? "+" : ""}${(data.foreignCashNetShares.value / 100000000).toFixed(2)} 億股`}</strong><small>{data.foreignCashNetShares.asOf ?? "日期未取得"}</small></article>
              <article><span>台指期外資淨未平倉</span><strong><DirectionArrow value={data.futuresNetOi.value} />{data.futuresNetOi.value === null ? "資料不足" : `${data.futuresNetOi.value > 0 ? "+" : ""}${data.futuresNetOi.value.toLocaleString("zh-TW")} 口`}</strong><small>{data.futuresNetOi.asOf ?? "日期未取得"}</small></article>
              <article><span>上櫃外資現貨</span><strong><DirectionArrow value={data.otcForeignCashNetShares.value} />{data.otcForeignCashNetShares.value === null ? "資料暫缺" : `${data.otcForeignCashNetShares.value > 0 ? "+" : ""}${(data.otcForeignCashNetShares.value / 100000000).toFixed(2)} 億股`}</strong><small>{data.otcForeignCashNetShares.asOf ?? "獨立來源日期未取得"}</small></article>
              <article><span>加權股價指數</span><strong>{data.marketIndex.value === null ? "資料不足" : data.marketIndex.value.toLocaleString("zh-TW", { maximumFractionDigits: 2 })}</strong><small>{data.marketIndex.asOf ?? "日期未取得"}</small></article>
              <article><span>櫃買指數</span><strong>{data.otcMarketIndex.value === null ? "資料不足" : data.otcMarketIndex.value.toLocaleString("zh-TW", { maximumFractionDigits: 2 })}</strong><small>{data.otcMarketIndex.asOf ?? "日期未取得"}</small></article>
            </div>
            <div className={`brief-alignment ${coreDatesAligned ? cashFuturesAlignment.tone : "unavailable"}`}>
              <div><span>核心方向｜上市現貨 × 台指期</span><strong>{coreDatesAligned ? cashFuturesAlignment.title : "現貨與期貨日期未對齊，暫不判讀"}</strong><p>{coreDatesAligned ? cashFuturesAlignment.detail : `上市現貨：${data.foreignCashNetShares.asOf ?? "未取得"}；台指期：${data.futuresNetOi.asOf ?? "未取得"}。日期一致後再比較。`}</p></div>
              <div className="brief-alignment-tag">{coreDatesAligned ? "核心日期一致" : "資料待對齊"}</div>
            </div>
            <div className="brief-market-grid">
              <article className="brief-market-card">
                <div className="brief-market-title"><h3>上市｜主要觀察市場</h3><span>{listedMarket?.asOf ?? "日期未取得"}</span></div>
                <p>{listedMarket?.flowStatus === "available" ? `${listedMarket.stockCount.toLocaleString("zh-TW")} 檔｜淨買 ${listedMarket.netBuyStocks}／淨賣 ${listedMarket.netSellStocks}｜價量配對 ${listedMarket.pricedStockCount}/${listedMarket.stockCount}` : "上市個股資料暫不可用，請先確認官方來源。"}</p>
                <div className="brief-focus"><span>外資買超焦點</span><strong>{listedMarket?.topBuys?.[0] ? `${listedMarket.topBuys[0].code} ${listedMarket.topBuys[0].name}` : "暫無可用排行"}</strong><small>{listedMarket?.topBuys?.[0] ? `淨買超 ${listedMarket.topBuys[0].netShares.toLocaleString("zh-TW")} 股` : ""}</small></div>
                <div className="brief-sector-line"><span>較強產業</span><strong>{listedMarket?.sectors?.find((sector) => sector.netBuyCount > sector.netSellCount)?.industry ?? "尚無明確優勢產業"}</strong></div>
              </article>
              <article className="brief-market-card">
                <div className="brief-market-title"><h3>上櫃｜獨立第二觀察層</h3><span>{otcMarket?.asOf ?? "日期未取得"}</span></div>
                <p>{otcMarket?.flowStatus === "available" ? `${otcMarket.stockCount.toLocaleString("zh-TW")} 檔｜淨買 ${otcMarket.netBuyStocks}／淨賣 ${otcMarket.netSellStocks}｜價量配對 ${otcMarket.pricedStockCount}/${otcMarket.stockCount}` : otcMarket?.flowStatus === "empty" ? "官方來源有回應，但當日沒有有效普通股資料。" : "上櫃官方來源暫不可用；不影響上市核心方向與存檔。"}</p>
                <div className="brief-focus"><span>外資買超焦點</span><strong>{otcMarket?.topBuys?.[0] ? `${otcMarket.topBuys[0].code} ${otcMarket.topBuys[0].name}` : "暫無可用排行"}</strong><small>{otcMarket?.topBuys?.[0] ? `淨買超 ${otcMarket.topBuys[0].netShares.toLocaleString("zh-TW")} 股` : ""}</small></div>
                <div className="brief-sector-line"><span>較強產業</span><strong>{otcMarket?.sectors?.find((sector) => sector.netBuyCount > sector.netSellCount)?.industry ?? "尚無明確優勢產業"}</strong></div>
              </article>
            </div>
            <div className="brief-bottom-line"><strong>跨市場整合</strong><span>{crossMarketDatesAligned ? `上市與上櫃資料均為 ${listedMarket?.asOf}，可進行合併分析。` : `上市／上櫃資料日期未對齊，分開觀察（上市：${listedMarket?.asOf ?? "未取得"}；上櫃：${otcMarket?.asOf ?? "未取得"}），不硬做合計。`}</span></div>
            <div className={`brief-bottom-line brief-risk-line ${data.cautions.some((item) => item.includes("三項訊號均偏空")) ? "critical-risk" : ""}`}><strong>今日提醒</strong><span>{data.cautions[0] ?? "目前沒有額外資料警示；單日方向仍需累積多日確認。"}</span></div>
          </section>
          <details className="advanced-report">
            <summary><span>完整研究資料與歷史分析</span><small>借券／融券、個股排行、歷史趨勢、20／60 日、相關性與回測</small></summary>
            <div className="advanced-report-content">
          <section className="hero">
            <div className="panel">
              <h2>上市現貨 × 台指期基礎判讀</h2>
              <span className={`status ${data.overall}`}><i className="dot" />{LABELS[data.overall] ?? "資料不足"}</span>
              <div className="score">{data.score === null ? "—" : data.score}<small>{data.score === null ? " 尚未評分" : " / 100"}</small></div>
              <div className="muted">此分數依上市外資現貨、上櫃外資現貨及台指期淨未平倉三項同日方向等權計算，各占 1/3。缺值或日期未對齊時不計分；不是漲跌機率。</div>
            </div>
            <div className="panel">
              <h2>資料狀態</h2>
              <div className="reason">最新交易日：{data.tradeDate ?? "尚未確認"}</div>
              <div className="reason">資料擷取時間：{new Date(data.fetchedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}（台北時間）</div>
              <div className="reason">資料來源：{data.dataOrigin ?? "官方資料查詢"}；{data.dataOrigin === "歷史資料庫快照" ? "目前顯示最近一次成功存檔的市場資料。" : "目前使用交易所公開來源即時查詢；歷史存檔將持續累積。"}</div>
            </div>
          </section>

          <section className="metrics">
            <MetricCard title="外資現貨買賣超（上市）" m={data.foreignCashNetShares} desc="T86 上市普通股外陸資買賣超股數加總；不含外資自營商與 ETF／權證。" />
            <MetricCard title="外資現貨買賣超（上櫃）" m={data.otcForeignCashNetShares} desc="TPEx 上櫃普通股外陸資買賣超股數加總；依官方來源資料日期呈現。" />
            <MetricCard title="外資現貨買賣超（上市＋上櫃）" m={data.combinedForeignCashNetShares} desc="只有兩市場來源資料日期一致才合併；日期未對齊時不顯示合計。" />
            <MetricCard title="外資臺股期貨淨未平倉" m={data.futuresNetOi} desc="大台臺股期貨淨口數；負數代表淨空單。" />
            <MetricCard title="全市場借券賣出餘額" m={data.securitiesLendingSellBalance} desc="借券後實際賣出、尚未回補的市場餘額；不是外資專屬。" />
            <MetricCard title="上市市場融券餘額" m={data.marginShortBalance} desc="一般融券餘額總量；不代表外資融券部位。" />
            <MetricCard title="加權股價指數" m={data.marketIndex} desc="證交所集中市場加權指數官方收盤值。" />
            <MetricCard title="櫃買指數" m={data.otcMarketIndex} desc="櫃買中心櫃買指數官方收盤值。" />
          </section>

          <section className="section panel strategy-intelligence-panel">
            <div className="strategy-header">
              <div>
                <div className="eyebrow">FOREIGN STRATEGY INTELLIGENCE</div>
                <h2 className="trend-title">外資核心策略研判</h2>
                <div className="muted">不是只看買超或賣超，而是檢查方向性布局、避險對沖與產業／個股選擇的證據。</div>
              </div>
              <div className="history-count">
                <strong>{data.foreignFlowBreadth?.asOf
                  ? data.foreignFlowBreadth.stockCount.toLocaleString("zh-TW")
                  : "—"}</strong>
                <span>{data.foreignFlowBreadth?.asOf ? "檔跨市場合併樣本" : "跨市場合併未成立"}</span>
              </div>
            </div>

            <div className="strategy-coverage">
              {(data.foreignMarketFlows ?? []).map((market) => {
                const flowStatus = market.flowStatus
                  ?? (!market.asOf && market.stockCount === 0 ? "unavailable" : market.stockCount === 0 ? "empty" : "available");
                const flowSummary = flowStatus === "unavailable"
                  ? "官方外資資料來源不可用（不是 0 檔）"
                  : flowStatus === "empty"
                    ? "來源已回應，但沒有有效普通股資料"
                    : `${market.stockCount} 檔個股｜淨買 ${market.netBuyStocks}／淨賣 ${market.netSellStocks}`;
                const quoteSummary = flowStatus !== "available"
                  ? "尚無可供配對的個股資料"
                  : market.quoteStatus === "matched" ? `價量配對 ${market.pricedStockCount} 檔｜行情配對成功`
                    : market.quoteStatus === "date-mismatch" ? `價量配對 ${market.pricedStockCount} 檔｜行情日期不同，暫不配對`
                    : market.quoteStatus === "no-valid-price-rows" ? "日期相同但未解析到行情列"
                    : market.quoteStatus === "partial-coverage" ? `價量配對 ${market.pricedStockCount} 檔｜行情配對未達八成`
                    : "行情來源暫不可用";
                return (
                  <span key={market.market}>
                    {market.market}｜外資資料日 {market.asOf ?? "未取得"}｜行情來源日 {market.quoteSourceAsOf ?? "未取得"}｜{flowSummary}｜{quoteSummary}
                    {market.quoteDiagnostic ? `｜${market.quoteDiagnostic}` : ""}
                  </span>
                );
              })}
              <span>
                跨市場合併：{data.foreignFlowBreadth?.asOf ? data.foreignFlowBreadth.asOf : "兩市場日期尚未對齊，分開分析"}
              </span>
              <span>合併產業分組：{data.foreignSectorFlows?.length ?? 0} 組</span>
            </div>

            <div className="strategy-card-grid">
              {strategyBrief?.cards.map((card) => (
                <article className={`strategy-card tone-${card.tone}`} key={card.id}>
                  <div className="strategy-card-top">
                    <span className="strategy-card-title">{card.title}</span>
                    <span className={`confidence confidence-${card.confidence}`}>可信程度：{confidenceLabel(card.confidence)}</span>
                  </div>
                  <h3>{card.headline}</h3>
                  <div className="strategy-subtitle">支持證據</div>
                  {card.evidence.map((item, index) => <p className="strategy-evidence" key={index}>{item}</p>)}
                  <div className="strategy-subtitle">其他可能解釋</div>
                  {card.alternativeExplanations.map((item, index) => <p className="strategy-muted" key={index}>{item}</p>)}
                  <div className="strategy-subtitle">後續觀察</div>
                  {card.watchNext.map((item, index) => <p className="strategy-watch" key={index}>{item}</p>)}
                </article>
              ))}
            </div>

            <div className="strategy-market-grid">
              {(data.foreignMarketFlows ?? []).map((market) => (
                <article className="strategy-detail-card" key={market.market}>
                  <h3>{market.market}｜{market.asOf ?? "資料日期未取得"} 個股選擇</h3>
                  {market.flowStatus === "unavailable" || (!market.asOf && market.stockCount === 0) ? (
                    <p className="muted">官方外資資料來源未取得；本市場暫不建立個股排名。這不代表 0 檔，也不代表沒有交易。</p>
                  ) : market.flowStatus === "empty" || market.stockCount === 0 ? (
                    <p className="muted">官方來源已有回應，但目前沒有有效普通股資料，因此不建立買賣排行。</p>
                  ) : (
                  <>
                  <p className="muted">依各市場當日外資淨買賣超排序。估算金額只有在成交行情與法人資料同日且覆蓋率足夠時才提供。</p>
                  <div className="market-stock-columns">
                    <div>
                      <div className="strategy-subtitle">淨買超前 10 名</div>
                      <div className="strategy-stock-list">
                        {market.topBuys.slice(0,10).map(stock=>(
                          <div className="strategy-stock-row" key={stock.code}>
                            <div className="stock-name">
                              <strong>{stock.code} {stock.name}</strong>
                              <small>{stock.industry}</small>
                            </div>
                            <div className="stock-flow">
                              <strong className="flow-positive">+{stock.netShares.toLocaleString("zh-TW")} 股</strong>
                              <small>{formatEstimatedFlow(stock.estimatedNetAmount)}｜量比 {stock.netToVolumePct===null?"未配對":`${stock.netToVolumePct.toFixed(1)}%`}｜{formatDailyChange(stock.dailyChangePct)}</small>
                            </div>
                          </div>
                        ))}
                        {!market.topBuys.length ? <div className="muted">沒有可用淨買超排行。</div> : null}
                      </div>
                    </div>
                    <div>
                      <div className="strategy-subtitle">淨賣超前 10 名</div>
                      <div className="strategy-stock-list">
                        {market.topSells.slice(0,10).map(stock=>(
                          <div className="strategy-stock-row" key={stock.code}>
                            <div className="stock-name">
                              <strong>{stock.code} {stock.name}</strong>
                              <small>{stock.industry}</small>
                            </div>
                            <div className="stock-flow">
                              <strong className="flow-negative">{stock.netShares.toLocaleString("zh-TW")} 股</strong>
                              <small>{formatEstimatedFlow(stock.estimatedNetAmount)}｜量比 {stock.netToVolumePct===null?"未配對":`${stock.netToVolumePct.toFixed(1)}%`}｜{formatDailyChange(stock.dailyChangePct)}</small>
                            </div>
                          </div>
                        ))}
                        {!market.topSells.length ? <div className="muted">沒有可用淨賣超排行。</div> : null}
                      </div>
                    </div>
                  </div>
                  </>
                  )}
                </article>
              ))}
              {!(data.foreignMarketFlows?.length) ? <div className="muted">上市或上櫃個股資料尚未取得。</div> : null}
            </div>

            {data.foreignFlowBreadth?.asOf && (strategyBrief?.topSectors.length || strategyBrief?.weakSectors.length) ? (
              <div className="strategy-detail-grid">
                <article className="strategy-detail-card">
                  <h3>{strategyBrief?.sectorRankingBasis === "estimated-net-flow" ? "上市＋上櫃估算淨流入產業" : "上市＋上櫃淨買超家數較多產業"}</h3>
                  <p className="muted">{strategyBrief?.sectorRankingBasis === "estimated-net-flow" ? "以同日收盤價乘外資淨買賣股數估算；不是外資實際成交金額。" : "目前沒有足夠的同日價格覆蓋，改用淨買超家數廣度排序，不解讀為資金金額。"}</p>
                  {(strategyBrief?.topSectors ?? []).slice(0,5).map(sector=>(
                    <div className="sector-row" key={sector.industry}>
                      <strong>{sector.industry}</strong>
                      <span>{formatEstimatedFlow(sector.estimatedNetAmount)}</span>
                      <small>{sector.netBuyCount}/{sector.stockCount} 檔淨買超｜價量配對 {sector.pricedStockCount}/{sector.stockCount}</small>
                    </div>
                  ))}
                  {!(strategyBrief?.topSectors.length) ? <div className="muted">目前沒有可排序的淨流入產業。</div> : null}
                </article>
                <article className="strategy-detail-card">
                  <h3>{strategyBrief?.sectorRankingBasis === "estimated-net-flow" ? "上市＋上櫃估算淨流出產業" : "上市＋上櫃淨賣超家數較多產業"}</h3>
                  <p className="muted">單日產業分布是觀察起點，須累積多日才可辨識輪動；估算金額不等於實際成交金額。</p>
                  {(strategyBrief?.weakSectors ?? []).slice(0,5).map(sector=>(
                    <div className="sector-row" key={sector.industry}>
                      <strong>{sector.industry}</strong>
                      <span>{formatEstimatedFlow(sector.estimatedNetAmount)}</span>
                      <small>{sector.netSellCount}/{sector.stockCount} 檔淨賣超｜價量配對 {sector.pricedStockCount}/{sector.stockCount}</small>
                    </div>
                  ))}
                  {!(strategyBrief?.weakSectors.length) ? <div className="muted">目前沒有可排序的淨流出產業。</div> : null}
                </article>
              </div>
            ) : (
              <div className="strategy-market-sector-grid">
                {(data.foreignMarketFlows ?? []).map((market) => (
                  <article className="strategy-detail-card" key={market.market}>
                    <h3>{market.market}｜產業分布（{market.asOf ?? "資料日期未取得"}）</h3>
                    <p className="muted">{market.flowStatus === "unavailable"
                      ? "官方外資資料來源未取得，暫不計算此市場產業分布。"
                      : market.flowStatus === "empty"
                        ? "來源已有回應，但沒有有效普通股資料。"
                        : "兩市場日期未對齊時，先分開呈現，不做跨市場加總。"}</p>
                    {(market.sectors ?? []).slice(0,8).map(sector=>(
                      <div className="sector-row" key={sector.industry}>
                        <strong>{sector.industry}</strong>
                        <span>{formatEstimatedFlow(sector.estimatedNetAmount)}</span>
                        <small>{sector.netBuyCount} 檔淨買超／{sector.netSellCount} 檔淨賣超｜價量配對 {sector.pricedStockCount}/{sector.stockCount}</small>
                      </div>
                    ))}
                    {!market.sectors.length && market.flowStatus === "available" ? <div className="muted">尚無有效產業分類資料。</div> : null}
                  </article>
                ))}
              </div>
            )}

            <div className="strategy-persistence-panel">
              <div className="strategy-persistence-heading">
                <h3>多日持續布局觀察</h3>
                <span>近 20 筆已存檔快照｜按上市與上櫃分開追蹤個股</span>
              </div>
              <div className="strategy-coverage">
                <span>過去已存檔產業日（不含本日）：{strategyBrief?.persistence.storedSectorDays ?? 0} 日</span>
                <span>產業觀察日（含本次即時資料）：{strategyBrief?.persistence.sectorObservedDays ?? 0} 日</span>
                {(strategyBrief?.persistence.marketObservedDays ?? []).map((item)=>(
                  <span key={item.market}>{item.market}個股資料日（含本日）：{item.observedDays} 日</span>
                ))}
              </div>
              <div className="strategy-persistence-grid">
                <article className="strategy-detail-card">
                  <h3>連續獲得外資淨買超的產業</h3>
                  <p className="muted">至少 3 個不同交易日，且 60% 以上觀察日方向為正，才列為持續流入候選。</p>
                  {(strategyBrief?.persistence.inflowSectors ?? []).map((sector)=>(
                    <div className="persistence-row" key={sector.industry}>
                      <strong>{sector.industry}</strong>
                      <span>{sector.positiveDays}/{sector.observedDays} 日偏多</span>
                      <small>{sector.rankingBasis === "estimated-net-flow"
                        ? `觀察區間估算淨額 ${formatEstimatedFlow(sector.cumulativeEstimatedNetAmount)}`
                        : `淨買超家數較多日占 ${(sector.positiveRatio*100).toFixed(0)}%；未以家數推算金額`}</small>
                    </div>
                  ))}
                  {!(strategyBrief?.persistence.inflowSectors.length) ? (
                    <div className="muted">
                      {((strategyBrief?.persistence.sectorObservedDays ?? 0) < 3)
                        ? "至少累積 3 個不同交易日的上市＋上櫃同日資料後，才開始判斷產業持續性。"
                        : "目前沒有產業達到持續淨流入門檻。"}
                    </div>
                  ) : null}
                </article>
                <article className="strategy-detail-card">
                  <h3>連續出現淨賣超的產業</h3>
                  <p className="muted">同樣要求至少 3 個不同交易日，且 60% 以上觀察日方向為負。</p>
                  {(strategyBrief?.persistence.outflowSectors ?? []).map((sector)=>(
                    <div className="persistence-row" key={sector.industry}>
                      <strong>{sector.industry}</strong>
                      <span>{sector.negativeDays}/{sector.observedDays} 日偏空</span>
                      <small>{sector.rankingBasis === "estimated-net-flow"
                        ? `觀察區間估算淨額 ${formatEstimatedFlow(sector.cumulativeEstimatedNetAmount)}`
                        : `淨賣超家數較多日占 ${((sector.negativeDays/sector.observedDays)*100).toFixed(0)}%；未以家數推算金額`}</small>
                    </div>
                  ))}
                  {!(strategyBrief?.persistence.outflowSectors.length) ? <div className="muted">目前沒有產業達到持續淨流出門檻。</div> : null}
                </article>
              </div>
              <div className="strategy-persistence-grid">
                <article className="strategy-detail-card recurring-stock-list">
                  <h3>外資反覆列入淨買超前 100 名的個股</h3>
                  <p className="muted">個股須至少 3 個市場觀察日，且至少兩次出現在該市場淨買超前 100 名；未進榜不代表沒有買超。</p>
                  {(strategyBrief?.persistence.recurringBuys ?? []).map((stock)=>(
                    <div className="persistence-row" key={`${stock.market}-${stock.code}`}>
                      <strong>{stock.market}｜{stock.code} {stock.name}</strong>
                      <span>{stock.buyAppearances}/{stock.observedDays} 次進入淨買超前 100 名</span>
                      <small>{stock.industry}｜最後上榜 {stock.latestObservedDate}｜當次淨買超 {stock.latestNetShares.toLocaleString("zh-TW")} 股</small>
                    </div>
                  ))}
                  {!(strategyBrief?.persistence.recurringBuys.length) ? <div className="muted">尚未有個股達到重複買超上榜門檻。</div> : null}
                </article>
                <article className="strategy-detail-card recurring-stock-list">
                  <h3>外資反覆列入淨賣超前 100 名的個股</h3>
                  <p className="muted">依上市／上櫃各自的前 100 名榜單追蹤，不把兩市場不同日期混算。</p>
                  {(strategyBrief?.persistence.recurringSells ?? []).map((stock)=>(
                    <div className="persistence-row" key={`${stock.market}-${stock.code}`}>
                      <strong>{stock.market}｜{stock.code} {stock.name}</strong>
                      <span>{stock.sellAppearances}/{stock.observedDays} 次進入淨賣超前 100 名</span>
                      <small>{stock.industry}｜最後上榜 {stock.latestObservedDate}｜當次淨賣超 {stock.latestNetShares.toLocaleString("zh-TW")} 股</small>
                    </div>
                  ))}
                  {!(strategyBrief?.persistence.recurringSells.length) ? <div className="muted">尚未有個股達到重複賣超上榜門檻。</div> : null}
                </article>
              </div>
              <div className="strategy-persistence-grid">
                <article className="strategy-detail-card">
                  <h3>今日未配對價量個股（逐檔診斷）</h3>
                  <p className="muted">本區只列市場行情日期已對齊後，仍有個股欄位缺漏或來源缺列的項目。整個市場日期不一致、行情來源不可用或資料列整體無效，會在上方市場摘要顯示，不逐檔重複列成個股故障。共 {currentQuoteIssues.length.toLocaleString("zh-TW")} 檔個股問題，首頁依淨買賣超股數絕對值顯示前 10 檔。</p>
                  {visibleCurrentQuoteIssues.map((issue) => (
                    <div className="persistence-row" key={issue.market + "-" + issue.code}>
                      <strong>{issue.market}｜{issue.code} {issue.name}</strong>
                      <span>{issue.netShares > 0 ? "淨買超 " : issue.netShares < 0 ? "淨賣超 " : "持平 "}{Math.abs(issue.netShares).toLocaleString("zh-TW")} 股</span>
                      <small>{issue.industry}｜{issue.reason}</small>
                    </div>
                  ))}
                  {overflowCurrentQuoteIssues.length > 0 ? (
                    <details className="issue-details">
                      <summary>展開其餘 {overflowCurrentQuoteIssues.length.toLocaleString("zh-TW")} 檔完整診斷</summary>
                      <div className="issue-overflow-list">
                        {overflowCurrentQuoteIssues.map((issue) => (
                          <div className="persistence-row" key={issue.market + "-" + issue.code}>
                            <strong>{issue.market}｜{issue.code} {issue.name}</strong>
                            <span>{issue.netShares > 0 ? "淨買超 " : issue.netShares < 0 ? "淨賣超 " : "持平 "}{Math.abs(issue.netShares).toLocaleString("zh-TW")} 股</span>
                            <small>{issue.industry}｜{issue.reason}</small>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                  {overflowCurrentQuoteIssues.length > 0 ? (
                    <p className="issue-print-note">另有 {overflowCurrentQuoteIssues.length.toLocaleString("zh-TW")} 檔未配對診斷未列入本次列印；完整清單請至網站展開查看。</p>
                  ) : null}
                  {!currentQuoteIssues.length ? <div className="muted">本次最新資料日沒有未配對個股。</div> : null}
                </article>
                <article className="strategy-detail-card">
                  <h3>未配對歷史追蹤（近 20 個市場資料日）</h3>
                  <p className="muted">以市場、股票代號及官方資料日去重；只有後續快照明確列入成功配對代號，才標示恢復。</p>
                  {visibleHistoricalQuoteIssues.map((issue) => (
                    <div className="persistence-row" key={issue.market + "-" + issue.code}>
                      <strong>{issue.market}｜{issue.code} {issue.name}</strong>
                      <span>{issue.resolutionStatus === "still-unmatched"
                        ? "目前仍未配對"
                        : issue.resolutionStatus === "recovered"
                          ? "已確認恢復配對"
                          : "後續資料日未觀察到此股"}｜{issue.occurrenceDays}/{issue.observedDays} 日發生</span>
                      <small>首次 {issue.firstSeenDate}｜最近 {issue.lastSeenDate}｜{issue.reason}</small>
                    </div>
                  ))}
                  {overflowHistoricalQuoteIssues.length > 0 ? (
                    <details className="issue-details">
                      <summary>展開其餘 {overflowHistoricalQuoteIssues.length.toLocaleString("zh-TW")} 筆歷史個股追蹤</summary>
                      <div className="issue-overflow-list">
                        {overflowHistoricalQuoteIssues.map((issue) => (
                          <div className="persistence-row" key={issue.market + "-" + issue.code}>
                            <strong>{issue.market}｜{issue.code} {issue.name}</strong>
                            <span>{issue.resolutionStatus === "still-unmatched"
                              ? "目前仍未配對"
                              : issue.resolutionStatus === "recovered"
                                ? "已確認恢復配對"
                                : "後續資料日未觀察到此股"}｜{issue.occurrenceDays}/{issue.observedDays} 日發生</span>
                            <small>首次 {issue.firstSeenDate}｜最近 {issue.lastSeenDate}｜{issue.reason}</small>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                  {overflowHistoricalQuoteIssues.length > 0 ? (
                    <p className="issue-print-note">另有 {overflowHistoricalQuoteIssues.length.toLocaleString("zh-TW")} 筆歷史個股追蹤未列入本次列印；完整紀錄請至網站展開查看。</p>
                  ) : null}
                  {!historicalQuoteIssues.length ? <div className="muted">目前尚無可歸因至個股的歷史未配對紀錄；整體市場行情日期問題請看上方市場摘要。</div> : null}
                </article>
              </div>
              <div className="analytics-note">
                <strong>樣本限制</strong>
                <span>目前歷史資料只從此策略版本正式部署並每日存檔後開始完整累積。產業持續性與未配對問題追蹤皆按不同官方資料日計算；個股反覆上榜只計算前 100 名快照。</span>
              </div>
            </div>

            <div className="strategy-disclaimer">
              **解讀原則：** 公開資料只能推估可能策略，不能確認外資各機構的真實意圖。個股資金估算採淨買賣股數乘同日收盤價，不是實際成交金額；資料日期不一致時不配對。
            </div>
          </section>

          <section className="section panel trend-panel">
            <div className="trend-heading">
              <div>
                <div className="eyebrow">HISTORICAL FLOW ANALYSIS</div>
                <h2 className="trend-title">歷史籌碼趨勢分析</h2>
                <div className="muted">用連續交易日觀察方向變化；各指標保留自己的資料日期與原始單位。</div>
              </div>
              <div className="history-count">
                <strong>{historyCount}</strong>
                <span>筆已存檔</span>
              </div>
            </div>

            <div className="trend-controls">
              <div className="control-group">
                <span className="control-label">觀察期間</span>
                <div className="segmented">
                  {RANGES.map((days) => (
                    <button
                      key={days}
                      className={range === days ? "segment active" : "segment"}
                      onClick={() => setRange(days)}
                      type="button"
                    >
                      {days === 730 ? "全期" : `${days} 日`}
                    </button>
                  ))}
                </div>
              </div>
              <div className="control-group">
                <span className="control-label">觀察指標</span>
                <div className="trend-tabs">
                  {TREND_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className={trendKey === option.key ? "trend-tab active" : "trend-tab"}
                      onClick={() => setTrendKey(option.key)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="trend-description">{selectedOption.description}</div>

            {!(indexHistorySuspect && trendKey === "marketIndex") ? (
            <div className="trend-stats">
              <div className="trend-stat">
                <span>最新數值</span>
                <strong>{formatTrendValue(latestPoint?.value ?? null, selectedOption)}</strong>
                <small>資料日期：{formatDate(latestPoint?.date)}</small>
              </div>
              <div className="trend-stat">
                <span>與前一筆已存檔快照比較</span>
                <strong className={delta === null ? "" : delta > 0 ? "delta-up" : delta < 0 ? "delta-down" : ""}>
                  {delta === null
                    ? "尚無可比較資料"
                    : `${delta > 0 ? "+" : ""}${formatTrendValue(delta, selectedOption)}`}
                </strong>
                <small>{previousPoint ? `前一筆：${previousPoint.date}` : "累積第二筆資料後即可比較"}</small>
              </div>
              <div className="trend-stat">
                <span>目前期間有效資料</span>
                <strong>{validPoints.length} / {visibleRows.length} 筆</strong>
                <small>依所選指標的有效數值計算</small>
              </div>
            </div>
            ) : null}

            {indexHistorySuspect && trendKey === "marketIndex" ? (
              <div className="critical-risk index-data-warning">
                <strong>大盤指數歷史資料待補正，暫停顯示趨勢</strong>
                <span>系統已修正每日指數擷取方式，但舊快照仍含有月初指數重複值。為避免誤判，這段歷史資料暫不繪圖、不計算區間漲跌；待舊資料補正後恢復。</span>
              </div>
            ) : (
            <div className="chart-wrap">
              {series.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={series} margin={{ top: 12, right: 18, left: 8, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 11, fill: "#9aabc1" }}
                      tickFormatter={(value) => String(value).slice(5)}
                      minTickGap={22}
                    />
                    <YAxis
                      domain={trendKey === "score" ? [0, 100] : ["auto", "auto"]}
                      tick={{ fontSize: 11, fill: "#9aabc1" }}
                      tickFormatter={(value) => Number(value).toLocaleString("zh-TW")}
                      width={68}
                    />
                    {trendKey !== "score" ? <ReferenceLine y={0} stroke="#8596ac" strokeDasharray="5 5" /> : null}
                    <Tooltip
                      labelFormatter={(value) => `資料日期：${value}`}
                      formatter={(value) => [formatTrendValue(Number(value), selectedOption), selectedOption.label]}
                      contentStyle={{ background: "#111e30", border: "1px solid #40536d", borderRadius: 10, color: "#edf4fc" }}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      name={selectedOption.label}
                      stroke={selectedOption.color}
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: selectedOption.color, strokeWidth: 0 }}
                      activeDot={{ r: 6 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="empty-chart">尚無可繪製的歷史數值。</div>
              )}
            </div>
            )}

            {!(indexHistorySuspect && trendKey === "marketIndex") ? (
            <>
            {validPoints.length < 2 ? (
              <div className="history-notice">
                <strong>趨勢資料正在累積中</strong>
                <span>
                  目前只有 {validPoints.length} 筆有效觀察值。至少累積兩個不同交易日，才能看出變化方向；目前顯示的是已存檔的真實數值，不以假資料補線。
                </span>
              </div>
            ) : (
              <div className="history-notice">
                <strong>解讀提醒</strong>
                <span>
                  圖表比較的是連續已存檔快照，不保證每筆都是相鄰交易日。指標上升或下降代表數值變化，不應單獨視為買進或賣出訊號。
                </span>
              </div>
            )}
            </>
            ) : null}

            {!(indexHistorySuspect && trendKey === "marketIndex") ? (
            <>
            <div className="recent-heading">
              <h3>最近已存檔資料</h3>
              <span>顯示最新 10 筆；表格數值依目前選取指標切換</span>
            </div>
            <div className="table-scroll">
              <table className="history-table">
                <thead>
                  <tr>
                    <th>存檔交易日</th>
                    <th>指標資料日期</th>
                    <th>{trendKey === "score" ? "方向分數" : selectedOption.label}</th>
                    {trendKey !== "score" ? <th>方向分數</th> : null}
                    <th>市場判讀</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRows.map((row) => {
                    const raw = rawTrendValue(row, trendKey);
                    const value = scaledValue(raw, selectedOption);
                    const hasCurrentScore = row.payload?.scoreModelVersion === "three-market-equal-v1";
                    return (
                      <tr key={row.trade_date}>
                        <td>{row.trade_date}</td>
                        <td>{trendDate(row, trendKey)}</td>
                        <td>{formatTrendValue(value, selectedOption)}</td>
                        {trendKey !== "score" ? <td>{!hasCurrentScore || row.score === null ? "—" : `${row.score} / 100`}</td> : null}
                        <td><span className={`status compact ${hasCurrentScore ? row.overall : "unavailable"}`}>{hasCurrentScore ? LABELS[row.overall] ?? "資料不足" : "舊版分數不比較"}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {recentRows.length === 0 ? <div className="empty-chart">目前沒有歷史存檔。</div> : null}
            </div>
            </>
            ) : null}

            {historyError ? <div className="error history-error">歷史資料讀取提醒：{historyError}</div> : null}
            {!historyConfigured ? <div className="error history-error">歷史資料庫尚未完成設定。</div> : null}
          </section>

          <section className="section">
            <h2 className="sectionTitle">最近方向摘要</h2>
            <div className="cols">
              <div className="panel">
                <h2>最近七筆新版評分快照</h2>
                <div className="recent-direction">
                  <div className="direction-item direction-bullish">
                    <strong>{directionCounts.bullish}</strong>
                    <span>偏多</span>
                  </div>
                  <div className="direction-item direction-neutral">
                    <strong>{directionCounts.neutral}</strong>
                    <span>中性</span>
                  </div>
                  <div className="direction-item direction-bearish">
                    <strong>{directionCounts.bearish}</strong>
                    <span>偏空</span>
                  </div>
                </div>
                <div className="muted">只統計新版三項等權評分上線後的資料；舊版兩項分數不混入。新版目前累積 {directionCounts.count} 筆，非未來走勢預測。</div>
              </div>
              <div className="panel">
                <h2>趨勢觀察原則</h2>
                <div className="reason"><TrendingUp size={14} style={{ verticalAlign: "middle", marginRight: 7 }} />現貨與期貨方向一致時，訊號較有一致性，但仍需搭配連續資料觀察。</div>
                <div className="reason"><TrendingDown size={14} style={{ verticalAlign: "middle", marginRight: 7 }} />借券賣出與融券是不同制度的市場資料，不可直接當成外資空單。</div>
                <div className="muted">新版分數為三市場方向等權指標，尚未經過樣本外回測校準；舊版歷史分數不混合比較，資料日期不一致時不計分。</div>
              </div>
            </div>
          </section>

          <section className="section panel analytics-panel">
            <div className="analytics-heading">
              <div>
                <div className="eyebrow">POSITION STRUCTURE & MOMENTUM</div>
                <h2 className="trend-title">多空訊號結構與短期動能</h2>
                <div className="muted">先檢查現貨與期貨是否同向，再觀察最近五筆不同資料日期的變化。</div>
              </div>
            </div>

            <div className={`alignment-box ${cashFuturesAlignment.tone}`}>
              <div className="alignment-label">現貨 × 期貨關係檢查</div>
              <strong>{cashFuturesAlignment.title}</strong>
              <p>{cashFuturesAlignment.detail}</p>
              <small>現貨資料日：{data.foreignCashNetShares.asOf ?? "未取得"}｜期貨資料日：{data.futuresNetOi.asOf ?? "未取得"}</small>
            </div>

            <div className="momentum-title-row">
              <h3>最近五筆存檔快照動能</h3>
              <span>不是保證連續五個交易日；每項指標按自己的資料日期去重。</span>
            </div>
            <div className="momentum-grid">
              <article className="momentum-card">
                <span className="momentum-label">外資現貨累計淨買賣</span>
                <strong>{cashMomentum.total === null ? "尚無資料" : signedValue(cashMomentum.total, 100000000, 2, "億股")}</strong>
                <small>{sampleRangeText(cashMomentum)}</small>
                <p>最近五筆有效資料的股數加總。正值為淨買超，負值為淨賣超。</p>
              </article>
              <article className="momentum-card">
                <span className="momentum-label">台指期淨未平倉變化</span>
                <strong>{signedValue(futuresMomentum.change, 1, 0, "口")}</strong>
                <small>{sampleRangeText(futuresMomentum)}</small>
                <p>最新值減去觀察區間第一筆；正值代表淨未平倉增加，不直接等同新增多單。</p>
              </article>
              <article className="momentum-card">
                <span className="momentum-label">借券賣出餘額變化</span>
                <strong>{signedValue(lendingMomentum.change, 100000000, 2, "億股")}</strong>
                <small>{sampleRangeText(lendingMomentum)}</small>
                <p>全市場借券賣出餘額的首末差額，不是外資專屬部位。</p>
              </article>
              <article className="momentum-card">
                <span className="momentum-label">融券餘額變化</span>
                <strong>{signedValue(marginMomentum.change, 1, 0, "張")}</strong>
                <small>{sampleRangeText(marginMomentum)}</small>
                <p>上市市場融券餘額的首末差額，不能辨認外資融券部位。</p>
              </article>
              <article className="momentum-card">
                <span className="momentum-label">加權指數區間變化</span>
                <strong>{taiexHistorySuspect
                  ? "暫停計算"
                  : indexMomentum.percentChange === null
                    ? "尚待更多資料"
                    : `${indexMomentum.percentChange > 0 ? "+" : ""}${indexMomentum.percentChange.toFixed(2)}%`}</strong>
                <small>{taiexHistorySuspect ? "歷史資料待補正" : sampleRangeText(indexMomentum)}</small>
                <p>{taiexHistorySuspect ? "指數歷史資料品質檢查未通過。" : "以官方收盤指數的首末兩筆計算區間漲跌幅。"}</p>
              </article>
              <article className="momentum-card">
                <span className="momentum-label">櫃買指數區間變化</span>
                <strong>{otcHistorySuspect
                  ? "暫停計算"
                  : otcIndexMomentum.percentChange === null
                    ? "尚待更多資料"
                    : `${otcIndexMomentum.percentChange > 0 ? "+" : ""}${otcIndexMomentum.percentChange.toFixed(2)}%`}</strong>
                <small>{otcHistorySuspect ? "歷史資料待補正" : sampleRangeText(otcIndexMomentum)}</small>
                <p>{otcHistorySuspect ? "指數歷史資料品質檢查未通過。" : "以官方收盤指數的首末兩筆計算區間漲跌幅。"}</p>
              </article>
            </div>

            <div className="analytics-note">
              <strong>模型使用原則</strong>
              <span>此階段是可解釋的描述性分析，不是價格預測模型。五筆資料不足以進行可靠的統計推論；必須持續累積樣本，之後才評估 20 日動能、相關性與歷史回測。</span>
            </div>
          </section>

          <section className="section panel relationship-panel">
            <div className="relationship-heading">
              <div>
                <div className="eyebrow">HISTORICAL RELATIONSHIP STUDY</div>
                <h2 className="trend-title">歷史籌碼 × 大盤報酬關聯</h2>
                <div className="muted">依官方來源資料日期配對，觀察籌碼與指數報酬是否具有線性關聯。</div>
              </div>
              <div className="history-count">
                <strong>{historyCount}</strong>
                <span>筆快照</span>
              </div>
            </div>

            <div className="relationship-method">
              <strong>配對規則</strong>
              <span>上市現貨對照加權指數，上櫃現貨對照櫃買指數；上市＋上櫃合計及期貨、借券、融券變化則分別對照兩個指數。三種期間為訊號同日、下一個實際交易日、未來五個實際交易日。期貨淨未平倉、借券賣出餘額、融券餘額使用當日餘額減前一個交易日餘額；所有配對都依官方資料日期精確比對，不補值、不跨日配對。</span>
            </div>

            {(taiexHistoryCount === 0 || otcHistoryCount === 0 || taiexHistorySuspect || otcHistorySuspect) ? (
              <div className="critical-risk index-data-warning">
                <strong>指數歷史資料尚未完全就緒</strong>
                <span>加權指數有效資料 {taiexHistoryCount} 筆；櫃買指數有效資料 {otcHistoryCount} 筆。歷史補正完成前，相關係數以有效配對樣本計算，未達 20 組不顯示係數。</span>
              </div>
            ) : null}

            <div className="table-scroll relationship-table-wrap">
              <table className="relationship-table">
                <thead>
                  <tr>
                    <th>籌碼指標</th>
                    <th>比較指數</th>
                    <th>報酬期間</th>
                    <th>樣本數</th>
                    <th>Pearson</th>
                    <th>Spearman</th>
                    <th>配對日期</th>
                  </tr>
                </thead>
                <tbody>
                  {sixIndicatorRelationships.map((result) => (
                    <tr key={result.key}>
                      <td>{result.indicator}</td>
                      <td>{result.benchmark}</td>
                      <td>{result.horizon}</td>
                      <td>{result.count} / {result.minimumSamples}</td>
                      <td>{result.pearson === null ? "待累積樣本" : result.pearson.toFixed(3)}</td>
                      <td>{result.spearman === null ? "待累積樣本" : result.spearman.toFixed(3)}</td>
                      <td>{result.fromDate ? `${result.fromDate} 至 ${result.toDate}` : "尚無有效日期配對"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="relationship-warning">
              <strong>重要限制</strong>
              <span>至少 20 組有效配對才顯示 Pearson 與 Spearman 係數；20 組只是初步探索門檻，不代表統計結論可靠。相關不等於因果，也不代表可據此預測漲跌。期貨、借券、融券採餘額日變化，不採餘額絕對水準。</span>
            </div>
          </section>

          <section className="section panel rolling-research-panel">
            <div className="relationship-heading">
              <div>
                <div className="eyebrow">20 / 60 OBSERVATION WINDOWS</div>
                <h2 className="trend-title">20 日與 60 日籌碼研究</h2>
                <div className="muted">以各指標最近 20／60 筆有效來源日期觀察累計流量與部位變化；缺值不補造。</div>
              </div>
            </div>

            <div className="rolling-window-grid">
              {rollingResearch.map((window) => (
                <article className="rolling-window-card" key={window.days}>
                  <div className="rolling-window-title">
                    <strong>{window.days} 日觀察窗</strong>
                    <span>依指標各自資料日期去重</span>
                  </div>
                  <div className="rolling-metrics">
                    <div className="rolling-metric">
                      <span>外資現貨累計淨買賣</span>
                      <strong>{signedValue(window.cash.total, 100000000, 2, "億股")}</strong>
                      <small>{sampleRangeText(window.cash)}</small>
                    </div>
                    <div className="rolling-metric">
                      <span>台指期淨未平倉首末差</span>
                      <strong>{signedValue(window.futures.change, 1, 0, "口")}</strong>
                      <small>{sampleRangeText(window.futures)}</small>
                    </div>
                    <div className="rolling-metric">
                      <span>借券賣出餘額首末差</span>
                      <strong>{signedValue(window.lending.change, 100000000, 2, "億股")}</strong>
                      <small>{sampleRangeText(window.lending)}</small>
                    </div>
                    <div className="rolling-metric">
                      <span>融券餘額首末差</span>
                      <strong>{signedValue(window.margin.change, 1, 0, "張")}</strong>
                      <small>{sampleRangeText(window.margin)}</small>
                    </div>
                    <div className="rolling-metric">
                      <span>加權指數區間報酬</span>
                      <strong>{window.index.percentChange === null
                        ? "尚待更多資料"
                        : `${window.index.percentChange > 0 ? "+" : ""}${window.index.percentChange.toFixed(2)}%`}</strong>
                      <small>{sampleRangeText(window.index)}</small>
                    </div>
                  </div>
                  <div className="rolling-window-footnote">
                    現貨為區間淨買賣累計；其餘部位數值為觀察窗首末差。各指標樣本數可能不同。
                  </div>
                </article>
              ))}
            </div>

            <div className="backtest-panel">
              <div className="backtest-heading">
                <div>
                  <span className="momentum-label">SIMPLE HISTORICAL SIMULATION</span>
                  <h3>現貨與期貨同向訊號：下一筆指數資料日檢驗</h3>
                </div>
                <span className="backtest-sample">{signalBacktest.count} / {signalBacktest.minimumSamples} 組</span>
              </div>
              <p className="muted">僅在現貨與期貨於同一來源日期均為非零且方向一致時建立訊號；偏多視為做多、偏空視為做空，再以該日期之後下一筆指數資料日報酬評估。</p>
              <div className="backtest-metrics">
                <div>
                  <span>方向命中率</span>
                  <strong>{signalBacktest.winRate === null ? "尚待累積樣本" : `${(signalBacktest.winRate * 100).toFixed(1)}%`}</strong>
                </div>
                <div>
                  <span>平均策略方向報酬</span>
                  <strong>{signalBacktest.averageStrategyReturnPct === null
                    ? "尚待累積樣本"
                    : `${signalBacktest.averageStrategyReturnPct > 0 ? "+" : ""}${signalBacktest.averageStrategyReturnPct.toFixed(3)}%`}</strong>
                </div>
                <div>
                  <span>複利示意報酬</span>
                  <strong>{signalBacktest.compoundedStrategyReturnPct === null
                    ? "尚待累積樣本"
                    : `${signalBacktest.compoundedStrategyReturnPct > 0 ? "+" : ""}${signalBacktest.compoundedStrategyReturnPct.toFixed(2)}%`}</strong>
                </div>
              </div>
              <div className="backtest-outcomes">
                <span>獲利 {signalBacktest.wins} 組</span>
                <span>虧損 {signalBacktest.losses} 組</span>
                <span>持平 {signalBacktest.unchanged} 組</span>
                <span>期間：{signalBacktest.fromDate ?? "尚無"}{signalBacktest.toDate && signalBacktest.toDate !== signalBacktest.fromDate ? ` 至 ${signalBacktest.toDate}` : ""}</span>
              </div>
              <div className="analytics-note">
                <strong>回測限制</strong>
                <span>至少 20 組有效訊號才顯示命中率與報酬。這是全樣本的簡易歷史模擬，尚未採用樣本外／走動式驗證，也未扣除交易成本、滑價、稅費及融券限制；不可視為可直接交易的策略績效。</span>
              </div>
            </div>
          </section>

          <section className="section">
            <h2 className="sectionTitle">今日結論：判斷理由</h2>
            <div className="cols">
              <div className="panel">
                <h2>支持判斷的證據</h2>
                {data.reasons.length ? data.reasons.map((item, index) => <div className="reason" key={index}>{item}</div>) : <div className="muted">資料不足，暫無可用理由。</div>}
              </div>
              <div className="panel">
                <h2>風險與解讀限制</h2>
                {data.cautions.length ? data.cautions.map((item, index) => <div className={`caution ${item.includes("三項訊號均偏空") ? "critical-risk" : ""}`} key={index}>{item}</div>) : <div className="muted">目前無額外警示。</div>}
              </div>
            </div>
          </section>

          <section className="section panel">
            <h2>資料來源與查核</h2>
            {data.sources.map((source) => (
              <div className="source" key={source.url}>
                <ExternalLink size={12} style={{ verticalAlign: "middle", marginRight: 7 }} />
                <a href={source.url} target="_blank" rel="noreferrer">{source.label}</a>
              </div>
            ))}
            <div className="disclaimer">資料更新時間可能受交易所公告時程、休市日及資料傳輸影響。各項指標必須先確認資料日期一致，才可比較。借券賣出餘額與融券餘額皆不能直接視為外資空單。</div>
          </section>
            </div>
          </details>
        </>
      ) : null}

      <footer className="footer">
        研究與教育用途。本網站依公開交易所資料整理籌碼訊號，不構成投資建議、買賣指示或報酬保證。外資是多個機構的合計，無法僅憑公開淨部位確認其個別交易目的。
        <br />台股外資籌碼監測中心｜歷史趨勢分析版
      </footer>
    </main>
  );
}
