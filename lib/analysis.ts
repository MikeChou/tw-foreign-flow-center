export type DirectionTone = "bullish" | "bearish" | "warning" | "neutral" | "unavailable";

export type HistoryMetric = {
  value?: number | null;
  asOf?: string | null;
};

export type HistoryPayload = {
  score?: number | null;
  foreignCashNetShares?: HistoryMetric;
  futuresNetOi?: HistoryMetric;
  securitiesLendingSellBalance?: HistoryMetric;
  marginShortBalance?: HistoryMetric;
  marketIndex?: HistoryMetric;
};

export type HistoryRow = {
  trade_date: string;
  overall: string;
  score: number | null;
  payload?: HistoryPayload;
};

export type AlignmentAnalysis = {
  title: string;
  detail: string;
  tone: DirectionTone;
};

export type MetricTrend = {
  count: number;
  required: number;
  fromDate: string | null;
  toDate: string | null;
  firstValue: number | null;
  latestValue: number | null;
  change: number | null;
  total: number | null;
  percentChange: number | null;
};

export type TrendMetricKey =
  | "foreignCashNetShares"
  | "futuresNetOi"
  | "securitiesLendingSellBalance"
  | "marginShortBalance"
  | "marketIndex";

function sign(value: number): -1 | 0 | 1 {
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

export function analyzeCashFuturesAlignment(
  cashValue: number | null,
  futuresValue: number | null,
): AlignmentAnalysis {
  if (cashValue === null || futuresValue === null ||
      !Number.isFinite(cashValue) || !Number.isFinite(futuresValue)) {
    return {
      title: "資料不足，暫不判讀",
      detail: "現貨或期貨其中一項缺少有效數值，無法比較兩種市場部位的方向。",
      tone: "unavailable",
    };
  }

  const cashSign = sign(cashValue);
  const futuresSign = sign(futuresValue);

  if (cashSign === 0 && futuresSign === 0) {
    return {
      title: "現貨與期貨均接近平衡",
      detail: "兩項指標都沒有呈現明確的正負方向，暫不形成偏多或偏空結論。",
      tone: "neutral",
    };
  }

  if (cashSign > 0 && futuresSign > 0) {
    return {
      title: "現貨與期貨方向一致：偏多",
      detail: "現貨呈淨買超，期貨未平倉呈淨多；兩項公開指標方向一致，但仍需累積連續資料確認。",
      tone: "bullish",
    };
  }

  if (cashSign < 0 && futuresSign < 0) {
    return {
      title: "現貨與期貨方向一致：偏空",
      detail: "現貨呈淨賣超，期貨未平倉呈淨空；兩項公開指標方向一致，但不代表所有外資機構採取相同策略。",
      tone: "bearish",
    };
  }

  if (cashSign > 0 && futuresSign < 0) {
    return {
      title: "方向背離：現貨偏多、期貨偏空",
      detail: "可能涉及避險或跨市場配置；不能僅憑這種組合判定外資轉空。",
      tone: "warning",
    };
  }

  if (cashSign < 0 && futuresSign > 0) {
    return {
      title: "方向背離：現貨偏空、期貨偏多",
      detail: "兩種市場部位方向不同，可能反映策略配置差異；不宜單獨解讀為反轉訊號。",
      tone: "warning",
    };
  }

  const cashText = cashSign > 0 ? "現貨偏多" : cashSign < 0 ? "現貨偏空" : "現貨接近平衡";
  const futuresText = futuresSign > 0 ? "期貨偏多" : futuresSign < 0 ? "期貨偏空" : "期貨接近平衡";
  return {
    title: "部分訊號中性，尚未完全一致",
    detail: `${cashText}；${futuresText}。其中一項接近平衡，應觀察後續變化。`,
    tone: "neutral",
  };
}

function metricValue(row: HistoryRow, key: TrendMetricKey): { date: string; value: number } | null {
  const metric = row.payload?.[key];
  const value = metric?.value;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return { date: metric?.asOf || row.trade_date, value };
}

export function summarizeMetricTrend(
  history: HistoryRow[],
  key: TrendMetricKey,
  required = 5,
): MetricTrend {
  // Collapse duplicate data dates so repeated snapshots of the same source date
  // are not mistaken for separate trading observations.
  const byDate = new Map<string, number>();
  for (const row of history) {
    const point = metricValue(row, key);
    if (point) byDate.set(point.date, point.value);
  }

  const points = [...byDate.entries()]
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
    .slice(-required)
    .map(([date, value]) => ({ date, value }));

  const first = points[0];
  const latest = points[points.length - 1];
  const change = points.length >= 2 && first && latest ? latest.value - first.value : null;
  const percentChange =
    points.length >= 2 && first && latest && first.value !== 0
      ? ((latest.value - first.value) / Math.abs(first.value)) * 100
      : null;

  return {
    count: points.length,
    required,
    fromDate: first?.date ?? null,
    toDate: latest?.date ?? null,
    firstValue: first?.value ?? null,
    latestValue: latest?.value ?? null,
    change,
    total: key === "foreignCashNetShares" && points.length > 0
      ? points.reduce((sum, point) => sum + point.value, 0)
      : null,
    percentChange: key === "marketIndex" ? percentChange : null,
  };
}

export function countRecentDirections(history: HistoryRow[], limit = 5) {
  const rows = history.slice(-limit).filter((row) => row.score !== null && Number.isFinite(row.score));
  return {
    count: rows.length,
    bullish: rows.filter((row) => (row.score ?? 0) >= 67).length,
    neutral: rows.filter((row) => (row.score ?? 0) > 33 && (row.score ?? 0) < 67).length,
    bearish: rows.filter((row) => (row.score ?? 0) <= 33).length,
  };
}
