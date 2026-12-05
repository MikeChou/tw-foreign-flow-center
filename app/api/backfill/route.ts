import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Stock = {
  market: "上市" | "上櫃";
  code: string;
  name: string;
  industry: string;
  buyShares: number | null;
  sellShares: number | null;
  netShares: number;
};

type Metric = {
  value: number | null;
  unit: string;
  asOf: string | null;
  source: string;
  note: string;
  signal: string;
};

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
const TWSE_T86 = "https://www.twse.com.tw/rwd/zh/fund/T86";
const TWSE_SBL = "https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U";
const TWSE_MARGIN = "https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN";
const TWSE_INDEX = "https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK";
const TPEX_HISTORICAL = "https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade";
const TPEX_PROFILE = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O";
const TWSE_PROFILE = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L";
const TAIFEX_HISTORICAL = "https://www.taifex.com.tw/enl/eng3/futContractsDate";

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(String(value).replace(/,/g, "").replace(/股|張/g, "").replace(/%/g, "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function isoDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function rocDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return `${year - 1911}/${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}`;
}

function isStockCode(value: unknown): boolean {
  return /^[1-9]\d{3}$/.test(String(value ?? "").trim());
}

function signal(value: number | null): string {
  return value === null ? "unavailable" : value > 0 ? "bullish" : value < 0 ? "bearish" : "neutral";
}

async function requestFollowingRedirects(
  url: string,
  headers: Record<string, string>,
  timeout: number,
): Promise<Response> {
  let currentUrl = url;
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetch(currentUrl, {
      headers,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(timeout),
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) {
      throw new Error(`HTTP ${response.status} redirect without Location; url=${response.url || currentUrl}`);
    }
    currentUrl = new URL(location, currentUrl).toString();
  }
  throw new Error("HTTP redirect limit exceeded");
}

async function requestJson(url: string, headers: Record<string, string> = {}, timeout = 14000): Promise<any> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await requestFollowingRedirects(
        url,
        { "User-Agent": UA, Accept: "application/json,text/plain,*/*", ...headers },
        timeout,
      );
      if (!response.ok) {
        const location = response.headers.get("location");
        const error = new Error(`HTTP ${response.status}${location ? ` Location=${location}` : ""}`);
        if (response.status < 500 && response.status !== 429) throw error;
        lastError = error;
      } else {
        return await response.json();
      }
    } catch (error: unknown) {
      if (error instanceof Error && /^HTTP 4(?!29)/.test(error.message)) throw error;
      lastError = error;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error("JSON 來源連線失敗");
}

async function requestText(url: string, headers: Record<string, string> = {}, timeout = 14000): Promise<string> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await requestFollowingRedirects(
        url,
        { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*", ...headers },
        timeout,
      );
      if (!response.ok) {
        const location = response.headers.get("location");
        const error = new Error(`HTTP ${response.status}${location ? ` Location=${location}` : ""}`);
        if (response.status < 500 && response.status !== 429) throw error;
        lastError = error;
      } else {
        return await response.text();
      }
    } catch (error: unknown) {
      if (error instanceof Error && /^HTTP 4(?!29)/.test(error.message)) throw error;
      lastError = error;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error("HTML 來源連線失敗");
}

function tableOf(raw: any, minFields = 1): { fields: string[]; data: any[][] } | null {
  if (Array.isArray(raw?.fields) && Array.isArray(raw?.data) && raw.fields.length >= minFields) {
    return { fields: raw.fields.map((v: unknown) => String(v)), data: raw.data };
  }
  if (Array.isArray(raw?.tables)) {
    const table = raw.tables.find((item: any) =>
      Array.isArray(item?.fields) && Array.isArray(item?.data) && item.fields.length >= minFields
    );
    if (table) return { fields: table.fields.map((v: unknown) => String(v)), data: table.data };
  }
  return null;
}

function findField(fields: string[], includes: string[], excludes: string[] = []): number {
  return fields.findIndex((field) => {
    const value = field.replace(/\s+/g, "");
    return includes.every((part) => value.includes(part)) && excludes.every((part) => !value.includes(part));
  });
}

function parseListedHtml(html: string): Stock[] {
  const rows = html.match(/<tr\\b[^>]*>[\\s\\S]*?<\\/tr>/gi) ?? [];
  const stocks: Stock[] = [];
  for (const htmlRow of rows) {
    const cells = (htmlRow.match(/<t[dh]\\b[^>]*>[\\s\\S]*?<\\/t[dh]>/gi) ?? []).map(htmlText);
    if (cells.length < 5 || !isStockCode(cells[0])) continue;
    const buy = number(cells[2]);
    const sell = number(cells[3]);
    const net = number(cells[4]);
    if (buy === null || sell === null || net === null) continue;
    stocks.push({
      market: "上市", code: cells[0].trim(), name: cells[1] ?? "",
      industry: "未分類", buyShares: buy, sellShares: sell, netShares: net,
    });
  }
  return stocks;
}

async function fetchListedCash(iso: string): Promise<{ stocks: Stock[]; total: number }> {
  const ymd = iso.replace(/-/g, "");
  const jsonUrls = [
    `${TWSE_T86}?response=json&date=${ymd}&selectType=ALLBUT0999`,
    `https://www.twse.com.tw/fund/T86?response=json&date=${ymd}&selectType=ALLBUT0999`,
    `https://www.twse.com.tw/exchangeReport/T86?response=json&date=${ymd}&selectType=ALLBUT0999`,
  ];
  const failures: string[] = [];
  for (const url of jsonUrls) {
    try {
      const raw = await requestJson(url);
      const table = tableOf(raw, 5);
      if (!table || !table.data.length) throw new Error("T86 JSON 無資料表");
      const code = findField(table.fields, ["證券代號"]);
      const name = findField(table.fields, ["證券名稱"]);
      const buy = findField(table.fields, ["外陸資買進股數"]);
      const sell = findField(table.fields, ["外陸資賣出股數"]);
      const net = findField(table.fields, ["外陸資買賣超股數"]);
      if ([code, name, buy, sell, net].some((index) => index < 0)) throw new Error("T86 JSON 欄位辨識失敗");
      const stocks: Stock[] = table.data
        .filter((row: any[]) => Array.isArray(row) && isStockCode(row[code]))
        .map((row: any[]) => ({
          market: "上市", code: String(row[code]).trim(), name: String(row[name] ?? "").trim(),
          industry: "未分類", buyShares: number(row[buy]), sellShares: number(row[sell]),
          netShares: number(row[net]) ?? 0,
        }));
      if (!stocks.length) throw new Error("T86 JSON 沒有可用普通股資料");
      return { stocks, total: stocks.reduce((sum, stock) => sum + stock.netShares, 0) };
    } catch (error: unknown) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }

  const htmlUrls = [
    `${TWSE_T86}?date=${ymd}&selectType=ALLBUT0999&response=html`,
    `https://www.twse.com.tw/fund/T86?date=${ymd}&selectType=ALLBUT0999&response=html`,
  ];
  for (const url of htmlUrls) {
    try {
      const html = await requestText(url, { Referer: "https://www.twse.com.tw/zh/trading/foreign/t86.html" });
      const stocks = parseListedHtml(html);
      if (!stocks.length) throw new Error("T86 HTML 沒有可辨識的普通股資料");
      return { stocks, total: stocks.reduce((sum, stock) => sum + stock.netShares, 0) };
    } catch (error: unknown) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(`TWSE T86 all JSON/HTML routes failed: ${failures.slice(-4).join(" | ")}`);
}

function objectValue(row: Record<string, unknown>, predicate: (key: string) => boolean): unknown {
  for (const [key, value] of Object.entries(row)) {
    if (predicate(key.toLowerCase().replace(/\s+/g, " "))) return value;
  }
  return undefined;
}

function parseTpexRows(raw: any, iso: string): Stock[] {
  // TPEx dailyTrade repeats the same 3 column labels for seven institutional
  // groups. Column names are not unique. Use the published fixed positions:
  // 2/3/4 = foreign ex-dealer buy/sell/net shares.
  const table = tableOf(raw, 24);
  if (!table) {
    const data = Array.isArray(raw?.data) ? raw.data : [];
    if (!data.length && String(raw?.stat ?? "").toLowerCase() === "ok") return [];
    throw new Error(`TPEx dailyTrade missing 24-column detail table; keys=${Object.keys(raw ?? {}).join(",")}`);
  }

  const stocks: Stock[] = [];
  for (const row of table.data) {
    if (!Array.isArray(row) || row.length < 24 || !isStockCode(row[0])) continue;
    const buy = number(row[2]);
    const sell = number(row[3]);
    const net = number(row[4]);
    const trustNet = number(row[13]);
    const dealerSelf = number(row[16]);
    const dealerHedge = number(row[19]);
    const dealerTotal = number(row[22]);
    const threeTotal = number(row[23]);

    // Reject a row if the published investor-group identities do not hold.
    // This prevents silently storing the wrong repeated buy/sell/net group.
    if ([buy, sell, net, trustNet, dealerSelf, dealerHedge, dealerTotal, threeTotal].some((value) => value === null)) continue;
    if (Math.abs((dealerSelf as number) + (dealerHedge as number) - (dealerTotal as number)) > 1) continue;
    if (Math.abs((net as number) + (trustNet as number) + (dealerTotal as number) - (threeTotal as number)) > 1) continue;

    stocks.push({
      market: "上櫃",
      code: String(row[0]).trim(),
      name: String(row[1] ?? "").trim(),
      industry: "未分類",
      buyShares: buy,
      sellShares: sell,
      netShares: net as number,
    });
  }
  if (!stocks.length) {
    const first = table.data.find((row: any[]) => Array.isArray(row) && isStockCode(row[0]));
    throw new Error(`TPEx dailyTrade rows did not pass 24-column accounting checks; rows=${table.data.length}; sample=${JSON.stringify(first ?? null)}`);
  }

  const reportedDate = raw?.date ?? raw?.Date ?? raw?.tables?.[0]?.date;
  if (reportedDate) {
    const value = String(reportedDate);
    const acceptableDates = [iso, iso.replace(/-/g, "/"), iso.replace(/-/g, ""), rocDate(iso), rocDate(iso).replace(/\//g, "")];
    if (!acceptableDates.some((dateValue) => value.includes(dateValue))) {
      throw new Error(`TPEx 回傳日期不符：${reportedDate}`);
    }
  }
  return stocks;
}

async function fetchOtcCash(iso: string): Promise<{ stocks: Stock[]; total: number }> {
  // TPEx historical legacy endpoint expects ROC YYYY/MM/DD (URL-encoded).
  // Returned rows may display the same date in ROC format.
  const date = encodeURIComponent(rocDate(iso));
  const url = `${TPEX_HISTORICAL}?type=Daily&sect=EW&date=${date}&id=&response=json`;
  const raw = await requestJson(url, { Referer: "https://www.tpex.org.tw/", Origin: "https://www.tpex.org.tw" });
  const stocks = parseTpexRows(raw, iso);
  if (!stocks.length && !["ok", "OK"].includes(String(raw?.stat ?? "")) && Number(raw?.totalCount ?? raw?.total ?? -1) !== 0) {
    throw new Error("TPEx dailyTrade 無可驗證資料");
  }
  return { stocks, total: stocks.reduce((sum, stock) => sum + stock.netShares, 0) };
}

function htmlText(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, " ")
    .trim();
}

function fetchTaifexNet(html: string, iso: string): number {
  const visible = htmlText(html);
  const dateMatch = visible.match(/Date:\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/i);
  if (dateMatch) {
    const returnedDate = `${dateMatch[1]}-${String(Number(dateMatch[2])).padStart(2, "0")}-${String(Number(dateMatch[3])).padStart(2, "0")}`;
    if (returnedDate !== iso) throw new Error(`TAIFEX 回傳日期不符：${returnedDate}`);
  }

  const rows = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  let currentContract = "";
  const otherContracts = new Set(["TE", "TF", "MTX", "TMF", "STF", "TXO", "TFO", "ZEF", "ZFF", "ETF", "GTF", "XIF", "G2F", "M1F", "E4F", "BTF", "SOF", "SHF", "TJF", "SPF", "UNF", "UDF", "SXF", "F1F"]);
  for (const htmlRow of rows) {
    const cells = (htmlRow.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []).map(htmlText);
    if (!cells.length) continue;
    const contractCell = cells.find((cell) =>
      cell === "TX" || cell === "臺股期貨" || cell === "台股期貨" || otherContracts.has(cell)
    );
    if (contractCell) currentContract = contractCell;
    const finiIndex = cells.findIndex((cell) =>
      ["FINI", "Foreign Investors", "外資及陸資", "外資"].includes(cell.trim())
    );
    if (finiIndex < 0 || !["TX", "臺股期貨", "台股期貨"].includes(currentContract)) continue;
    const netOpenInterest = number(cells[finiIndex + 11]);
    if (netOpenInterest !== null) return netOpenInterest;
  }
  const diagnosticRows = rows.map((htmlRow) =>
    (htmlRow.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []).map(htmlText)
  ).filter((cells) => cells.some((cell) => /FINI|Foreign Investors|外資及陸資|^TX$|臺股期貨/i.test(cell)));
  throw new Error(`TAIFEX 指定日期找不到 TX／FINI 未平倉淨口數；date=${dateMatch?.[0] ?? "未辨識"}；trRows=${rows.length}；關鍵列=${JSON.stringify(diagnosticRows.slice(0, 8))}；頁面=${visible.slice(0, 220)}`);
}

async function fetchFutures(iso: string): Promise<number> {
  const date = iso.replace(/-/g, "/");
  const query = encodeURIComponent(date);
  const hosts = ["https://www.bq888.taifex.com.tw", "https://www.taifex.com.tw"];
  const paths = ["/enl/eng3/futContractsDate", "/cht/3/futContractsDate"];
  let lastError: unknown = null;
  for (const host of hosts) {
    for (const path of paths) {
      const url = `${host}${path}?queryDate=${query}`;
      try {
        const html = await requestText(url, {
          Referer: `${host}/`,
          Origin: host,
        });
        return fetchTaifexNet(html, iso);
      } catch (error: unknown) {
        lastError = error;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("TAIFEX 歷史查詢失敗");
}

function extractRows(raw: any, minFields: number): { fields: string[]; data: any[][] } | null {
  return tableOf(raw, minFields);
}

async function fetchBalance(iso: string, kind: "sbl" | "margin"): Promise<number | null> {
  const ymd = iso.replace(/-/g, "");
  const url = kind === "sbl"
    ? `${TWSE_SBL}?date=${ymd}&response=json`
    : `${TWSE_MARGIN}?date=${ymd}&selectType=ALL&response=json`;
  const raw = await requestJson(url);
  const table = extractRows(raw, kind === "sbl" ? 15 : 16);
  if (!table?.data?.length) return null;
  const index = kind === "sbl"
    ? 12
    : (findField(table.fields, ["融券今日餘額"]) >= 0 ? findField(table.fields, ["融券今日餘額"]) : 12);
  const rows = table.data.filter((row: any[]) => Array.isArray(row) && isStockCode(row[0]) && row.length > index);
  if (!rows.length) return null;
  return rows.reduce((sum: number, row: any[]) => sum + (number(row[index]) ?? 0), 0);
}

async function fetchIndex(iso: string): Promise<number | null> {
  const ymd = iso.replace(/-/g, "");
  const raw = await requestJson(`${TWSE_INDEX}?response=json&date=${ymd}`);
  const table = extractRows(raw, 1);
  if (!table?.data?.length) return null;
  const index = findField(table.fields, ["發行量加權股價指數"]);
  return index >= 0 ? number(table.data[0][index]) : null;
}

async function fetchIndustryMap(): Promise<{ listed: Map<string, string>; otc: Map<string, string> }> {
  // Industry labels are optional enrichment. A temporary outage of one
  // company-profile feed must never abort the actual dated flow backfill.
  const [listedResult, otcResult] = await Promise.allSettled([
    requestJson(TWSE_PROFILE),
    requestJson(TPEX_PROFILE, { Referer: "https://www.tpex.org.tw/", Origin: "https://www.tpex.org.tw" }),
  ]);
  const listedRaw = listedResult.status === "fulfilled" ? listedResult.value : [];
  const otcRaw = otcResult.status === "fulfilled" ? otcResult.value : [];
  if (listedResult.status === "rejected") console.warn("[backfill] TWSE industry profile unavailable; using 未分類.", String(listedResult.reason));
  if (otcResult.status === "rejected") console.warn("[backfill] TPEx industry profile unavailable; using 未分類.", String(otcResult.reason));

  const listed = new Map<string, string>();
  const otc = new Map<string, string>();
  if (Array.isArray(listedRaw)) {
    for (const row of listedRaw) {
      const code = String(row["公司代號"] ?? row["公司代碼"] ?? "").trim();
      const industry = String(row["產業別"] ?? "").replace(/^\d{2}\s*/, "").trim();
      if (isStockCode(code) && industry) listed.set(code, industry);
    }
  }
  if (Array.isArray(otcRaw)) {
    for (const row of otcRaw) {
      const code = String(row.SecuritiesCompanyCode ?? "").trim();
      const industry = String(row.SecuritiesIndustryCode ?? "").replace(/^\d{2}\s*/, "").trim();
      if (isStockCode(code) && industry) otc.set(code, industry);
    }
  }
  return { listed, otc };
}

function createMarketPayload(market: "上市" | "上櫃", asOf: string, rows: Stock[]): any {
  const stockCount = rows.length;
  const netShares = rows.reduce((sum, row) => sum + row.netShares, 0);
  const netBuyStocks = rows.filter((row) => row.netShares > 0).length;
  const netSellStocks = rows.filter((row) => row.netShares < 0).length;
  const netFlatStocks = stockCount - netBuyStocks - netSellStocks;
  const industryGroups = new Map<string, Stock[]>();
  for (const row of rows) {
    const industry = row.industry || "未分類";
    const group = industryGroups.get(industry) ?? [];
    group.push(row);
    industryGroups.set(industry, group);
  }
  const sectors = [...industryGroups.entries()].map(([industry, group]) => {
    const buys = group.filter((row) => row.netShares > 0).length;
    const sells = group.filter((row) => row.netShares < 0).length;
    return {
      market, industry, stockCount: group.length, netBuyCount: buys, netSellCount: sells,
      netFlatCount: group.length - buys - sells, netBuyRatio: group.length ? buys / group.length : 0,
      netShares: group.reduce((sum, row) => sum + row.netShares, 0),
      estimatedNetAmount: null, pricedStockCount: 0,
    };
  }).sort((a, b) => b.netShares - a.netShares);
  const topBuys = rows.filter((row) => row.netShares > 0).sort((a, b) => b.netShares - a.netShares).slice(0, 50)
    .map((row) => ({ ...row, tradeVolume: null, closePrice: null, dailyChangePct: null, netToVolumePct: null, estimatedNetAmount: null }));
  const topSells = rows.filter((row) => row.netShares < 0).sort((a, b) => a.netShares - b.netShares).slice(0, 50)
    .map((row) => ({ ...row, tradeVolume: null, closePrice: null, dailyChangePct: null, netToVolumePct: null, estimatedNetAmount: null }));
  return {
    market, asOf, stockCount, netShares, netBuyStocks, netSellStocks, netFlatStocks,
    netBuyRatio: stockCount ? netBuyStocks / stockCount : null,
    netSellRatio: stockCount ? netSellStocks / stockCount : null,
    pricedStockCount: 0, industryClassifiedCount: rows.filter((row) => row.industry !== "未分類").length,
    priceAsOf: null, flowStatus: stockCount ? "available" : "empty",
    quoteSourceAsOf: null, quoteStatus: "unavailable",
    quoteDiagnostic: "歷史回補先保存官方法人買賣超；歷史逐檔成交行情未配對，因此不估算交易金額。",
    topBuys, topSells, sectors, unmatchedStocks: [], pricedStockCodes: [],
  };
}

function metric(value: number | null, unit: string, asOf: string, source: string, note: string): Metric {
  return { value, unit, asOf: value === null ? null : asOf, source, note, signal: signal(value) };
}

function makeCoreSnapshot(iso: string, listed: Stock[], otc: Stock[], otcAvailable: boolean, futures: number, sbl: number | null, margin: number | null, index: number | null, mapped: { listed: Map<string, string>; otc: Map<string, string> }): any {
  const listedRows = listed.map((row) => ({ ...row, industry: mapped.listed.get(row.code) ?? "未分類" }));
  const otcRows = otc.map((row) => ({ ...row, industry: mapped.otc.get(row.code) ?? "未分類" }));
  const listedNet = listedRows.reduce((sum, row) => sum + row.netShares, 0);
  const otcNet = otcRows.reduce((sum, row) => sum + row.netShares, 0);
  const crossAligned = listedRows.length > 0 && otcRows.length > 0;
  const combined = crossAligned ? listedNet + otcNet : null;
  const markets = [
    createMarketPayload("上市", iso, listedRows),
    createMarketPayload("上櫃", iso, otcRows),
  ];
  const foreignFlowBreadth = {
    asOf: crossAligned ? iso : null,
    stockCount: crossAligned ? listedRows.length + otcRows.length : 0,
    netShares: crossAligned ? listedNet + otcNet : 0,
    netBuyStocks: crossAligned ? markets.reduce((sum, item) => sum + item.netBuyStocks, 0) : 0,
    netSellStocks: crossAligned ? markets.reduce((sum, item) => sum + item.netSellStocks, 0) : 0,
    netFlatStocks: crossAligned ? markets.reduce((sum, item) => sum + item.netFlatStocks, 0) : 0,
    netBuyRatio: crossAligned ? (markets.reduce((sum, item) => sum + item.netBuyStocks, 0) / (listedRows.length + otcRows.length)) : null,
    netSellRatio: crossAligned ? (markets.reduce((sum, item) => sum + item.netSellStocks, 0) / (listedRows.length + otcRows.length)) : null,
    pricedStockCount: 0, industryClassifiedCount: markets.reduce((sum, item) => sum + item.industryClassifiedCount, 0),
    priceAsOf: null, markets: markets.map(({ topBuys, topSells, sectors, unmatchedStocks, pricedStockCodes, ...breadth }) => breadth),
  };
  const combinedSectors = crossAligned
    ? [...new Set([...markets[0].sectors, ...markets[1].sectors].map((item) => item.industry))].map((industry) => {
      const group = [...markets[0].sectors, ...markets[1].sectors].filter((item) => item.industry === industry);
      const count = group.reduce((sum, item) => sum + item.stockCount, 0);
      const buyCount = group.reduce((sum, item) => sum + item.netBuyCount, 0);
      const sellCount = group.reduce((sum, item) => sum + item.netSellCount, 0);
      return {
        market: "合併", industry, stockCount: count, netBuyCount: buyCount, netSellCount: sellCount,
        netFlatCount: count - buyCount - sellCount, netBuyRatio: count ? buyCount / count : 0,
        netShares: group.reduce((sum, item) => sum + item.netShares, 0), estimatedNetAmount: null, pricedStockCount: 0,
      };
    }).sort((a, b) => b.netShares - a.netShares)
    : [];
  const points = (listedNet !== 0 ? 1 : 0) + (futures !== 0 ? 1 : 0);
  const direction = (listedNet > 0 ? 1 : listedNet < 0 ? -1 : 0) + (futures > 0 ? 1 : futures < 0 ? -1 : 0);
  const score = Math.round((direction / 2 + 1) * 50);
  const overall = score >= 67 ? "bullish" : score <= 33 ? "bearish" : "neutral";
  const reasons = [
    `上市外資現貨買賣超 ${listedNet.toLocaleString("zh-TW")} 股。`,
    `外資台指期未平倉淨額 ${futures.toLocaleString("zh-TW")} 口。`,
    `歷史回補分數 ${score}/100；此為現貨與期貨方向一致性簡化指標，不是預測機率。`,
  ];
  const cautions = [
    "外資／陸資為機構彙總資料，不代表單一機構策略。",
    "歷史補檔尚未配對歷史逐檔成交價格，估計買賣金額欄位留空，不以推算值代替。",
    "歷史回補分數是方向觀察指標，尚非經回測校準的預測模型。",
  ];
  const allBuys = [...markets[0].topBuys, ...markets[1].topBuys].sort((a, b) => b.netShares - a.netShares).slice(0, 100);
  const allSells = [...markets[0].topSells, ...markets[1].topSells].sort((a, b) => a.netShares - b.netShares).slice(0, 100);
  return {
    snapshotSchemaVersion: 8, tradeDate: iso, fetchedAt: new Date().toISOString(),
    foreignCashNetShares: metric(listedNet, "股", iso, "TWSE T86", "上市普通股外陸資淨買賣超股數。"),
    otcForeignCashNetShares: metric(otcRows.length ? otcNet : null, "股", iso, "TPEx historical dailyTrade", "上櫃普通股外陸資淨買賣超股數。"),
    combinedForeignCashNetShares: metric(combined, "股", iso, "TWSE T86 + TPEx dailyTrade", "兩市場日期一致時合併；不一致則不合併。"),
    futuresNetOi: metric(futures, "口", iso, "TAIFEX futContractsDate", "臺股期貨 FINI 未平倉淨口數；負數為淨空。"),
    securitiesLendingSellBalance: metric(sbl, "股", iso, "TWSE TWT93U", "全市場借券賣出餘額；不是外資專屬部位。"),
    marginShortBalance: metric(margin, "張", iso, "TWSE MI_MARGN", "上市市場融券餘額；不能辨認外資融券部位。"),
    marketIndex: metric(index, "點", iso, "TWSE FMTQIK", "證交所集中市場發行量加權股價指數收盤值。"),
    foreignFlowBreadth, foreignMarketFlows: markets,
    topForeignBuys: allBuys, topForeignSells: allSells, foreignSectorFlows: combinedSectors,
    overall, score, reasons, cautions,
    sources: [
      { label: "TWSE T86", url: "https://www.twse.com.tw/zh/trading/foreign/t86.html" },
      { label: "TPEx historical dailyTrade", url: "https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade" },
      { label: "TAIFEX foreign futures positions", url: "https://www.taifex.com.tw/enl/eng3/futContractsDate" },
    ],
  };
}

async function mapConcurrent<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

function calendarDates(from: string, to: string): string[] {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const dates: string[] = [];
  for (let date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    dates.push(date.toISOString().slice(0, 10));
  }
  return dates;
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  // One-time backfill authorization: only the SHA-256 digest is committed.
  // The original high-entropy token is never stored in this public repository.
  const expectedTokenHash = "0e284a7c7a19fa509ec02c6dcce2044b1346a98628d332ea77fb1ae4100519d0";
  const suppliedTokenHash = createHash("sha256").update(token).digest("hex");
  if (!token || suppliedTokenHash !== expectedTokenHash) {
    console.warn("[backfill] authorization rejected", {
      tokenPresent: Boolean(token),
      tokenLength: token.length,
      suppliedHashPrefix: suppliedTokenHash.slice(0, 12),
    });
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    return NextResponse.json({ error: "請提供有效的 from/to 日期（YYYY-MM-DD）。" }, { status: 400 });
  }
  const dates = calendarDates(from, to);
  if (dates.length > 14) return NextResponse.json({ error: "單次最多回補 14 個日曆日，請分段執行。" }, { status: 400 });
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !supabaseKey) return NextResponse.json({ error: "Supabase server configuration missing." }, { status: 503 });

  const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
  const industryMaps = await fetchIndustryMap();
  const summary = { examinedCalendarDays: dates.length, tradingDays: 0, coreInserted: 0, corePreserved: 0, marketInserted: 0, marketPreserved: 0, nonTradingDays: 0, partialDays: 0, errors: [] as Array<{ date: string; error: string }> };

  await mapConcurrent(dates, 1, async (date) => {
    try {
      const [listedResult, otcResult, futuresResult, sblResult, marginResult, indexResult] = await Promise.allSettled([
        fetchListedCash(date),
        fetchOtcCash(date),
        fetchFutures(date),
        fetchBalance(date, "sbl"),
        fetchBalance(date, "margin"),
        fetchIndex(date),
      ]);
      if (listedResult.status !== "fulfilled" && otcResult.status !== "fulfilled" && futuresResult.status !== "fulfilled") {
        summary.nonTradingDays++;
        return;
      }
      if (listedResult.status !== "fulfilled" || futuresResult.status !== "fulfilled" || otcResult.status !== "fulfilled") {
        summary.partialDays++;
        const messages = [
          listedResult.status === "rejected" ? `T86: ${String(listedResult.reason?.message ?? listedResult.reason)}` : "",
          otcResult.status === "rejected" ? `TPEx: ${String(otcResult.reason?.message ?? otcResult.reason)}` : "",
          futuresResult.status === "rejected" ? `TAIFEX: ${String(futuresResult.reason?.message ?? futuresResult.reason)}` : "",
        ].filter(Boolean);
        summary.errors.push({ date, error: messages.join(" | ") || "核心欄位不足" });
      }
      const listed = listedResult.status === "fulfilled" ? listedResult.value : null;
      const otc = otcResult.status === "fulfilled" ? otcResult.value : null;
      const futures = futuresResult.status === "fulfilled" ? futuresResult.value : null;
      const sbl = sblResult.status === "fulfilled" ? sblResult.value : null;
      const margin = marginResult.status === "fulfilled" ? marginResult.value : null;
      const index = indexResult.status === "fulfilled" ? indexResult.value : null;
      const listedRows = listed?.stocks.map((row) => ({ ...row, industry: industryMaps.listed.get(row.code) ?? "未分類" })) ?? [];
      const otcRows = otc?.stocks.map((row) => ({ ...row, industry: industryMaps.otc.get(row.code) ?? "未分類" })) ?? [];
      const marketPayloads = [
        ...(listed ? [createMarketPayload("上市", date, listedRows)] : []),
        ...(otc ? [createMarketPayload("上櫃", date, otcRows)] : []),
      ];

      for (const market of marketPayloads) {
        const { data: existingMarket, error: readError } = await supabase
          .from("market_daily_snapshots").select("payload")
          .eq("market", market.market).eq("trade_date", date).maybeSingle();
        if (readError) throw new Error(`讀取既有${market.market}快照失敗：${readError.message}`);
        if (existingMarket?.payload?.quoteStatus === "matched") {
          summary.marketPreserved++;
          continue;
        }
        const { error: writeError } = await supabase.from("market_daily_snapshots").upsert({
          market: market.market, trade_date: date, payload: market,
          flow_status: market.flowStatus === "empty" ? "empty" : "available",
          quote_status: market.quoteStatus, fetched_at: new Date().toISOString(),
        }, { onConflict: "market,trade_date" });
        if (writeError) throw new Error(`寫入${market.market}快照失敗：${writeError.message}`);
        summary.marketInserted++;
      }

      if (listed && futures !== null) {
        const snapshot = makeCoreSnapshot(date, listedRows, otcRows, otc !== null, futures, sbl, margin, index, industryMaps);
        const { data: existingCore, error: coreReadError } = await supabase
          .from("daily_snapshots").select("payload")
          .eq("trade_date", date).maybeSingle();
        if (coreReadError) throw new Error(`讀取既有核心快照失敗：${coreReadError.message}`);
        const existingPayload = existingCore?.payload;
        const existingHasBetterQuotes = existingPayload?.snapshotSchemaVersion === 8
          && Array.isArray(existingPayload.foreignMarketFlows)
          && existingPayload.foreignMarketFlows.some((market: any) => market.market === "上市" && market.quoteStatus === "matched");
        if (existingHasBetterQuotes) {
          summary.corePreserved++;
        } else {
          const { error: coreWriteError } = await supabase.from("daily_snapshots").upsert({
            trade_date: date, payload: snapshot, overall: snapshot.overall,
            score: snapshot.score, fetched_at: snapshot.fetchedAt,
          }, { onConflict: "trade_date" });
          if (coreWriteError) throw new Error(`寫入核心快照失敗：${coreWriteError.message}`);
          summary.coreInserted++;
        }
        summary.tradingDays++;
      } else {
        summary.partialDays++;
      }
    } catch (error: unknown) {
      summary.partialDays++;
      summary.errors.push({ date, error: error instanceof Error ? error.message : String(error) });
    }
  });

  return NextResponse.json({ ok: summary.errors.length === 0, from, to, ...summary }, {
    headers: { "Cache-Control": "no-store" },
  });
}
