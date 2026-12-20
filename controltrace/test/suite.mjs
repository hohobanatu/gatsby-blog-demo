import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { analyze } from '../dist/index.js';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
export const fixtureRoot = path.join(packageRoot, 'fixtures/app');
export const mutationsRoot = path.join(packageRoot, 'fixtures/mutations.json');
export const oracleRoot = path.join(packageRoot, 'fixtures/oracle.json');

const renamePairs = [
  ['live-execution', 'beta'],
  ['approval-required', 'gamma'],
  ['single-turn', 'delta'],
  ['attachment-transfer', 'eta'],
  ['offline-container', 'theta'],
  ['local-host-permission', 'iota'],
  ['alternate-detection', 'kappa'],
  ['reasoning-effort', 'zeta'],
  ['budget-cap', 'epsilon'],
  ['LiveExecution', 'Beta'],
  ['ApprovalRequired', 'Gamma'],
  ['SingleTurn', 'Delta'],
  ['AttachmentTransfer', 'Eta'],
  ['OfflineContainer', 'Theta'],
  ['LocalHostPermission', 'Iota'],
  ['AlternateDetection', 'Kappa'],
  ['ReasoningEffort', 'Zeta'],
  ['BudgetCap', 'Epsilon'],
  ['Detection', 'Alpha'],
  ['liveExecution', 'beta'],
  ['approvalRequired', 'gamma'],
  ['singleTurn', 'delta'],
  ['attachmentTransfer', 'eta'],
  ['offlineContainer', 'theta'],
  ['localHostPermission', 'iota'],
  ['alternateDetection', 'kappa'],
  ['reasoningEffort', 'zeta'],
  ['budgetCap', 'epsilon'],
  ['detection', 'alpha'],
  ['PLANNING_DETECTION', 'PLANNING_ALPHA'],
  ['PLANNING_LIVE', 'PLANNING_BETA']
];

function renameText(text) {
  let result = text;
  for (const [from, to] of renamePairs) result = result.split(from).join(to);
  return result;
}

async function sourceFiles(directory) {
  const { readdir } = await import('node:fs/promises');
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(absolute));
    else if (/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) files.push(absolute);
  }
  return files;
}

export async function makeRenamedFixture() {
  const directory = await mkdtemp(path.join(tmpdir(), 'controltrace-renamed-'));
  await cp(fixtureRoot, directory, { recursive: true });
  for (const file of await sourceFiles(directory)) {
    await writeFile(file, renameText(await readFile(file, 'utf8')));
  }
  return directory;
}

export async function makeRenamedMutations() {
  const value = JSON.parse(await readFile(mutationsRoot, 'utf8'));
  for (const mutation of value.mutations) {
    mutation.broken.search = renameText(mutation.broken.search);
    mutation.broken.replace = renameText(mutation.broken.replace);
    mutation.control.search = renameText(mutation.control.search);
    mutation.control.replace = renameText(mutation.control.replace);
  }
  return value.mutations;
}

async function applyReplacement(file, replacement) {
  const text = await readFile(file, 'utf8');
  const count = text.split(replacement.search).length - 1;
  if (count !== 1) throw new Error(`Expected one replacement in ${file}, found ${count}.`);
  await writeFile(file, text.replace(replacement.search, replacement.replace));
}

async function copyFixture(destination, source) {
  await cp(source, destination, { recursive: true });
}

function actionableCategories(report) {
  return [...new Set(report.findings.filter((finding) => finding.classification === 'genuine-bug').map((finding) => finding.category))].sort();
}

function detectedCategories(report) {
  return [...new Set(report.findings
    .filter((finding) => !['unknown-dynamic', 'restart-required', 'superseded-control'].includes(finding.category) && finding.status !== 'unknown' && finding.status !== 'dynamic')
    .map((finding) => finding.category))].sort();
}

function unknownCategories(report) {
  return report.findings.filter((finding) => finding.status === 'unknown' || finding.status === 'dynamic').map((finding) => finding.category);
}

export async function runMutationSuite({ renamed = false } = {}) {
  const baseDirectory = renamed ? await makeRenamedFixture() : fixtureRoot;
  const mutations = renamed ? await makeRenamedMutations() : JSON.parse(await readFile(mutationsRoot, 'utf8')).mutations;
  const oracle = JSON.parse(await readFile(oracleRoot, 'utf8'));
  const expectations = new Map(oracle.expectations.map((expectation) => [expectation.id, expectation]));
  for (const mutation of mutations) {
    if (!expectations.has(mutation.id)) throw new Error(`Missing independent oracle expectation for ${mutation.id}.`);
  }
  const coldStart = performance.now();
  const baseReport = await analyze(baseDirectory);
  const warmStart = performance.now();
  await analyze(baseDirectory);
  const warmDuration = performance.now() - warmStart;
  const coldDuration = warmStart - coldStart;
  const baseActionable = actionableCategories(baseReport);
  const baseUnknownCount = unknownCategories(baseReport).length;
  const results = [];
  const failures = [];

  for (const mutation of mutations) {
    const expectedCategory = expectations.get(mutation.id).category;
    const brokenDirectory = await mkdtemp(path.join(tmpdir(), 'controltrace-broken-'));
    try {
      await copyFixture(brokenDirectory, baseDirectory);
      const file = path.join(brokenDirectory, mutation.file);
      await applyReplacement(file, mutation.broken);
      const brokenReport = await analyze(brokenDirectory);
      const actual = detectedCategories(brokenReport);
      const unknown = unknownCategories(brokenReport);
      const expectedUnknown = expectedCategory === 'unknown-dynamic';
      const detected = expectedUnknown ? unknown.length > baseUnknownCount : actual.includes(expectedCategory);
      const falsePositives = actual.filter((category) => category !== expectedCategory);
      await applyReplacement(file, mutation.control);
      const controlReport = await analyze(brokenDirectory);
      const controlActionable = detectedCategories(controlReport);
      const controlUnknownCount = unknownCategories(controlReport).length;
      const controlPassed = expectedUnknown ? controlUnknownCount <= baseUnknownCount : controlActionable.length === 0;
      if (!detected || falsePositives.length > 0 || !controlPassed) {
        failures.push({ id: mutation.id, category: expectedCategory, detected, falsePositives, controlPassed, actual, controlActionable });
      }
      results.push({
        id: mutation.id,
        category: expectedCategory,
        detected,
        actualCategories: actual,
        unknownCategories: unknown,
        falsePositives,
        controlPassed,
        controlCategories: controlActionable,
        brokenNodes: brokenReport.stats.nodeCount,
        brokenEdges: brokenReport.stats.edgeCount
      });
    } finally {
      await rm(brokenDirectory, { recursive: true, force: true });
    }
  }

  if (renamed) await rm(baseDirectory, { recursive: true, force: true });
  const categories = [...new Set(results.map((result) => result.category))].sort();
  const perCategory = {};
  for (const category of categories) {
    const selected = results.filter((result) => result.category === category);
    const truePositives = selected.filter((result) => result.detected).length;
    const falseNegatives = selected.length - truePositives;
    const falsePositives = selected.reduce((sum, result) => sum + result.falsePositives.length + (result.controlPassed ? 0 : 1), 0);
    const trueNegatives = selected.filter((result) => result.controlPassed).length;
    const precision = truePositives + falsePositives === 0 ? 0 : truePositives / (truePositives + falsePositives);
    const recall = selected.length === 0 ? 0 : truePositives / selected.length;
    const unknownFindings = selected.reduce((sum, result) => sum + result.unknownCategories.filter((item) => item === category).length, 0);
    const totalFindings = selected.reduce((sum, result) => sum + result.actualCategories.length + result.unknownCategories.length, 0);
    const discriminationDenominator = truePositives + trueNegatives + falsePositives + (selected.length - truePositives);
    perCategory[category] = {
      mutations: selected.length,
      truePositives,
      trueNegatives,
      falseNegatives: selected.length - truePositives,
      falsePositives,
      precision,
      recall,
      f1: precision + recall === 0 ? 0 : 2 * precision * recall / (precision + recall),
      discriminationRate: discriminationDenominator === 0 ? 0 : (truePositives + trueNegatives) / discriminationDenominator,
      unknownRate: totalFindings === 0 ? 0 : unknownFindings / totalFindings
    };
  }
  const truePositives = results.filter((result) => result.detected).length;
  const falseNegatives = results.length - truePositives;
  const trueNegatives = results.filter((result) => result.controlPassed).length;
  const falsePositives = results.reduce((sum, result) => sum + result.falsePositives.length + (result.controlPassed ? 0 : 1), 0);
  const precision = truePositives + falsePositives === 0 ? 0 : truePositives / (truePositives + falsePositives);
  const recall = results.length === 0 ? 0 : truePositives / results.length;
  const discriminationDenominator = truePositives + trueNegatives + falsePositives + falseNegatives;
  return {
    renamed,
    mutations: results,
    failures,
    metrics: {
      precision,
      recall,
      f1: precision + recall === 0 ? 0 : 2 * precision * recall / (precision + recall),
      discriminationRate: discriminationDenominator === 0 ? 0 : (truePositives + trueNegatives) / discriminationDenominator,
      truePositives,
      trueNegatives,
      falsePositives,
      falseNegatives,
      perCategory
    },
    timings: { coldMs: coldDuration, warmMs: warmDuration },
    memory: process.memoryUsage(),
    base: {
      stats: baseReport.stats,
      actionableCategories: baseActionable,
      unknownCategories: unknownCategories(baseReport),
      truthTables: baseReport.truthTables.map((table) => ({ file: table.file, flags: table.flags, rows: table.rows.length, truncated: table.truncated, inactiveDependencies: table.inactiveDependencies, bypassOrFallback: table.bypassOrFallback }))
    }
  };
}
