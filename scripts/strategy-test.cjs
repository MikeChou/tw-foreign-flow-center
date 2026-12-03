const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("lib/strategy.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText;

const moduleBox = { exports: {} };
vm.runInNewContext(
  compiled,
  {
    module: moduleBox,
    exports: moduleBox.exports,
    Array,
    Number,
    Math,
    String,
  },
  { filename: "strategy.transpiled.cjs" },
);

const { buildStrategyBrief } = moduleBox.exports;
const metric = (value, asOf="2026-12-01") => ({
  value, unit:"", asOf, source:"test", note:"", signal:"neutral",
});
const marketBreadth = (market, netShares, stockCount, netBuyStocks, netSellStocks) => ({
  market,
  asOf:"2026-12-01",
  stockCount,
  netShares,
  netBuyStocks,
  netSellStocks,
  netFlatStocks:stockCount-netBuyStocks-netSellStocks,
  netBuyRatio:netBuyStocks/stockCount,
  netSellRatio:netSellStocks/stockCount,
  pricedStockCount:stockCount,
  industryClassifiedCount:stockCount,
  priceAsOf:"2026-12-01",
  flowStatus:"available",
});
const sector = (market, industry, stockCount, netBuyCount, netSellCount, netShares, amount) => ({
  market,
  industry,
  stockCount,
  netBuyCount,
  netSellCount,
  netFlatCount:stockCount-netBuyCount-netSellCount,
  netBuyRatio:netBuyCount/stockCount,
  netShares,
  estimatedNetAmount:amount,
  pricedStockCount:stockCount,
});
const stock = (market, code, name, industry, netShares, amount) => ({
  market, code, name, industry,
  buyShares:Math.max(netShares,0),
  sellShares:Math.max(-netShares,0),
  netShares,
  tradeVolume:10000,
  closePrice:1000,
  dailyChangePct:1,
  netToVolumePct:netShares/100,
  estimatedNetAmount:amount,
});

const sectors = [
  sector("合併","半導體業",100,80,15,200000000,30000000000),
  sector("合併","金融保險業",50,10,35,-40000000,-7000000000),
  sector("合併","電腦及週邊設備業",40,30,8,50000000,6000000000),
];
const markets = [
  {
    ...marketBreadth("上市",800,2,1,1),
    topBuys:[stock("上市","2330","台積電","半導體業",1000,1000000)],
    topSells:[stock("上市","2317","鴻海","其他電子業",-200,-40000)],
    sectors:[sector("上市","半導體業",1,1,0,1000,1000000)],
  },
  {
    ...marketBreadth("上櫃",200,2,1,1),
    topBuys:[stock("上櫃","6488","環球晶","半導體業",500,250000)],
    topSells:[stock("上櫃","5274","信驊","電子零組件業",-300,-900000)],
    sectors:[sector("上櫃","半導體業",1,1,0,500,250000)],
  },
];

const brief = buildStrategyBrief({
  cash: metric(1000),
  futures: metric(25000),
  breadth: {
    asOf:"2026-12-01",
    stockCount:4,
    netShares:1000,
    netBuyStocks:2,
    netSellStocks:2,
    netFlatStocks:0,
    netBuyRatio:0.5,
    netSellRatio:0.5,
    pricedStockCount:4,
    industryClassifiedCount:4,
    priceAsOf:"2026-12-01",
    markets:[
      marketBreadth("上市",800,2,1,1),
      marketBreadth("上櫃",200,2,1,1),
    ],
  },
  sectors,
  marketFlows:markets,
  topBuys:[...markets[0].topBuys,...markets[1].topBuys],
  topSells:[...markets[0].topSells,...markets[1].topSells],
  history:[
    {trade_date:"2026-11-25",payload:{combinedForeignCashNetShares:{value:1}}},
    {trade_date:"2026-11-26",payload:{combinedForeignCashNetShares:{value:2}}},
    {trade_date:"2026-11-27",payload:{combinedForeignCashNetShares:{value:3}}},
    {trade_date:"2026-11-30",payload:{combinedForeignCashNetShares:{value:4}}},
  ],
});
assert.equal(brief.cards.length,3);
assert.match(brief.cards[0].headline,/個股分化|廣泛型/);
assert.equal(brief.cards[1].headline,"現貨與期貨同向偏多");
assert.equal(brief.cards[2].title,"產業輪動與個股選擇");
assert.equal(brief.sectorRankingBasis,"estimated-net-flow");
assert.equal(brief.topSectors[0].industry,"半導體業");
assert.equal(brief.weakSectors[0].industry,"金融保險業");
assert.equal(brief.topBuys.some((item)=>item.market==="上櫃" && item.code==="6488"),true);

const hedgeBrief = buildStrategyBrief({
  cash:metric(500000000),
  futures:metric(-80000),
});
assert.match(hedgeBrief.cards[1].headline,/方向背離/);
assert.equal(hedgeBrief.cards[1].tone,"warning");

const dateMismatchBrief = buildStrategyBrief({
  cash:metric(500000000,"2026-12-01"),
  futures:metric(-80000,"2026-11-30"),
});
assert.match(dateMismatchBrief.cards[1].headline,/日期未對齊/);
assert.equal(dateMismatchBrief.cards[1].confidence,"unavailable");

const marketsNotAligned = [
  {
    ...marketBreadth("上市",800,2,1,1),
    topBuys:[],topSells:[],
    sectors:[sector("上市","半導體業",2,1,1,800,null)],
  },
  {
    ...marketBreadth("上櫃",200,2,1,1),
    asOf:"2026-11-30",
    topBuys:[],topSells:[],
    sectors:[sector("上櫃","電子零組件業",2,1,1,200,null)],
  },
];
const separatedBrief = buildStrategyBrief({
  cash:metric(null,null),
  futures:metric(-1200,"2026-12-01"),
  breadth:{
    asOf:null,stockCount:0,netShares:0,netBuyStocks:0,netSellStocks:0,netFlatStocks:0,
    netBuyRatio:null,netSellRatio:null,pricedStockCount:0,industryClassifiedCount:0,
    priceAsOf:null,
    markets:marketsNotAligned,
  },
  marketFlows:marketsNotAligned,
});
assert.match(separatedBrief.cards[0].headline,/日期未對齊/);
assert.equal(separatedBrief.cards[0].tone,"warning");
assert.match(separatedBrief.cards[0].evidence.join(" "),/上市/);
assert.match(separatedBrief.cards[0].evidence.join(" "),/上櫃/);
assert.match(separatedBrief.cards[1].headline,/上市與上櫃現貨日期尚未對齊/);
assert.match(separatedBrief.cards[2].headline,/日期未對齊/);
assert.equal(separatedBrief.cards[2].tone,"warning");
assert.equal(separatedBrief.sectorRankingBasis,"unavailable");

const noStockDataBrief = buildStrategyBrief({
  cash:metric(-10000000),
  futures:metric(-100),
});
assert.equal(noStockDataBrief.cards[0].confidence,"unavailable");
assert.equal(noStockDataBrief.cards[2].confidence,"unavailable");

const missingOtcMarkets = [
  {
    ...marketBreadth("上市",800,2,1,1),
    flowStatus:"available",
  },
  {
    ...marketBreadth("上櫃",0,0,0,0),
    asOf:null,
    flowStatus:"unavailable",
    netShares:0,
  },
];
const missingOtcFlowSnapshot = {
  ...marketSnapshot("上市","2026-12-01",[],[],[]),
  sectors:[],
};
const unavailableOtcBrief = buildStrategyBrief({
  cash:metric(null,null),
  futures:metric(-1200,"2026-12-01"),
  breadth:{
    asOf:null,stockCount:0,netShares:0,netBuyStocks:0,netSellStocks:0,netFlatStocks:0,
    netBuyRatio:null,netSellRatio:null,pricedStockCount:0,industryClassifiedCount:0,
    priceAsOf:null,markets:missingOtcMarkets,
  },
  marketFlows:[
    {...missingOtcFlowSnapshot,flowStatus:"available"},
    {
      ...marketSnapshot("上櫃",null,[],[],[]),
      flowStatus:"unavailable",
      sectors:[],
    },
  ],
});
assert.match(unavailableOtcBrief.cards[0].evidence.join(" "),/上櫃：官方外資資料來源未取得/);
assert.match(unavailableOtcBrief.cards[2].evidence.join(" "),/上櫃：官方外資資料來源未取得/);
assert.doesNotMatch(unavailableOtcBrief.cards[2].evidence.join(" "),/上櫃.*0 檔有效個股/);

console.log("PASS: combined listed/OTC strategy, separate-market date mismatch, directional breadth, hedge interpretation, sector ranking, and unavailable-data behavior");


const duplicateDateBrief = buildStrategyBrief({
  cash:metric(900000000,"2026-12-01"),
  futures:metric(25000,"2026-12-01"),
  breadth:{
    asOf:"2026-12-01",stockCount:4,netShares:900000000,
    netBuyStocks:3,netSellStocks:1,netFlatStocks:0,
    netBuyRatio:0.75,netSellRatio:0.25,pricedStockCount:4,
    industryClassifiedCount:4,priceAsOf:"2026-12-01",markets:[],
  },
  history:[
    {trade_date:"2026-11-27",payload:{combinedForeignCashNetShares:{value:1,asOf:"2026-11-27"}}},
    {trade_date:"2026-11-28",payload:{combinedForeignCashNetShares:{value:2,asOf:"2026-11-28"}}},
    {trade_date:"2026-11-30",payload:{combinedForeignCashNetShares:{value:3,asOf:"2026-11-30"}}},
    {trade_date:"2026-12-01",payload:{combinedForeignCashNetShares:{value:4,asOf:"2026-12-01"}}},
  ],
});
assert.match(duplicateDateBrief.cards[0].evidence.join(" "),/4 個交易日/);
assert.equal(duplicateDateBrief.cards[0].confidence,"low");

const allOutflowBrief = buildStrategyBrief({
  cash:metric(-500000000),
  futures:metric(-25000),
  breadth:{
    asOf:"2026-12-01",stockCount:4,netShares:-500000000,
    netBuyStocks:0,netSellStocks:4,netFlatStocks:0,
    netBuyRatio:0,netSellRatio:1,pricedStockCount:4,
    industryClassifiedCount:4,priceAsOf:"2026-12-01",markets:[],
  },
  sectors:[
    sector("合併","半導體業",2,0,2,-200000000,-20000000000),
    sector("合併","金融業",2,0,2,-300000000,-30000000000),
  ],
});
assert.equal(allOutflowBrief.topSectors.length,0);
assert.equal(allOutflowBrief.weakSectors.length,2);
assert.equal(allOutflowBrief.sectorRankingBasis,"estimated-net-flow");
assert.match(allOutflowBrief.cards[2].headline,/淨流出/);
assert.doesNotMatch(allOutflowBrief.cards[2].headline,/淨流入/);

console.log("PASS: duplicate-date continuity guard and no false sector-inflow labels when all priced sectors are negative");

const directionalHistory = [];
for (const date of ["2026-11-17","2026-11-18","2026-11-19","2026-11-20","2026-11-23","2026-11-24","2026-11-25","2026-11-26","2026-11-27"]) {
  directionalHistory.push({
    trade_date:date,
    payload:{combinedForeignCashNetShares:{value:1000000,asOf:date}},
  });
}
const tenDayDirectionalBrief = buildStrategyBrief({
  cash:metric(1000000,"2026-12-01"),
  futures:metric(25000,"2026-12-01"),
  breadth:{
    asOf:"2026-12-01",stockCount:4,netShares:1000000,
    netBuyStocks:3,netSellStocks:1,netFlatStocks:0,
    netBuyRatio:0.75,netSellRatio:0.25,pricedStockCount:4,
    industryClassifiedCount:4,priceAsOf:"2026-12-01",markets:[],
  },
  history:directionalHistory,
});
assert.equal(tenDayDirectionalBrief.cards[0].confidence,"high");
assert.match(tenDayDirectionalBrief.cards[0].evidence.join(" "),/10 個交易日/);

const mixedCoverageBrief = buildStrategyBrief({
  cash:metric(1000),
  futures:metric(200),
  breadth:{
    asOf:"2026-12-01",stockCount:4,netShares:1000,
    netBuyStocks:3,netSellStocks:1,netFlatStocks:0,
    netBuyRatio:0.75,netSellRatio:0.25,pricedStockCount:3,
    industryClassifiedCount:4,priceAsOf:"2026-12-01",markets:[],
  },
  sectors:[
    sector("合併","半導體業",2,2,0,900,100000),
    sector("合併","金融業",2,1,1,100,null),
  ],
});
assert.equal(mixedCoverageBrief.sectorRankingBasis,"net-buy-breadth");
assert.equal(mixedCoverageBrief.topSectors.length,1);
assert.equal(mixedCoverageBrief.topSectors[0].industry,"半導體業");


function marketSnapshot(market, date, buyList, sellList, sectorList=[], unmatchedStocks=[]) {
  const stockCount = buyList.length + sellList.length;
  const netShares = [...buyList,...sellList].reduce((sum,item)=>sum+item.netShares,0);
  return {
    market,
    asOf:date,
    stockCount,
    netShares,
    netBuyStocks:buyList.length,
    netSellStocks:sellList.length,
    netFlatStocks:0,
    netBuyRatio:stockCount?buyList.length/stockCount:null,
    netSellRatio:stockCount?sellList.length/stockCount:null,
    pricedStockCount:stockCount,
    industryClassifiedCount:stockCount,
    priceAsOf:date,
    topBuys:buyList,
    topSells:sellList,
    sectors:sectorList,
    unmatchedStocks,
    pricedStockCodes:[...buyList,...sellList]
      .filter((item)=>!unmatchedStocks.some((issue)=>issue.code===item.code))
      .map((item)=>item.code),
  };
}

const quoteGap = {
  market:"上櫃",
  code:"6488",
  name:"環球晶",
  industry:"半導體業",
  netShares:500000,
  reasonCode:"source-row-missing",
  reason:"行情來源未回傳此代號；可能是當日無成交、停牌、代號差異或來源缺列，仍需核對。",
};
const marketWideDateMismatch = {
  market:"上市",
  code:"1101",
  name:"台泥",
  industry:"水泥工業",
  netShares:100000,
  reasonCode:"date-mismatch",
  reason:"行情來源日 2026-11-24 與外資資料日 2026-11-25 不一致，為避免錯配而不使用。",
};
const persistenceHistory = [];
const dates = ["2026-11-25","2026-11-26","2026-11-27","2026-11-30","2026-12-01"];
for (const date of dates) {
  const listedBuy = stock("上市","2330","台積電","半導體業",1000000,1000000000);
  const otcBuy = stock("上櫃","6488","環球晶","半導體業",500000,250000000);
  const listedSell = stock("上市","2317","鴻海","其他電子業",-200000,-40000000);
  const otcSell = stock("上櫃","5274","信驊","電子零組件業",-300000,-900000000);
  persistenceHistory.push({
    trade_date:date,
    payload:{
      foreignFlowBreadth:{asOf:date},
      foreignSectorFlows:[
        sector("合併","半導體業",10,9,1,1500000,1250000000),
        sector("合併","金融業",8,1,7,-700000,-800000000),
      ],
      foreignMarketFlows:[
        marketSnapshot("上市",date,[listedBuy],[listedSell],[],[marketWideDateMismatch]),
        marketSnapshot("上櫃",date,[otcBuy],[otcSell],[],[quoteGap]),
      ],
    },
  });
}
const currentPersistenceSectors = [
  sector("合併","半導體業",10,9,1,1500000,1250000000),
  sector("合併","金融業",8,1,7,-700000,-800000000),
];
const currentPersistenceMarkets = [
  marketSnapshot("上市","2026-12-01",[stock("上市","2330","台積電","半導體業",1000000,1000000000)],[stock("上市","2317","鴻海","其他電子業",-200000,-40000000)],[]),
  marketSnapshot("上櫃","2026-12-01",[stock("上櫃","6488","環球晶","半導體業",500000,250000000)],[stock("上櫃","5274","信驊","電子零組件業",-300000,-900000000)],[],[quoteGap]),
];
const persistenceBrief = buildStrategyBrief({
  cash:metric(1000000000,"2026-12-01"),
  futures:metric(25000,"2026-12-01"),
  breadth:{
    asOf:"2026-12-01",stockCount:4,netShares:1000000,
    netBuyStocks:2,netSellStocks:2,netFlatStocks:0,
    netBuyRatio:0.5,netSellRatio:0.5,pricedStockCount:4,
    industryClassifiedCount:4,priceAsOf:"2026-12-01",
    markets:[marketBreadth("上市",800,2,1,1),marketBreadth("上櫃",200,2,1,1)],
  },
  sectors:currentPersistenceSectors,
  marketFlows:currentPersistenceMarkets,
  history:persistenceHistory,
});
assert.equal(persistenceBrief.persistence.storedSectorDays,4);
assert.equal(persistenceBrief.persistence.sectorObservedDays,5);
assert.match(persistenceBrief.cards[2].evidence.join(" "),/過去已存檔產業資料日（不含本日）：4 個不同資料日/);
assert.equal(persistenceBrief.persistence.inflowSectors[0].industry,"半導體業");
assert.equal(persistenceBrief.persistence.inflowSectors[0].positiveDays,5);
assert.equal(persistenceBrief.persistence.outflowSectors[0].industry,"金融業");
assert.equal(persistenceBrief.persistence.outflowSectors[0].negativeDays,5);
assert.equal(persistenceBrief.persistence.marketObservedDays.find(x=>x.market==="上市").observedDays,5);
assert.equal(persistenceBrief.persistence.recurringBuys.find(x=>x.code==="2330").buyAppearances,5);
assert.equal(persistenceBrief.persistence.recurringBuys.find(x=>x.code==="6488").market,"上櫃");
assert.equal(persistenceBrief.persistence.recurringSells.find(x=>x.code==="5274").sellAppearances,5);
const trackedQuoteGap = persistenceBrief.persistence.quoteIssues.find((item)=>item.code==="6488");
assert.equal(trackedQuoteGap.occurrenceDays,5);
assert.equal(trackedQuoteGap.observedDays,5);
assert.equal(trackedQuoteGap.currentlyUnmatched,true);
assert.equal(trackedQuoteGap.firstSeenDate,"2026-11-25");
assert.equal(trackedQuoteGap.lastSeenDate,"2026-12-01");
assert.equal(
  persistenceBrief.persistence.quoteIssues.some((item)=>item.code==="1101"),
  false,
  "a market-wide date mismatch should not be tracked as an individual stock issue",
);

const recoveredQuoteGapBrief = buildStrategyBrief({
  cash:metric(1000000000,"2026-12-01"),
  futures:metric(25000,"2026-12-01"),
  breadth:{
    asOf:"2026-12-01",stockCount:4,netShares:1000000,
    netBuyStocks:2,netSellStocks:2,netFlatStocks:0,
    netBuyRatio:0.5,netSellRatio:0.5,pricedStockCount:4,
    industryClassifiedCount:4,priceAsOf:"2026-12-01",
    markets:[marketBreadth("上市",800,2,1,1),marketBreadth("上櫃",200,2,1,1)],
  },
  sectors:currentPersistenceSectors,
  marketFlows:currentPersistenceMarkets.map((market)=>({
    ...market,
    unmatchedStocks:[],
    pricedStockCodes:market.market==="上櫃"
      ? [...market.pricedStockCodes,"6488"]
      : market.pricedStockCodes,
  })),
  history:persistenceHistory,
});
const recoveredQuoteGap = recoveredQuoteGapBrief.persistence.quoteIssues.find((item)=>item.code==="6488");
assert.equal(recoveredQuoteGap.currentlyUnmatched,false);
assert.equal(recoveredQuoteGap.resolutionStatus,"recovered");
assert.equal(recoveredQuoteGap.occurrenceDays,4);

const unobservedQuoteGapBrief = buildStrategyBrief({
  cash:metric(1000000000,"2026-12-01"),
  futures:metric(25000,"2026-12-01"),
  breadth:{
    asOf:"2026-12-01",stockCount:4,netShares:1000000,
    netBuyStocks:2,netSellStocks:2,netFlatStocks:0,
    netBuyRatio:0.5,netSellRatio:0.5,pricedStockCount:4,
    industryClassifiedCount:4,priceAsOf:"2026-12-01",
    markets:[marketBreadth("上市",800,2,1,1),marketBreadth("上櫃",200,2,1,1)],
  },
  sectors:currentPersistenceSectors,
  marketFlows:currentPersistenceMarkets.map((market)=>({
    ...market,
    topBuys:market.market==="上櫃"?[]:market.topBuys,
    unmatchedStocks:[],
    pricedStockCodes:market.market==="上櫃"?[]:market.pricedStockCodes,
  })),
  history:persistenceHistory,
});
const unobservedQuoteGap = unobservedQuoteGapBrief.persistence.quoteIssues.find((item)=>item.code==="6488");
assert.equal(unobservedQuoteGap.resolutionStatus,"not-observed");
assert.equal(unobservedQuoteGap.currentlyUnmatched,false);

console.log("PASS: quote-gap persistence distinguishes confirmed recovery from symbols absent in later source feeds");
