const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("lib/data-quality-lifecycle.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const moduleBox = { exports: {} };
vm.runInNewContext(compiled, { module: moduleBox, exports: moduleBox.exports, Number, Set, Array });

const { isCompleteDataQualityAudit, getStaleOpenIssueKeys, shouldReopenResolvedIssue } = moduleBox.exports;

assert.equal(isCompleteDataQualityAudit({ truncated: false, observed: 4, returned: 4, persisted: 4 }), true);
assert.equal(isCompleteDataQualityAudit({ truncated: true, observed: 4, returned: 4, persisted: 4 }), false);
assert.equal(isCompleteDataQualityAudit({ truncated: false, observed: 4, returned: 3, persisted: 3 }), false);
assert.equal(isCompleteDataQualityAudit({ truncated: false, observed: 4, returned: 4, persisted: 3 }), false);
assert.equal(isCompleteDataQualityAudit({ truncated: false, observed: -1, returned: -1, persisted: -1 }), false);
assert.deepEqual(Array.from(getStaleOpenIssueKeys(["a", "b", "b", "c"], new Set(["b"]), true)), ["a", "c"]);
assert.deepEqual(Array.from(getStaleOpenIssueKeys(["a", "b"], new Set(["b"]), false)), [],
  "incomplete audit must never resolve absent issues");
assert.equal(shouldReopenResolvedIssue("resolved"), true);
for (const status of ["open", "acknowledged", "investigating", "wont_fix", undefined]) {
  assert.equal(shouldReopenResolvedIssue(status), false);
}

console.log("PASS: complete-audit gate, truncation/count mismatch guards, safe auto-resolution, and human-status preservation");
