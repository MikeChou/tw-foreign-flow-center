export type Signal = "bullish" | "neutral" | "bearish" | "unavailable";

// Version the scoring model so legacy scores are never mixed with the new history series.
export const SCORE_MODEL_VERSION = "three-market-equal-v1" as const;

// Increment when a data-shape or interpretation change makes older stored snapshots unsafe to reuse.
export const SNAPSHOT_SCHEMA_VERSION = 9 as const;
export type Metric = {
  value: number | null;
  unit: string;
  asOf: string | null;
  source: string;
  note: string;
  signal: Signal;
};
export type MarketName = "上市" | "上櫃";
export type MarketDataStatus = "available" | "unavailable" | "empty";
export type QuoteIssueReason =
  | "source-unavailable"
  | "date-mismatch"
  | "source-row-missing"
  | "invalid-quote-data";

export type UnmatchedQuoteStock = {
  market: MarketName;
  code: string;
  name: string;
  industry: string;
  netShares: number;
  reasonCode: QuoteIssueReason;
  reason: string;
};

export type ForeignStockFlow = {
  market: MarketName;
  code: string;
  name: string;
  industry: string;
  buyShares: number | null;
  sellShares: number | null;
  netShares: number;
  tradeVolume: number | null;
  closePrice: number | null;
  dailyChangePct: number | null;
  netToVolumePct: number | null;
  estimatedNetAmount: number | null;
};

export type ForeignSectorFlow = {
  market: "合併" | MarketName;
  industry: string;
  stockCount: number;
  netBuyCount: number;
  netSellCount: number;
  netFlatCount: number;
  netBuyRatio: number;
  netShares: number;
  estimatedNetAmount: number | null;
  pricedStockCount: number;
};

export type ForeignMarketBreadth = {
  market: MarketName;
  asOf: string | null;
  stockCount: number;
  netShares: number;
  netBuyStocks: number;
  netSellStocks: number;
  netFlatStocks: number;
  netBuyRatio: number | null;
  netSellRatio: number | null;
  pricedStockCount: number;
  industryClassifiedCount: number;
  priceAsOf: string | null;
  flowStatus?: MarketDataStatus;
  quoteSourceAsOf?: string | null;
  quoteStatus?: "matched" | "date-mismatch" | "unavailable" | "no-valid-price-rows" | "partial-coverage";
  quoteDiagnostic?: string | null;
};

export type ForeignMarketFlowSnapshot = ForeignMarketBreadth & {
  topBuys: ForeignStockFlow[];
  topSells: ForeignStockFlow[];
  sectors: ForeignSectorFlow[];
  unmatchedStocks: UnmatchedQuoteStock[];
  pricedStockCodes: string[];
};

export type ForeignFlowBreadth = {
  asOf: string | null;
  stockCount: number;
  netShares: number;
  netBuyStocks: number;
  netSellStocks: number;
  netFlatStocks: number;
  netBuyRatio: number | null;
  netSellRatio: number | null;
  pricedStockCount: number;
  industryClassifiedCount: number;
  priceAsOf: string | null;
  markets: ForeignMarketBreadth[];
};

export type Snapshot = {
  snapshotSchemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  scoreModelVersion: typeof SCORE_MODEL_VERSION;
  tradeDate: string | null;
  fetchedAt: string;
  foreignCashNetShares: Metric;
  otcForeignCashNetShares: Metric;
  combinedForeignCashNetShares: Metric;
  futuresNetOi: Metric;
  securitiesLendingSellBalance: Metric;
  marginShortBalance: Metric;
  marketIndex: Metric;
  foreignFlowBreadth: ForeignFlowBreadth;
  foreignMarketFlows: ForeignMarketFlowSnapshot[];
  topForeignBuys: ForeignStockFlow[];
  topForeignSells: ForeignStockFlow[];
  foreignSectorFlows: ForeignSectorFlow[];
  overall: Signal;
  score: number | null;
  reasons: string[];
  cautions: string[];
  sources: { label: string; url: string }[];
};

export function hasCurrentSnapshotSchema(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as { snapshotSchemaVersion?: unknown }).snapshotSchemaVersion === SNAPSHOT_SCHEMA_VERSION &&
    (value as { scoreModelVersion?: unknown }).scoreModelVersion === SCORE_MODEL_VERSION
  );
}

/**
 * A repeated cron request for the same trading date may arrive after a transient
 * source outage. Never replace a more complete same-schema snapshot with a
 * snapshot that has lost a market, quote coverage, or cross-market alignment.
 */
export function shouldPreserveExistingSnapshot(existing: unknown, incoming: Snapshot): boolean {
  if (!hasCurrentSnapshotSchema(existing) || !existing || typeof existing !== "object") return false;
  const previous = existing as Partial<Snapshot>;
  if (!previous.tradeDate || previous.tradeDate !== incoming.tradeDate) return false;

  const previousMarkets = Array.isArray(previous.foreignMarketFlows) ? previous.foreignMarketFlows : [];
  const incomingMarkets = Array.isArray(incoming.foreignMarketFlows) ? incoming.foreignMarketFlows : [];

  for (const marketName of ["上市"] as const) {
    const before = previousMarkets.find((market) => market.market === marketName);
    const after = incomingMarkets.find((market) => market.market === marketName);
    if (!before) continue;
    if (!after) return true;

    const beforeFlowStatus = before.flowStatus
      ?? (!before.asOf && before.stockCount === 0 ? "unavailable" : before.stockCount === 0 ? "empty" : "available");
    const afterFlowStatus = after.flowStatus
      ?? (!after.asOf && after.stockCount === 0 ? "unavailable" : after.stockCount === 0 ? "empty" : "available");

    if (beforeFlowStatus === "available" && afterFlowStatus !== "available") return true;
    if (before.asOf && !after.asOf) return true;
    if (before.stockCount > after.stockCount && afterFlowStatus !== "empty") return true;
    if (before.quoteStatus === "matched" && after.quoteStatus !== "matched") return true;
    if (before.pricedStockCount > after.pricedStockCount) return true;
  }

  return false;
}

/** Preserve a better snapshot for one market/date without coupling the other market. */
export function shouldPreserveExistingMarketSnapshot(
  existing: unknown,
  incoming: ForeignMarketFlowSnapshot,
): boolean {
  if (!existing || typeof existing !== "object") return false;
  const previous = existing as Partial<ForeignMarketFlowSnapshot>;
  if (previous.market !== incoming.market || previous.asOf !== incoming.asOf) return false;
  const previousStatus = previous.flowStatus
    ?? (!previous.asOf && previous.stockCount === 0 ? "unavailable" : previous.stockCount === 0 ? "empty" : "available");
  const incomingStatus = incoming.flowStatus
    ?? (!incoming.asOf && incoming.stockCount === 0 ? "unavailable" : incoming.stockCount === 0 ? "empty" : "available");
  if (previousStatus === "available" && incomingStatus !== "available") return true;
  if ((previous.stockCount ?? 0) > incoming.stockCount && incomingStatus !== "empty") return true;
  if (previous.quoteStatus === "matched" && incoming.quoteStatus !== "matched") return true;
  if ((previous.pricedStockCount ?? 0) > incoming.pricedStockCount) return true;
  return false;
}

/** Archive listed T86 + matching TAIFEX data even when the three-market score is unavailable. */
export function isSnapshotReadyForDailyArchive(snapshot: Snapshot): boolean {
  const date = snapshot.tradeDate;
  const listed = snapshot.foreignMarketFlows.find((market) => market.market === "上市");
  return Boolean(
    date &&
    snapshot.foreignCashNetShares.value !== null &&
    snapshot.foreignCashNetShares.asOf === date &&
    snapshot.futuresNetOi.value !== null &&
    snapshot.futuresNetOi.asOf === date &&
    listed &&
    listed.flowStatus === "available" &&
    listed.asOf === date &&
    listed.stockCount > 0
  );
}

const TWSE_T86 = "https://www.twse.com.tw/rwd/zh/fund/T86";
const TPEX_INSTITUTIONAL = "https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading";
const TPEX_QUOTES = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes";
const TPEX_QUOTES_FALLBACK = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes";
const TPEX_AFTER_TRADING_OTC = "https://www.tpex.org.tw/www/zh-tw/afterTrading/otc";
const TPEX_COMPANY_PROFILE = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O";
const TWSE_MARGIN = "https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN";
const TWSE_SBL = "https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U";
const TAIFEX_FUTURES = "https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate";
const headers = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", Accept: "application/json,text/plain,*/*" };
const tpexHeaders = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
  Referer: "https://www.tpex.org.tw/",
  Origin: "https://www.tpex.org.tw",
};

function n(v: unknown): number | null {
  if (v === null || v === undefined || v === "" || v === "--") return null;
  const x = Number(String(v).replace(/,/g, "").replace(/股|張/g, "").trim());
  return Number.isFinite(x) ? x : null;
}
function normalizeDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const s = String(value).trim();
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  if (s.length === 7 && s.split("").every((ch) => ch >= "0" && ch <= "9")) {
    return `${Number(s.slice(0, 3)) + 1911}-${s.slice(3, 5)}-${s.slice(5, 7)}`;
  }
  const fullYear = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (fullYear) return `${fullYear[1]}-${fullYear[2].padStart(2, "0")}-${fullYear[3].padStart(2, "0")}`;
  const roc = s.match(/(\d{2,3})\D+(\d{1,2})\D+(\d{1,2})/);
  if (roc) return `${Number(roc[1]) + 1911}-${roc[2].padStart(2, "0")}-${roc[3].padStart(2, "0")}`;
  return null;
}
function taipeiYmd(daysBack = 0): string {
  const date = new Date(Date.now() - daysBack * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(date).replace(/-/g, "");
}
function extractTable(j: any, minimumFields = 1): { fields: string[]; rows: any[][] } | null {
  if (Array.isArray(j?.fields) && Array.isArray(j?.data) && j.data.length > 0 && j.fields.length >= minimumFields) return { fields: j.fields, rows: j.data };
  if (Array.isArray(j?.tables)) {
    const table = j.tables.find((t: any) => Array.isArray(t?.fields) && t.fields.length >= minimumFields && Array.isArray(t?.data) && t.data.length > 0);
    if (table) return { fields: table.fields, rows: table.data };
  }
  return null;
}
function isStockCode(value: unknown): boolean {
  // Strategy universe: ordinary four-digit common shares only.
  // This deliberately excludes ETFs, ETNs, warrants and other securities.
  return /^[1-9]\d{3}$/.test(String(value ?? "").trim());
}
function normalizeKey(value: string) {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}
function objectValue(row: Record<string, unknown>, candidates: string[]): unknown {
  const normalized = new Map(Object.entries(row).map(([key, value]) => [normalizeKey(key), value]));
  for (const candidate of candidates) {
    const value = normalized.get(normalizeKey(candidate));
    if (value !== undefined) return value;
  }
  return undefined;
}
function firstMatchingValue(row: Record<string, unknown>, predicate: (key: string) => boolean): unknown {
  for (const [key, value] of Object.entries(row)) {
    if (predicate(normalizeKey(key))) return value;
  }
  return undefined;
}
const INDUSTRY_ALIASES: Record<string,string> = {
  "金融保險業":"金融業",
  "金融業":"金融業",
  "觀光餐旅業":"觀光餐旅",
  "觀光餐旅":"觀光餐旅",
  "生技醫療":"生技醫療業",
  "生技醫療業":"生技醫療業",
  "居家生活業":"居家生活",
};

function canonicalIndustry(value:string) {
  return INDUSTRY_ALIASES[String(value ?? "").trim()] ?? String(value ?? "").trim();
}

function extractIndustryCode(rawValue:string): string | null {
  const prefix = String(rawValue ?? "").trim().slice(0,2);
  if (prefix.length !== 2) return null;
  const first = prefix.charCodeAt(0);
  const second = prefix.charCodeAt(1);
  return first >= 48 && first <= 57 && second >= 48 && second <= 57 ? prefix : null;
}

function industryNameFromSource(rawValue:string, market:MarketName):string {
  const raw = String(rawValue ?? "").trim();
  if (!raw) return "未分類";
  const code = extractIndustryCode(raw);
  const dictionary = market === "上市"
    ? LISTED_INDUSTRY_NAMES
    : { ...LISTED_INDUSTRY_NAMES, ...TPEX_INDUSTRY_NAMES };
  if (code && dictionary[code]) return canonicalIndustry(dictionary[code]);
  const descriptiveText = code
    ? raw.slice(2).replace(/^[\s:：、._-]+/,"").trim()
    : raw;
  if (!descriptiveText || !/[一-龥]/.test(descriptiveText)) return "未分類";
  return canonicalIndustry(descriptiveText);
}

const LISTED_INDUSTRY_NAMES: Record<string,string> = {
  "01":"水泥工業","02":"食品工業","03":"塑膠工業","04":"紡織纖維",
  "05":"電機機械","06":"電器電纜","08":"玻璃陶瓷","09":"造紙工業",
  "10":"鋼鐵工業","11":"橡膠工業","12":"汽車工業","14":"建材營造",
  "15":"航運業","16":"觀光餐旅","17":"金融業","18":"貿易百貨",
  "19":"綜合","20":"其他","21":"化學工業","22":"生技醫療業",
  "23":"油電燃氣業","24":"半導體業","25":"電腦及週邊設備業",
  "26":"光電業","27":"通信網路業","28":"電子零組件業","29":"電子通路業",
  "30":"資訊服務業","31":"其他電子業","32":"文化創意業","33":"農業科技業",
  "35":"綠能環保","36":"數位雲端","37":"運動休閒","38":"居家生活"
};

const TPEX_INDUSTRY_NAMES: Record<string, string> = {
  "02":"食品工業","03":"塑膠工業","04":"紡織纖維","05":"電機機械",
  "06":"電器電纜","08":"玻璃陶瓷","10":"鋼鐵工業","11":"橡膠工業",
  "14":"建材營造","15":"航運業","16":"觀光餐旅","17":"金融業",
  "20":"其他","21":"化學工業","22":"生技醫療","23":"油電燃氣業",
  "24":"半導體業","25":"電腦及週邊設備業","26":"光電業","27":"通信網路業",
  "28":"電子零組件業","29":"電子通路業","30":"資訊服務業","31":"其他電子業",
  "32":"文化創意業","33":"農業科技業","35":"綠能環保","36":"數位雲端",
  "37":"運動休閒","38":"居家生活"
};
async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(18000) });
  if (!r.ok) throw new Error(`來源回應 ${r.status}`);
  return r.json();
}
async function getTpexJson(url: string, timeoutMs = 6500): Promise<any> {
  const response = await fetch(url, {
    headers: tpexHeaders,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

const TPEX_INSTITUTIONAL_TIMEOUT_MS = 18000;
const TPEX_INSTITUTIONAL_MAX_ATTEMPTS = 2;

async function getTpexInstitutionalJson(): Promise<any> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= TPEX_INSTITUTIONAL_MAX_ATTEMPTS; attempt++) {
    try {
      return await getTpexJson(TPEX_INSTITUTIONAL, TPEX_INSTITUTIONAL_TIMEOUT_MS);
    } catch (error: unknown) {
      lastError = error;
      const message = error instanceof Error ? error.message : "未知網路錯誤";
      const statusMatch = message.match(/\bHTTP\s+(\d{3})\b/i);
      const status = statusMatch ? Number(statusMatch[1]) : null;
      const retryable = status === null
        || status === 408
        || status === 425
        || status === 429
        || (status >= 500 && status <= 599);
      if (!retryable || attempt === TPEX_INSTITUTIONAL_MAX_ATTEMPTS) {
        throw new Error(`第 ${attempt} 次擷取失敗：${message}`);
      }
      console.warn("[market] TPEx institutional feed request failed; retrying.", {
        attempt,
        maxAttempts: TPEX_INSTITUTIONAL_MAX_ATTEMPTS,
        message,
      });
      await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("上櫃三大法人資料擷取失敗");
}
type RawForeignStockFlow = {
  market: MarketName;
  code: string;
  name: string;
  buyShares: number | null;
  sellShares: number | null;
  netShares: number;
};

async function latestT86(): Promise<{value:number|null; date:string|null; note:string; stocks:RawForeignStockFlow[]}> {
  for (let back=0; back<7; back++) {
    const date = taipeiYmd(back);
    try {
      const j = await getJson(`${TWSE_T86}?response=json&date=${date}&selectType=ALLBUT0999`);
      if (!Array.isArray(j.data) || j.data.length === 0 || !Array.isArray(j.fields)) continue;
      const codeIx = j.fields.findIndex((x:string)=>x.includes("證券代號"));
      const nameIx = j.fields.findIndex((x:string)=>x.includes("證券名稱"));
      const buyIx = j.fields.findIndex((x:string)=>x.includes("外陸資買進股數(不含外資自營商)"));
      const sellIx = j.fields.findIndex((x:string)=>x.includes("外陸資賣出股數(不含外資自營商)"));
      const netIx = j.fields.findIndex((x:string)=>x.includes("外陸資買賣超股數(不含外資自營商)"));
      if ([codeIx,nameIx,buyIx,sellIx,netIx].some(ix=>ix<0)) continue;
      const stocks:RawForeignStockFlow[] = j.data
        .filter((row:any[])=>Array.isArray(row) && isStockCode(row[codeIx]))
        .map((row:any[])=>({
          market:"上市" as const,
          code:String(row[codeIx]).trim(),
          name:String(row[nameIx] ?? "").trim(),
          buyShares:n(row[buyIx]),
          sellShares:n(row[sellIx]),
          netShares:n(row[netIx]) ?? 0,
        }));
      if (!stocks.length) continue;
      const total = stocks.reduce((sum,row)=>sum+row.netShares,0);
      return {
        value: total,
        date: normalizeDate(j.date ?? date),
        note:"上市普通股外陸資買賣超股數加總；不含外資自營商與 ETF／權證。單位為股。",
        stocks,
      };
    } catch {}
  }
  return {value:null,date:null,note:"目前無法取得最近交易日 T86 資料。",stocks:[]};
}

async function latestTpexInstitutional(): Promise<{value:number|null;date:string|null;note:string;stocks:RawForeignStockFlow[]}> {
  try {
    const rows = await getTpexInstitutionalJson();
    if (!Array.isArray(rows) || !rows.length) throw new Error("上櫃三大法人資料為空");
    const first = rows.find((row:any)=>row && row.Date);
    const date = normalizeDate(first?.Date);
    if (!date) throw new Error("上櫃三大法人資料日期格式無法辨識");
    const stocks:RawForeignStockFlow[] = [];
    const foreignDifferenceKeys = [
      "Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Difference",
      "Foreign Investors include Mainland Area Investors(Foreign Dealers excluded)-Difference",
    ];
    for (const row of rows) {
      if (!row || !isStockCode(row.SecuritiesCompanyCode)) continue;
      const normalizedRow = row as Record<string,unknown>;
      const foreignNet = n(objectValue(normalizedRow,foreignDifferenceKeys)
        ?? firstMatchingValue(normalizedRow,key=>key.includes("foreign investors include mainland area investors") && key.includes("foreign dealers excluded") && key.endsWith("-difference")));
      if (foreignNet === null) continue;
      const buy = n(firstMatchingValue(normalizedRow,key=>key.includes("foreign investors include mainland area investors") && key.includes("foreign dealers excluded") && (key.endsWith("-total buy") || key.endsWith("-totalbuy"))));
      const sell = n(firstMatchingValue(normalizedRow,key=>key.includes("foreign investors include mainland area investors") && key.includes("foreign dealers excluded") && (key.endsWith("-total sell") || key.endsWith("-totalsell"))));
      const rowDate = normalizeDate(row.Date);
      if (rowDate !== date) continue;
      stocks.push({
        market:"上櫃",
        code:String(row.SecuritiesCompanyCode).trim(),
        name:String(row.CompanyName ?? row.CompanyAbbreviation ?? "").trim(),
        buyShares:buy,
        sellShares:sell,
        netShares:foreignNet,
      });
    }
    return {
      value:stocks.length?stocks.reduce((sum,row)=>sum+row.netShares,0):null,
      date,
      note:"上櫃普通股外陸資（不含外資自營商）買賣超股數。單位為股；資料來自 TPEx OpenAPI。",
      stocks,
    };
  } catch (error:unknown) {
    return {
      value:null,
      date:null,
      note:`上櫃三大法人資料暫不可用：${error instanceof Error ? error.message : "未知錯誤"}`,
      stocks:[],
    };
  }
}

async function getStockIndustryMap(market:MarketName): Promise<Map<string,string>> {
  const url = market === "上市"
    ? "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
    : TPEX_COMPANY_PROFILE;
  const rows = await getJson(url);
  const map = new Map<string,string>();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    const code = market === "上市"
      ? String(row["公司代號"] ?? row["公司代碼"] ?? "").trim()
      : String(row["SecuritiesCompanyCode"] ?? "").trim();
    const rawIndustry = market === "上市"
      ? String(row["產業別"] ?? "").trim()
      : String(row["SecuritiesIndustryCode"] ?? "").trim();
    const industryCode = extractIndustryCode(rawIndustry);
    const industry = industryNameFromSource(rawIndustry,market);
    if (code && industry !== "未分類" && industryCode !== "80" && industry !== "管理股票") map.set(code,industry);
  }
  return map;
}

type OtcQuoteRows = {
  asOf:string|null;
  rows:Map<string,{volume:number;close:number;changePct:number|null}>;
  sourceCodes:Set<string>;
  invalidFields:Map<string,string[]>;
  diagnostic:string|null;
};

function parseOtcOpenApiQuotes(raw:any, expectedDate:string):OtcQuoteRows {
  if (!Array.isArray(raw) || raw.length===0) throw new Error("OpenAPI 行情回傳不是有效資料陣列");
  const firstDateRow = raw.find((row:any)=>objectValue(row,["Date","日期"]) !== undefined);
  const asOf = normalizeDate(firstDateRow ? objectValue(firstDateRow,["Date","日期"]) : null);
  if (!asOf) throw new Error("OpenAPI 行情缺少可辨識的資料日期");
  if (asOf !== expectedDate) throw new Error(`OpenAPI 行情日期 ${asOf}，外資資料日期 ${expectedDate}`);

  const rows = new Map<string,{volume:number;close:number;changePct:number|null}>();
  const sourceCodes = new Set<string>();
  const invalidFields = new Map<string,string[]>();
  for (const row of raw) {
    const code = String(objectValue(row,["SecuritiesCompanyCode","證券代號","Code"]) ?? "").trim();
    if (!isStockCode(code)) continue;
    sourceCodes.add(code);
    const volume = n(objectValue(row,["TradingShares","TradeVolume","成交股數","成交股數(股)","TotalTradeShares"]));
    const close = n(objectValue(row,["Close","ClosingPrice","收盤價","收盤"]));
    const change = n(objectValue(row,["Change","漲跌價差","漲跌"]));
    const previousClose = close !== null && change !== null ? close - change : null;
    const changePct = previousClose !== null && previousClose > 0 && change !== null
      ? (change / previousClose) * 100
      : null;
    if (volume !== null && close !== null) rows.set(code,{volume,close,changePct});
    else invalidFields.set(code, [
      ...(close === null ? ["收盤價"] : []),
      ...(volume === null ? ["成交股數"] : []),
    ]);
  }
  if (rows.size===0) throw new Error("OpenAPI 行情已回應，但沒有成功解析普通股價量欄位");
  return {asOf,rows,sourceCodes,invalidFields,diagnostic:null};
}

function cleanTpexFieldName(value:unknown):string {
  return String(value ?? "")
    .replace(/<br\s*\/?>/gi,"")
    .replace(/<[^>]*>/g,"")
    .replace(/\s+/g,"")
    .replace(/（/g,"(")
    .replace(/）/g,")")
    .trim();
}

function parseOtcAfterTradingQuotes(raw:any, expectedDate:string):OtcQuoteRows {
  if (raw?.stat && String(raw.stat).toLowerCase()!=="ok") {
    throw new Error(`官網行情回應狀態：${String(raw.stat)}`);
  }
  const table = extractTable(raw,5);
  if (!table) throw new Error("官網日期行情沒有回傳可解析的欄位或資料列");

  const labels = table.fields.map(cleanTpexFieldName);
  const findColumn = (names:string[]) => labels.findIndex((label)=>names.includes(label));
  const codeIx = findColumn(["代號","證券代號","股票代號"]);
  const closeIx = findColumn(["收盤","收盤價"]);
  const changeIx = findColumn(["漲跌","漲跌價差"]);
  const volumeIx = findColumn(["成交股數","成交股數(股)"]);
  if ([codeIx,closeIx,changeIx,volumeIx].some((index)=>index<0)) {
    throw new Error(`官網行情欄位無法辨識：${labels.slice(0,12).join("、")}`);
  }

  const asOf = normalizeDate(raw?.date ?? raw?.Date ?? expectedDate);
  if (!asOf) throw new Error("官網行情沒有可辨識的資料日期");
  if (asOf !== expectedDate) throw new Error(`官網行情日期 ${asOf}，外資資料日期 ${expectedDate}`);

  const rows = new Map<string,{volume:number;close:number;changePct:number|null}>();
  const sourceCodes = new Set<string>();
  const invalidFields = new Map<string,string[]>();
  for (const row of table.rows) {
    if (!Array.isArray(row)) continue;
    const code = String(row[codeIx] ?? "").trim();
    if (!isStockCode(code)) continue;
    sourceCodes.add(code);
    const volume = n(row[volumeIx]);
    const close = n(row[closeIx]);
    const change = n(row[changeIx]);
    const previousClose = close !== null && change !== null ? close-change : null;
    const changePct = previousClose !== null && previousClose>0 && change!==null
      ? (change/previousClose)*100
      : null;
    if (volume!==null && close!==null) rows.set(code,{volume,close,changePct});
    else invalidFields.set(code, [
      ...(close === null ? ["收盤價"] : []),
      ...(volume === null ? ["成交股數"] : []),
    ]);
  }
  if (rows.size===0) throw new Error("官網日期行情已回應，但沒有成功解析普通股價量欄位");
  return {
    asOf,rows,sourceCodes,invalidFields,
    diagnostic:"行情來源：櫃買中心官網指定日期資料（afterTrading/otc，type=EW）"
  };
}

async function getLatestOtcMarketRows(expectedDate:string): Promise<OtcQuoteRows> {
  const failures:string[]=[];
  const dateParameter=expectedDate.replace(/-/g,"/");
  let observedDate:string|null=null;

  const legacyUrl = new URL(TPEX_AFTER_TRADING_OTC);
  legacyUrl.searchParams.set("date",dateParameter);
  legacyUrl.searchParams.set("type","EW");
  legacyUrl.searchParams.set("response","json");
  try {
    const raw=await getTpexJson(legacyUrl.toString(),5500);
    observedDate=normalizeDate(raw?.date ?? raw?.Date ?? expectedDate);
    return parseOtcAfterTradingQuotes(raw,expectedDate);
  } catch (error:unknown) {
    failures.push(`官網日期行情：${error instanceof Error ? error.message : "未知錯誤"}`);
  }

  for (const [label,url] of [
    ["OpenAPI daily close",TPEX_QUOTES],
    ["OpenAPI close quotes",TPEX_QUOTES_FALLBACK],
  ] as const) {
    try {
      const raw=await getTpexJson(url,4500);
      if (Array.isArray(raw) && raw.length) {
        const firstDateRow=raw.find((row:any)=>objectValue(row,["Date","日期"])!==undefined);
        const sourceDate=normalizeDate(firstDateRow?objectValue(firstDateRow,["Date","日期"]):null);
        if (sourceDate) observedDate=sourceDate;
      }
      const parsed=parseOtcOpenApiQuotes(raw,expectedDate);
      parsed.diagnostic=`官網日期行情不可用（${failures[0]}）；已使用櫃買中心 OpenAPI ${label} 備援`;
      return parsed;
    } catch (error:unknown) {
      failures.push(`${label}：${error instanceof Error ? error.message : "未知錯誤"}`);
    }
  }

  const diagnostic=failures.join("；");
  console.warn("[market] TPEx quote enrichment unavailable.",diagnostic);
  return {
    asOf:observedDate,
    rows:new Map(),
    sourceCodes:new Set(),
    invalidFields:new Map(),
    diagnostic
  };
}

async function getLatestStockMarketRows(expectedDate:string): Promise<{
  asOf:string|null;
  rows:Map<string,{volume:number;close:number;changePct:number|null}>;
  sourceCodes:Set<string>;
  invalidFields:Map<string,string[]>;
}> {
  try {
    const raw = await getJson("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL");
    if (!Array.isArray(raw)) throw new Error("上市個股日成交資料格式不符");
    const asOf = normalizeDate(raw.find((r:any)=>r?.Date)?.Date);
    const rows = new Map<string,{volume:number;close:number;changePct:number|null}>();
    const sourceCodes = new Set<string>();
    const invalidFields = new Map<string,string[]>();
    // Do not join a quote snapshot from a different source date to today's T86 flows.
    if (!asOf || asOf !== expectedDate) return {asOf,rows,sourceCodes,invalidFields};
    for (const row of raw) {
      const code = String(row.Code ?? row["證券代號"] ?? "").trim();
      if (!isStockCode(code)) continue;
      sourceCodes.add(code);
      const volume = n(row.TradeVolume ?? row["成交股數"]);
      const close = n(row.ClosingPrice ?? row["收盤價"]);
      const change = n(row.Change ?? row["漲跌價差"]);
      const previousClose = close !== null && change !== null ? close - change : null;
      const changePct = previousClose !== null && previousClose > 0 && change !== null
        ? (change / previousClose) * 100
        : null;
      if (volume !== null && close !== null) rows.set(code,{volume,close,changePct});
      else invalidFields.set(code, [
      ...(close === null ? ["收盤價"] : []),
      ...(volume === null ? ["成交股數"] : []),
    ]);
    }
    return {asOf,rows,sourceCodes,invalidFields};
  } catch {
    return {asOf:null,rows:new Map(),sourceCodes:new Set(),invalidFields:new Map()};
  }
}

function buildMarketFlowSnapshot(
  market:MarketName,
  stocks:RawForeignStockFlow[],
  date:string|null,
  industries:Map<string,string>,
  prices:{
    asOf:string|null;
    rows:Map<string,{volume:number;close:number;changePct:number|null}>;
    sourceCodes?:Set<string>;
    invalidFields?:Map<string,string[]>;
    diagnostic?:string|null;
  },
):ForeignMarketFlowSnapshot {
  const enriched:ForeignStockFlow[] = stocks.map(stock=>{
    const price = prices.rows.get(stock.code);
    return {
      ...stock,
      industry:industries.get(stock.code) ?? "未分類",
      tradeVolume:price?.volume ?? null,
      closePrice:price?.close ?? null,
      dailyChangePct:price?.changePct ?? null,
      netToVolumePct:price && price.volume>0 ? (stock.netShares/price.volume)*100 : null,
      estimatedNetAmount:price ? stock.netShares*price.close : null,
    };
  });
  const netBuyStocks=enriched.filter(row=>row.netShares>0).length;
  const netSellStocks=enriched.filter(row=>row.netShares<0).length;
  const netFlatStocks=enriched.length-netBuyStocks-netSellStocks;
  const pricedCount=enriched.filter(row=>row.closePrice!==null).length;
  const industryClassifiedCount=enriched.filter(row=>row.industry!=="未分類").length;
  const flowStatus:MarketDataStatus = !date
    ? "unavailable"
    : stocks.length === 0
      ? "empty"
      : "available";
  const quoteStatus:ForeignMarketBreadth["quoteStatus"] =
    !prices.asOf ? "unavailable"
      : prices.asOf !== date ? "date-mismatch"
      : pricedCount === 0 ? "no-valid-price-rows"
      : pricedCount / enriched.length < 0.8 ? "partial-coverage"
      : "matched";

  // Date mismatch / unavailable feeds are market-wide conditions. Keep those
  // visible in quoteStatus + source dates, but do not manufacture one false
  // stock-level issue for every symbol in the market.
  const hasMarketWideQuoteFailure =
    quoteStatus === "date-mismatch" ||
    quoteStatus === "unavailable" ||
    pricedCount === 0;
  const unmatchedStocks:UnmatchedQuoteStock[] = hasMarketWideQuoteFailure
    ? []
    : enriched
    .filter((stock)=>stock.closePrice===null)
    .map((stock)=>{
      let reasonCode:QuoteIssueReason;
      if (!prices.asOf || quoteStatus==="no-valid-price-rows") {
        reasonCode="source-unavailable";
      } else if (prices.asOf!==date) {
        reasonCode="date-mismatch";
      } else if (prices.invalidFields?.has(stock.code)) {
        reasonCode="invalid-quote-data";
      } else {
        reasonCode="source-row-missing";
      }
      const invalidFieldNames = prices.invalidFields?.get(stock.code) ?? [];
      const reason =
        reasonCode==="date-mismatch"
          ? "行情來源日 " + String(prices.asOf) + " 與外資資料日 " + String(date) + " 不一致，為避免錯配而不使用。"
          : reasonCode==="invalid-quote-data"
            ? `行情來源有回傳此代號，但 ${invalidFieldNames.length ? invalidFieldNames.join("、") : "收盤價或成交股數"} 欄位缺漏／無效。`
            : reasonCode==="source-row-missing"
              ? "行情來源未回傳此代號；可能是當日無成交、停牌、代號差異或來源缺列，仍需核對。"
              : "行情來源未成功提供可用資料，暫時無法判斷個股價量。";
      return {
        market,
        code:stock.code,
        name:stock.name,
        industry:stock.industry,
        netShares:stock.netShares,
        reasonCode,
        reason,
      };
    })
    .sort((a,b)=>Math.abs(b.netShares)-Math.abs(a.netShares) || a.code.localeCompare(b.code));

  const bySector=new Map<string,ForeignStockFlow[]>();
  for(const stock of enriched){
    if(stock.industry==="未分類") continue;
    const group=bySector.get(stock.industry) ?? [];
    group.push(stock);
    bySector.set(stock.industry,group);
  }
  const sectors:ForeignSectorFlow[]=[...bySector.entries()].map(([industry,group])=>{
    const sectorBuy=group.filter(row=>row.netShares>0).length;
    const sectorSell=group.filter(row=>row.netShares<0).length;
    const priced=group.filter(row=>row.estimatedNetAmount!==null);
    return {
      market,
      industry,
      stockCount:group.length,
      netBuyCount:sectorBuy,
      netSellCount:sectorSell,
      netFlatCount:group.length-sectorBuy-sectorSell,
      netBuyRatio:group.length?sectorBuy/group.length:0,
      netShares:group.reduce((sum,row)=>sum+row.netShares,0),
      estimatedNetAmount:prices.asOf===date && priced.length/group.length>=0.8
        ? priced.reduce((sum,row)=>sum+(row.estimatedNetAmount ?? 0),0)
        : null,
      pricedStockCount:priced.length,
    };
  }).sort((a,b)=>{
    if(a.estimatedNetAmount!==null && b.estimatedNetAmount!==null) return b.estimatedNetAmount-a.estimatedNetAmount;
    return b.netShares-a.netShares;
  });

  const useEstimatedAmount=prices.asOf===date && enriched.length>0 && pricedCount/enriched.length>=0.8;
  const rankValue=(row:ForeignStockFlow)=>useEstimatedAmount?(row.estimatedNetAmount ?? 0):row.netShares;
  const topBuys=enriched.filter(row=>row.netShares>0).sort((a,b)=>rankValue(b)-rankValue(a)).slice(0,100);
  const topSells=enriched.filter(row=>row.netShares<0).sort((a,b)=>rankValue(a)-rankValue(b)).slice(0,100);

  return {
    market,
    asOf:date,
    flowStatus,
    stockCount:enriched.length,
    netShares:enriched.reduce((sum,row)=>sum+row.netShares,0),
    netBuyStocks,
    netSellStocks,
    netFlatStocks,
    netBuyRatio:enriched.length?netBuyStocks/enriched.length:null,
    netSellRatio:enriched.length?netSellStocks/enriched.length:null,
    pricedStockCount:pricedCount,
    industryClassifiedCount,
    priceAsOf:quoteStatus==="matched" ? prices.asOf : null,
    quoteSourceAsOf:prices.asOf,
    quoteStatus,
    quoteDiagnostic:prices.diagnostic ?? null,
    unmatchedStocks,
    pricedStockCodes:enriched.filter((stock)=>stock.closePrice!==null).map((stock)=>stock.code),
    topBuys,
    topSells,
    sectors,
  };
}

async function enrichForeignMarkets(
  listedStocks:RawForeignStockFlow[],
  listedDate:string|null,
  otcStocks:RawForeignStockFlow[],
  otcDate:string|null,
):Promise<{
  markets:ForeignMarketFlowSnapshot[];
  combinedBreadth:ForeignFlowBreadth;
  combinedBuys:ForeignStockFlow[];
  combinedSells:ForeignStockFlow[];
  combinedSectors:ForeignSectorFlow[];
  combinedDate:string|null;
}> {
  const [listedIndustryResult,otcIndustryResult,listedPriceResult,otcPriceResult]=await Promise.allSettled([
    getStockIndustryMap("上市"),
    getStockIndustryMap("上櫃"),
    listedDate?getLatestStockMarketRows(listedDate):Promise.resolve({asOf:null,rows:new Map<string,{volume:number;close:number;changePct:number|null}>()}),
    otcDate?getLatestOtcMarketRows(otcDate):Promise.resolve({asOf:null,rows:new Map<string,{volume:number;close:number;changePct:number|null}>()}),
  ]);
  const listedIndustries=listedIndustryResult.status==="fulfilled"?listedIndustryResult.value:new Map<string,string>();
  const otcIndustries=otcIndustryResult.status==="fulfilled"?otcIndustryResult.value:new Map<string,string>();
  const listedPrices=listedPriceResult.status==="fulfilled"?listedPriceResult.value:{asOf:null,rows:new Map<string,{volume:number;close:number;changePct:number|null}>()};
  const otcPrices=otcPriceResult.status==="fulfilled"?otcPriceResult.value:{asOf:null,rows:new Map<string,{volume:number;close:number;changePct:number|null}>(),diagnostic:"上櫃行情擷取程序未成功完成"};

  const listed=buildMarketFlowSnapshot("上市",listedStocks,listedDate,listedIndustries,listedPrices);
  const otc=buildMarketFlowSnapshot("上櫃",otcStocks,otcDate,otcIndustries,otcPrices);
  const markets=[listed,otc];
  const aligned=Boolean(listedDate && otcDate && listedDate===otcDate);

  if(!aligned){
    return {
      markets,
      combinedDate:null,
      combinedBreadth:{
        asOf:null,stockCount:0,netShares:0,netBuyStocks:0,netSellStocks:0,netFlatStocks:0,
        netBuyRatio:null,netSellRatio:null,pricedStockCount:0,industryClassifiedCount:0,
        priceAsOf:null,markets:markets.map(({market,asOf,flowStatus,stockCount,netShares,netBuyStocks,netSellStocks,netFlatStocks,netBuyRatio,netSellRatio,pricedStockCount,industryClassifiedCount,priceAsOf})=>({
          market,asOf,flowStatus,stockCount,netShares,netBuyStocks,netSellStocks,netFlatStocks,netBuyRatio,netSellRatio,pricedStockCount,industryClassifiedCount,priceAsOf
        })),
      },
      combinedBuys:[],
      combinedSells:[],
      combinedSectors:[],
    };
  }

  const totalCount=listed.stockCount+otc.stockCount;
  const buyCount=listed.netBuyStocks+otc.netBuyStocks;
  const sellCount=listed.netSellStocks+otc.netSellStocks;
  const flatCount=listed.netFlatStocks+otc.netFlatStocks;
  const pricedCount=listed.pricedStockCount+otc.pricedStockCount;
  // Combine full-market sector counts from per-market summaries, rather than the top-100 lists.
  const sectorMap=new Map<string,ForeignSectorFlow[]>();
  for(const sector of [...listed.sectors,...otc.sectors]){
    const group=sectorMap.get(sector.industry) ?? [];
    group.push(sector);
    sectorMap.set(sector.industry,group);
  }
  // A cross-market estimated amount is comparable only when both market quote
  // feeds match their own institutional-flow date and pass the 80% coverage rule.
  // Otherwise, even a listed-only amount must not be labelled as a combined flow.
  const crossMarketQuotesReady = listed.quoteStatus === "matched" && otc.quoteStatus === "matched";
  const combinedSectors:ForeignSectorFlow[]=[...sectorMap.entries()].map(([industry,group])=>{
    const stockCount=group.reduce((sum,item)=>sum+item.stockCount,0);
    const netBuyCount=group.reduce((sum,item)=>sum+item.netBuyCount,0);
    const netSellCount=group.reduce((sum,item)=>sum+item.netSellCount,0);
    const pricedStockCount=group.reduce((sum,item)=>sum+item.pricedStockCount,0);
    const estimatesAvailable=crossMarketQuotesReady && group.every(item=>item.estimatedNetAmount!==null);
    return {
      market:"合併" as const,
      industry,
      stockCount,
      netBuyCount,
      netSellCount,
      netFlatCount:stockCount-netBuyCount-netSellCount,
      netBuyRatio:stockCount?netBuyCount/stockCount:0,
      netShares:group.reduce((sum,item)=>sum+item.netShares,0),
      estimatedNetAmount:estimatesAvailable?group.reduce((sum,item)=>sum+(item.estimatedNetAmount ?? 0),0):null,
      pricedStockCount,
    };
  }).sort((a,b)=>{
    if(a.estimatedNetAmount!==null && b.estimatedNetAmount!==null) return b.estimatedNetAmount-a.estimatedNetAmount;
    return b.netShares-a.netShares;
  });

  // The all-market top list is used only when both market quote feeds match their own flow date.
  const allFlows=[...listed.topBuys,...listed.topSells,...otc.topBuys,...otc.topSells];
  const useAllMarketAmount=listed.priceAsOf===listedDate && otc.priceAsOf===otcDate;
  const amountRank=(row:ForeignStockFlow)=>useAllMarketAmount?(row.estimatedNetAmount ?? 0):row.netShares;
  const allBuys=allFlows.filter(row=>row.netShares>0).sort((a,b)=>amountRank(b)-amountRank(a)).slice(0,100);
  const allSells=allFlows.filter(row=>row.netShares<0).sort((a,b)=>amountRank(a)-amountRank(b)).slice(0,100);

  return {
    markets,
    combinedDate:listedDate,
    combinedBreadth:{
      asOf:listedDate,
      stockCount:totalCount,
      netShares:listed.netShares+otc.netShares,
      netBuyStocks:buyCount,
      netSellStocks:sellCount,
      netFlatStocks:flatCount,
      netBuyRatio:totalCount?buyCount/totalCount:null,
      netSellRatio:totalCount?sellCount/totalCount:null,
      pricedStockCount:pricedCount,
      industryClassifiedCount:listed.industryClassifiedCount+otc.industryClassifiedCount,
      priceAsOf:listed.priceAsOf===listedDate && otc.priceAsOf===otcDate?listedDate:null,
      markets:markets.map(({market,asOf,flowStatus,stockCount,netShares,netBuyStocks,netSellStocks,netFlatStocks,netBuyRatio,netSellRatio,pricedStockCount,industryClassifiedCount,priceAsOf})=>({
        market,asOf,flowStatus,stockCount,netShares,netBuyStocks,netSellStocks,netFlatStocks,netBuyRatio,netSellRatio,pricedStockCount,industryClassifiedCount,priceAsOf
      })),
    },
    combinedBuys:allBuys,
    combinedSells:allSells,
    combinedSectors,
  };
}

function parseCsvRows(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  }
  return rows;
}

async function latestTaifex(): Promise<{value:number|null;date:string|null;note:string}> {
  try {
    const response = await fetch(TAIFEX_FUTURES, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok) throw new Error(`來源回應 ${response.status}`);

    // TAIFEX's current endpoint may return CSV (Chinese column headings)
    // instead of the JSON object shape used by the earlier integration.
    const body = (await response.text()).replace(/^\uFEFF/, "").trim();
    if (!body) throw new Error("期交所資料為空");

    let value: number | null = null;
    let date: string | null = null;

    if (body.startsWith("[") || body.startsWith("{")) {
      const parsed = JSON.parse(body);
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.data)
          ? parsed.data
          : [];
      const row = rows.find((item: any) =>
        (item?.ContractCode === "臺股期貨" || item?.ContractCode === "台股期貨")
        && item?.Item === "外資及陸資"
      );
      if (!row) throw new Error("JSON 資料中找不到外資及陸資／臺股期貨資料列");
      value = n(row["OpenInterest(Net)"]);
      date = normalizeDate(row.Date);
    } else {
      const csvRows = parseCsvRows(body);
      if (csvRows.length < 2) throw new Error("CSV 資料不足，找不到資料列");

      const columns = csvRows[0].map((column) => column.replace(/^\uFEFF/, "").trim());
      const indexOf = (predicate: (column: string) => boolean) => columns.findIndex(predicate);
      const dateIx = indexOf((column) => column === "日期" || column.toLowerCase() === "date");
      const contractIx = indexOf((column) => column === "商品名稱" || column.toLowerCase() === "contractcode");
      const itemIx = indexOf((column) => column === "身份別" || column === "身份" || column.toLowerCase() === "item");
      const oiNetIx = indexOf((column) =>
        column.includes("未平倉口數淨額") || column.toLowerCase() === "openinterest(net)"
      );

      if ([dateIx, contractIx, itemIx, oiNetIx].some((index) => index < 0)) {
        throw new Error(`CSV 欄位無法辨識：${columns.slice(0, 6).join("、")}`);
      }

      const row = csvRows.slice(1).find((cells) => {
        const contract = String(cells[contractIx] ?? "").replace(/\s+/g, "");
        const item = String(cells[itemIx] ?? "").replace(/\s+/g, "");
        return (contract === "臺股期貨" || contract === "台股期貨") && item === "外資及陸資";
      });
      if (!row) throw new Error("CSV 資料中找不到外資及陸資／臺股期貨資料列");

      value = n(row[oiNetIx]);
      date = normalizeDate(row[dateIx]);
    }

    if (value === null) throw new Error("台指期外資未平倉淨額無法解析");
    if (!date) throw new Error("期交所資料日期無法辨識");
    return {
      value,
      date,
      note:"臺股期貨契約之外資及陸資未平倉淨額（多單減空單）；負數為淨空。不是所有期貨商品的合計。",
    };
  } catch (e:any) {
    return {value:null,date:null,note:`期交所資料暫不可用：${e?.message ?? "未知錯誤"}`};
  }
}
async function latestSbl(): Promise<{value:number|null;date:string|null;unit:string;note:string}> {
  // TWT93U includes both margin-short and securities-lending columns.
  // Column 12 (zero-based) is the lending-side "當日餘額"; do not use the
  // first "今日餘額" column, which belongs to margin short selling.
  for (let back = 0; back < 7; back++) {
    const date = taipeiYmd(back);
    try {
      const j = await getJson(`${TWSE_SBL}?date=${date}&response=json`);
      const table = extractTable(j, 15);
      if (!table) continue;
      const rows = table.rows.filter(row => Array.isArray(row) && isStockCode(row[0]) && row.length >= 15);
      if (!rows.length) continue;
      const value = rows.reduce((sum, row) => sum + (n(row[12]) ?? 0), 0);
      return { value, date: normalizeDate(j.date ?? date), unit: "股", note: "TWT93U 借券賣出區段的當日餘額（逐股加總，單位為股）；不是借券餘額，也不是外資專屬部位。" };
    } catch { /* Try the previous calendar date; weekends/holidays have no report. */ }
  }
  return { value:null, date:null, unit:"股", note:"最近七日未取得 TWT93U 借券賣出餘額資料。" };
}
async function latestMargin(): Promise<{value:number|null;date:string|null;unit:string;note:string}> {
  // MI_MARGN per-stock rows have 16 columns; 融券今日餘額 is column 12.
  for (let back = 0; back < 7; back++) {
    const date = taipeiYmd(back);
    try {
      const j = await getJson(`${TWSE_MARGIN}?date=${date}&selectType=ALL&response=json`);
      const table = extractTable(j, 16);
      if (!table) continue;
      const balanceIx = table.fields.findIndex((field: string) => field.includes("融券今日餘額"));
      const ix = balanceIx >= 0 ? balanceIx : 12;
      const rows = table.rows.filter(row => Array.isArray(row) && isStockCode(row[0]) && row.length >= 16);
      if (!rows.length) continue;
      const value = rows.reduce((sum, row) => sum + (n(row[ix]) ?? 0), 0);
      return { value, date: normalizeDate(j.date ?? date), unit: "張", note: "MI_MARGN 逐股融券今日餘額加總；屬上市市場一般信用交易資料，不能辨認外資融券部位。" };
    } catch { /* Try the previous calendar date; weekends/holidays have no report. */ }
  }
  return { value:null, date:null, unit:"張", note:"最近七日未取得 MI_MARGN 融券餘額資料。" };
}
async function latestMarketIndex(): Promise<{value:number|null;date:string|null;note:string}> {
  try {
    for (let back=0; back<7; back++) {
      const requestedDate = taipeiYmd(back);
      const j = await getJson(`https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?response=json&date=${requestedDate}`);
      const fields: string[] = j.fields ?? [];
      const rows: any[][] = j.data ?? [];
      const dateIx = fields.findIndex((field) => field.includes("日期"));
      const indexIx = fields.findIndex((field) => field.includes("發行量加權股價指數"));
      if ([dateIx, indexIx].some((index) => index < 0) || !rows.length) continue;

      // FMTQIK returns the daily rows for the requested month, not a single-day row.
      // Never take rows[0]: it is usually the first trading day of that month.
      // Match the actual row date to the requested trading date before saving.
      const row = rows.find((candidate: any[]) =>
        Array.isArray(candidate) && normalizeDate(candidate[dateIx]) === normalizeDate(requestedDate)
      );
      if (!row) continue;

      const asOf = normalizeDate(row[dateIx]);
      const value = n(row[indexIx]);
      if (!asOf || value === null) continue;
      return {
        value,
        date: asOf,
        note: "證交所集中市場發行量加權股價指數收盤值；已依 FMTQIK 每月資料中的實際交易日期配對；僅代表上市市場大盤。",
      };
    }
    throw new Error("最近七日未取得可與查詢日期精確配對的指數資料");
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "未知錯誤";
    return { value:null, date:null, note:`大盤指數暫不可用：${message}` };
  }
}

function classify(
  listedCash: number | null,
  otcCash: number | null,
  futures: number | null,
  sbl: number | null,
): { overall: Signal; score: number | null; reasons: string[]; cautions: string[] } {
  const reasons: string[] = [];
  const cautions: string[] = [];
  const factors = [
    { label: "上市外資現貨", value: listedCash, unit: "股", positive: "淨買超", negative: "淨賣超" },
    { label: "上櫃外資現貨", value: otcCash, unit: "股", positive: "淨買超", negative: "淨賣超" },
    { label: "台指期外資未平倉", value: futures, unit: "口", positive: "淨多單", negative: "淨空單" },
  ];

  for (const factor of factors) {
    if (factor.value === null || !Number.isFinite(factor.value)) {
      reasons.push(`${factor.label}缺少有效數值，未納入計分。`);
      continue;
    }
    const direction = factor.value > 0 ? factor.positive : factor.value < 0 ? factor.negative : "接近平衡";
    reasons.push(`${factor.label}為 ${factor.value.toLocaleString("zh-TW")} ${factor.unit}，${direction}。`);
  }

  if (factors.some((factor) => factor.value === null || !Number.isFinite(factor.value))) {
    return {
      overall: "unavailable",
      score: null,
      reasons,
      cautions: [...cautions, "三項籌碼必須全部取得有效數值且資料日期一致，才計算綜合分數。"],
    };
  }

  const points = factors.reduce((sum, factor) => sum + (factor.value! > 0 ? 1 : factor.value! < 0 ? -1 : 0), 0);
  const score = Math.round(((points / factors.length) + 1) * 50);
  const overall: Signal = score >= 67 ? "bullish" : score <= 33 ? "bearish" : "neutral";

  if (listedCash! < 0 && otcCash! < 0 && futures! < 0) {
    cautions.push("上市、上櫃現貨與台指期三項訊號均偏空；仍須結合連續多日與價格走勢，不宜視為必然下跌。");
  } else if (listedCash! > 0 && otcCash! > 0 && futures! > 0) {
    cautions.push("上市、上櫃現貨與台指期三項訊號均偏多；仍須觀察後續延續性。");
  } else {
    cautions.push("三項訊號若有方向分歧，可能涉及市場差異或避險配置；應分別檢視，不宜只看總分。");
  }

  if (sbl !== null) {
    reasons.push(`全市場借券賣出餘額為 ${sbl.toLocaleString("zh-TW")}（原始資料單位依交易所欄位），需與前日比較才能判斷賣壓增減。`);
    cautions.push("借券賣出餘額是全市場彙總，不能直接歸因外資；單日餘額也不能單獨證明看空意圖。");
  }

  cautions.push("三項籌碼各占 1/3，只比較正負方向，不把股數與期貨口數直接相加；分數不是漲跌機率或報酬預測。");
  reasons.push(`三市場等權方向分數 ${score}/100：上市現貨、上櫃現貨與台指期各占 1/3；此為描述性籌碼指標，尚非經樣本外回測驗證的預測模型。`);
  return { overall, score, reasons, cautions };
}
export async function buildSnapshot():Promise<Snapshot>{
  // Start all primary daily feeds together. Once both cash-flow dates are known,
  // enrich listed and OTC stocks while futures, margin, lending and index feeds
  // are still resolving, reducing sequential latency in the serverless route.
  const listedCashPromise=latestT86();
  const otcCashPromise=latestTpexInstitutional();
  const futuresPromise=latestTaifex();
  const lendingPromise=latestSbl();
  const marginPromise=latestMargin();
  const indexPromise=latestMarketIndex();

  const [cash,otcCash]=await Promise.all([listedCashPromise,otcCashPromise]);
  const stockFlowPromise=enrichForeignMarkets(cash.stocks,cash.date,otcCash.stocks,otcCash.date);
  const [fut,sbl,margin,index,stockFlow]=await Promise.all([
    futuresPromise,
    lendingPromise,
    marginPromise,
    indexPromise,
    stockFlowPromise,
  ]);
  const datesMatch=Boolean(cash.date && fut.date && cash.date===fut.date);
  const scoreDatesMatch=Boolean(cash.date && otcCash.date && fut.date && cash.date===otcCash.date && cash.date===fut.date);
  const combinedCashAligned=Boolean(cash.date && otcCash.date && cash.date===otcCash.date);
  const combinedCashValue=combinedCashAligned && cash.value!==null && otcCash.value!==null
    ? cash.value+otcCash.value
    : null;
  const verdict=scoreDatesMatch
    ? classify(cash.value,otcCash.value,fut.value,sbl.value)
    : {
        overall:"unavailable" as Signal,
        score:null,
        reasons:["三項籌碼資料日期未完全一致，暫不計算綜合方向分數。"],
        cautions:[`上市現貨：${cash.date ?? "未取得"}；上櫃現貨：${otcCash.date ?? "未取得"}；台指期：${fut.date ?? "未取得"}。三者資料日期一致後才計分。`],
      };
  if(!combinedCashAligned){
    verdict.cautions.push(`上市外資資料日：${cash.date ?? "未取得"}；上櫃外資資料日：${otcCash.date ?? "未取得"}。兩市場暫分開呈現，不合併計算。`);
  }
  if(datesMatch && index.date && cash.date && index.date!==cash.date){
    verdict.cautions.push(`加權指數資料日期為 ${index.date}，與現貨／期貨資料日期 ${cash.date} 不同，請分開閱讀。`);
  }
  const tradeDate=datesMatch?cash.date:null;
  const combinedCashMetric:Metric={
    value:combinedCashValue,
    unit:"股",
    asOf:combinedCashAligned?cash.date:null,
    source:"TWSE T86 + TPEx OpenAPI",
    note:combinedCashAligned
      ? "上市與上櫃普通股外陸資（不含外資自營商）淨買賣超股數合計；兩市場資料日期一致。"
      : `上市日期 ${cash.date ?? "未取得"}；上櫃日期 ${otcCash.date ?? "未取得"}。日期未一致，不合併。`,
    signal:combinedCashValue===null?"unavailable":combinedCashValue>0?"bullish":combinedCashValue<0?"bearish":"neutral",
  };
  return {
    snapshotSchemaVersion:SNAPSHOT_SCHEMA_VERSION,
    scoreModelVersion:SCORE_MODEL_VERSION,
    tradeDate,
    fetchedAt:new Date().toISOString(),
    foreignCashNetShares:{
      value:cash.value,unit:"股",asOf:cash.date,source:"TWSE T86",
      note:cash.note,
      signal:cash.value===null?"unavailable":cash.value>0?"bullish":cash.value<0?"bearish":"neutral"
    },
    otcForeignCashNetShares:{
      value:otcCash.value,unit:"股",asOf:otcCash.date,source:"TPEx tpex_3insti_daily_trading",
      note:otcCash.note,
      signal:otcCash.value===null?"unavailable":otcCash.value>0?"bullish":otcCash.value<0?"bearish":"neutral"
    },
    combinedForeignCashNetShares:combinedCashMetric,
    futuresNetOi:{
      value:fut.value,unit:"口",asOf:fut.date,source:"TAIFEX OpenAPI",note:fut.note,
      signal:fut.value===null?"unavailable":fut.value>0?"bullish":fut.value<0?"bearish":"neutral"
    },
    securitiesLendingSellBalance:{value:sbl.value,unit:sbl.unit,asOf:sbl.date,source:"TWSE TWT93U",note:sbl.note,signal:"neutral"},
    marginShortBalance:{value:margin.value,unit:margin.unit,asOf:margin.date,source:"TWSE MI_MARGN",note:margin.note,signal:"neutral"},
    marketIndex:{value:index.value,unit:"點",asOf:index.date,source:"TWSE FMTQIK",note:index.note,signal:"neutral"},
    foreignFlowBreadth:stockFlow.combinedBreadth,
    foreignMarketFlows:stockFlow.markets,
    topForeignBuys:stockFlow.combinedBuys,
    topForeignSells:stockFlow.combinedSells,
    foreignSectorFlows:stockFlow.combinedSectors,
    ...verdict,
    sources:[
      {label:"證交所 T86 上市個股外陸資買賣超",url:"https://www.twse.com.tw/zh/trading/foreign/t86.html"},
      {label:"櫃買中心上櫃個股三大法人買賣明細",url:"https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading"},
      {label:"櫃買中心上櫃個股每日行情",url:"https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes"},
      {label:"櫃買中心上櫃公司基本資料",url:"https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"},
      {label:"期交所三大法人期貨未平倉",url:"https://openapi.taifex.com.tw/"},
      {label:"證交所借券及借券賣出說明",url:"https://www.twse.com.tw/zh/products/sbl/disclosures/info.html"},
      {label:"證交所融資融券資訊",url:"https://www.twse.com.tw/zh/trading/margin/MI_MARGN.html"},
      {label:"證交所集中市場每日成交資訊",url:"https://www.twse.com.tw/zh/trading/historical/stock-day.html"}
    ]
  };
}
