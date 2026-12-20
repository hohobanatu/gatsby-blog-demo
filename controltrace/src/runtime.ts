import type { AnalysisReport, RuntimeCorrelation, RuntimeEvent } from './types.js';
import { literalHash, shortHash } from './util.js';

function parseEvent(line: string): RuntimeEvent | undefined {
  try {
    const value = JSON.parse(line) as Partial<RuntimeEvent>;
    if (
      typeof value.session !== 'string' ||
      typeof value.task !== 'string' ||
      typeof value.operation !== 'string' ||
      typeof value.sequence !== 'number' ||
      !Number.isFinite(value.sequence) ||
      typeof value.component !== 'string' ||
      typeof value.settingKey !== 'string' ||
      !('requested' in value) ||
      !('effective' in value) ||
      !['allow', 'deny', 'unknown'].includes(value.permissionDecision ?? '') ||
      typeof value.effect !== 'string' ||
      (value.evidenceEdgeId !== undefined && typeof value.evidenceEdgeId !== 'string')
    ) {
      return undefined;
    }
    return value as RuntimeEvent;
  } catch {
    return undefined;
  }
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => valuesEqual(value, right[index]));
  }
  if (typeof left === 'object' && typeof right === 'object') {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    const leftKeys = Object.keys(leftRecord).sort();
    const rightKeys = Object.keys(rightRecord).sort();
    return valuesEqual(leftKeys, rightKeys) && leftKeys.every((key) => valuesEqual(leftRecord[key], rightRecord[key]));
  }
  return false;
}

export function correlateRuntime(text: string, report: AnalysisReport, now: Date): RuntimeCorrelation {
  void now;
  const seen = new Set<string>();
  const events: RuntimeEvent[] = [];
  let invalidLines = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const event = parseEvent(line);
    if (!event) {
      invalidLines += 1;
      continue;
    }
    const key = `${event.session}:${event.sequence}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push(event);
  }

  const sessions = new Map<string, { sequences: number[]; outOfOrder: number }>();
  for (const event of events) {
    const session = sessions.get(event.session) ?? { sequences: [], outOfOrder: 0 };
    const previous = session.sequences.at(-1);
    if (previous !== undefined && event.sequence <= previous) session.outOfOrder += 1;
    session.sequences.push(event.sequence);
    sessions.set(event.session, session);
  }
  let lostEventCount = 0;
  let outOfOrderCount = 0;
  for (const session of sessions.values()) {
    outOfOrderCount += session.outOfOrder;
    if (session.outOfOrder > 0) {
      lostEventCount += session.outOfOrder;
      continue;
    }
    const sequences = [...session.sequences].sort((left, right) => left - right);
    for (let index = 1; index < sequences.length; index += 1) {
      const previous = sequences[index - 1];
      const current = sequences[index];
      if (previous !== undefined && current !== undefined && current > previous + 1) {
        lostEventCount += current - previous - 1;
      }
    }
  }

  const staticHashes = new Set(
    report.nodes
      .filter((node) => node.role === 'config-write' || node.role === 'runtime-read' || node.role === 'effect')
      .map((node) => node.literalHash)
      .filter((hash): hash is string => typeof hash === 'string')
  );
  const staticEdgeIds = new Set(report.edges.map((edge) => edge.id));
  const positiveWitnessIds: string[] = [];
  const negativeControlIds: string[] = [];
  const negativeEffects = new Set(['blocked', 'denied', 'no-effect', 'rejected', 'cancelled', 'execution-disabled', 'approval-refused', 'approval-timeout', 'disabled', 'refused', 'timeout']);
  const nonEffectOutcomes = new Set(['saved', ...negativeEffects]);
  let correlatedEventCount = 0;
  let edgeCorrelationCount = 0;
  let valueMismatchCount = 0;
  let unknownEdgeCount = 0;
  for (const event of events) {
    const settingHash = literalHash(event.settingKey);
    const effectHash = literalHash(event.effect);
    const valuesMatch = valuesEqual(event.requested, event.effective);
    if (!valuesMatch) valueMismatchCount += 1;
    const edgeCorrelated = event.evidenceEdgeId !== undefined && staticEdgeIds.has(event.evidenceEdgeId);
    if (event.evidenceEdgeId !== undefined && !edgeCorrelated) unknownEdgeCount += 1;
    if (edgeCorrelated) edgeCorrelationCount += 1;
    const staticallyCorrelated = (settingHash !== undefined && staticHashes.has(settingHash)) ||
      (effectHash !== undefined && staticHashes.has(effectHash));
    const correlated = event.evidenceEdgeId === undefined ? staticallyCorrelated : edgeCorrelated;
    if (!correlated) continue;
    correlatedEventCount += 1;
    const eventId = `runtime-${shortHash(event.session)}-${event.sequence}`;
    if (event.permissionDecision === 'allow' && valuesMatch && !nonEffectOutcomes.has(event.effect)) {
      positiveWitnessIds.push(eventId);
    }
    if (event.permissionDecision === 'deny' && negativeEffects.has(event.effect)) {
      negativeControlIds.push(eventId);
    }
  }

  const verified = positiveWitnessIds.length > 0 && negativeControlIds.length > 0 && invalidLines === 0 && outOfOrderCount === 0;
  return {
    behavioralVerification: verified ? 'verified' : 'unverified',
    positiveWitnessIds: [...new Set(positiveWitnessIds)],
    negativeControlIds: [...new Set(negativeControlIds)],
    correlatedEventCount,
    edgeCorrelationCount,
    valueMismatchCount,
    unknownEdgeCount,
    lostEventCount: lostEventCount + invalidLines,
    outOfOrderCount,
    sessions: sessions.size,
    reason: verified
      ? 'A value-consistent positive effect witness and an explicit negative-outcome control were correlated with static evidence or an explicit evidence edge.'
      : 'Behavioral verification requires valid, non-duplicate, value-consistent positive events and explicit negative-outcome controls correlated with static evidence; saved preferences alone are insufficient.'
  };
}
