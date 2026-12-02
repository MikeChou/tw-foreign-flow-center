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

const brief = buildStrategyBrief({
  cash: metric(500000000),
  futures: metric(25000),
  breadth: {
    asOf:"2026-12-01",
    stockCount:1000,
    netBuyStocks:720,
    netSellStocks:250,
    netFlatStocks:30,
    netBuyRatio:0.72,
    netSellRatio:0.25,
    pricedStockCount:990,
    industryClassifiedCount:980,
    priceAsOf:"2026-12-01",
  },
  sectors: [
    {industry:"半導體業",stockCount:100,netBuyCount:80,netSellCount:15,netFlatCount:5,netBuyRatio:0.8,netShares:200000000,estimatedNetAmount:30000000000,pricedStockCount:100},
    {industry:"金融保險業",stockCount:50,netBuyCount:10,netSellCount:35,netFlatCount:5,netBuyRatio:0.2,netShares:-40000000,estimatedNetAmount:-7000000000,pricedStockCount:50},
    {industry:"電腦及週邊設備業",stockCount:40,netBuyCount:30,netSellCount:8,netFlatCount:2,netBuyRatio:0.75,netShares:50000000,estimatedNetAmount:6000000000,pricedStockCount:40},
  ],
  topBuys:[{
    code:"2330",name:"台積電",industry:"半導體業",buyShares:100,sellShares:10,netShares:90,
    tradeVolume:1000,closePrice:1000,dailyChangePct:1,netToVolumePct:9,estimatedNetAmount:90000,
  }],
  topSells:[],
  history:[
    {trade_date:"2026-11-25",payload:{foreignCashNetShares:{value:1}}},
    {trade_date:"2026-11-26",payload:{foreignCashNetShares:{value:2}}},
    {trade_date:"2026-11-27",payload:{foreignCashNetShares:{value:3}}},
    {trade_date:"2026-11-30",payload:{foreignCashNetShares:{value:4}}},
  ],
});
assert.equal(brief.cards.length,3);
assert.match(brief.cards[0].headline,/廣泛型買進/);
assert.equal(brief.cards[0].confidence,"medium");
assert.match(brief.cards[1].headline,/同向偏多/);
assert.equal(brief.cards[2].title,"產業輪動與個股選擇");
assert.equal(brief.topSectors[0].industry,"半導體業");
assert.equal(brief.weakSectors[0].industry,"金融保險業");
assert.equal(brief.topBuys[0].code,"2330");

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

const noStockDataBrief = buildStrategyBrief({
  cash:metric(-10000000),
  futures:metric(-100),
});
assert.equal(noStockDataBrief.cards[0].confidence,"unavailable");
assert.equal(noStockDataBrief.cards[2].confidence,"unavailable");

console.log("PASS: directional breadth, hedging divergence, source-date guard, sector ranking, top-stock evidence, and unavailable-data behavior");
