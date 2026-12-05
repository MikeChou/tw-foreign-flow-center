export type OfficialIndexClose = { date: string; close: number };

type OfficialTable = { fields: string[]; data: unknown[][] };

const TWSE_URL = "https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_HIST";
const TPEX_URL = "https://www.tpex.org.tw/www/zh-tw/indexInfo/inx";

const twseHeaders = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
};
const tpexHeaders = {
  ...twseHeaders,
  Referer: "https://www.tpex.org.tw/",
  Origin: "https://www.tpex.org.tw",
};

function normalizeDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const source = String(value).trim();
  let match = source.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = source.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (match) return `${match[1]}-${match[2].padStart(2,"0")}-${match[3].padStart(2,"0")}`;
  match = source.match(/(\d{2,3})\D+(\d{1,2})\D+(\d{1,2})/);
  if (match) return `${Number(match[1])+1911}-${match[2].padStart(2,"0")}-${match[3].padStart(2,"0")}`;
  const digits = source.replace(/\D/g, "");
  if (digits.length === 7) return `${Number(digits.slice(0,3))+1911}-${digits.slice(3,5)}-${digits.slice(5,7)}`;
  return null;
}

function parseNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(number) && number > 0 ? number : null;
}

function findTable(payload: any, firstField: string): OfficialTable {
  const tables: OfficialTable[] = [];
  if (Array.isArray(payload?.fields) && Array.isArray(payload?.data)) {
    tables.push({ fields: payload.fields, data: payload.data });
  }
  for (const table of payload?.tables ?? []) {
    if (Array.isArray(table?.fields) && Array.isArray(table?.data)) {
      tables.push({ fields: table.fields, data: table.data });
    }
  }
  const result = tables.find((table) =>
    String(table.fields[0] ?? "").replace(/<[^>]*>/g, "").trim() === firstField
  );
  if (!result) throw new Error(`指數來源回應找不到「${firstField}」資料表`);
  return result;
}

async function getJson(url: string, headers: Record<string, string>): Promise<any> {
  const response = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error(`官方指數來源 HTTP ${response.status}`);
  const result = await response.json();
  if (!result || typeof result !== "object") throw new Error("官方指數來源回傳格式錯誤");
  return result;
}

function monthKey(year: number, month: number) {
  return `${year}-${String(month).padStart(2,"0")}-`;
}

/** TWSE official monthly daily archive; uses each row's own transaction date. */
export async function fetchTaiwanIndexMonth(year: number, month: number): Promise<OfficialIndexClose[]> {
  const requestedDate = `${year}${String(month).padStart(2,"0")}01`;
  const payload = await getJson(`${TWSE_URL}?date=${requestedDate}&response=json`, twseHeaders);
  const table = findTable(payload, "日期");
  const dateIndex = table.fields.findIndex((field) => String(field).replace(/<[^>]*>/g,"").trim() === "日期");
  const closeIndex = table.fields.findIndex((field) => String(field).replace(/<[^>]*>/g,"").trim() === "收盤指數");
  if (dateIndex < 0 || closeIndex < 0) throw new Error(`TWSE MI_5MINS_HIST 欄位無法辨識：${table.fields.join("、")}`);

  const points = new Map<string, number>();
  for (const row of table.data) {
    if (!Array.isArray(row)) continue;
    const date = normalizeDate(row[dateIndex]);
    const close = parseNumber(row[closeIndex]);
    if (date?.startsWith(monthKey(year,month)) && close !== null) points.set(date,close);
  }
  const rows = [...points.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([date,close])=>({date,close}));
  if (!rows.length) throw new Error(`TWSE ${year}-${String(month).padStart(2,"0")} 沒有可用指數資料`);
  return rows;
}

/** TPEx official monthly index archive; uses each row's own transaction date. */
export async function fetchOtcIndexMonth(year: number, month: number): Promise<OfficialIndexClose[]> {
  const date = `${year}/${String(month).padStart(2,"0")}/01`;
  const url = `${TPEX_URL}?date=${encodeURIComponent(date)}&response=json`;
  const payload = await getJson(url,tpexHeaders);
  const table = findTable(payload,"日期");
  const dateIndex = table.fields.findIndex((field)=>String(field).replace(/<[^>]*>/g,"").trim()==="日期");
  const closeIndex = table.fields.findIndex((field)=>String(field).replace(/<[^>]*>/g,"").trim()==="收市");
  if(dateIndex<0 || closeIndex<0) throw new Error(`TPEx indexInfo/inx 欄位無法辨識：${table.fields.join("、")}`);

  const points = new Map<string,number>();
  for(const row of table.data){
    if(!Array.isArray(row)) continue;
    const tradingDate=normalizeDate(row[dateIndex]);
    const close=parseNumber(row[closeIndex]);
    if(tradingDate?.startsWith(monthKey(year,month)) && close!==null) points.set(tradingDate,close);
  }
  const rows=[...points.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([date,close])=>({date,close}));
  if(!rows.length) throw new Error(`TPEx ${year}-${String(month).padStart(2,"0")} 沒有可用指數資料`);
  return rows;
}

function taipeiParts() {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const value=(type:string)=>parts.find((part)=>part.type===type)?.value ?? "";
  return {year:Number(value("year")),month:Number(value("month")),date:`${value("year")}-${value("month")}-${value("day")}`};
}

export async function fetchLatestOfficialIndexCloses(): Promise<{taiex:OfficialIndexClose|null;otc:OfficialIndexClose|null}> {
  const today=taipeiParts();
  let taiex:OfficialIndexClose|null=null;
  let otc:OfficialIndexClose|null=null;
  for(let offset=0;offset<3 && (!taiex || !otc);offset+=1){
    const absolute=today.year*12+today.month-1-offset;
    const year=Math.floor(absolute/12);
    const month=absolute%12+1;
    const results: [
      PromiseSettledResult<OfficialIndexClose[]>,
      PromiseSettledResult<OfficialIndexClose[]>
    ] = await Promise.allSettled([
      taiex ? Promise.resolve([] as OfficialIndexClose[]) : fetchTaiwanIndexMonth(year,month),
      otc ? Promise.resolve([] as OfficialIndexClose[]) : fetchOtcIndexMonth(year,month),
    ]);
    if(results[0].status==="fulfilled" && !taiex){
      const values: OfficialIndexClose[] = results[0].value.filter((point: OfficialIndexClose)=>point.date<=today.date);
      taiex=values[values.length-1] ?? null;
    }
    if(results[1].status==="fulfilled" && !otc){
      const values: OfficialIndexClose[] = results[1].value.filter((point: OfficialIndexClose)=>point.date<=today.date);
      otc=values[values.length-1] ?? null;
    }
  }
  return {taiex,otc};
}
