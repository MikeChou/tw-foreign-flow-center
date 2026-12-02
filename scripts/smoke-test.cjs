const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('lib/market.ts', 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const moduleBox = { exports: {} };
const currentDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date()).replace(/-/g, '');
let taifexDate = currentDate;

function response(body) {
  return { ok: true, status: 200, json: async () => body };
}
async function mockFetch(input) {
  const url = new URL(String(input));
  const date = url.searchParams.get('date') || currentDate;
  if (url.pathname.endsWith('/T86')) {
    return response({
      date,
      fields: [
        '證券代號',
        '證券名稱',
        '外陸資買進股數(不含外資自營商)',
        '外陸資賣出股數(不含外資自營商)',
        '外陸資買賣超股數(不含外資自營商)',
      ],
      data: [
        ['2330', '台積電', '2,000', '1,000', '1,000'],
        ['2317', '鴻海', '500', '700', '-200'],
      ],
    });
  }
  if (url.pathname.endsWith('/TWT93U')) {
    const fields = Array.from({ length: 15 }, (_, i) => `欄位${i}`);
    const rowA = Array(15).fill('0'); rowA[0] = '2330'; rowA[12] = '3,000';
    const rowB = Array(15).fill('0'); rowB[0] = '2317'; rowB[12] = '5,000';
    return response({ date, fields, data: [rowA, rowB] });
  }
  if (url.pathname.endsWith('/MI_MARGN')) {
    const fields = Array.from({ length: 16 }, (_, i) => `欄位${i}`);
    fields[12] = '融券今日餘額';
    const rowA = Array(16).fill('0'); rowA[0] = '2330'; rowA[12] = '100';
    const rowB = Array(16).fill('0'); rowB[0] = '2317'; rowB[12] = '200';
    return response({ date, fields, data: [rowA, rowB] });
  }
  if (url.pathname.endsWith('/FMTQIK')) {
    return response({ date, fields: ['日期', '發行量加權股價指數'], data: [[date, '28,000.00']] });
  }
  if (url.hostname === 'openapi.taifex.com.tw') {
    return response([{ Date: taifexDate, ContractCode: '臺股期貨', Item: '外資及陸資', 'OpenInterest(Net)': '-1,200' }]);
  }
  throw new Error(`Unexpected test URL: ${url.href}`);
}

const sandbox = {
  module: moduleBox,
  exports: moduleBox.exports,
  require,
  fetch: mockFetch,
  AbortSignal,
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
vm.runInNewContext(compiled, sandbox, { filename: 'market.transpiled.cjs' });

(async () => {
  const { buildSnapshot } = moduleBox.exports;
  const matching = await buildSnapshot();
  assert.equal(matching.tradeDate, `${currentDate.slice(0, 4)}-${currentDate.slice(4, 6)}-${currentDate.slice(6, 8)}`);
  assert.equal(matching.foreignCashNetShares.value, 800);
  assert.equal(matching.foreignFlowBreadth.stockCount, 2);
  assert.equal(matching.foreignFlowBreadth.netBuyStocks, 1);
  assert.equal(matching.foreignFlowBreadth.netSellStocks, 1);
  assert.equal(matching.topForeignBuys[0].code, '2330');
  assert.equal(matching.topForeignSells[0].code, '2317');
  assert.equal(matching.futuresNetOi.value, -1200);
  assert.equal(matching.securitiesLendingSellBalance.value, 8000);
  assert.equal(matching.securitiesLendingSellBalance.unit, '股');
  assert.equal(matching.marginShortBalance.value, 300);
  assert.equal(matching.marginShortBalance.unit, '張');
  assert.equal(matching.marketIndex.value, 28000);
  assert.equal(matching.score, 50);
  assert.equal(matching.overall, 'neutral');

  taifexDate = '20200101';
  const mismatched = await buildSnapshot();
  assert.equal(mismatched.tradeDate, null);
  assert.equal(mismatched.overall, 'unavailable');
  assert.equal(mismatched.score, null);
  console.log('PASS: mock official-data payload parsing, aggregation, units, scoring, and date-mismatch guard');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});