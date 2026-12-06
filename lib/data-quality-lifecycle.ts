export type AuditCoverage = {
  truncated: boolean;
  observed: number;
  returned: number;
  persisted: number;
};

/** An audit is complete only when all independently measured counts agree. */
export function isCompleteDataQualityAudit(coverage: AuditCoverage): boolean {
  return !coverage.truncated &&
    Number.isInteger(coverage.observed) && coverage.observed >= 0 &&
    Number.isInteger(coverage.returned) && coverage.returned >= 0 &&
    Number.isInteger(coverage.persisted) && coverage.persisted >= 0 &&
    coverage.observed === coverage.returned &&
    coverage.observed === coverage.persisted;
}

/** Only a complete audit may resolve open issues absent from current findings. */
export function getStaleOpenIssueKeys(
  openKeys: string[],
  currentKeys: Set<string>,
  completeAudit: boolean,
): string[] {
  if (!completeAudit) return [];
  return [...new Set(openKeys)].filter((key) => !currentKeys.has(key));
}

/** A recurring resolved issue is reopened; human-owned states are preserved. */
export function shouldReopenResolvedIssue(priorStatus: string | undefined): boolean {
  return priorStatus === "resolved";
}

/** Always send status explicitly during upsert; omitted columns can take DB defaults. */
export function getNextIssueStatus(priorStatus: string | undefined): string {
  return priorStatus === "resolved" ? "open" : priorStatus ?? "open";
}

/**
 * Keep lifecycle timestamps monotonic when repairing legacy rows.
 * A first-seen value must be valid, no later than this observation, and no
 * later than a valid prior last-seen value. Otherwise use the earliest safe
 * prior boundary, or now when legacy values cannot be trusted.
 */
export function getSafeFirstSeenAt(
  priorFirstSeenAt: string | null | undefined,
  priorLastSeenAt: string | null | undefined,
  now: string,
): string {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) return now;

  const firstMs = priorFirstSeenAt ? Date.parse(priorFirstSeenAt) : Number.NaN;
  const lastMs = priorLastSeenAt ? Date.parse(priorLastSeenAt) : Number.NaN;
  const firstValid = Number.isFinite(firstMs) && firstMs <= nowMs;
  const lastValid = Number.isFinite(lastMs) && lastMs <= nowMs;

  if (firstValid && (!lastValid || firstMs <= lastMs)) return priorFirstSeenAt as string;
  if (lastValid) return priorLastSeenAt as string;
  return now;
}
