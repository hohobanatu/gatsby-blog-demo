export const evidenceStatuses = [
  'proven',
  'inferred',
  'unknown',
  'conditional',
  'unreachable',
  'dynamic',
  'contradicted'
] as const;

export type EvidenceStatus = (typeof evidenceStatuses)[number];
export type Confidence = 'high' | 'medium' | 'low';
export type FindingClassification =
  | 'genuine-bug'
  | 'intentionally-disabled'
  | 'feature-gated'
  | 'superseded'
  | 'restart-required'
  | 'unknown';

export interface SourceRef {
  file: string;
  line: number;
  column: number;
}

export interface EvidenceNode {
  id: string;
  role: string;
  symbol: string;
  ref: SourceRef;
  confidence: Confidence;
  status: EvidenceStatus;
  literalHash?: string;
  boundName?: string;
  setterName?: string;
  defaultValue?: boolean | number | string;
}

export interface EvidenceEdge {
  id: string;
  from: string;
  to: string;
  kind: string;
  symbol: string;
  ref: SourceRef;
  confidence: Confidence;
  status: EvidenceStatus;
}

export interface Finding {
  id: string;
  category: string;
  status: EvidenceStatus;
  classification: FindingClassification;
  confidence: Confidence;
  message: string;
  recommendedTest: string;
  chain: string[];
  shortestBrokenChain: string[];
  evidenceIds: string[];
  ref: SourceRef;
}

export interface TruthTableRow {
  requested: Record<string, boolean>;
  default: Record<string, boolean | number | string>;
  saved: Record<string, boolean>;
  environmentOverridden: Record<string, boolean | 'unknown'>;
  restarted: Record<string, boolean>;
  effective: Record<string, boolean | 'unknown'>;
  explanation: string;
}

export interface TruthTable {
  id: string;
  file: string;
  flags: string[];
  truncated: boolean;
  rows: TruthTableRow[];
  inactiveDependencies: string[];
  bypassOrFallback: boolean;
  staleDisplayedState: boolean;
}

export interface RuntimeCorrelation {
  behavioralVerification: 'verified' | 'unverified';
  positiveWitnessIds: string[];
  negativeControlIds: string[];
  correlatedEventCount: number;
  edgeCorrelationCount: number;
  valueMismatchCount: number;
  unknownEdgeCount: number;
  lostEventCount: number;
  outOfOrderCount: number;
  sessions: number;
  reason: string;
}

export interface InventoryIssue {
  kind: 'external-symlink' | 'symlink-skipped' | 'traversal-capped' | 'semantic-capped' | 'cancelled';
  path: string;
}

export interface AnalysisReport {
  schemaVersion: 'controltrace-report/1';
  tool: {
    name: 'ControlTrace';
    version: '1.0.0';
  };
  target: {
    root: string;
    filesInventoried: number;
    filesAnalyzed: number;
    truncated: boolean;
    cancelled: boolean;
    issues: InventoryIssue[];
  };
  tsConfig: {
    found: boolean;
    baseUrl?: string;
    paths: Record<string, string[]>;
    resolvedModules: number;
    semanticReferences: number;
    program: boolean;
    typeChecker: boolean;
  };
  nodes: EvidenceNode[];
  edges: EvidenceEdge[];
  findings: Finding[];
  truthTables: TruthTable[];
  runtimeCorrelation?: RuntimeCorrelation;
  stats: {
    nodeCount: number;
    edgeCount: number;
    findingCount: number;
    provenCount: number;
    inferredCount: number;
    unknownCount: number;
    conditionalCount: number;
    unreachableCount: number;
    dynamicCount: number;
    contradictedCount: number;
  };
}

export interface PatternRule {
  role: string;
  regex: string;
}

export interface PatternsConfig {
  schemaVersion: 'controltrace-patterns/1';
  stateHooks: string[];
  callPatterns: PatternRule[];
  defaultIgnores: string[];
  supersededPattern: string;
  maxTruthTableFlags: number;
  maxFiles: number;
  maxSemanticReferences: number;
  maxFunctionSummaries: number;
  maxResponseBytes: number;
}

export interface AnalyzeOptions {
  config?: PatternsConfig;
  runtimeJsonl?: string;
  maxFiles?: number;
  signal?: AbortSignal;
  now?: Date;
}

export interface RuntimeEvent {
  session: string;
  task: string;
  operation: string;
  sequence: number;
  component: string;
  settingKey: string;
  requested: unknown;
  effective: unknown;
  permissionDecision: 'allow' | 'deny' | 'unknown';
  effect: string;
  evidenceEdgeId?: string;
  timestamp?: string;
}

export interface Suppression {
  findingId: string;
  rationale: string;
  expires: string;
}

export interface SuppressionFile {
  schemaVersion: 'controltrace-suppressions/1';
  suppressions: Suppression[];
}

export interface SnapshotDiff {
  schemaVersion: 'controltrace-diff/1';
  added: Finding[];
  removed: Finding[];
  unchanged: string[];
  suppressed: string[];
  expiredSuppressions: string[];
}
