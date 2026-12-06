const assert = require("node:assert/strict");
const fs = require("node:fs");

const config = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
assert.deepEqual(config.crons, [{ path: "/api/cron", schedule: "30 16 * * 1-5" }]);

// 16:30 UTC Monday-Friday is 00:30 Taiwan time Tuesday-Saturday.
const utcWeekdays = [1, 2, 3, 4, 5];
for (const day of utcWeekdays) {
  const utc = new Date(Date.UTC(2026, 11, 7 + (day - 1), 16, 30));
  const taiwan = new Date(utc.getTime() + 8 * 60 * 60 * 1000);
  assert.equal(taiwan.getUTCHours(), 0);
  assert.equal(taiwan.getUTCMinutes(), 30);
  assert.equal(taiwan.getUTCDate(), utc.getUTCDate() + 1);
}

const cron = fs.readFileSync("app/api/cron/route.ts", "utf8");
assert.match(cron, /process\.env\.CRON_SECRET/);
assert.match(cron, /req\.headers\.get\("authorization"\) !== `Bearer \$\{secret\}`/);
assert.match(cron, /process\.env\.NEXT_PUBLIC_SUPABASE_URL/);
assert.match(cron, /process\.env\.SUPABASE_SECRET_KEY/);
assert.match(cron, /async function runScheduledQualityAudit\(\)/);
assert.match(cron, /const qualityAudit = await runScheduledQualityAudit\(\);/);
assert.match(cron, /Unexpected error[\s\S]*?const qualityAudit = await runScheduledQualityAudit\(\);/,
  "quality audit must still be attempted if snapshot collection throws");

console.log("PASS: Vercel cron schedule, Taiwan time mapping, bearer authorization, server credentials, and independent audit fallback");
