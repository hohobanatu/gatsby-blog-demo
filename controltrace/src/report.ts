import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AnalysisReport, Finding } from './types.js';
import { escapeHtml, escapeMarkdown } from './util.js';

function findingRows(findings: Finding[]): string {
  if (findings.length === 0) return '| None |';
  return findings.map((finding) =>
    `| ${escapeMarkdown(finding.category)} | ${escapeMarkdown(finding.status)} | ${escapeMarkdown(finding.classification)} | ${escapeMarkdown(finding.ref.file)}:${finding.ref.line}:${finding.ref.column} | ${finding.evidenceIds.map((id) => `\`${escapeMarkdown(id)}\``).join(', ')} |`
  ).join('\n');
}

export function reportToMarkdown(report: AnalysisReport): string {
  const lines = [
    '# ControlTrace report',
    '',
    `Target: \`${escapeMarkdown(report.target.root)}\``,
    '',
    '## Summary',
    '',
    `- Nodes: ${report.stats.nodeCount}`,
    `- Edges: ${report.stats.edgeCount}`,
    `- Findings: ${report.stats.findingCount}`,
    `- Unknown/dynamic: ${report.stats.unknownCount + report.stats.dynamicCount}`,
    `- Inventory truncated: ${report.target.truncated}`,
    '',
    '## Findings',
    '',
    '| Category | Status | Classification | Source | Evidence IDs |',
    '| --- | --- | --- | --- | --- |',
    findingRows(report.findings),
    ''
  ];
  for (const finding of report.findings) {
    lines.push(
      `### ${escapeMarkdown(finding.category)}`,
      '',
      escapeMarkdown(finding.message),
      '',
      `- Recommended test: ${escapeMarkdown(finding.recommendedTest)}`,
      `- Chain: ${finding.chain.map(escapeMarkdown).join(' -> ')}`,
      `- Source: \`${escapeMarkdown(finding.ref.file)}\`:${finding.ref.line}:${finding.ref.column}`,
      ''
    );
  }
  lines.push('## Truth tables', '');
  for (const table of report.truthTables) {
    lines.push(`- \`${escapeMarkdown(table.file)}\`: ${table.rows.length} bounded rows; flags: ${table.flags.map(escapeMarkdown).join(', ')}; truncated: ${table.truncated}`);
  }
  if (report.runtimeCorrelation) {
    lines.push('', '## Runtime correlation', '', `- Verification: ${report.runtimeCorrelation.behavioralVerification}`, `- Reason: ${escapeMarkdown(report.runtimeCorrelation.reason)}`);
  }
  return lines.join('\n');
}

export function reportToHtml(report: AnalysisReport): string {
  const findings = report.findings.map((finding) => {
    const source = `${escapeHtml(finding.ref.file)}#L${finding.ref.line}`;
    return `<article class="finding" data-status="${escapeHtml(finding.status)}">
<h3>${escapeHtml(finding.category)}</h3>
<p>${escapeHtml(finding.message)}</p>
<p><a href="${source}">${escapeHtml(finding.ref.file)}:${finding.ref.line}:${finding.ref.column}</a></p>
<p>Status: ${escapeHtml(finding.status)}; classification: ${escapeHtml(finding.classification)}; confidence: ${escapeHtml(finding.confidence)}</p>
<p>Recommended test: ${escapeHtml(finding.recommendedTest)}</p>
<p>Chain: ${finding.chain.map(escapeHtml).join(' &rarr; ')}</p>
<p>Evidence: ${finding.evidenceIds.map((id) => `<code>${escapeHtml(id)}</code>`).join(' ')}</p>
</article>`;
  }).join('\n');
  const tables = report.truthTables.map((table) => `<section><h2>${escapeHtml(table.file)}</h2><p>${table.rows.length} rows; flags: ${escapeHtml(table.flags.join(', '))}; truncated: ${table.truncated}</p></section>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ControlTrace report</title><style>body{font-family:system-ui,sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem}article{border:1px solid #ccc;padding:1rem;margin:1rem 0}code{overflow-wrap:anywhere}</style></head>
<body><h1>ControlTrace report</h1><p>Read-only static analysis. Source links are relative to the report location.</p>
<p>Nodes: ${report.stats.nodeCount}; edges: ${report.stats.edgeCount}; findings: ${report.stats.findingCount}.</p>
${findings || '<p>No findings.</p>'}<h2>Truth tables</h2>${tables}
${report.runtimeCorrelation ? `<h2>Runtime correlation</h2><p>${escapeHtml(report.runtimeCorrelation.behavioralVerification)}</p><p>${escapeHtml(report.runtimeCorrelation.reason)}</p>` : ''}
</body></html>`;
}

export function reportToJsonl(report: AnalysisReport): string[] {
  const lines: string[] = [];
  for (const node of report.nodes) lines.push(JSON.stringify({ type: 'node', ...node }));
  for (const edge of report.edges) lines.push(JSON.stringify({ type: 'edge', ...edge }));
  for (const finding of report.findings) lines.push(JSON.stringify({ type: 'finding', ...finding }));
  for (const table of report.truthTables) lines.push(JSON.stringify({ type: 'truth-table', ...table }));
  if (report.runtimeCorrelation) lines.push(JSON.stringify({ type: 'runtime-correlation', ...report.runtimeCorrelation }));
  lines.push(JSON.stringify({ type: 'summary', ...report.stats, truncated: report.target.truncated, cancelled: report.target.cancelled }));
  return lines;
}

export function reportToSarif(report: AnalysisReport): Record<string, unknown> {
  const categories = [...new Set(report.findings.map((finding) => finding.category))].sort();
  const rules = categories.map((category) => ({
    id: category,
    name: category,
    shortDescription: { text: `ControlTrace detected ${category}.` }
  }));
  const results = report.findings.map((finding) => ({
    ruleId: finding.category,
    level: finding.status === 'unknown' || finding.status === 'dynamic' ? 'note' : finding.status === 'conditional' || finding.status === 'inferred' ? 'warning' : 'error',
    message: { text: finding.message },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: finding.ref.file.split('/').map(encodeURIComponent).join('/') },
          region: { startLine: finding.ref.line, startColumn: finding.ref.column }
        }
      }
    ],
    properties: {
      evidenceIds: finding.evidenceIds,
      shortestBrokenChain: finding.shortestBrokenChain,
      status: finding.status,
      classification: finding.classification,
      confidence: finding.confidence,
      chain: finding.chain,
      recommendedTest: finding.recommendedTest
    }
  }));
  return {
    version: '2.1.0',
    $schema: 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json',
    runs: [
      {
        tool: {
          driver: {
            name: report.tool.name,
            version: report.tool.version,
            rules
          }
        },
        results,
        properties: {
          stats: report.stats,
          filesAnalyzed: report.target.filesAnalyzed,
          inventoryTruncated: report.target.truncated
        }
      }
    ]
  };
}

export function agentSummary(report: AnalysisReport): string {
  const actionable = report.findings.filter((finding) => finding.classification === 'genuine-bug');
  return [
    '# ControlTrace agent summary',
    '',
    `Analyzed ${report.target.filesAnalyzed} files with ${report.stats.nodeCount} nodes and ${report.stats.edgeCount} edges.`,
    `${actionable.length} genuine-bug findings; ${report.stats.unknownCount + report.stats.dynamicCount} unknown or dynamic findings.`,
    report.findings.length === 0 ? 'No broken chains detected.' : actionable.slice(0, 5).map((finding) => `- ${finding.category}: ${finding.ref.file}:${finding.ref.line}:${finding.ref.column} (${finding.status})`).join('\n'),
    report.runtimeCorrelation ? `Runtime verification: ${report.runtimeCorrelation.behavioralVerification}.` : 'Runtime verification: not requested.',
    'Saved preferences are not treated as proof of runtime effect.'
  ].join('\n');
}

export async function writeReports(report: AnalysisReport, outputDirectory: string): Promise<void> {
  await mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    writeFile(path.join(outputDirectory, 'report.html'), reportToHtml(report), 'utf8'),
    writeFile(path.join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8'),
    writeFile(path.join(outputDirectory, 'report.md'), reportToMarkdown(report), 'utf8'),
    writeFile(path.join(outputDirectory, 'report.sarif'), JSON.stringify(reportToSarif(report), null, 2) + '\n', 'utf8'),
    writeFile(path.join(outputDirectory, 'agent-summary.md'), agentSummary(report), 'utf8'),
    writeFile(path.join(outputDirectory, 'evidence.jsonl'), reportToJsonl(report).join('\n') + '\n', 'utf8')
  ]);
}
