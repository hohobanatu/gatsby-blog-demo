import { readFile } from 'node:fs/promises';
import { analyze, writeReports } from 'controltrace';

const runtimeJsonl = await readFile(new URL('./runtime.jsonl', import.meta.url), 'utf8');
const report = await analyze(process.argv[2] ?? 'fixtures/app', { runtimeJsonl });
await writeReports(report, './controltrace-report');
console.log(report.stats);
