import type { AnalysisReport, SnapshotDiff, SuppressionFile } from './types.js';
import { loadSuppressionText } from './util.js';

export function diffSnapshots(
  before: AnalysisReport,
  after: AnalysisReport,
  suppressionText?: string,
  now: Date = new Date()
): SnapshotDiff {
  const beforeFindings = new Map(before.findings.map((finding) => [finding.id, finding]));
  const afterFindings = new Map(after.findings.map((finding) => [finding.id, finding]));
  const suppression = suppressionText ? loadSuppressionText(suppressionText, now) : { active: new Set<string>(), expired: [] };
  const added = after.findings.filter((finding) => !beforeFindings.has(finding.id) && !suppression.active.has(finding.id));
  const removed = before.findings.filter((finding) => !afterFindings.has(finding.id));
  const unchanged = after.findings.filter((finding) => beforeFindings.has(finding.id) && !suppression.active.has(finding.id)).map((finding) => finding.id);
  const suppressed = after.findings.filter((finding) => suppression.active.has(finding.id)).map((finding) => finding.id);
  return {
    schemaVersion: 'controltrace-diff/1',
    added,
    removed,
    unchanged,
    suppressed,
    expiredSuppressions: suppression.expired
  };
}

export function parseSuppressionFile(text: string): SuppressionFile {
  return JSON.parse(text) as SuppressionFile;
}
