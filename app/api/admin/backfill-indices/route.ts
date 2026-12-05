import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { fetchOtcIndexMonth, fetchTaiwanIndexMonth, type OfficialIndexClose } from "@/lib/market-index";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Month = { year: number; month: number };
type IndexRow = {
  trade_date: string;
  taiex_close: number | null;
  otc_close: number | null;
  taiex_source_date: string | null;
  otc_source_date: string | null;
  taiex_source: string | null;
  otc_source: string | null;
  fetched_at: string;
};

function parseMonth(value: string | null): Month | null {
  const match = value?.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}
function monthKey(value: Month) {
  return `${value.year}-${String(value.month).padStart(2,"0")}`;
}
function compareMonth(a: Month,b: Month) {
  return a.year*12+a.month-(b.year*12+b.month);
}
function followingMonth(value: Month): Month {
  return value.month===12 ? {year:value.year+1,month:1} : {year:value.year,month:value.month+1};
}
function monthList(start: Month,end: Month): Month[] {
  const count=compareMonth(end,start)+1;
  if(count<1 || count>4) throw new Error("每次最多回補四個月份，請分批執行。");
  const output:Month[]=[];
  let cursor=start;
  for(let i=0;i<count;i+=1){output.push(cursor);cursor=followingMonth(cursor);}
  return output;
}
function delay(ms:number){return new Promise((resolve)=>setTimeout(resolve,ms));}
function mergePoints(
  target:Map<string,IndexRow>,
  rows:OfficialIndexClose[],
  market:"taiex"|"otc",
  fetchedAt:string,
) {
  for(const point of rows){
    const row=target.get(point.date) ?? {
      trade_date:point.date,
      taiex_close:null,
      otc_close:null,
      taiex_source_date:null,
      otc_source_date:null,
      taiex_source:null,
      otc_source:null,
      fetched_at:fetchedAt,
    };
    if(market==="taiex"){
      row.taiex_close=point.close;
      row.taiex_source_date=point.date;
      row.taiex_source="TWSE TAIEX/MI_5MINS_HIST";
    }else{
      row.otc_close=point.close;
      row.otc_source_date=point.date;
      row.otc_source="TPEx indexInfo/inx";
    }
    target.set(point.date,row);
  }
}

export async function GET(request:Request){
  const url=new URL(request.url);
  const expected=process.env.INDEX_BACKFILL_TOKEN;
  const suppliedCredential=url.searchParams.get("credential");
  const expectedCredential=expected ? createHash("sha256").update(expected).digest("hex") : "";
  if(!expected || !suppliedCredential || suppliedCredential!==expectedCredential){
    return NextResponse.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
  }
  const start=parseMonth(url.searchParams.get("startMonth"));
  const end=parseMonth(url.searchParams.get("endMonth"));
  if(!start || !end || monthKey(start)<"2023-12" || monthKey(end)>"2026-12" || compareMonth(end,start)<0){
    return NextResponse.json({error:"請提供 2023-12 至 2026-12 之間有效的月份範圍。"},{status:400});
  }
  let months:Month[];
  try{months=monthList(start,end);}
  catch(error){return NextResponse.json({error:error instanceof Error?error.message:"月份區間錯誤"},{status:400});}

  const projectUrl=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret=process.env.SUPABASE_SECRET_KEY;
  if(!projectUrl || !secret){
    return NextResponse.json({error:"Supabase server configuration is missing."},{status:503});
  }

  const points=new Map<string,IndexRow>();
  const fetchedAt=new Date().toISOString();
  const monthAudit:Array<{month:string;taiexRows:number;otcRows:number;firstDate:string|null;lastDate:string|null}>=[];
  try{
    for(const month of months){
      const taiwan=await fetchTaiwanIndexMonth(month.year,month.month);
      await delay(1200);
      const otc=await fetchOtcIndexMonth(month.year,month.month);
      mergePoints(points,taiwan,"taiex",fetchedAt);
      mergePoints(points,otc,"otc",fetchedAt);
      const unionDates=[...new Set([...taiwan.map(x=>x.date),...otc.map(x=>x.date)])].sort();
      monthAudit.push({
        month:monthKey(month),
        taiexRows:taiwan.length,
        otcRows:otc.length,
        firstDate:unionDates[0]??null,
        lastDate:unionDates[unionDates.length-1]??null,
      });
      await delay(1200);
    }
  }catch(error){
    const message=error instanceof Error?error.message:"官方指數來源讀取失敗";
    console.error("[index-backfill] Official source retrieval failed.",{startMonth:monthKey(start),endMonth:monthKey(end),message});
    return NextResponse.json({error:message,saved:0,monthAudit},{status:502,headers:{"Cache-Control":"no-store"}});
  }

  const rows=[...points.values()].sort((a,b)=>a.trade_date.localeCompare(b.trade_date));
  if(!rows.length || rows.some(row=>row.taiex_close===null && row.otc_close===null)){
    return NextResponse.json({error:"回補資料未通過完整性檢查，未寫入資料庫。",saved:0,monthAudit},{status:502});
  }
  // The two Taiwan markets share the same trading calendar. A date mismatch
  // is a data-quality failure, not an invitation to carry a value forward.
  const mismatchedDates=rows.filter(row=>row.taiex_close===null || row.otc_close===null);
  if(mismatchedDates.length){
    return NextResponse.json({
      error:"上市與上櫃官方指數日期未完全配對；為避免錯誤合併，本批次未寫入。",
      saved:0,
      unmatchedDates:mismatchedDates.slice(0,20).map(row=>({date:row.trade_date,taiex:row.taiex_close,otc:row.otc_close})),
      unmatchedCount:mismatchedDates.length,
      monthAudit,
    },{status:502,headers:{"Cache-Control":"no-store"}});
  }

  const supabase=createClient(projectUrl,secret,{auth:{persistSession:false}});
  const {error}=await supabase.from("market_index_history").upsert(rows,{onConflict:"trade_date"});
  if(error){
    console.error("[index-backfill] Supabase upsert failed.",{message:error.message,code:error.code});
    return NextResponse.json({error:error.message,saved:0,monthAudit},{status:502,headers:{"Cache-Control":"no-store"}});
  }
  return NextResponse.json({
    ok:true,
    startMonth:monthKey(start),
    endMonth:monthKey(end),
    saved:rows.length,
    taiexCount:rows.filter(row=>row.taiex_close!==null).length,
    otcCount:rows.filter(row=>row.otc_close!==null).length,
    firstDate:rows[0]?.trade_date??null,
    lastDate:rows[rows.length-1]?.trade_date??null,
    monthAudit,
  },{headers:{"Cache-Control":"no-store"}});
}
