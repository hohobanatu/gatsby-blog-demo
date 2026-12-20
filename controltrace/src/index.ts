export { analyze } from './analyzer.js';
export { diffSnapshots, parseSuppressionFile } from './diff.js';
export { correlateRuntime } from './runtime.js';
export { loadPatterns, defaultPatternsPath } from './patterns.js';
export { inventoryWorkspace } from './inventory.js';
export { agentSummary, reportToHtml, reportToJsonl, reportToMarkdown, reportToSarif, writeReports } from './report.js';
export type {
  AnalysisReport,
  AnalyzeOptions,
  EvidenceEdge,
  EvidenceNode,
  Finding,
  PatternsConfig,
  RuntimeCorrelation,
  RuntimeEvent,
  SnapshotDiff,
  Suppression,
  SuppressionFile,
  TruthTable
} from './types.js';
