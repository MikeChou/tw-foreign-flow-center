const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const page = fs.readFileSync(path.join(__dirname, "../app/page.tsx"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");

assert.match(page, /reasonCode !== "date-mismatch" && issue.reasonCode !== "source-unavailable"/);
assert.match(page, /visibleCurrentQuoteIssues\s*=\s*currentQuoteIssues\.slice\(0,\s*10\)/);
assert.match(page, /overflowCurrentQuoteIssues\s*=\s*currentQuoteIssues\.slice\(10\)/);
assert.match(page, /<details className="issue-details">/);
assert.match(page, /展開其餘 \{overflowCurrentQuoteIssues\.length\.toLocaleString\("zh-TW"\)\} 檔完整診斷/);
assert.match(page, /issue-print-note/);
assert.match(page, /visibleHistoricalQuoteIssues\s*=\s*historicalQuoteIssues\.slice\(0,\s*10\)/);
assert.match(page, /overflowHistoricalQuoteIssues\s*=\s*historicalQuoteIssues\.slice\(10\)/);
assert.match(page, /展開其餘 \{overflowHistoricalQuoteIssues\.length\.toLocaleString\("zh-TW"\)\} 筆歷史個股追蹤/);
assert.match(page, /市場日期不一致、行情來源不可用/);
assert.match(css, /@page\s*\{\s*size:A4 portrait/);
assert.match(css, /@media print\s*\{/);
assert.match(css, /\.issue-details\{display:none!important\}/);
assert.match(css, /\.issue-print-note\{display:block!important\}/);

console.log("PASS: quote diagnostics are capped at 10 on the page, overflow is collapsible, and A4 print mode hides the overflow list.");
