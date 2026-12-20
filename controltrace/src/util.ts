import { createHash } from 'node:crypto';
import type { EvidenceStatus, Finding, SourceRef, SuppressionFile } from './types.js';

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function shortHash(value: string): string {
  return sha256(value).slice(0, 16);
}

export function evidenceId(prefix: string, value: string): string {
  return `${prefix}-${shortHash(value)}`;
}

export function sourceRef(file: string, text: string, position: number): SourceRef {
  const before = text.slice(0, position);
  const lines = before.split('\n');
  const line = lines.length;
  const column = (lines.at(-1)?.length ?? 0) + 1;
  return { file, line, column };
}

export function literalHash(value: unknown): string | undefined {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return shortHash(`${typeof value}:${String(value)}`);
  }
  return undefined;
}

export function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function escapeMarkdown(value: unknown): string {
  return String(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

export function statusRank(status: EvidenceStatus): number {
  switch (status) {
    case 'contradicted':
    case 'proven':
    case 'unreachable':
      return 4;
    case 'inferred':
      return 3;
    case 'conditional':
      return 2;
    case 'dynamic':
    case 'unknown':
      return 1;
  }
}

export function isActionable(finding: Finding): boolean {
  return finding.classification === 'genuine-bug' &&
    (finding.status === 'proven' || finding.status === 'contradicted' || finding.status === 'unreachable');
}

export function loadSuppressionText(text: string, now: Date): { active: Set<string>; expired: string[] } {
  const parsed = JSON.parse(text) as SuppressionFile;
  if (parsed.schemaVersion !== 'controltrace-suppressions/1' || !Array.isArray(parsed.suppressions)) {
    throw new Error('Invalid suppression file schema.');
  }
  const active = new Set<string>();
  const expired: string[] = [];
  for (const suppression of parsed.suppressions) {
    if (!suppression.rationale || !suppression.findingId || !suppression.expires) {
      continue;
    }
    const expiry = Date.parse(suppression.expires);
    if (!Number.isFinite(expiry)) {
      continue;
    }
    if (expiry <= now.getTime()) {
      expired.push(suppression.findingId);
    } else {
      active.add(suppression.findingId);
    }
  }
  return { active, expired };
}

export function compareJsonlSize(lines: string[], maxBytes: number): { output: string; truncated: boolean } {
  const output = lines.join('\n') + (lines.length > 0 ? '\n' : '');
  if (Buffer.byteLength(output, 'utf8') <= maxBytes) {
    return { output, truncated: false };
  }
  const summary = {
    type: 'summary',
    truncated: true,
    maxBytes,
    omittedLines: lines.length
  };
  const summaryOutput = JSON.stringify(summary) + '\n';
  if (Buffer.byteLength(summaryOutput, 'utf8') <= maxBytes) {
    return { output: summaryOutput, truncated: true };
  }
  const minimalOutput = '{}\n';
  return {
    output: Buffer.byteLength(minimalOutput, 'utf8') <= maxBytes ? minimalOutput : '',
    truncated: true
  };
}
