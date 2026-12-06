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


/**
 * Keep lifecycle timestamps monotonic when repairing legacy rows.
 * If first_seen_at is later than last_seen_at, the latter is the earliest
 * trustworthy observation boundary available in the existing record.
 */
export function getSafeFirstSeenAt(
  priorFirstSeenAt: string | null | undefined,
  priorLastSeenAt: string | null | undefined,
  now: string,
): string {
  if (!priorFirstSeenAt) return now;
  const first = Date.parse(priorFirstSeenAt);
  const last = priorLastSeenAt ? Date.parse(priorLastSeenAt) : Number.NaN;
  if (!Number.isFinite(first)) return Number.isFinite(last) ? priorLastSeenAt as string : now;
  if (Number.isFinite(last) && first > last) return priorLastSeenAt as string;
  return priorFirstSeenAt;
}
