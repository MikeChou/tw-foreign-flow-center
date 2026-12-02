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
