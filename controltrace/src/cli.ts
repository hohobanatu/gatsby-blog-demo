#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { analyze } from './analyzer.js';
import { diffSnapshots } from './diff.js';
import { loadPatterns } from './patterns.js';
import { agentSummary, reportToHtml, reportToJsonl, reportToMarkdown, reportToSarif, writeReports } from './report.js';
import type { AnalysisReport, SnapshotDiff } from './types.js';
import { compareJsonlSize, isActionable } from './util.js';

interface CliOptions {
  target?: string;
  output?: string;
  format: 'jsonl' | 'json' | 'markdown' | 'html' | 'sarif' | 'summary';
  runtime?: string;
  config?: string;
  baseline?: string;
  suppressions?: string;
  maxBytes: number;
  maxFiles?: number;
  ci: boolean;
}

function usage(): string {
  return [
    'ControlTrace 1.0 - read-only settings evidence graph',
    '',
    'Usage:',
    '  controltrace analyze <target> [options]',
    '  controltrace diff <before.json> <after.json> [options]',
    '',
    'Options:',
    '  --output <dir>       Write HTML, JSON, Markdown, agent summary, and JSONL reports',
    '  --format <format>    jsonl (default), json, markdown, html, sarif, summary',
    '  --runtime <file>     Optional synthetic runtime JSONL',
    '  --config <file>      Declarative patterns JSON',
    '  --baseline <file>    Previous report JSON for snapshot diff',
    '  --suppressions <file> Baseline suppressions with rationale and expiry',
    '  --max-bytes <number>  Strict stdout response budget (default 65536)',
    '  --max-files <number>  Traversal cap',
    '  --ci                 Exit 1 for actionable unsuppressed findings',
    '  --version            Print version'
  ].join('\n');
}

function parseOptions(args: string[]): CliOptions {
  const options: CliOptions = { format: 'jsonl', maxBytes: 65536, ci: false };
  const positional: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--ci') {
      options.ci = true;
      continue;
    }
    if (argument === '--help' || argument === '-h') {
      options.format = 'summary';
      continue;
    }
    if (argument === undefined) continue;
    if (!argument.startsWith('--')) {
      positional.push(argument);
      continue;
    }
    const value = args[index + 1];
    if (value === undefined) throw new Error(`Missing value for ${argument}`);
    index += 1;
    switch (argument) {
      case '--output': options.output = value; break;
      case '--format':
        if (!['jsonl', 'json', 'markdown', 'html', 'sarif', 'summary'].includes(value)) throw new Error('Invalid format.');
        options.format = value as CliOptions['format'];
        break;
      case '--runtime': options.runtime = value; break;
      case '--config': options.config = value; break;
      case '--baseline': options.baseline = value; break;
      case '--suppressions': options.suppressions = value; break;
      case '--max-bytes': options.maxBytes = Number(value); break;
      case '--max-files': options.maxFiles = Number(value); break;
      default: throw new Error(`Unknown option ${argument}`);
    }
  }
  if (!Number.isFinite(options.maxBytes) || options.maxBytes <= 0) throw new Error('Invalid response budget.');
  if (options.maxFiles !== undefined && (!Number.isFinite(options.maxFiles) || options.maxFiles <= 0)) throw new Error('Invalid file cap.');
  if (positional[0] === 'analyze') options.target = positional[1];
  else if (positional[0] === 'diff') {
    options.baseline = positional[1];
    options.target = positional[2];
  } else options.target = positional[0];
  return options;
}

function diffLines(diff: SnapshotDiff): string[] {
  return [
    ...diff.added.map((finding) => JSON.stringify({ type: 'added', ...finding })),
    ...diff.removed.map((finding) => JSON.stringify({ type: 'removed', ...finding })),
    JSON.stringify({ type: 'summary', added: diff.added.length, removed: diff.removed.length, unchanged: diff.unchanged.length, suppressed: diff.suppressed.length, expiredSuppressions: diff.expiredSuppressions })
  ];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--version')) {
    process.stdout.write('1.0.0\n');
    return;
  }
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    process.stdout.write(usage() + '\n');
    return;
  }
  const command = args[0];
  const options = parseOptions(args);
  const suppressionText = options.suppressions ? await readFile(options.suppressions, 'utf8') : undefined;
  let exitCode = 0;

  if (command === 'diff') {
    if (!options.target || !options.baseline) throw new Error('diff requires before.json and after.json.');
    const before = JSON.parse(await readFile(options.baseline, 'utf8')) as AnalysisReport;
    const after = JSON.parse(await readFile(options.target, 'utf8')) as AnalysisReport;
    const diff = diffSnapshots(before, after, suppressionText);
    if (options.format === 'jsonl') {
      const sized = compareJsonlSize(diffLines(diff), options.maxBytes);
      process.stdout.write(sized.output);
      if (sized.truncated) exitCode = 3;
    } else {
      const output = JSON.stringify(diff, null, 2) + '\n';
      if (Buffer.byteLength(output, 'utf8') > options.maxBytes) {
        const sized = compareJsonlSize([output], options.maxBytes);
        process.stdout.write(sized.output);
        exitCode = 3;
      } else process.stdout.write(output);
    }
    if (options.ci && diff.added.some(isActionable)) exitCode = 1;
  } else {
    if (!options.target) throw new Error('analyze requires a target directory.');
    const patterns = await loadPatterns(options.config);
    if (options.maxBytes === 65536) options.maxBytes = patterns.maxResponseBytes;
    const runtimeJsonl = options.runtime ? await readFile(options.runtime, 'utf8') : undefined;
    const report = await analyze(options.target, {
      config: patterns,
      runtimeJsonl,
      maxFiles: options.maxFiles
    });
    if (options.output) await writeReports(report, options.output);
    let output = '';
    let lines: string[] | undefined;
    if (options.baseline) {
      const before = JSON.parse(await readFile(options.baseline, 'utf8')) as AnalysisReport;
      const diff = diffSnapshots(before, report, suppressionText);
      if (options.format === 'jsonl') lines = diffLines(diff);
      else output = JSON.stringify(diff, null, 2) + '\n';
      if (options.ci && diff.added.some(isActionable)) exitCode = 1;
    } else {
      if (options.ci && report.findings.some(isActionable)) exitCode = 1;
      if (options.format === 'jsonl') lines = reportToJsonl(report);
      else if (options.format === 'json') output = JSON.stringify(report, null, 2) + '\n';
      else if (options.format === 'markdown') output = reportToMarkdown(report);
      else if (options.format === 'html') output = reportToHtml(report);
      else if (options.format === 'sarif') output = JSON.stringify(reportToSarif(report), null, 2) + '\n';
      else output = agentSummary(report) + '\n';
    }
    if (lines) {
      const sized = compareJsonlSize(lines, options.maxBytes);
      output = sized.output;
      if (sized.truncated) exitCode = 3;
    } else if (Buffer.byteLength(output, 'utf8') > options.maxBytes) {
      output = compareJsonlSize([output], options.maxBytes).output;
      exitCode = 3;
    }
    process.stdout.write(output);
  }
  process.exitCode = exitCode;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error';
  process.stderr.write(`ControlTrace: ${message}\n`);
  process.exitCode = 2;
});
