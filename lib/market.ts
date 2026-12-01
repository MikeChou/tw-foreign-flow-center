export type Signal = "bullish" | "neutral" | "bearish" | "unavailable";
export type Metric = {
  value: number | null;
  unit: string;
  asOf: string | null;
  source: string;
  note: string;
  signal: Signal;
};
export type Snapshot = {
  tradeDate: string | null;
  fetchedAt: string;
  foreignCashNetShares: Metric;
  futuresNetOi: Metric;
  securitiesLendingSellBalance: Metric;
  marginShortBalance: Metric;
  marketIndex: Metric;
  overall: Signal;
  score: number | null;
  reasons: string[];
  cautions: string[];
  sources: { label: string; url: string }[];
};

const TWSE_T86 = "https://www.twse.com.tw/rwd/zh/fund/T86";
const TWSE_MARGIN = "https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN";
const TWSE_SBL = "https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U";
const TAIFEX_FUTURES = "https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate";
const headers = { "User-Agent": "Mozilla/5.0 (compatible; TWForeignFlowCenter/0.1)", Accept: "application/json,text/plain,*/*" };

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
  return /^\d{4,6}$/.test(String(value ?? "").trim());
}
async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(18000) });
  if (!r.ok) throw new Error(`來源回應 ${r.status}`);
  return r.json();
}
async function latestT86(): Promise<{value:number|null; date:string|null; note:string}> {
  for (let back=0; back<7; back++) {
    const date = taipeiYmd(back);
    try {
      const j = await getJson(`${TWSE_T86}?response=json&date=${date}&selectType=ALLBUT0999`);
      if (!Array.isArray(j.data) || j.data.length === 0 || !Array.isArray(j.fields)) continue;
      const ix = j.fields.findIndex((x:string)=>x.includes("外陸資買賣超股數(不含外資自營商)"));
      if (ix < 0) continue;
      const total = j.data.reduce((sum:number,row:any[])=>sum+(n(row[ix]) ?? 0),0);
      return { value: total, date: `${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}`, note:"上市股票外陸資買賣超股數加總；不含外資自營商。單位為股，不等同買賣金額。" };
    } catch {}
  }
  return {value:null,date:null,note:"目前無法取得最近交易日 T86 資料。"};
}
async function latestTaifex(): Promise<{value:number|null;date:string|null;note:string}> {
  try {
    const rows = await getJson(TAIFEX_FUTURES);
    if (!Array.isArray(rows)) throw new Error("資料格式非陣列");
    const row = rows.find((r:any)=>r.ContractCode==="臺股期貨" && r.Item==="外資及陸資");
    if (!row) throw new Error("找不到外資及陸資／臺股期貨資料列");
    const value = n(row["OpenInterest(Net)"]);
    const date = normalizeDate(row.Date);
    return {value,date,note:"臺股期貨契約之外資及陸資未平倉淨額（多單減空單）；負數為淨空。不是所有期貨商品的合計。"};
  } catch (e:any) { return {value:null,date:null,note:`期交所資料暫不可用：${e?.message ?? "未知錯誤"}`} }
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
      const date = taipeiYmd(back);
      const j = await getJson(`https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?response=json&date=${date}`);
      const fields: string[] = j.fields ?? [];
      const rows: any[][] = j.data ?? [];
      const ix = fields.findIndex(x=>x.includes("發行量加權股價指數"));
      if (ix < 0 || !rows.length) continue;
      return { value:n(rows[0][ix]), date:normalizeDate(j.date ?? date), note:"證交所集中市場發行量加權股價指數收盤值；僅代表上市市場大盤。" };
    }
    throw new Error("最近七日未取得指數資料");
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "未知錯誤";
    return { value:null, date:null, note:`大盤指數暫不可用：${message}` };
  }
}

function classify(foreign:number|null, futures:number|null, sbl:number|null): {overall:Signal;score:number|null;reasons:string[];cautions:string[]} {
  const reasons:string[]=[]; const cautions:string[]=[]; let points=0; let count=0;
  if(foreign!==null){count++; points += foreign>0?1:foreign<0?-1:0; reasons.push(`外陸資現貨買賣超為 ${foreign.toLocaleString("zh-TW")} 股，${foreign>0?"現貨呈淨買超":foreign<0?"現貨呈淨賣超":"接近平衡"}。`)}
  if(futures!==null){count++; points += futures>0?1:futures<0?-1:0; reasons.push(`外資臺股期貨未平倉淨額為 ${futures.toLocaleString("zh-TW")} 口，${futures>0?"期貨淨多":futures<0?"期貨淨空":"多空接近平衡"}。`); cautions.push("期交所公布的外資及陸資（FINI）為多家機構彙總結果，不代表每一家機構的個別策略，也不等於外資全部市場部位。")}
  if(sbl!==null){reasons.push(`全市場借券賣出餘額為 ${sbl.toLocaleString("zh-TW")}（原始資料單位依交易所欄位），需與前日比較才能判斷賣壓增減。`); cautions.push("借券賣出餘額是全市場彙總，不能直接歸因外資；單日餘額也不能單獨證明看空意圖。")}
  if(count<2){return {overall:"unavailable",score:null,reasons,cautions:[...cautions,"關鍵資料不足，暫不產生多空總結論。"]}}
  if(foreign!==null && futures!==null && foreign>0 && futures<0) cautions.push("現貨買超、期貨淨空並存，可能是避險或跨市場策略；不能直接判定外資轉空。")
  if(foreign!==null && futures!==null && foreign<0 && futures<0) cautions.push("現貨與期貨同偏空，空方訊號較一致，但仍需觀察連續數日變化。")
  const score=Math.round((points/count+1)*50);
  const overall=score>=67?"bullish":score<=33?"bearish":"neutral";
  reasons.push(`初版方向分數 ${score}/100：僅依目前可用的現貨淨買賣與臺股期貨淨未平倉方向計算，尚非經歷史回測驗證的預測模型。`);
  cautions.push("此分數是簡化觀察指標，不是機率、報酬預測或投資建議；必須累積歷史資料後再校準。")
  return {overall,score,reasons,cautions};
}
export async function buildSnapshot():Promise<Snapshot>{
  const [cash,fut,sbl,margin,index]=await Promise.all([latestT86(),latestTaifex(),latestSbl(),latestMargin(),latestMarketIndex()]);
  const datesMatch = Boolean(cash.date && fut.date && cash.date === fut.date);
  const verdict = datesMatch
    ? classify(cash.value,fut.value,sbl.value)
    : { overall:"unavailable" as Signal, score:null, reasons:["現貨與期貨資料日期尚未對齊，暫不合併計算方向分數。"], cautions:[`現貨資料日期：${cash.date ?? "未取得"}；期貨資料日期：${fut.date ?? "未取得"}。請待兩個官方來源更新至同一交易日後再判讀。`] };
  if (datesMatch && index.date && cash.date && index.date !== cash.date) {
    verdict.cautions.push(`加權指數資料日期為 ${index.date}，與現貨／期貨資料日期 ${cash.date} 不同，請分開閱讀。`);
  }
  const tradeDate = datesMatch ? cash.date : null;
  return {
    tradeDate, fetchedAt:new Date().toISOString(),
    foreignCashNetShares:{value:cash.value,unit:"股",asOf:cash.date,source:"TWSE T86",note:cash.note,signal:cash.value===null?"unavailable":cash.value>0?"bullish":cash.value<0?"bearish":"neutral"},
    futuresNetOi:{value:fut.value,unit:"口",asOf:fut.date,source:"TAIFEX OpenAPI",note:fut.note,signal:fut.value===null?"unavailable":fut.value>0?"bullish":fut.value<0?"bearish":"neutral"},
    securitiesLendingSellBalance:{value:sbl.value,unit:sbl.unit,asOf:sbl.date,source:"TWSE TWT93U",note:sbl.note,signal:"neutral"},
    marginShortBalance:{value:margin.value,unit:margin.unit,asOf:margin.date,source:"TWSE MI_MARGN",note:margin.note,signal:"neutral"},
    marketIndex:{value:index.value,unit:"點",asOf:index.date,source:"TWSE FMTQIK",note:index.note,signal:"neutral"},
    ...verdict,
    sources:[{label:"證交所三大法人買賣超日報",url:"https://www.twse.com.tw/zh/trading/foreign/t86.html"},{label:"期交所三大法人期貨未平倉",url:"https://openapi.taifex.com.tw/"},{label:"證交所借券及借券賣出說明",url:"https://www.twse.com.tw/zh/products/sbl/disclosures/info.html"},{label:"證交所融資融券資訊",url:"https://www.twse.com.tw/zh/trading/margin/MI_MARGN.html"},{label:"證交所集中市場每日成交資訊",url:"https://www.twse.com.tw/zh/trading/historical/stock-day.html"}]
  };
}
