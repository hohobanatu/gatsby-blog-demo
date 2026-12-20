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
      typeof value.effect !== 'string'
    ) {
      return undefined;
    }
    return value as RuntimeEvent;
  } catch {
    return undefined;
  }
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

  const staticHashes = new Set([
    ...report.nodes.filter((node) => node.role === 'config-write' || node.role === 'runtime-read' || node.role === 'effect').map((node) => node.literalHash),
    ...report.edges.map((edge) => edge.id)
  ].filter((hash): hash is string => typeof hash === 'string'));
  const positiveWitnessIds: string[] = [];
  const negativeControlIds: string[] = [];
  let correlatedEventCount = 0;
  for (const event of events) {
    const settingHash = literalHash(event.settingKey);
    const effectHash = literalHash(event.effect);
    const correlated = (settingHash !== undefined && staticHashes.has(settingHash)) ||
      (effectHash !== undefined && staticHashes.has(effectHash)) ||
      report.nodes.some((node) => node.boundName === event.component);
    if (!correlated) continue;
    correlatedEventCount += 1;
    const eventId = `runtime-${shortHash(event.session)}-${event.sequence}`;
    if (event.permissionDecision === 'allow' && !['saved', 'blocked', 'denied', 'no-effect'].includes(event.effect)) {
      positiveWitnessIds.push(eventId);
    }
    if (event.permissionDecision === 'deny' && !['saved', 'executed'].includes(event.effect)) {
      negativeControlIds.push(eventId);
    }
  }

  const verified = positiveWitnessIds.length > 0 && negativeControlIds.length > 0 && invalidLines === 0 && outOfOrderCount === 0;
  return {
    behavioralVerification: verified ? 'verified' : 'unverified',
    positiveWitnessIds: [...new Set(positiveWitnessIds)],
    negativeControlIds: [...new Set(negativeControlIds)],
    correlatedEventCount,
    lostEventCount: lostEventCount + invalidLines,
    outOfOrderCount,
    sessions: sessions.size,
    reason: verified
      ? 'A positive effect witness and a negative permission control were correlated with static evidence.'
      : 'Behavioral verification requires valid, non-duplicate positive and negative events correlated with static evidence; saved preferences alone are insufficient.'
  };
}
