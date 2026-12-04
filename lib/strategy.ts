import type {
  ForeignFlowBreadth,
  ForeignMarketFlowSnapshot,
  ForeignSectorFlow,
  ForeignStockFlow,
  QuoteIssueReason,
  UnmatchedQuoteStock,
} from "@/lib/market";

type StrategyMetric = {
  value: number | null;
  asOf: string | null;
};

export type StrategyConfidence = "low" | "medium" | "high" | "unavailable";
export type StrategyTone = "bullish" | "bearish" | "warning" | "neutral" | "unavailable";

export type StrategyCard = {
  id: "directional" | "hedging" | "rotation";
  title: string;
  headline: string;
  tone: StrategyTone;
  confidence: StrategyConfidence;
  evidence: string[];
  alternativeExplanations: string[];
  watchNext: string[];
};

type HistoricalRankedStock = Pick<ForeignStockFlow,"market"|"code"|"name"|"industry"|"netShares">;
type HistoricalMarketFlow = {
  market:"上市"|"上櫃";
  asOf:string|null;
  topBuys:HistoricalRankedStock[];
  topSells:HistoricalRankedStock[];
  unmatchedStocks?:UnmatchedQuoteStock[];
  pricedStockCodes?:string[];
};

export type StrategyHistoryRow = {
  trade_date: string;
  payload?: {
    combinedForeignCashNetShares?: { value?: number | null; asOf?: string | null };
    foreignCashNetShares?: { value?: number | null; asOf?: string | null };
    foreignFlowBreadth?: { asOf?: string | null };
    foreignSectorFlows?: ForeignSectorFlow[];
    foreignMarketFlows?: HistoricalMarketFlow[];
  };
};

export type PersistentSector = {
  industry: string;
  observedDays: number;
  positiveDays: number;
  negativeDays: number;
  positiveRatio: number;
  rankingBasis: "estimated-net-flow" | "net-buy-breadth";
  cumulativeEstimatedNetAmount: number | null;
};

export type RecurringStock = {
  market: "上市" | "上櫃";
  code: string;
  name: string;
  industry: string;
  buyAppearances: number;
  sellAppearances: number;
  observedDays: number;
  latestNetShares: number;
  latestObservedDate: string;
};

export type QuoteIssueHistory = {
  market: "上市" | "上櫃";
  code: string;
  name: string;
  industry: string;
  occurrenceDays: number;
  observedDays: number;
  firstSeenDate: string;
  lastSeenDate: string;
  latestNetShares: number;
  reasonCode: QuoteIssueReason;
  reason: string;
  currentlyUnmatched: boolean;
  resolutionStatus: "still-unmatched" | "recovered" | "not-observed";
};

export type PersistenceResearch = {
  storedSectorDays: number;
  sectorObservedDays: number;
  inflowSectors: PersistentSector[];
  outflowSectors: PersistentSector[];
  marketObservedDays: Array<{ market: "上市" | "上櫃"; observedDays: number }>;
  recurringBuys: RecurringStock[];
  recurringSells: RecurringStock[];
  quoteIssues: QuoteIssueHistory[];
};

export type StrategyBrief = {
  cards: StrategyCard[];
  topSectors: ForeignSectorFlow[];
  weakSectors: ForeignSectorFlow[];
  sectorRankingBasis: "estimated-net-flow" | "net-buy-breadth" | "unavailable";
  persistence: PersistenceResearch;
  topBuys: ForeignStockFlow[];
  topSells: ForeignStockFlow[];
};

function confidenceForContinuity(signs: number[]): StrategyConfidence {
  const valid = signs.filter((value) => value !== 0);
  if (valid.length < 3) return "low";
  const positive = valid.filter((value) => value > 0).length;
  const negative = valid.filter((value) => value < 0).length;
  const dominant = Math.max(positive, negative) / valid.length;
  if (valid.length >= 10 && dominant >= 0.8) return "high";
  if (valid.length >= 5 && dominant >= 0.7) return "medium";
  return "low";
}

function latestFlowSigns(
  history: StrategyHistoryRow[],
  currentValue: number | null,
  currentDate: string | null,
): number[] {
  // Use each official source date once. A live dashboard snapshot may also
  // already exist in Supabase history; the current value replaces that date.
  const bySourceDate = new Map<string, number>();
  for (const row of history) {
    const metric = row.payload?.combinedForeignCashNetShares;
    const value = metric?.value;
    const date = metric?.asOf || row.trade_date;
    if (typeof value === "number" && Number.isFinite(value) && date) {
      bySourceDate.set(date, value);
    }
  }
  if (currentValue !== null && Number.isFinite(currentValue) && currentDate) {
    bySourceDate.set(currentDate, currentValue);
  }
  return [...bySourceDate.entries()]
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
    .slice(-20)
    .map(([, value]) => value > 0 ? 1 : value < 0 ? -1 : 0);
}

function formatPct(value: number | null, digits = 1) {
  return value === null ? "資料不足" : `${(value * 100).toFixed(digits)}%`;
}

function directionalCard(
  cash: StrategyMetric,
  breadth: ForeignFlowBreadth | null | undefined,
  history: StrategyHistoryRow[],
): StrategyCard {
  const value = cash.value;
  if (value === null || !breadth || breadth.stockCount === 0 || breadth.netBuyRatio === null || breadth.netSellRatio === null) {
    const marketEvidence = breadth?.markets?.length
      ? breadth.markets.map((market) =>
          market.flowStatus === "unavailable"
            ? `${market.market}：官方外資資料來源未取得；無法計算此市場的個股檔數與買賣廣度。`
            : market.flowStatus === "empty"
              ? `${market.market}（${market.asOf ?? "日期未取得"}）：來源已有回應，但沒有有效普通股資料。`
              : `${market.market}（${market.asOf ?? "日期未取得"}）：${market.stockCount} 檔，淨買超 ${market.netBuyStocks} 檔、淨賣超 ${market.netSellStocks} 檔，淨買賣超 ${market.netShares.toLocaleString("zh-TW")} 股。`
        )
      : ["尚未取得上市或上櫃完整個股買賣超資料。"];
    return {
      id: "directional",
      title: "方向性布局",
      headline: breadth?.markets?.some((market) => market.stockCount > 0)
        ? "上市與上櫃資料日期未對齊，先分市場研判"
        : "個股廣度資料不足，暫不辨識",
      tone: breadth?.markets?.some((market) => market.stockCount > 0) ? "warning" : "unavailable",
      confidence: breadth?.markets?.some((market) => market.stockCount > 0) ? "low" : "unavailable",
      evidence: marketEvidence,
      alternativeExplanations: [
        "兩市場日期未一致時，不能把不同交易日的買賣超加總成全市場結論。",
        "外陸資是多家機構彙總資料，無法辨識不同外資機構彼此相反的交易。",
      ],
      watchNext: ["待上市與上櫃資料日期一致後，再合併計算全市場買賣廣度。", "累積至少三至五個不同交易日後，再判斷買賣方向是否持續。"],
    };
  }

  const buyRatio = breadth.netBuyRatio;
  const sellRatio = breadth.netSellRatio;
  const signs = latestFlowSigns(history, value, cash.asOf);
  const confidence = confidenceForContinuity(signs);
  const netLabel = value > 0 ? "全體外陸資淨買超" : value < 0 ? "全體外陸資淨賣超" : "全體外陸資接近平衡";
  let headline = "個股分化，較像選擇性布局";
  let tone: StrategyTone = "neutral";
  if (value > 0 && buyRatio >= 0.6) {
    headline = "廣泛型買進布局訊號";
    tone = "bullish";
  } else if (value < 0 && sellRatio >= 0.6) {
    headline = "廣泛型賣出訊號";
    tone = "bearish";
  } else if (value > 0 && sellRatio >= 0.55) {
    headline = "少數股票主導淨買超";
    tone = "warning";
  } else if (value < 0 && buyRatio >= 0.55) {
    headline = "少數股票主導淨賣超";
    tone = "warning";
  }

  return {
    id: "directional",
    title: "方向性布局",
    headline,
    tone,
    confidence,
    evidence: [
      `${netLabel} ${Math.abs(value).toLocaleString("zh-TW")} 股。`,
      `上市＋上櫃有效普通股 ${breadth.stockCount.toLocaleString("zh-TW")} 檔；淨買超 ${breadth.netBuyStocks} 檔（${formatPct(buyRatio)}），淨賣超 ${breadth.netSellStocks} 檔（${formatPct(sellRatio)}）。`,
      `可用連續方向樣本：${signs.length} 個交易日；目前可信程度：${confidence === "low" ? "低，仍需累積" : confidence === "medium" ? "中，初步連續性" : "高，方向較一致"}。`,
    ],
    alternativeExplanations: [
      "單日淨買賣可能受大型權值股、指數調整、ETF 申贖或單一事件影響，不能直接當作整體長期看法。",
      "外陸資是彙總資料，無法辨識不同外資機構彼此相反的交易。",
    ],
    watchNext: [
      "觀察同方向是否延續至少三至五個交易日。",
      "查看淨買賣超前列個股是否持續重複出現，而不只是單日排名。",
    ],
  };
}

function hedgingCard(cash: StrategyMetric, futures: StrategyMetric): StrategyCard {
  if (cash.value === null || futures.value === null || !cash.asOf || cash.asOf !== futures.asOf) {
    const marketCashNotAligned = cash.value === null && !cash.asOf;
    return {
      id: "hedging",
      title: "避險與對沖",
      headline: marketCashNotAligned
        ? "上市與上櫃現貨日期尚未對齊，暫不合併比較期貨"
        : "現貨與期貨日期未對齊，暫不判讀",
      tone: "unavailable",
      confidence: "unavailable",
      evidence: [
        `現貨合併資料日期：${cash.asOf ?? "尚未形成合併日期"}；期貨資料日期：${futures.asOf ?? "未取得"}。`,
      ],
      alternativeExplanations: ["資料日期不同時，方向差異可能只是發布時間差，不能當成避險訊號。"],
      watchNext: ["待上市、上櫃及期貨資料日期相同後，再比較市場部位方向。"],
    };
  }

  const cashSign = cash.value > 0 ? 1 : cash.value < 0 ? -1 : 0;
  const futuresSign = futures.value > 0 ? 1 : futures.value < 0 ? -1 : 0;
  if (cashSign !== 0 && futuresSign !== 0 && cashSign !== futuresSign) {
    return {
      id: "hedging",
      title: "避險與對沖",
      headline: "現貨與期貨方向背離：存在避險／跨市場配置可能",
      tone: "warning",
      confidence: "low",
      evidence: [
        `上市＋上櫃現貨淨買賣超：${cash.value.toLocaleString("zh-TW")} 股。`,
        `臺股期貨未平倉淨額：${futures.value.toLocaleString("zh-TW")} 口。`,
        `兩項資料日期一致：${cash.asOf}。`,
      ],
      alternativeExplanations: [
        "方向背離可能是現貨持有搭配期貨避險，也可能是套利、跨市場配置或不同投資人部位互相抵銷。",
        "期貨淨未平倉是部位存量，不等於當日新增加的空單或多單。",
      ],
      watchNext: [
        "追蹤期貨淨未平倉相較前一交易日的變化。",
        "確認現貨買賣超是否集中於特定個股或產業。",
      ],
    };
  }

  if (cashSign === 0 || futuresSign === 0) {
    return {
      id: "hedging",
      title: "避險與對沖",
      headline: "其中一項方向接近平衡，暫無明確組合",
      tone: "neutral",
      confidence: "low",
      evidence: [`上市＋上櫃現貨：${cash.value.toLocaleString("zh-TW")} 股；期貨淨未平倉：${futures.value.toLocaleString("zh-TW")} 口。`],
      alternativeExplanations: ["單一市場接近平衡，可能是換倉、短期調整或不同機構交易互相抵銷。"],
      watchNext: ["觀察下一交易日兩種部位是否形成持續方向。"],
    };
  }

  return {
    id: "hedging",
    title: "避險與對沖",
    headline: cashSign > 0 ? "現貨與期貨同向偏多" : "現貨與期貨同向偏空",
    tone: cashSign > 0 ? "bullish" : "bearish",
    confidence: "low",
    evidence: [
      `現貨淨買賣超：${cash.value.toLocaleString("zh-TW")} 股。`,
      `臺股期貨未平倉淨額：${futures.value.toLocaleString("zh-TW")} 口。`,
      `兩項資料日期一致：${cash.asOf}。`,
    ],
    alternativeExplanations: ["同向只能說明公開的兩項部位方向一致，不能證明沒有其他選擇權、海外期貨或個股避險部位。"],
    watchNext: ["比較期貨淨未平倉的日變化，並追蹤現貨是否持續同方向。"],
  };
}

function rotationCard(sectors: ForeignSectorFlow[], breadth: ForeignFlowBreadth | null | undefined, marketFlows: ForeignMarketFlowSnapshot[], history: StrategyHistoryRow[]): {
  card: StrategyCard;
  topSectors: ForeignSectorFlow[];
  weakSectors: ForeignSectorFlow[];
  rankingBasis: "estimated-net-flow" | "net-buy-breadth" | "unavailable";
} {
  if (!sectors.length || !breadth || breadth.stockCount === 0) {
    const marketEvidence = marketFlows.flatMap((market) => {
      const leaders = market.sectors.slice(0, 3).map((sector) =>
        `${sector.industry}：${sector.netBuyCount}/${sector.stockCount} 檔淨買超；${sector.netShares.toLocaleString("zh-TW")} 股。`
      );
      const marketSummary = market.flowStatus === "unavailable"
        ? `${market.market}：官方外資資料來源未取得，暫不計算個股或產業排名。`
        : market.flowStatus === "empty"
          ? `${market.market}（資料日 ${market.asOf ?? "未取得"}）：來源有回應，但沒有有效普通股資料。`
          : `${market.market}（資料日 ${market.asOf ?? "未取得"}）：${market.stockCount} 檔有效個股，已分類 ${market.industryClassifiedCount} 檔。`;
      return [marketSummary, ...(market.flowStatus === "available" ? leaders : [])];
    });
    return {
      card: {
        id: "rotation",
        title: "產業輪動與個股選擇",
        headline: marketFlows.some((market) => market.stockCount > 0)
          ? "兩市場資料日期未對齊，產業分布先分開觀察"
          : "尚無足夠個股產業資料",
        tone: marketFlows.some((market) => market.stockCount > 0) ? "warning" : "unavailable",
        confidence: marketFlows.some((market) => market.stockCount > 0) ? "low" : "unavailable",
        evidence: marketEvidence.length ? marketEvidence : ["尚未取得上市或上櫃個股資料與產業分類。"],
        alternativeExplanations: [
          "單一市場的單日產業排名不等於全市場產業輪動。",
          "資料日期不同時，不能把上市與上櫃產業流量直接相加。",
        ],
        watchNext: ["待兩市場資料日期對齊後，再建立跨市場產業排名。", "觀察同一產業是否連續多日獲得外資淨買超。"],
      },
      topSectors:[],
      weakSectors:[],
      rankingBasis:"unavailable",
    };
  }

  const eligibleSectors = [...sectors].filter(sector=>sector.stockCount>=2);
  const pricedSectors = eligibleSectors.filter(sector=>sector.estimatedNetAmount!==null);
  // Do not rank one subset by estimated money and silently drop low-coverage
  // industries. Use estimated amounts only when every eligible sector is comparable.
  const hasEstimatedValues = eligibleSectors.length > 0 && pricedSectors.length === eligibleSectors.length;
  const rankingBasis = hasEstimatedValues ? "estimated-net-flow" as const : "net-buy-breadth" as const;
  const comparableSectors = hasEstimatedValues ? pricedSectors : eligibleSectors;
  const topSectors = comparableSectors
    .filter(sector=>hasEstimatedValues
      ? (sector.estimatedNetAmount ?? 0) > 0
      : sector.netBuyCount > sector.netSellCount)
    .sort((a,b)=>hasEstimatedValues
      ? (b.estimatedNetAmount ?? 0)-(a.estimatedNetAmount ?? 0)
      : b.netBuyRatio-a.netBuyRatio)
    .slice(0,3);
  const weakSectors = comparableSectors
    .filter(sector=>hasEstimatedValues
      ? (sector.estimatedNetAmount ?? 0) < 0
      : sector.netSellCount > sector.netBuyCount)
    .sort((a,b)=>hasEstimatedValues
      ? (a.estimatedNetAmount ?? 0)-(b.estimatedNetAmount ?? 0)
      : a.netBuyRatio-b.netBuyRatio)
    .slice(0,3);
  const historicalSectorDates = new Set(
    history
      .filter((row)=>Array.isArray(row.payload?.foreignSectorFlows) && row.payload!.foreignSectorFlows!.some((sector)=>sector.market === "合併"))
      .map((row)=>row.payload?.foreignFlowBreadth?.asOf || row.trade_date)
      .filter((date)=>Boolean(date) && date !== breadth?.asOf)
  );
  const historicalSectorDays=historicalSectorDates.size;
  const marketStockCount=marketFlows.reduce((sum,market)=>sum+market.stockCount,0);
  const marketPricedCount=marketFlows.reduce((sum,market)=>sum+market.pricedStockCount,0);
  const quoteCoverage=marketStockCount>0?marketPricedCount/marketStockCount:null;
  const quoteCoverageReady=quoteCoverage!==null && quoteCoverage>=0.98;

  const topEvidence=topSectors.length
    ? topSectors.map(sector=>`${sector.industry}（${sector.netBuyCount}/${sector.stockCount} 檔淨買超；${hasEstimatedValues ? `估算淨流入 ${Math.round(sector.estimatedNetAmount ?? 0).toLocaleString("zh-TW")} 元` : `淨買超家數較多，買超比 ${formatPct(sector.netBuyRatio)}`}）`)
    : ["目前沒有符合條件的明確淨流入／淨買超產業。"];
  const weakEvidence=weakSectors.length
    ? weakSectors.map(sector=>`${sector.industry}（${sector.netSellCount}/${sector.stockCount} 檔淨賣超；${hasEstimatedValues ? `估算淨流出 ${Math.round(Math.abs(sector.estimatedNetAmount ?? 0)).toLocaleString("zh-TW")} 元` : `淨賣超家數較多，買超比 ${formatPct(sector.netBuyRatio)}`}）`)
    : ["目前沒有符合條件的明確淨流出／淨賣超產業。"];
  return {
    card:{
      id:"rotation",
      title:"產業輪動與個股選擇",
      headline:topSectors.length>0 && weakSectors.length>0
        ? "產業出現分化：部分產業淨流入、部分產業淨流出"
        : topSectors.length>0
          ? (hasEstimatedValues ? "部分產業出現估算淨流入" : "部分產業淨買超家數較多")
          : weakSectors.length>0
            ? (hasEstimatedValues ? "多數可估算產業呈淨流出" : "部分產業淨賣超家數較多")
            : "產業買賣分布尚未形成明確方向",
      tone:topSectors.length>0 && weakSectors.length>0?"warning":weakSectors.length>0?"bearish":"neutral",
      confidence:historicalSectorDays>=5 && quoteCoverageReady?"medium":"low",
      evidence:[
        "相對淨流入／買超較多：",
        ...topEvidence,
        "相對淨流出／賣超較多：",
        ...weakEvidence,
        `排名依據：${hasEstimatedValues ? "同日收盤價乘淨買賣股數的估算金額" : "淨買賣超家數廣度；尚未取得足夠的同日價格覆蓋"}。`,
        `過去已存檔產業資料日（不含本日）：${historicalSectorDays} 個不同資料日。`,
        quoteCoverage===null
          ? "目前沒有可計算的價量配對覆蓋率。"
          : `上市＋上櫃同日價量配對：${marketPricedCount}/${marketStockCount} 檔（${(quoteCoverage*100).toFixed(2)}%）。`,
      ],
      alternativeExplanations:[
        "單日產業排名可能受大型股或單一事件左右，不等於資金已持續轉入該產業。",
        "估算淨流入是以淨買賣股數乘收盤價近似，不是交易所公布的外資實際成交金額。",
      ],
      watchNext:[
        "觀察前三名產業是否連續多日維持淨買超。",
        "比對產業中個股的外資買賣超、成交量與股價反應是否一致。",
      ],
    },
    topSectors,
    weakSectors,
    rankingBasis,
  };
}

function buildPersistenceResearch(input:{
  history: StrategyHistoryRow[];
  currentDate: string | null;
  currentSectors: ForeignSectorFlow[];
  currentMarkets: ForeignMarketFlowSnapshot[];
}): PersistenceResearch {
  // Keep a single combined industry snapshot per official market date.
  const sectorByDate = new Map<string, ForeignSectorFlow[]>();
  for (const row of input.history) {
    const sourceDate = row.payload?.foreignFlowBreadth?.asOf || row.trade_date;
    const combined = (row.payload?.foreignSectorFlows ?? []).filter((sector) => sector.market === "合併");
    if (sourceDate && combined.length) sectorByDate.set(sourceDate, combined);
  }
  const storedSectorDays = [...sectorByDate.keys()]
    .filter((date) => date !== input.currentDate)
    .sort((a,b)=>a.localeCompare(b))
    .slice(-20)
    .length;
  if (input.currentDate && input.currentSectors.length) {
    sectorByDate.set(input.currentDate, input.currentSectors.filter((sector) => sector.market === "合併"));
  }

  const sectorDates = [...sectorByDate.keys()].sort((a,b)=>a.localeCompare(b)).slice(-20);
  const sectorsByIndustry = new Map<string, ForeignSectorFlow[]>();
  for (const date of sectorDates) {
    for (const sector of sectorByDate.get(date) ?? []) {
      const observations = sectorsByIndustry.get(sector.industry) ?? [];
      observations.push(sector);
      sectorsByIndustry.set(sector.industry, observations);
    }
  }

  const inflowSectors: PersistentSector[] = [];
  const outflowSectors: PersistentSector[] = [];
  for (const [industry, observations] of sectorsByIndustry.entries()) {
    if (observations.length < 3) continue;
    const completeAmounts = observations.every((item)=>item.estimatedNetAmount !== null);
    const positiveDays = observations.filter((item)=>completeAmounts
      ? (item.estimatedNetAmount ?? 0) > 0
      : item.netBuyCount > item.netSellCount).length;
    const negativeDays = observations.filter((item)=>completeAmounts
      ? (item.estimatedNetAmount ?? 0) < 0
      : item.netSellCount > item.netBuyCount).length;
    const positiveRatio = positiveDays / observations.length;
    const summary: PersistentSector = {
      industry,
      observedDays: observations.length,
      positiveDays,
      negativeDays,
      positiveRatio,
      rankingBasis: completeAmounts ? "estimated-net-flow" : "net-buy-breadth",
      cumulativeEstimatedNetAmount: completeAmounts
        ? observations.reduce((sum,item)=>sum+(item.estimatedNetAmount ?? 0),0)
        : null,
    };
    if (positiveDays >= Math.ceil(observations.length * 0.6)) inflowSectors.push(summary);
    if (negativeDays >= Math.ceil(observations.length * 0.6)) outflowSectors.push(summary);
  }

  const sectorSort = (a: PersistentSector, b: PersistentSector) =>
    b.positiveRatio-a.positiveRatio || b.positiveDays-a.positiveDays;
  inflowSectors.sort(sectorSort);
  outflowSectors.sort((a,b)=>a.positiveRatio-b.positiveRatio || b.negativeDays-a.negativeDays);

  // For stock continuity, rank-list appearances are counted by distinct source date
  // and separately by market. Absence from the top 100 does not mean no trading occurred.
  const marketDateRows = new Map<"上市"|"上櫃", Map<string, HistoricalMarketFlow>>();
  for (const row of input.history) {
    for (const market of row.payload?.foreignMarketFlows ?? []) {
      if (!market.asOf) continue;
      const byDate = marketDateRows.get(market.market) ?? new Map<string, HistoricalMarketFlow>();
      byDate.set(market.asOf, market);
      marketDateRows.set(market.market, byDate);
    }
  }
  for (const market of input.currentMarkets) {
    if (!market.asOf) continue;
    const byDate = marketDateRows.get(market.market) ?? new Map<string, HistoricalMarketFlow>();
    byDate.set(market.asOf, market);
    marketDateRows.set(market.market, byDate);
  }

  const marketObservedDays: PersistenceResearch["marketObservedDays"] = [];
  const stockStats = new Map<string, {
    market:"上市"|"上櫃";
    code:string;
    name:string;
    industry:string;
    buyDates:Set<string>;
    sellDates:Set<string>;
    latestNetShares:number;
    latestObservedDate:string;
  }>();

  for (const market of ["上市","上櫃"] as const) {
    const byDate = marketDateRows.get(market) ?? new Map<string,ForeignMarketFlowSnapshot>();
    const dates = [...byDate.keys()].sort((a,b)=>a.localeCompare(b)).slice(-20);
    marketObservedDays.push({market,observedDays:dates.length});
    for (const date of dates) {
      const snapshot = byDate.get(date);
      if (!snapshot) continue;
      for (const [direction,stocks] of [
        ["buy",snapshot.topBuys],
        ["sell",snapshot.topSells],
      ] as const) {
        for (const stock of stocks) {
          const key = `${market}:${stock.code}`;
          const stat = stockStats.get(key) ?? {
            market,code:stock.code,name:stock.name,industry:stock.industry,
            buyDates:new Set<string>(),sellDates:new Set<string>(),
            latestNetShares:stock.netShares,latestObservedDate:date,
          };
          if (direction === "buy") stat.buyDates.add(date);
          else stat.sellDates.add(date);
          if (date >= stat.latestObservedDate) {
            stat.latestObservedDate = date;
            stat.latestNetShares = stock.netShares;
            stat.name = stock.name;
            stat.industry = stock.industry;
          }
          stockStats.set(key,stat);
        }
      }
    }
  }

  const recurring: RecurringStock[] = [...stockStats.values()].map((item)=>{
    const observedDays = marketObservedDays.find((m)=>m.market===item.market)?.observedDays ?? 0;
    return {
      market:item.market,
      code:item.code,
      name:item.name,
      industry:item.industry,
      buyAppearances:item.buyDates.size,
      sellAppearances:item.sellDates.size,
      observedDays,
      latestNetShares:item.latestNetShares,
      latestObservedDate:item.latestObservedDate,
    };
  });
  const recurringBuys = recurring
    .filter((item)=>item.observedDays>=3 && item.buyAppearances>=2 && item.buyAppearances>item.sellAppearances)
    .sort((a,b)=>b.buyAppearances-a.buyAppearances || a.sellAppearances-b.sellAppearances)
    .slice(0,10);
  const recurringSells = recurring
    .filter((item)=>item.observedDays>=3 && item.sellAppearances>=2 && item.sellAppearances>item.buyAppearances)
    .sort((a,b)=>b.sellAppearances-a.sellAppearances || a.buyAppearances-b.buyAppearances)
    .slice(0,10);

  // Track quote gaps over distinct source dates. A gap is only marked recovered
  // when a later snapshot explicitly lists the code among successfully priced stocks.
  // Absence from both the missing list and matched-code list is not enough evidence.
  const latestMarketDate = new Map<"上市"|"上櫃",string>();
  const quoteIssueStats = new Map<string,{
    market:"上市"|"上櫃";
    code:string;
    name:string;
    industry:string;
    seenDates:Set<string>;
    firstSeenDate:string;
    lastSeenDate:string;
    latestNetShares:number;
    reasonCode:QuoteIssueReason;
    reason:string;
  }>();
  for (const market of ["上市","上櫃"] as const) {
    const byDate=marketDateRows.get(market) ?? new Map<string,HistoricalMarketFlow>();
    const dates=[...byDate.keys()].sort((a,b)=>a.localeCompare(b)).slice(-20);
    if (dates.length) latestMarketDate.set(market,dates[dates.length-1]);
    for (const date of dates) {
      const snapshot=byDate.get(date);
      for (const issue of snapshot?.unmatchedStocks ?? []) {
        // These codes describe a whole market feed/date problem, not a fault
        // attributable to an individual stock. Older snapshots may still
        // contain one repeated row per stock, so filter them here as well.
        if (issue.reasonCode === "date-mismatch" || issue.reasonCode === "source-unavailable") continue;
        const key=market+":"+issue.code;
        const stat=quoteIssueStats.get(key) ?? {
          market,
          code:issue.code,
          name:issue.name,
          industry:issue.industry,
          seenDates:new Set<string>(),
          firstSeenDate:date,
          lastSeenDate:date,
          latestNetShares:issue.netShares,
          reasonCode:issue.reasonCode,
          reason:issue.reason,
        };
        stat.seenDates.add(date);
        if (date<stat.firstSeenDate) stat.firstSeenDate=date;
        if (date>=stat.lastSeenDate) {
          stat.lastSeenDate=date;
          stat.latestNetShares=issue.netShares;
          stat.name=issue.name;
          stat.industry=issue.industry;
          stat.reasonCode=issue.reasonCode;
          stat.reason=issue.reason;
        }
        quoteIssueStats.set(key,stat);
      }
    }
  }
  const quoteIssues:QuoteIssueHistory[]=[...quoteIssueStats.values()].map((item)=>{
    const observedDays=marketObservedDays.find((entry)=>entry.market===item.market)?.observedDays ?? 0;
    const latestDate=latestMarketDate.get(item.market);
    const latestSnapshot=latestDate
      ? marketDateRows.get(item.market)?.get(latestDate)
      : undefined;
    const currentlyUnmatched=(latestSnapshot?.unmatchedStocks ?? []).some((issue)=>issue.code===item.code);
    const confirmedRecovered=(latestSnapshot?.pricedStockCodes ?? []).includes(item.code);
    return {
      market:item.market,
      code:item.code,
      name:item.name,
      industry:item.industry,
      occurrenceDays:item.seenDates.size,
      observedDays,
      firstSeenDate:item.firstSeenDate,
      lastSeenDate:item.lastSeenDate,
      latestNetShares:item.latestNetShares,
      reasonCode:item.reasonCode,
      reason:item.reason,
      currentlyUnmatched,
      resolutionStatus:(currentlyUnmatched
        ? "still-unmatched"
        : confirmedRecovered
          ? "recovered"
          : "not-observed") as QuoteIssueHistory["resolutionStatus"],
    };
  }).sort((a,b)=>
    Number(b.currentlyUnmatched)-Number(a.currentlyUnmatched)
    || b.occurrenceDays-a.occurrenceDays
    || b.lastSeenDate.localeCompare(a.lastSeenDate)
    || a.code.localeCompare(b.code)
  ).slice(0,30);

  return {
    storedSectorDays,
    sectorObservedDays: sectorDates.length,
    inflowSectors: inflowSectors.slice(0,10),
    outflowSectors: outflowSectors.slice(0,10),
    marketObservedDays,
    recurringBuys,
    recurringSells,
    quoteIssues,
  };
}

export function buildStrategyBrief(input:{
  cash:StrategyMetric;
  futures:StrategyMetric;
  breadth?:ForeignFlowBreadth|null;
  sectors?:ForeignSectorFlow[];
  topBuys?:ForeignStockFlow[];
  topSells?:ForeignStockFlow[];
  marketFlows?:ForeignMarketFlowSnapshot[];
  history?:StrategyHistoryRow[];
}):StrategyBrief {
  const history=input.history ?? [];
  const rotation=rotationCard(input.sectors ?? [],input.breadth,input.marketFlows ?? [],history);
  const persistence=buildPersistenceResearch({
    history,
    currentDate:input.cash.asOf,
    currentSectors:input.sectors ?? [],
    currentMarkets:input.marketFlows ?? [],
  });
  return {
    cards:[
      directionalCard(input.cash,input.breadth,history),
      hedgingCard(input.cash,input.futures),
      rotation.card,
    ],
    topSectors:rotation.topSectors,
    weakSectors:rotation.weakSectors,
    sectorRankingBasis:rotation.rankingBasis,
    persistence,
    topBuys:input.topBuys ?? [],
    topSells:input.topSells ?? [],
  };
}
