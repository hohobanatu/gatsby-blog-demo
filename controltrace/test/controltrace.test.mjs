import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  analyze,
  diffSnapshots,
  loadPatterns,
  reportToHtml,
  reportToJsonl,
  reportToSarif
} from '../dist/index.js';
import { fixtureRoot, runMutationSuite } from './suite.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));

test('independent oracle: correct controls, labeled mutations, and renamed controls', async () => {
  const original = await runMutationSuite();
  const renamed = await runMutationSuite({ renamed: true });
  const oracle = JSON.parse(await readFile(path.join(packageRoot, 'fixtures/oracle.json'), 'utf8'));
  assert.equal(original.mutations.length, oracle.expectations.length);
  assert.equal(renamed.mutations.length, original.mutations.length);
  assert.deepEqual(original.failures, []);
  assert.deepEqual(renamed.failures, []);
  assert.deepEqual(original.base.actionableCategories, []);
  assert.deepEqual(renamed.base.actionableCategories, []);
  const planningTable = original.base.truthTables.find((table) => table.flags.length === 4);
  assert.equal(planningTable.rows, 16);
  assert.deepEqual(planningTable.inactiveDependencies, []);
  assert.equal(planningTable.bypassOrFallback, false);
  assert.ok(original.metrics.recall >= 0.99);
  assert.ok(renamed.metrics.recall >= 0.99);
  assert.ok(original.metrics.precision >= 0.99);
  assert.ok(renamed.metrics.precision >= 0.99);
  assert.ok(original.metrics.f1 >= 0.99);
  assert.ok(renamed.metrics.f1 >= 0.99);
  assert.ok(original.metrics.discriminationRate >= 0.99);
  assert.ok(renamed.metrics.discriminationRate >= 0.99);
  const results = {
    schemaVersion: 'controltrace-verification/1',
    generatedBy: 'node --test test/controltrace.test.mjs',
    original,
    renamed,
    negativeEvidence: {
      correctFixtureActionableFindings: original.base.actionableCategories.length,
      correctFixtureUnknownCategories: original.base.unknownCategories
    },
    failures: [...original.failures, ...renamed.failures]
  };
  await mkdir(path.join(packageRoot, 'verification'), { recursive: true });
  await writeFile(path.join(packageRoot, 'verification/results.json'), JSON.stringify(results, null, 2) + '\n');
});

test('runtime JSONL needs a positive witness and a negative control', async () => {
  const report = await analyze(fixtureRoot);
  const event = (sequence, permissionDecision, effect, session = 'session-a') => JSON.stringify({
    session,
    task: 'synthetic-task',
    operation: 'run-planning',
    sequence,
    component: 'detection',
    settingKey: 'planning.detection',
    requested: true,
    effective: true,
    permissionDecision,
    effect
  });
  const verified = await analyze(fixtureRoot, {
    runtimeJsonl: [event(1, 'allow', 'executed'), event(2, 'deny', 'blocked')].join('\n')
  });
  assert.equal(verified.runtimeCorrelation.behavioralVerification, 'verified');
  assert.equal(verified.runtimeCorrelation.positiveWitnessIds.length, 1);
  assert.equal(verified.runtimeCorrelation.negativeControlIds.length, 1);

  const savedOnly = await analyze(fixtureRoot, { runtimeJsonl: event(1, 'allow', 'saved') });
  assert.equal(savedOnly.runtimeCorrelation.behavioralVerification, 'unverified');
  assert.equal(savedOnly.runtimeCorrelation.positiveWitnessIds.length, 0);

  const lostAndDuplicate = await analyze(fixtureRoot, {
    runtimeJsonl: [event(1, 'allow', 'executed'), event(1, 'allow', 'executed'), event(3, 'deny', 'blocked'), event(4, 'deny', 'blocked', 'session-b')].join('\n')
  });
  assert.equal(lostAndDuplicate.runtimeCorrelation.correlatedEventCount, 3);
  assert.ok(lostAndDuplicate.runtimeCorrelation.lostEventCount >= 1);
  assert.equal(lostAndDuplicate.runtimeCorrelation.sessions, 2);
  assert.equal(lostAndDuplicate.runtimeCorrelation.outOfOrderCount, 0);
  const outOfOrder = await analyze(fixtureRoot, { runtimeJsonl: [event(2, 'allow', 'executed'), event(1, 'deny', 'blocked')].join('\n') });
  assert.equal(outOfOrder.runtimeCorrelation.outOfOrderCount, 1);
  assert.equal(outOfOrder.runtimeCorrelation.behavioralVerification, 'unverified');

  const mismatchedPositive = JSON.parse(event(1, 'allow', 'executed'));
  mismatchedPositive.effective = false;
  const mismatched = await analyze(fixtureRoot, { runtimeJsonl: JSON.stringify(mismatchedPositive) });
  assert.equal(mismatched.runtimeCorrelation.valueMismatchCount, 1);
  assert.equal(mismatched.runtimeCorrelation.positiveWitnessIds.length, 0);
  assert.equal(mismatched.runtimeCorrelation.behavioralVerification, 'unverified');

  const edgeId = report.edges[0].id;
  const withEdge = (sequence, permissionDecision, effect, edge = edgeId) => {
    const value = JSON.parse(event(sequence, permissionDecision, effect));
    value.evidenceEdgeId = edge;
    return JSON.stringify(value);
  };
  const edgeVerified = await analyze(fixtureRoot, {
    runtimeJsonl: [withEdge(1, 'allow', 'executed'), withEdge(2, 'deny', 'blocked')].join('\n')
  });
  assert.equal(edgeVerified.runtimeCorrelation.edgeCorrelationCount, 2);
  assert.equal(edgeVerified.runtimeCorrelation.behavioralVerification, 'verified');
  const unknownEdge = await analyze(fixtureRoot, { runtimeJsonl: withEdge(1, 'allow', 'executed', 'edge-not-present') });
  assert.equal(unknownEdge.runtimeCorrelation.unknownEdgeCount, 1);
  assert.equal(unknownEdge.runtimeCorrelation.behavioralVerification, 'unverified');

  const componentOnly = JSON.parse(event(1, 'allow', 'not-a-real-effect'));
  componentOnly.settingKey = 'not-a-real-key';
  const componentOnlyReport = await analyze(fixtureRoot, { runtimeJsonl: JSON.stringify(componentOnly) });
  assert.equal(componentOnlyReport.runtimeCorrelation.correlatedEventCount, 0);
  assert.equal(componentOnlyReport.runtimeCorrelation.positiveWitnessIds.length, 0);
  assert.equal(componentOnlyReport.runtimeCorrelation.behavioralVerification, 'unverified');

  const contradictoryNegative = JSON.parse(event(2, 'deny', 'executed'));
  contradictoryNegative.effective = false;
  const contradictoryReport = await analyze(fixtureRoot, {
    runtimeJsonl: [event(1, 'allow', 'executed'), JSON.stringify(contradictoryNegative)].join('\n')
  });
  assert.equal(contradictoryReport.runtimeCorrelation.positiveWitnessIds.length, 1);
  assert.equal(contradictoryReport.runtimeCorrelation.negativeControlIds.length, 0);
  assert.equal(contradictoryReport.runtimeCorrelation.behavioralVerification, 'unverified');
  assert.ok(report.nodes.length > 0);
});

test('inventory caps, cancellation, and external symlink rejection', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'controltrace-inventory-'));
  const outside = await mkdtemp(path.join(tmpdir(), 'controltrace-outside-'));
  try {
    await writeFile(path.join(root, 'a.ts'), 'export const a = 1;\n');
    await writeFile(path.join(root, 'b.ts'), 'export const b = 2;\n');
    await writeFile(path.join(outside, 'secret.ts'), 'export const secret = true;\n');
    const { symlink } = await import('node:fs/promises');
    await symlink(path.join(outside, 'secret.ts'), path.join(root, 'escape.ts'));
    const capped = await analyze(root, { maxFiles: 1 });
    assert.equal(capped.target.truncated, true);
    const boundary = await analyze(root, { maxFiles: 10 });
    assert.ok(boundary.target.issues.some((issue) => issue.kind === 'external-symlink'));
    const controller = new AbortController();
    controller.abort();
    const cancelled = await analyze(root, { signal: controller.signal });
    assert.equal(cancelled.target.cancelled, true);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test('HTML escaping, snapshot suppressions, and compact CLI responses', async () => {
  const report = await analyze(fixtureRoot);
  const hostile = structuredClone(report);
  hostile.findings.push({
    ...hostile.findings[0],
    id: 'hostile-finding',
    message: '<script>alert(1)</script>',
    ref: { file: '<img src=x onerror=alert(1)>', line: 1, column: 1 }
  });
  const html = reportToHtml(hostile);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('<img src=x'));

  const before = structuredClone(report);
  const after = structuredClone(report);
  after.findings.push({ ...hostile.findings.at(-1), id: 'new-finding' });
  const suppressionPath = path.join(await mkdtemp(path.join(tmpdir(), 'controltrace-suppression-')), 'suppressions.json');
  await writeFile(suppressionPath, JSON.stringify({
    schemaVersion: 'controltrace-suppressions/1',
    suppressions: [
      { findingId: 'new-finding', rationale: 'Known synthetic case', expires: '2999-01-01T00:00:00.000Z' },
      { findingId: 'old-finding', rationale: 'Expired', expires: '2000-01-01T00:00:00.000Z' }
    ]
  }));
  const diff = diffSnapshots(before, after, await readFile(suppressionPath, 'utf8'), new Date());
  assert.equal(diff.added.length, 0);
  assert.deepEqual(diff.suppressed, ['new-finding']);
  assert.deepEqual(diff.expiredSuppressions, ['old-finding']);

  const cli = spawnSync(process.execPath, [path.join(packageRoot, 'dist/cli.js'), 'analyze', fixtureRoot, '--max-bytes', '100'], { encoding: 'utf8' });
  assert.equal(cli.status, 3);
  assert.ok(Buffer.byteLength(cli.stdout) <= 100);
  const tiny = spawnSync(process.execPath, [path.join(packageRoot, 'dist/cli.js'), 'analyze', fixtureRoot, '--max-bytes', '1'], { encoding: 'utf8' });
  assert.equal(tiny.status, 3);
  assert.ok(Buffer.byteLength(tiny.stdout) <= 1);
  assert.ok(reportToJsonl(report).every((line) => !line.includes('\n')));
});

test('aliases, re-exports, optional chaining, partial updates, switches, and redaction', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'controltrace-features-'));
  const write = async (relative, text) => {
    const destination = path.join(root, relative);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, text);
  };
  try {
    await write('tsconfig.json', JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }));
    await write('src/config.ts', 'export const config = { set(key: string, value: unknown) { return value; }, get(key: string, fallback?: unknown) { return fallback; }, update(values: Record<string, unknown>) { return values; }, load() { return undefined; } };\n');
    await write('src/index.ts', "export { config } from '@/config';\n");
    await write('src/preload.ts', "import { contextBridge, ipcRenderer } from 'electron';\ncontextBridge.exposeInMainWorld('api', { setValue: (value: boolean) => ipcRenderer.invoke('channel', value) });\n");
    await write('src/wrapper.ts', "export interface ConfigWriter { set(key: string, value: unknown): unknown; }\nexport function persist(config: ConfigWriter, key: string, value: unknown) { config.set(key, value); }\n");
    await write('src/main.ts', "import { ipcMain } from 'electron';\nimport { config } from '@/config';\nimport { persist } from './wrapper';\nipcMain.handle('channel', async (_event, value: boolean) => { config.update({ 'feature.flag': value }); });\nipcMain.handle('channel', async (_event, value: boolean) => { persist(config, 'feature.wrapper', value); });\n");
    await write('src/renderer.tsx', "import { useState } from 'react';\nexport function View() { const [renamed, setRenamed] = useState(true); const handler = async (value: boolean) => { setRenamed(value); await window?.api?.setValue?.(value); }; return <button onClick={() => handler(true)} />; }\n");
    await write('src/runtime.ts', "import { config } from '@/config';\nexport function runtime() { const flag = config.get('feature.flag', true); const wrapped = config.get('feature.wrapper', true); switch (flag) { case true: return { effect: 'on' }; default: return { effect: 'off' }; } }\n");
    const report = await analyze(root);
    const roles = new Set(report.nodes.map((node) => node.role));
    for (const role of ['ui-call', 'preload-method', 'ipc-handle', 'config-write', 'runtime-read', 'runtime-branch']) assert.ok(roles.has(role), role);
    assert.ok(report.nodes.some((node) => node.role === 'runtime-branch' && node.symbol === 'switch'));
    assert.ok(report.edges.some((edge) => edge.kind === 're-export'));
    assert.ok(report.edges.some((edge) => edge.kind === 'execution-branch'));
    assert.ok(report.edges.some((edge) => edge.kind === 'data-flow-call'));
    assert.ok(report.edges.some((edge) => edge.kind === 'data-flow-write'));
    assert.ok(report.nodes.some((node) => node.role === 'function-summary' && node.symbol === 'persist'));
    assert.ok(!report.findings.some((finding) => finding.category === 'missing-config-write'));
    assert.ok(!report.findings.some((finding) => finding.category === 'no-op-handler'));
    const serialized = JSON.stringify(report);
    assert.ok(!serialized.includes('feature.flag'));
    assert.ok(!serialized.includes("'channel'"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('SARIF output is standards-shaped and CLI-compatible', async () => {
  const report = await analyze(fixtureRoot);
  const sarif = reportToSarif(report);
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, 'ControlTrace');
  assert.ok(Array.isArray(sarif.runs[0].results));
  const cli = spawnSync(process.execPath, [path.join(packageRoot, 'dist/cli.js'), 'analyze', fixtureRoot, '--format', 'sarif', '--max-bytes', '1000000'], { encoding: 'utf8' });
  assert.equal(cli.status, 0);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.version, '2.1.0');
  assert.equal(parsed.runs[0].tool.driver.version, '1.0.0');
});

test('semantic analysis caps produce bounded partial reports', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'controltrace-semantic-cap-'));
  try {
    for (let index = 0; index < 12; index += 1) {
      await writeFile(path.join(root, `capped-${index}.ts`), `export function f${index}() { return ${index}; }\nexport const result${index} = f${index}();\n`);
    }
    const config = await loadPatterns();
    config.maxSemanticReferences = 2;
    config.maxFunctionSummaries = 2;
    const report = await analyze(root, { config });
    assert.equal(report.target.truncated, true);
    assert.ok(report.target.issues.some((issue) => issue.kind === 'semantic-capped'));
    assert.ok(report.nodes.filter((node) => node.role === 'function-summary').length <= 2);
    assert.ok(report.edges.filter((edge) => edge.kind === 'semantic-reference').length <= 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('large unrelated inventories remain partial and bounded', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'controltrace-large-'));
  try {
    for (let index = 0; index < 40; index += 1) {
      await writeFile(path.join(root, `unrelated-${index}.ts`), `export const value${index} = ${index};\n`);
    }
    const report = await analyze(root, { maxFiles: 5 });
    assert.equal(report.target.filesAnalyzed, 5);
    assert.equal(report.target.truncated, true);
    assert.ok(report.stats.nodeCount > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
