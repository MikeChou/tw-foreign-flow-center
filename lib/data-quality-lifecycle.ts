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
