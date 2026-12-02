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
