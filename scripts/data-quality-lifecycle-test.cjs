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

const { isCompleteDataQualityAudit, getStaleOpenIssueKeys, shouldReopenResolvedIssue, getNextIssueStatus, getSafeFirstSeenAt } = moduleBox.exports;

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
assert.equal(getNextIssueStatus(undefined), "open", "new issues must use the open default explicitly");
assert.equal(getNextIssueStatus("resolved"), "open", "recurring resolved issues must reopen");
for (const status of ["open", "acknowledged", "investigating", "wont_fix"]) {
  assert.equal(getNextIssueStatus(status), status, `upsert must preserve prior ${status} status`);
}

const now = "2026-12-06T11:00:00.000Z";
assert.equal(getSafeFirstSeenAt("2026-12-06T10:00:00.000Z", "2026-12-06T09:00:00.000Z", now), "2026-12-06T09:00:00.000Z",
  "inverted legacy timestamps must be normalized to the last known observation");
assert.equal(getSafeFirstSeenAt("2026-12-06T08:00:00.000Z", "2026-12-06T09:00:00.000Z", now), "2026-12-06T08:00:00.000Z",
  "valid first-seen timestamps must remain unchanged");
assert.equal(getSafeFirstSeenAt(null, null, now), now,
  "new issues must start at the current audit time");
assert.equal(getSafeFirstSeenAt("not-a-date", "2026-12-06T09:00:00.000Z", now), "2026-12-06T09:00:00.000Z",
  "invalid first-seen values must fall back to a valid last-seen timestamp");
assert.equal(getSafeFirstSeenAt("2026-12-06T12:00:00.000Z", "2026-12-06T13:00:00.000Z", now), now,
  "future legacy timestamps must not make first-seen later than this observation");
assert.equal(getSafeFirstSeenAt("2026-12-06T12:00:00.000Z", "2026-12-06T10:00:00.000Z", now), "2026-12-06T10:00:00.000Z",
  "a future first-seen value must fall back to a safe prior last-seen value");
assert.equal(getSafeFirstSeenAt("2026-12-06T08:00:00.000Z", "2026-12-06T13:00:00.000Z", now), "2026-12-06T08:00:00.000Z",
  "a valid first-seen value remains safe even if the prior last-seen value is future-dated");

console.log("PASS: lifecycle guards, human-status preservation, and monotonic first/last-seen timestamp normalization");
