export type DirectionTone = "bullish" | "bearish" | "warning" | "neutral" | "unavailable";

export type HistoryMetric = {
  value?: number | null;
  asOf?: string | null;
};

export type HistoryPayload = {
  score?: number | null;
  foreignCashNetShares?: HistoryMetric;
  otcForeignCashNetShares?: HistoryMetric;
  combinedForeignCashNetShares?: HistoryMetric;
  futuresNetOi?: HistoryMetric;
  securitiesLendingSellBalance?: HistoryMetric;
  marginShortBalance?: HistoryMetric;
  marketIndex?: HistoryMetric;
  otcMarketIndex?: HistoryMetric;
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
  | "otcForeignCashNetShares"
  | "combinedForeignCashNetShares"
  | "futuresNetOi"
  | "securitiesLendingSellBalance"
  | "marginShortBalance"
  | "marketIndex"
  | "otcMarketIndex";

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

/**
 * Detect repeated official index closes across distinct source dates.
 * Four or more consecutive identical daily closes are treated as suspect:
 * TWSE monthly FMTQIK payloads must be matched to each row's actual date.
 * Repeated snapshots of one source date are deduplicated before counting.
 */
export function hasRepeatedIndexCloseValues(
  history: HistoryRow[],
  minimumConsecutive = 4,
  key: "marketIndex" | "otcMarketIndex" = "marketIndex",
): boolean {
  const byDate = new Map<string, number>();
  for (const row of history) {
    const point = metricValue(row, key);
    if (point) byDate.set(point.date, point.value);
  }

  const points = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b));
  let previousValue: number | null = null;
  let consecutive = 0;

  for (const [, value] of points) {
    if (previousValue !== null && value === previousValue) consecutive += 1;
    else consecutive = 1;
    previousValue = value;
    if (consecutive >= minimumConsecutive) return true;
  }
  return false;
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
    percentChange: key === "marketIndex" || key === "otcMarketIndex" ? percentChange : null,
  };
}

export function countRecentDirections(history: HistoryRow[], limit = 5) {
  const rows = history.filter((row) => row.score !== null && Number.isFinite(row.score)).slice(-limit);
  return {
    count: rows.length,
    bullish: rows.filter((row) => (row.score ?? 0) >= 67).length,
    neutral: rows.filter((row) => (row.score ?? 0) > 33 && (row.score ?? 0) < 67).length,
    bearish: rows.filter((row) => (row.score ?? 0) <= 33).length,
  };
}


export type CorrelationPair = {
  date: string;
  signal: number;
  nextDayReturn: number;
};

export type CorrelationSummary = {
  key: string;
  label: string;
  count: number;
  minimumSamples: number;
  fromDate: string | null;
  toDate: string | null;
  coefficient: number | null;
};

type DatedValues = Map<string, number>;

function valuesByDate(history: HistoryRow[], key: TrendMetricKey): DatedValues {
  const values: DatedValues = new Map();
  for (const row of history) {
    const point = metricValue(row, key);
    if (point) values.set(point.date, point.value);
  }
  return values;
}

function pearsonCorrelation(pairs: Array<{ x: number; y: number }>): number | null {
  if (pairs.length < 2) return null;

  const meanX = pairs.reduce((sum, pair) => sum + pair.x, 0) / pairs.length;
  const meanY = pairs.reduce((sum, pair) => sum + pair.y, 0) / pairs.length;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;

  for (const pair of pairs) {
    const dx = pair.x - meanX;
    const dy = pair.y - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }

  if (varianceX === 0 || varianceY === 0) return null;
  return covariance / Math.sqrt(varianceX * varianceY);
}

/**
 * Match institutional flow observations and index returns by exact official
 * source dates. The forward-return relationships pair day-t signals with the
 * return from index date t to the next available index date.
 */
export function analyzeHistoricalRelationships(
  history: HistoryRow[],
  minimumSamples = 20,
): CorrelationSummary[] {
  const cash = valuesByDate(history, "foreignCashNetShares");
  const futures = valuesByDate(history, "futuresNetOi");
  const index = valuesByDate(history, "marketIndex");
  const indexDates = [...index.keys()].sort((a, b) => a.localeCompare(b));

  const contemporaneousCash: Array<{ date: string; x: number; y: number }> = [];
  const forwardCash: Array<{ date: string; x: number; y: number }> = [];
  const forwardFuturesChange: Array<{ date: string; x: number; y: number }> = [];

  for (let i = 1; i < indexDates.length; i += 1) {
    const previousDate = indexDates[i - 1];
    const date = indexDates[i];
    const previousIndex = index.get(previousDate);
    const currentIndex = index.get(date);
    if (previousIndex === undefined || currentIndex === undefined || previousIndex === 0) continue;

    const sameDayReturn = ((currentIndex - previousIndex) / previousIndex) * 100;
    const cashValue = cash.get(date);
    if (cashValue !== undefined) {
      contemporaneousCash.push({ date, x: cashValue, y: sameDayReturn });
    }

    const nextDate = indexDates[i + 1];
    if (!nextDate) continue;
    const nextIndex = index.get(nextDate);
    if (nextIndex === undefined || currentIndex === 0) continue;
    const nextDayReturn = ((nextIndex - currentIndex) / currentIndex) * 100;

    if (cashValue !== undefined) {
      forwardCash.push({ date, x: cashValue, y: nextDayReturn });
    }

    // Require futures observations on both exact adjacent index source dates.
    // This avoids treating a multi-day gap as a one-day position change.
    const previousFutures = futures.get(previousDate);
    const currentFutures = futures.get(date);
    if (previousFutures !== undefined && currentFutures !== undefined) {
      forwardFuturesChange.push({
        date,
        x: currentFutures - previousFutures,
        y: nextDayReturn,
      });
    }
  }

  const summaries = [
    {
      key: "same-day-cash",
      label: "外資現貨淨買賣 × 大盤當日報酬",
      pairs: contemporaneousCash,
    },
    {
      key: "next-day-cash",
      label: "外資現貨淨買賣 × 大盤下一筆指數資料日報酬",
      pairs: forwardCash,
    },
    {
      key: "next-day-futures-change",
      label: "台指期淨未平倉變化 × 大盤下一筆指數資料日報酬",
      pairs: forwardFuturesChange,
    },
  ];

  return summaries.map((summary) => {
    const pairs = summary.pairs;
    const enough = pairs.length >= minimumSamples;
    return {
      key: summary.key,
      label: summary.label,
      count: pairs.length,
      minimumSamples,
      fromDate: pairs[0]?.date ?? null,
      toDate: pairs[pairs.length - 1]?.date ?? null,
      coefficient: enough
        ? pearsonCorrelation(pairs.map((pair) => ({ x: pair.x, y: pair.y })))
        : null,
    };
  });
}


export type AlignedSignalBacktest = {
  count: number;
  minimumSamples: number;
  wins: number;
  losses: number;
  unchanged: number;
  winRate: number | null;
  averageStrategyReturnPct: number | null;
  compoundedStrategyReturnPct: number | null;
  fromDate: string | null;
  toDate: string | null;
};

/**
 * Illustrative in-sample test:
 * use only same-date cash and futures signals that agree, then score the
 * next available index observation. A bullish signal is long; a bearish
 * signal is short. No signal is created for mixed/zero/missing inputs.
 *
 * Performance statistics are withheld until the configured sample floor.
 * This is not a production trading strategy and excludes costs/slippage.
 */
export function backtestAlignedCashFuturesSignals(
  history: HistoryRow[],
  minimumSamples = 20,
): AlignedSignalBacktest {
  const cash = valuesByDate(history, "foreignCashNetShares");
  const futures = valuesByDate(history, "futuresNetOi");
  const index = valuesByDate(history, "marketIndex");
  const indexDates = [...index.keys()].sort((a, b) => a.localeCompare(b));

  let wins = 0;
  let losses = 0;
  let unchanged = 0;
  let strategyReturnTotal = 0;
  let compounded = 1;
  const signalDates: string[] = [];
  let compoundValid = true;

  for (let i = 0; i < indexDates.length - 1; i += 1) {
    const date = indexDates[i];
    const nextDate = indexDates[i + 1];
    const cashValue = cash.get(date);
    const futuresValue = futures.get(date);
    const currentIndex = index.get(date);
    const nextIndex = index.get(nextDate);

    if (
      cashValue === undefined ||
      futuresValue === undefined ||
      currentIndex === undefined ||
      nextIndex === undefined ||
      currentIndex === 0
    ) continue;

    const cashDirection = sign(cashValue);
    const futuresDirection = sign(futuresValue);
    if (cashDirection === 0 || cashDirection !== futuresDirection) continue;

    const nextReturn = ((nextIndex - currentIndex) / currentIndex) * 100;
    const strategyReturn = cashDirection * nextReturn;
    signalDates.push(date);
    strategyReturnTotal += strategyReturn;

    if (strategyReturn > 0) wins += 1;
    else if (strategyReturn < 0) losses += 1;
    else unchanged += 1;

    const growthFactor = 1 + strategyReturn / 100;
    if (growthFactor <= 0) compoundValid = false;
    else if (compoundValid) compounded *= growthFactor;
  }

  const count = signalDates.length;
  const evaluable = wins + losses;
  const enough = count >= minimumSamples;

  return {
    count,
    minimumSamples,
    wins,
    losses,
    unchanged,
    winRate: enough && evaluable > 0 ? wins / evaluable : null,
    averageStrategyReturnPct: enough && count > 0 ? strategyReturnTotal / count : null,
    compoundedStrategyReturnPct: enough && count > 0 && compoundValid
      ? (compounded - 1) * 100
      : null,
    fromDate: signalDates[0] ?? null,
    toDate: signalDates[signalDates.length - 1] ?? null,
  };
}


export type SixIndicatorCorrelationSummary = {
  key: string;
  indicator: string;
  benchmark: "加權指數" | "櫃買指數";
  horizon: "同日報酬" | "下一交易日報酬" | "未來5交易日報酬";
  count: number;
  minimumSamples: number;
  fromDate: string | null;
  toDate: string | null;
  pearson: number | null;
  spearman: number | null;
};

type IndicatorDefinition = {
  key: TrendMetricKey;
  label: string;
  useDailyChange: boolean;
};

type ReturnHorizon = {
  key: "same-day" | "next-session" | "five-session";
  label: SixIndicatorCorrelationSummary["horizon"];
  offset: number;
};

const sixIndicators: IndicatorDefinition[] = [
  { key: "foreignCashNetShares", label: "外資現貨買賣超（上市）", useDailyChange: false },
  { key: "otcForeignCashNetShares", label: "外資現貨買賣超（上櫃）", useDailyChange: false },
  { key: "combinedForeignCashNetShares", label: "外資現貨買賣超（上市＋上櫃）", useDailyChange: false },
  { key: "futuresNetOi", label: "外資臺股期貨淨未平倉每日變化", useDailyChange: true },
  { key: "securitiesLendingSellBalance", label: "全市場借券賣出餘額每日變化", useDailyChange: true },
  { key: "marginShortBalance", label: "上市市場融券餘額每日變化", useDailyChange: true },
];

const returnHorizons: ReturnHorizon[] = [
  { key: "same-day", label: "同日報酬", offset: 0 },
  { key: "next-session", label: "下一交易日報酬", offset: 1 },
  { key: "five-session", label: "未來5交易日報酬", offset: 5 },
];

function rankAverage(values: number[]): number[] {
  const sorted = values.map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  let cursor = 0;
  while (cursor < sorted.length) {
    let end = cursor + 1;
    while (end < sorted.length && sorted[end].value === sorted[cursor].value) end += 1;
    // Ranks are one-based; tied observations receive the average occupied rank.
    const averageRank = ((cursor + 1) + end) / 2;
    for (let i = cursor; i < end; i += 1) ranks[sorted[i].index] = averageRank;
    cursor = end;
  }
  return ranks;
}

function spearmanCorrelation(pairs: Array<{ x: number; y: number }>): number | null {
  if (pairs.length < 2) return null;
  const xRanks = rankAverage(pairs.map((pair) => pair.x));
  const yRanks = rankAverage(pairs.map((pair) => pair.y));
  return pearsonCorrelation(pairs.map((_, index) => ({ x: xRanks[index], y: yRanks[index] })));
}

function metricSeries(history: HistoryRow[], key: TrendMetricKey): DatedValues {
  return valuesByDate(history, key);
}

/**
 * Compare all six requested flow/position indicators with both official
 * market benchmarks for same-day, next-session and five-session returns.
 *
 * Position/balance measures use the exact trading-day change rather than
 * their absolute level. Every pair is matched by source date; no forward-fill
 * or date substitution is used. Return horizons are counted in actual index
 * observations (trading sessions), not calendar days.
 */
export function analyzeSixIndicatorIndexRelationships(
  history: HistoryRow[],
  minimumSamples = 20,
): SixIndicatorCorrelationSummary[] {
  const benchmarks = [
    { key: "marketIndex" as const, label: "加權指數" as const },
    { key: "otcMarketIndex" as const, label: "櫃買指數" as const },
  ];

  const output: SixIndicatorCorrelationSummary[] = [];
  const allSignalSeries = new Map<TrendMetricKey, DatedValues>();
  for (const definition of sixIndicators) {
    allSignalSeries.set(definition.key, metricSeries(history, definition.key));
  }

  for (const benchmark of benchmarks) {
    const index = metricSeries(history, benchmark.key);
    const indexDates = [...index.keys()].sort((a, b) => a.localeCompare(b));

    for (const indicator of sixIndicators) {
      const signal = allSignalSeries.get(indicator.key) ?? new Map<string, number>();
      for (const horizon of returnHorizons) {
        const pairs: Array<{ date: string; x: number; y: number }> = [];

        for (let i = 1; i < indexDates.length; i += 1) {
          const signalDate = indexDates[i];
          const previousDate = indexDates[i - 1];
          const currentIndex = index.get(signalDate);
          const previousIndex = index.get(previousDate);
          const futureIndex = index.get(indexDates[i + horizon.offset]);
          if (
            currentIndex === undefined ||
            previousIndex === undefined ||
            futureIndex === undefined ||
            previousIndex <= 0 ||
            currentIndex <= 0
          ) continue;

          const currentSignal = signal.get(signalDate);
          if (currentSignal === undefined) continue;
          let signalValue = currentSignal;

          if (indicator.useDailyChange) {
            const previousSignal = signal.get(previousDate);
            if (previousSignal === undefined) continue;
            signalValue = currentSignal - previousSignal;
          }

          const returnPct = ((futureIndex - (horizon.offset === 0 ? previousIndex : currentIndex))
            / (horizon.offset === 0 ? previousIndex : currentIndex)) * 100;
          pairs.push({ date: signalDate, x: signalValue, y: returnPct });
        }

        const enough = pairs.length >= minimumSamples;
        output.push({
          key: `${benchmark.key}:${indicator.key}:${horizon.key}`,
          indicator: indicator.label,
          benchmark: benchmark.label,
          horizon: horizon.label,
          count: pairs.length,
          minimumSamples,
          fromDate: pairs[0]?.date ?? null,
          toDate: pairs[pairs.length - 1]?.date ?? null,
          pearson: enough ? pearsonCorrelation(pairs.map(({ x, y }) => ({ x, y }))) : null,
          spearman: enough ? spearmanCorrelation(pairs.map(({ x, y }) => ({ x, y }))) : null,
        });
      }
    }
  }

  return output;
}
