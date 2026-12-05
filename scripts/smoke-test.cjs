const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("lib/market.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const moduleBox = { exports: {} };
const indexSource = fs.readFileSync("lib/market-index.ts", "utf8");
const compiledIndex = ts.transpileModule(indexSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const indexModuleBox = { exports: {} };

const currentDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date()).replace(/-/g, "");
const currentRocDate = `${String(Number(currentDate.slice(0, 4)) - 1911).padStart(3, "0")}${currentDate.slice(4)}`;
let taifexDate = currentDate;
let tpexDate = currentRocDate;
let tpexQuoteDate = currentRocDate;
let tpexInstitutionalTimeoutsRemaining = 0;
let tpexInstitutionalRequestCount = 0;
let tpexInstitutionalEmpty = false;
let tpexLegacyShouldFail = false;
let tpexOpenApiShouldFail = false;
let tpexMissingQuoteCode = null;
let tpexInvalidQuoteCode = null;

function response(body) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => typeof body === "string" ? body : JSON.stringify(body),
  };
}
function failure(status) {
  return { ok: false, status, json: async () => ({ error: `HTTP ${status}` }) };
}

async function mockFetch(input) {
  const url = new URL(String(input));
  const date = url.searchParams.get("date") || currentDate;

  if (url.pathname.endsWith("/T86")) {
    return response({
      date,
      fields: [
        "證券代號",
        "證券名稱",
        "外陸資買進股數(不含外資自營商)",
        "外陸資賣出股數(不含外資自營商)",
        "外陸資買賣超股數(不含外資自營商)",
      ],
      data: [
        ["2330", "台積電", "2,000", "1,000", "1,000"],
        ["2317", "鴻海", "500", "700", "-200"],
      ],
    });
  }

  if (url.pathname.endsWith("/TWT93U")) {
    const fields = Array.from({ length: 15 }, (_, i) => `欄位${i}`);
    const rowA = Array(15).fill("0"); rowA[0] = "2330"; rowA[12] = "3,000";
    const rowB = Array(15).fill("0"); rowB[0] = "2317"; rowB[12] = "5,000";
    return response({ date, fields, data: [rowA, rowB] });
  }

  if (url.pathname.endsWith("/MI_MARGN")) {
    const fields = Array.from({ length: 16 }, (_, i) => `欄位${i}`);
    fields[12] = "融券今日餘額";
    const rowA = Array(16).fill("0"); rowA[0] = "2330"; rowA[12] = "100";
    const rowB = Array(16).fill("0"); rowB[0] = "2317"; rowB[12] = "200";
    return response({ date, fields, data: [rowA, rowB] });
  }

  if (url.pathname.endsWith("/MI_5MINS_HIST")) {
    const rocPrefix = currentRocDate.slice(0, 3);
    const month = currentRocDate.slice(3, 5);
    const day = currentRocDate.slice(5, 7);
    return response({
      date,
      fields: ["日期", "開盤指數", "最高指數", "最低指數", "收盤指數"],
      data: [
        [`${rocPrefix}/${month}/01`, "27,400.00", "27,600.00", "27,300.00", "27,500.00"],
        [`${rocPrefix}/${month}/${day}`, "27,800.00", "28,100.00", "27,700.00", "28,000.00"],
      ],
    });
  }

  if (url.pathname.endsWith("/indexInfo/inx")) {
    const rocPrefix = currentRocDate.slice(0, 3);
    const month = currentRocDate.slice(3, 5);
    const day = currentRocDate.slice(5, 7);
    return response({
      tables: [{
        fields: ["日期", "開市", "最高", "最低", "收市"],
        data: [
          [`${rocPrefix}/${month}/01`, "250.00", "252.00", "249.00", "251.00"],
          [`${rocPrefix}/${month}/${day}`, "252.00", "255.00", "251.00", "254.00"],
        ],
      }],
    });
  }

  if (url.pathname.endsWith("/t187ap03_L")) {
    return response([
      { "公司代號": "2330", "公司簡稱": "台積電", "產業別": "24 半導體業" },
      { "公司代號": "2317", "公司簡稱": "鴻海", "產業別": "31 其他電子業" },
    ]);
  }

  if (url.pathname.endsWith("/STOCK_DAY_ALL")) {
    return response([
      { Date: currentRocDate, Code: "2330", TradeVolume: "10,000", ClosingPrice: "1,000", Change: "10" },
      { Date: currentRocDate, Code: "2317", TradeVolume: "20,000", ClosingPrice: "200", Change: "-2" },
    ]);
  }

  if (url.pathname.endsWith("/tpex_3insti_daily_trading")) {
    tpexInstitutionalRequestCount++;
    if (tpexInstitutionalEmpty) {
      return response([{ Date: tpexDate, SecuritiesCompanyCode: "0000" }]);
    }
    if (tpexInstitutionalTimeoutsRemaining > 0) {
      tpexInstitutionalTimeoutsRemaining--;
      throw new Error("The operation was aborted due to timeout");
    }
    return response([
      {
        Date: tpexDate,
        SecuritiesCompanyCode: "6488",
        CompanyName: "環球晶",
        "Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Total Buy": "700",
        "Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Total Sell": "200",
        "Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Difference": "500",
      },
      {
        Date: tpexDate,
        SecuritiesCompanyCode: "5274",
        CompanyName: "信驊",
        "Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Total Buy": "100",
        "Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Total Sell": "400",
        "Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Difference": "-300",
      },
    ]);
  }

  if (url.pathname.endsWith("/mopsfin_t187ap03_O")) {
    return response([
      { SecuritiesCompanyCode: "6488", CompanyAbbreviation: "環球晶", SecuritiesIndustryCode: "24 半導體業" },
      { SecuritiesCompanyCode: "5274", CompanyAbbreviation: "信驊", SecuritiesIndustryCode: "28 電子零組件業" },
    ]);
  }

  if (url.pathname.endsWith("/www/zh-tw/afterTrading/otc")) {
    assert.equal(url.searchParams.get("type"), "EW");
    assert.equal(url.searchParams.get("response"), "json");
    if (tpexLegacyShouldFail) return failure(403);
    return response({
      stat: "ok",
      date: tpexQuoteDate,
      fields: ["代號","名稱","收盤","漲跌","開盤","最高","最低","成交股數","成交金額(元)","成交筆數"],
      data: [
        ["6488","環球晶",tpexInvalidQuoteCode==="6488"?"--":"500","5","495","510","490","10,000","5,000,000","100"],
        ["5274","信驊",tpexInvalidQuoteCode==="5274"?"--":"3,000","-30","3,030","3,100","2,950","5,000","15,000,000","50"],
      ].filter((row)=>row[0]!==tpexMissingQuoteCode),
    });
  }

  if (url.pathname.endsWith("/tpex_mainboard_daily_close_quotes")) {
    if (tpexOpenApiShouldFail) return failure(403);
    return response([
      { " Date ": tpexQuoteDate, " SecuritiesCompanyCode ": "6488", CompanyName: "環球晶", " Close ": tpexInvalidQuoteCode==="6488"?"--":"500", Change: "5", " TradingShares ": "10,000" },
      { Date: tpexQuoteDate, SecuritiesCompanyCode: "5274", CompanyName: "信驊", Close: tpexInvalidQuoteCode==="5274"?"--":"3,000", Change: "-30", TradingShares: "5,000" },
    ].filter((row)=>String(row.SecuritiesCompanyCode ?? row[" SecuritiesCompanyCode "])!==tpexMissingQuoteCode));
  }

  if (url.hostname === "openapi.taifex.com.tw") {
    return response([{
      Date: taifexDate,
      ContractCode: "臺股期貨",
      Item: "外資及陸資",
      "OpenInterest(Net)": "-1,200",
    }]);
  }

  throw new Error(`Unexpected test URL: ${url.href}`);
}

vm.runInNewContext(compiledIndex, {
  module: indexModuleBox,
  exports: indexModuleBox.exports,
  require,
  fetch: mockFetch,
  AbortSignal,
  URL,
  Date,
  Intl,
  Promise,
  Number,
  String,
  Array,
  Map,
  Math,
  Error,
}, { filename: "market-index.transpiled.cjs" });

const sandbox = {
  module: moduleBox,
  exports: moduleBox.exports,
  require: (id) => id === "@/lib/market-index" ? indexModuleBox.exports : require(id),
  fetch: mockFetch,
  AbortSignal,
  setTimeout,
  URL,
  Date,
  Intl,
  Promise,
  Number,
  String,
  Array,
  Object,
  Math,
  Error,
  console,
};
vm.runInNewContext(compiled, sandbox, { filename: "market.transpiled.cjs" });

(async () => {
  const {
    buildSnapshot,
    hasCurrentSnapshotSchema,
    shouldPreserveExistingSnapshot,
    shouldPreserveExistingMarketSnapshot,
    isSnapshotReadyForDailyArchive,
    SNAPSHOT_SCHEMA_VERSION,
  } = moduleBox.exports;
  const matching = await buildSnapshot();
  assert.equal(matching.snapshotSchemaVersion, SNAPSHOT_SCHEMA_VERSION);
  assert.equal(hasCurrentSnapshotSchema(matching), true);
  assert.equal(hasCurrentSnapshotSchema({ ...matching, snapshotSchemaVersion: 1 }), false);
  assert.equal(hasCurrentSnapshotSchema({ ...matching, snapshotSchemaVersion: 3 }), false);
  assert.equal(hasCurrentSnapshotSchema({ ...matching, snapshotSchemaVersion: 4 }), false);
  assert.equal(hasCurrentSnapshotSchema({ ...matching, snapshotSchemaVersion: 5 }), false);
  assert.equal(hasCurrentSnapshotSchema({ ...matching, snapshotSchemaVersion: 6 }), false);
  assert.equal(hasCurrentSnapshotSchema({ ...matching, snapshotSchemaVersion: 7 }), false);
  const legacySnapshot = { ...matching };
  delete legacySnapshot.snapshotSchemaVersion;
  assert.equal(hasCurrentSnapshotSchema(legacySnapshot), false);
  const expectedDate = `${currentDate.slice(0, 4)}-${currentDate.slice(4, 6)}-${currentDate.slice(6, 8)}`;

  assert.equal(matching.tradeDate, expectedDate);
  assert.equal(matching.foreignCashNetShares.value, 800);
  assert.equal(matching.otcForeignCashNetShares.value, 200);
  assert.equal(matching.combinedForeignCashNetShares.value, 1000);
  assert.equal(matching.combinedForeignCashNetShares.asOf, expectedDate);
  assert.equal(matching.foreignMarketFlows.length, 2);
  assert.equal(shouldPreserveExistingSnapshot(null, matching), false);
  assert.equal(shouldPreserveExistingSnapshot(
    { ...matching, snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION - 1 },
    matching,
  ), false);
  assert.equal(shouldPreserveExistingSnapshot(matching, matching), false);
  assert.equal(isSnapshotReadyForDailyArchive(matching), true);

  const incompleteOtcArchive = {
    ...matching,
    otcForeignCashNetShares: { ...matching.otcForeignCashNetShares, value: null, asOf: null },
    combinedForeignCashNetShares: { ...matching.combinedForeignCashNetShares, value: null, asOf: null },
    foreignFlowBreadth: { ...matching.foreignFlowBreadth, asOf: null, stockCount: 0 },
    foreignMarketFlows: matching.foreignMarketFlows.map((market) => market.market === "上櫃"
      ? { ...market, flowStatus: "unavailable", asOf: null, stockCount: 0 }
      : market),
  };
  assert.equal(isSnapshotReadyForDailyArchive(incompleteOtcArchive), true, "OTC outage must not block listed core archive");

  const mismatchedFuturesArchive = {
    ...matching,
    futuresNetOi: { ...matching.futuresNetOi, asOf: "2026-11-30" },
  };
  assert.equal(isSnapshotReadyForDailyArchive(mismatchedFuturesArchive), false);

  const mismatchedOtcArchive = {
    ...matching,
    otcForeignCashNetShares: { ...matching.otcForeignCashNetShares, asOf: "2026-11-30" },
    combinedForeignCashNetShares: { ...matching.combinedForeignCashNetShares, value: null, asOf: null },
    foreignFlowBreadth: { ...matching.foreignFlowBreadth, asOf: null, stockCount: 0 },
    foreignMarketFlows: matching.foreignMarketFlows.map((market) => market.market === "上櫃"
      ? { ...market, asOf: "2026-11-30" }
      : market),
  };
  assert.equal(isSnapshotReadyForDailyArchive(mismatchedOtcArchive), true, "OTC date mismatch must not block core archive");
  const previousOtc = matching.foreignMarketFlows.find((market) => market.market === "上櫃");
  const degradedOtc = { ...previousOtc, quoteStatus: "unavailable", pricedStockCount: 0 };
  assert.equal(shouldPreserveExistingMarketSnapshot(previousOtc, degradedOtc), true);
  assert.equal(shouldPreserveExistingMarketSnapshot(degradedOtc, previousOtc), false);

  // A same-day degraded retry must not overwrite an already complete saved snapshot.
  const degradedSameDaySnapshot = {
    ...matching,
    foreignMarketFlows: matching.foreignMarketFlows.map((market) => market.market === "上櫃"
      ? { ...market, flowStatus: "unavailable", asOf: null, stockCount: 0, pricedStockCount: 0, quoteStatus: "unavailable" }
      : market),
    foreignFlowBreadth: { ...matching.foreignFlowBreadth, asOf: null, stockCount: 0 },
  };
  assert.equal(
    shouldPreserveExistingSnapshot(matching, degradedSameDaySnapshot),
    false,
    "an OTC-only degradation must not block the listed core snapshot",
  );
  assert.equal(shouldPreserveExistingSnapshot(degradedSameDaySnapshot, matching), false);

  const degradedListedSameDaySnapshot = {
    ...matching,
    foreignCashNetShares: { ...matching.foreignCashNetShares, value: null, asOf: null },
    foreignMarketFlows: matching.foreignMarketFlows.map((market) => market.market === "上市"
      ? { ...market, flowStatus: "unavailable", asOf: null, stockCount: 0 }
      : market),
  };
  assert.equal(
    shouldPreserveExistingSnapshot(matching, degradedListedSameDaySnapshot),
    true,
    "a listed-core degradation must preserve the prior complete core snapshot",
  );

  // A single transient TPEx timeout is retried and the second request can recover the market.
  const requestsBeforeRetry = tpexInstitutionalRequestCount;
  tpexInstitutionalTimeoutsRemaining = 1;
  const recoveredOtc = await buildSnapshot();
  assert.equal(tpexInstitutionalRequestCount - requestsBeforeRetry, 2);
  assert.equal(recoveredOtc.otcForeignCashNetShares.value, 200);
  assert.equal(recoveredOtc.foreignMarketFlows.find((market) => market.market === "上櫃").stockCount, 2);

  // Repeated timeouts are bounded and reported explicitly rather than silently becoming a zero-share market.
  const requestsBeforeFailure = tpexInstitutionalRequestCount;
  tpexInstitutionalTimeoutsRemaining = 2;
  const failedOtc = await buildSnapshot();
  assert.equal(tpexInstitutionalRequestCount - requestsBeforeFailure, 2);
  assert.equal(failedOtc.otcForeignCashNetShares.value, null);
  assert.match(failedOtc.otcForeignCashNetShares.note, /第 2 次擷取失敗/);
  assert.equal(failedOtc.foreignMarketFlows.find((market) => market.market === "上櫃").flowStatus, "unavailable");
  tpexInstitutionalTimeoutsRemaining = 0;

  // A successful response with no eligible ordinary shares is distinct from a failed source.
  tpexInstitutionalEmpty = true;
  const emptyOtc = await buildSnapshot();
  const emptyOtcMarket = emptyOtc.foreignMarketFlows.find((market) => market.market === "上櫃");
  assert.equal(emptyOtcMarket.flowStatus, "empty");
  assert.equal(emptyOtcMarket.asOf, expectedDate);
  assert.equal(emptyOtcMarket.stockCount, 0);
  tpexInstitutionalEmpty = false;

  const listed = matching.foreignMarketFlows.find((market) => market.market === "上市");
  const otc = matching.foreignMarketFlows.find((market) => market.market === "上櫃");
  assert.ok(listed);
  assert.ok(otc);
  assert.equal(listed.stockCount, 2);
  assert.equal(otc.stockCount, 2);
  assert.equal(listed.netShares, 800);
  assert.equal(otc.netShares, 200);
  assert.equal(listed.priceAsOf, expectedDate);
  assert.equal(otc.priceAsOf, expectedDate);
  assert.equal(otc.quoteSourceAsOf, expectedDate);
  assert.equal(otc.quoteStatus, "matched");
  assert.equal(listed.flowStatus, "available");
  assert.equal(otc.flowStatus, "available");
  assert.equal(otc.pricedStockCount, 2);
  assert.equal(otc.unmatchedStocks.length, 0);
  assert.match(otc.quoteDiagnostic, /官網指定日期資料/);
  assert.equal(listed.quoteStatus, "matched");

  // A missing source row is itemized without discarding the foreign-flow record.
  tpexMissingQuoteCode = "6488";
  const missingQuoteSnapshot = await buildSnapshot();
  const missingQuoteMarket = missingQuoteSnapshot.foreignMarketFlows.find((market) => market.market === "上櫃");
  assert.equal(missingQuoteMarket.pricedStockCount, 1);
  assert.equal(missingQuoteMarket.unmatchedStocks.length, 1);
  assert.equal(missingQuoteMarket.unmatchedStocks[0].code, "6488");
  assert.equal(missingQuoteMarket.unmatchedStocks[0].reasonCode, "source-row-missing");
  assert.match(missingQuoteMarket.unmatchedStocks[0].reason, /未回傳此代號/);
  assert.equal(missingQuoteMarket.quoteStatus, "partial-coverage");
  tpexMissingQuoteCode = null;

  // A code returned by the source with invalid quote fields gets a different reason.
  tpexInvalidQuoteCode = "6488";
  const invalidQuoteSnapshot = await buildSnapshot();
  const invalidQuoteMarket = invalidQuoteSnapshot.foreignMarketFlows.find((market) => market.market === "上櫃");
  assert.equal(invalidQuoteMarket.unmatchedStocks.length, 1);
  assert.equal(invalidQuoteMarket.unmatchedStocks[0].reasonCode, "invalid-quote-data");
  assert.match(invalidQuoteMarket.unmatchedStocks[0].reason, /收盤價.*欄位缺漏／無效/);
  tpexInvalidQuoteCode = null;
  assert.equal(listed.topBuys.find((stock) => stock.code === "2330").industry, "半導體業");
  assert.equal(listed.topSells.find((stock) => stock.code === "2317").industry, "其他電子業");
  assert.equal(otc.topBuys.find((stock) => stock.code === "6488").estimatedNetAmount, 250000);
  assert.ok(matching.foreignSectorFlows.some((sector) => sector.industry === "半導體業"));

  // If the TPEx website endpoint rejects a cloud request, the official OpenAPI
  // daily-close endpoint remains a same-date fallback.
  tpexLegacyShouldFail = true;
  const otcOpenApiFallback = await buildSnapshot();
  const otcFallbackMarket = otcOpenApiFallback.foreignMarketFlows.find((market) => market.market === "上櫃");
  assert.equal(otcFallbackMarket.quoteStatus, "matched");
  assert.equal(otcFallbackMarket.pricedStockCount, 2);
  assert.match(otcFallbackMarket.quoteDiagnostic, /OpenAPI daily close/);

  // If both official routes fail, the dashboard keeps the failure reason visible.
  tpexOpenApiShouldFail = true;
  const otcUnavailable = await buildSnapshot();
  const otcUnavailableMarket = otcUnavailable.foreignMarketFlows.find((market) => market.market === "上櫃");
  assert.equal(otcUnavailableMarket.quoteStatus, "unavailable");
  assert.equal(otcUnavailableMarket.unmatchedStocks.length, 0, "an unavailable market feed must not become one issue per stock");
  assert.match(otcUnavailableMarket.quoteDiagnostic, /HTTP 403/);
  tpexLegacyShouldFail = false;
  tpexOpenApiShouldFail = false;

  assert.equal(matching.foreignFlowBreadth.asOf, expectedDate);
  assert.equal(matching.foreignFlowBreadth.stockCount, 4);
  assert.equal(matching.foreignFlowBreadth.netShares, 1000);
  assert.equal(matching.foreignFlowBreadth.netBuyStocks, 2);
  assert.equal(matching.foreignFlowBreadth.netSellStocks, 2);
  assert.equal(matching.foreignFlowBreadth.industryClassifiedCount, 4);
  assert.equal(matching.foreignSectorFlows.every((sector) => sector.market === "合併"), true);
  assert.equal(matching.topForeignBuys.some((stock) => stock.market === "上櫃" && stock.code === "6488"), true);
  assert.equal(matching.topForeignSells.some((stock) => stock.market === "上櫃" && stock.code === "5274"), true);

  assert.equal(matching.futuresNetOi.value, -1200);
  assert.equal(matching.securitiesLendingSellBalance.value, 8000);
  assert.equal(matching.securitiesLendingSellBalance.unit, "股");
  assert.equal(matching.marginShortBalance.value, 300);
  assert.equal(matching.marginShortBalance.unit, "張");
  assert.equal(matching.marketIndex.value, 28000);
  assert.equal(matching.marketIndex.asOf, expectedDate, "market index date must come from the exact TWSE monthly row");
  assert.equal(matching.marketIndex.source, "TWSE TAIEX/MI_5MINS_HIST");
  assert.equal(matching.otcMarketIndex.value, 254);
  assert.equal(matching.otcMarketIndex.asOf, expectedDate, "OTC index date must come from the exact TPEx monthly row");
  assert.equal(matching.otcMarketIndex.source, "TPEx indexInfo/inx");
  assert.equal(matching.score, 67, "two bullish cash markets and one bearish futures market score 67");
  assert.equal(matching.overall, "bullish");

  taifexDate = "20200101";
  const futuresMismatch = await buildSnapshot();
  assert.equal(futuresMismatch.tradeDate, null);
  assert.equal(futuresMismatch.overall, "unavailable");
  assert.equal(futuresMismatch.score, null);

  // The OTC quote feed must match the OTC institutional-flow date before
  // any combined listed+OTC sector amount is shown.
  tpexQuoteDate = `114${currentDate.slice(4)}`;
  const otcQuoteMismatch = await buildSnapshot();
  const otcMismatchMarket = otcQuoteMismatch.foreignMarketFlows.find((market) => market.market === "上櫃");
  assert.equal(otcMismatchMarket.quoteStatus, "date-mismatch");
  assert.equal(otcMismatchMarket.quoteSourceAsOf, `${Number(currentDate.slice(0,4))-1}-${currentDate.slice(4,6)}-${currentDate.slice(6,8)}`);
  assert.equal(otcMismatchMarket.unmatchedStocks.length, 0, "a market-wide date mismatch must not become one issue per stock");
  assert.equal(otcQuoteMismatch.foreignSectorFlows.every((sector) => sector.estimatedNetAmount === null), true);

  taifexDate = currentDate;
  tpexDate = `114${currentDate.slice(4)}`;
  tpexQuoteDate = tpexDate;
  const marketMismatch = await buildSnapshot();
  assert.equal(marketMismatch.foreignMarketFlows.length, 2);
  assert.equal(marketMismatch.foreignMarketFlows.find((market) => market.market === "上市").stockCount, 2);
  assert.equal(marketMismatch.foreignMarketFlows.find((market) => market.market === "上櫃").stockCount, 2);
  assert.equal(marketMismatch.combinedForeignCashNetShares.value, null);
  assert.equal(marketMismatch.foreignFlowBreadth.asOf, null);
  assert.equal(marketMismatch.foreignFlowBreadth.stockCount, 0);
  assert.equal(marketMismatch.topForeignBuys.length, 0);

  console.log("PASS: TWSE and TPEx parsing, industry mapping, same-date quote matching, dual-market aggregation, and date-mismatch separation");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
