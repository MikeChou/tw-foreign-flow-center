const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("lib/analysis.ts", "utf8");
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
    Map,
    Number,
    Array,
    Math,
    String,
  },
  { filename: "analysis.transpiled.cjs" },
);

const {
  analyzeCashFuturesAlignment,
  summarizeMetricTrend,
  countRecentDirections,
  hasRepeatedIndexCloseValues,
  analyzeSixIndicatorIndexRelationships,
} = moduleBox.exports;

const aligned = analyzeCashFuturesAlignment(-100, -20);
assert.equal(aligned.tone, "bearish");
assert.match(aligned.title, /方向一致/);

const divergence = analyzeCashFuturesAlignment(100, -20);
assert.equal(divergence.tone, "warning");
assert.match(divergence.title, /方向背離/);

const unavailable = analyzeCashFuturesAlignment(null, -20);
assert.equal(unavailable.tone, "unavailable");

const history = [
  { trade_date: "2026-11-24", overall: "bullish", score: 100, payload: {
    foreignCashNetShares: { value: 10, asOf: "2026-11-24" },
    futuresNetOi: { value: 60, asOf: "2026-11-24" },
    marketIndex: { value: 1000, asOf: "2026-11-24" },
  }},
  { trade_date: "2026-11-25", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 15, asOf: "2026-11-25" },
    futuresNetOi: { value: 70, asOf: "2026-11-25" },
    marketIndex: { value: 1010, asOf: "2026-11-25" },
  }},
  { trade_date: "2026-11-26", overall: "bearish", score: 0, payload: {
    foreignCashNetShares: { value: 20, asOf: "2026-11-26" },
    futuresNetOi: { value: 80, asOf: "2026-11-26" },
    marketIndex: { value: 1020, asOf: "2026-11-26" },
  }},
  { trade_date: "2026-11-27", overall: "bearish", score: 0, payload: {
    foreignCashNetShares: { value: 25, asOf: "2026-11-27" },
    futuresNetOi: { value: 90, asOf: "2026-11-27" },
    marketIndex: { value: 1030, asOf: "2026-11-27" },
  }},
  { trade_date: "2026-11-30", overall: "bearish", score: 0, payload: {
    foreignCashNetShares: { value: 30, asOf: "2026-11-30" },
    futuresNetOi: { value: 100, asOf: "2026-11-30" },
    marketIndex: { value: 1040, asOf: "2026-11-30" },
  }},
  // A repeated snapshot of the same source date must not be counted twice.
  { trade_date: "2026-12-01", overall: "bearish", score: 0, payload: {
    foreignCashNetShares: { value: 30, asOf: "2026-11-30" },
    futuresNetOi: { value: 100, asOf: "2026-11-30" },
    marketIndex: { value: 1040, asOf: "2026-11-30" },
  }},
];

const cash = summarizeMetricTrend(history, "foreignCashNetShares", 5);
assert.equal(cash.count, 5);
assert.equal(cash.total, 100);
assert.equal(cash.fromDate, "2026-11-24");
assert.equal(cash.toDate, "2026-11-30");

const futures = summarizeMetricTrend(history, "futuresNetOi", 5);
assert.equal(futures.count, 5);
assert.equal(futures.change, 40);

const index = summarizeMetricTrend(history, "marketIndex", 5);
assert.equal(index.percentChange, 4);

assert.equal(hasRepeatedIndexCloseValues(history, 4), false);
const repeatedIndexHistory = [
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
].map((date) => ({
  trade_date: date,
  overall: "neutral",
  score: 50,
  payload: { marketIndex: { value: 28000, asOf: date } },
}));
assert.equal(hasRepeatedIndexCloseValues(repeatedIndexHistory, 4), true);
const repeatedSnapshotOnly = [
  ...repeatedIndexHistory.slice(0, 3),
  {
    trade_date: "2026-12-05",
    overall: "neutral",
    score: 50,
    payload: { marketIndex: { value: 28000, asOf: "2026-12-03" } },
  },
];
assert.equal(
  hasRepeatedIndexCloseValues(repeatedSnapshotOnly, 4),
  false,
  "duplicate snapshots of one source date must not count as separate repeated trading closes",
);

const directions = countRecentDirections(history, 7);
assert.equal(directions.count, 6);
assert.equal(directions.bullish, 1);
assert.equal(directions.neutral, 1);
assert.equal(directions.bearish, 4);

console.log("PASS: cash/futures alignment, divergence, missing data, five-observation momentum, date de-duplication, index return, and direction counts");


const datedHistory = [];
for (let i = 0; i < 25; i += 1) {
  const date = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
  const indexValue = 20000 + i * 37 + (i % 4) * 9;
  datedHistory.push({
    trade_date: date,
    overall: i % 3 === 0 ? "bullish" : "bearish",
    score: i % 3 === 0 ? 100 : 0,
    payload: {
      foreignCashNetShares: i === 5 ? null : { value: (i - 12) * 18000000 + (i % 3) * 3000000, asOf: date },
      futuresNetOi: i === 5 ? null : { value: -90000 + i * 1200 + (i % 2) * 250, asOf: date },
      marketIndex: { value: indexValue, asOf: date },
    },
  });
}
const relationships = moduleBox.exports.analyzeHistoricalRelationships(datedHistory, 20);
assert.equal(relationships.length, 3);
assert.equal(relationships[0].count, 23);
assert.equal(relationships[1].count, 22);
assert.equal(relationships[2].count, 21);
assert.ok(relationships.every((item) => item.coefficient !== null));
assert.ok(relationships.every((item) => item.coefficient >= -1 && item.coefficient <= 1));

// Nonmatching source dates must not be paired just because snapshot trade dates match.
const mismatchedDates = [
  { trade_date: "2026-02-02", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 100, asOf: "2026-02-01" },
    futuresNetOi: { value: 200, asOf: "2026-02-01" },
    marketIndex: { value: 20000, asOf: "2026-02-02" },
  }},
  { trade_date: "2026-02-03", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 200, asOf: "2026-02-02" },
    futuresNetOi: { value: 250, asOf: "2026-02-02" },
    marketIndex: { value: 20100, asOf: "2026-02-03" },
  }},
];
const mismatchedRelations = moduleBox.exports.analyzeHistoricalRelationships(mismatchedDates, 1);
assert.equal(mismatchedRelations[0].count, 0);
assert.equal(mismatchedRelations[1].count, 0);
assert.equal(mismatchedRelations[2].count, 0);

console.log("PASS: exact source-date matching and exploratory daily/forward-return correlations");

const directionsWithUnavailable = moduleBox.exports.countRecentDirections([
  ...history,
  { trade_date: "2026-12-02", overall: "unavailable", score: null, payload: {} },
], 6);
assert.equal(directionsWithUnavailable.count, 6);
assert.equal(directionsWithUnavailable.bullish, 1);
assert.equal(directionsWithUnavailable.neutral, 1);
assert.equal(directionsWithUnavailable.bearish, 4);


const window20 = summarizeMetricTrend(datedHistory, "foreignCashNetShares", 20);
assert.equal(window20.required, 20);
assert.equal(window20.count, 20); // The window contains 20 valid observations; missing values are skipped.
const window60 = summarizeMetricTrend(datedHistory, "foreignCashNetShares", 60);
assert.equal(window60.required, 60);
assert.equal(window60.count, 24);

const backtestHistory = [];
let indexLevel = 20000;
for (let i = 0; i < 25; i += 1) {
  const date = new Date(Date.UTC(2026, 2, i + 1)).toISOString().slice(0, 10);
  const signal = i % 2 === 0 ? 1 : -1;
  backtestHistory.push({
    trade_date: date,
    overall: signal > 0 ? "bullish" : "bearish",
    score: signal > 0 ? 100 : 0,
    payload: {
      foreignCashNetShares: { value: signal * 1000000, asOf: date },
      futuresNetOi: { value: signal * 50000, asOf: date },
      marketIndex: { value: indexLevel, asOf: date },
    },
  });
  indexLevel *= 1 + signal * 0.005;
}

const backtest = moduleBox.exports.backtestAlignedCashFuturesSignals(backtestHistory, 20);
assert.equal(backtest.count, 24);
assert.equal(backtest.wins, 24);
assert.equal(backtest.losses, 0);
assert.equal(backtest.unchanged, 0);
assert.equal(backtest.winRate, 1);
assert.ok(Math.abs(backtest.averageStrategyReturnPct - 0.5) < 1e-9);
assert.ok(Math.abs(backtest.compoundedStrategyReturnPct - ((Math.pow(1.005, 24) - 1) * 100)) < 1e-8);

const guardedBacktest = moduleBox.exports.backtestAlignedCashFuturesSignals(backtestHistory, 25);
assert.equal(guardedBacktest.count, 24);
assert.equal(guardedBacktest.winRate, null);
assert.equal(guardedBacktest.averageStrategyReturnPct, null);
assert.equal(guardedBacktest.compoundedStrategyReturnPct, null);

console.log("PASS: 20/60-observation windows, missing-data guards, aligned-signal next-observation backtest, and minimum-sample suppression");

const relationshipHistory = [];
let taiexClose = 20000;
let otcClose = 250;
for (let i = 0; i <= 40; i += 1) {
  if (i > 0) {
    taiexClose += i * 2.5;
    otcClose += i * 0.08;
  }
  const date = new Date(Date.UTC(2026, 2, i + 1)).toISOString().slice(0, 10);
  relationshipHistory.push({
    trade_date: date,
    overall: "neutral",
    score: 50,
    payload: {
      foreignCashNetShares: { value: i * 1000, asOf: date },
      otcForeignCashNetShares: { value: (i % 6) * 300, asOf: date },
      combinedForeignCashNetShares: { value: i * 1000 + (i % 6) * 300, asOf: date },
      futuresNetOi: { value: -100000 + i * i * 10, asOf: date },
      securitiesLendingSellBalance: { value: 12000000000 + i * i * 100000, asOf: date },
      marginShortBalance: { value: 100000 + i * i * 7, asOf: date },
      marketIndex: { value: Number(taiexClose.toFixed(2)), asOf: date },
      otcMarketIndex: { value: Number(otcClose.toFixed(2)), asOf: date },
    },
  });
}

const sixRelationships = analyzeSixIndicatorIndexRelationships(relationshipHistory, 20);
assert.equal(sixRelationships.length, 36, "six indicators × two indices × three horizons");
assert.equal(sixRelationships.filter((item) => item.benchmark === "加權指數").length, 18);
assert.equal(sixRelationships.filter((item) => item.benchmark === "櫃買指數").length, 18);
assert.equal(sixRelationships.filter((item) => item.horizon === "同日報酬").length, 12);
assert.equal(sixRelationships.filter((item) => item.horizon === "下一交易日報酬").length, 12);
assert.equal(sixRelationships.filter((item) => item.horizon === "未來5交易日報酬").length, 12);
assert.ok(sixRelationships.every((item) => item.count >= 20));
assert.ok(sixRelationships.every((item) => item.pearson !== null && item.spearman !== null));
assert.ok(sixRelationships.every((item) =>
  item.pearson >= -1 && item.pearson <= 1 && item.spearman >= -1 && item.spearman <= 1
));

const listedCashSameDay = sixRelationships.find((item) =>
  item.indicator === "外資現貨買賣超（上市）" &&
  item.benchmark === "加權指數" &&
  item.horizon === "同日報酬"
);
assert.ok(listedCashSameDay);
assert.ok(listedCashSameDay.pearson > 0.95, "constructed listed cash series should strongly align with same-day TAIEX returns");

const futuresFiveDay = sixRelationships.find((item) =>
  item.indicator === "外資臺股期貨淨未平倉每日變化" &&
  item.benchmark === "加權指數" &&
  item.horizon === "未來5交易日報酬"
);
assert.ok(futuresFiveDay && futuresFiveDay.count === 35);
assert.ok(futuresFiveDay.pearson !== null && futuresFiveDay.spearman !== null);

// No source-date carry-forward: mismatched index dates must not create OTC pairs.
const mismatchedOtcHistory = relationshipHistory.map((row, index) => ({
  ...row,
  payload: {
    ...row.payload,
    otcMarketIndex: {
      value: row.payload.otcMarketIndex.value,
      asOf: new Date(Date.UTC(2026, 2, index + 102)).toISOString().slice(0, 10),
    },
  },
}));
const mismatchedRelationships = analyzeSixIndicatorIndexRelationships(mismatchedOtcHistory, 20);
assert.ok(
  mismatchedRelationships.filter((item) => item.benchmark === "櫃買指數").every((item) => item.count === 0),
  "OTC index values on nonmatching dates must not be substituted or forward-filled",
);

// An official index date without a core snapshot must remain in the index
// session sequence. Otherwise next-session returns jump over that date and
// a five-session horizon can be shortened by one actual trading session.
const indexOnlySessionHistory = [
  { trade_date: "2026-12-01", overall: "unavailable", score: null, indexAnchorOnly: true, payload: {
    marketIndex: { value: 100, asOf: "2026-12-01" },
    otcMarketIndex: { value: 200, asOf: "2026-12-01" },
  }},
  { trade_date: "2026-12-02", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 1, asOf: "2026-12-02" },
    marketIndex: { value: 110, asOf: "2026-12-02" },
    otcMarketIndex: { value: 220, asOf: "2026-12-02" },
  }},
  { trade_date: "2026-12-03", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 2, asOf: "2026-12-03" },
    marketIndex: { value: 120, asOf: "2026-12-03" },
    otcMarketIndex: { value: 240, asOf: "2026-12-03" },
  }},
  // This is an official trading day with index data but intentionally no
  // core snapshot and no investor-flow observations.
  { trade_date: "2026-12-04", overall: "unavailable", score: null, indexAnchorOnly: true, payload: {
    marketIndex: { value: 160, asOf: "2026-12-04" },
    otcMarketIndex: { value: 280, asOf: "2026-12-04" },
  }},
  { trade_date: "2026-12-07", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 3, asOf: "2026-12-07" },
    marketIndex: { value: 170, asOf: "2026-12-07" },
    otcMarketIndex: { value: 290, asOf: "2026-12-07" },
  }},
  { trade_date: "2026-12-08", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 4, asOf: "2026-12-08" },
    marketIndex: { value: 180, asOf: "2026-12-08" },
    otcMarketIndex: { value: 300, asOf: "2026-12-08" },
  }},
  { trade_date: "2026-12-09", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 5, asOf: "2026-12-09" },
    marketIndex: { value: 190, asOf: "2026-12-09" },
    otcMarketIndex: { value: 310, asOf: "2026-12-09" },
  }},
  { trade_date: "2026-12-10", overall: "neutral", score: 50, payload: {
    foreignCashNetShares: { value: 6, asOf: "2026-12-10" },
    marketIndex: { value: 200, asOf: "2026-12-10" },
    otcMarketIndex: { value: 320, asOf: "2026-12-10" },
  }},
];
const indexOnlySessionResults = analyzeSixIndicatorIndexRelationships(indexOnlySessionHistory, 2);
const listedCashNextSession = indexOnlySessionResults.find((item) =>
  item.indicator === "外資現貨買賣超（上市）" &&
  item.benchmark === "加權指數" &&
  item.horizon === "下一交易日報酬"
);
assert.ok(listedCashNextSession);
assert.equal(listedCashNextSession.count, 5);
assert.ok(
  Math.abs(listedCashNextSession.pearson - (-0.4621792595018029)) < 1e-9,
  "next-session return must use the official index-only date instead of skipping it",
);
const listedCashFiveSession = indexOnlySessionResults.find((item) =>
  item.indicator === "外資現貨買賣超（上市）" &&
  item.benchmark === "加權指數" &&
  item.horizon === "未來5交易日報酬"
);
assert.ok(listedCashFiveSession);
assert.equal(
  listedCashFiveSession.count,
  2,
  "the index-only session must count toward the five-session return horizon",
);

console.log("PASS: index-only official sessions remain in next-session and five-session return alignment");
