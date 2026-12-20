# ControlTrace 1.0

ControlTrace is a standalone, read-only static analyzer for React/Electron TypeScript desktop applications. It is independent of any host repository’s legacy application code. It builds an evidence graph from controlled UI input through event handlers, preload bridges, IPC channels, main handlers, persistence, runtime reads, execution branches, observable effects, and reverse UI readback. It reports broken or uncertain chains instead of treating similarly named variables as proof.

The analyzer uses a no-emit TypeScript `Program` and `TypeChecker` for semantic and interprocedural data-flow edges, plus structural rules for broken chains and Electron security. Runtime witnesses now check value consistency and optional evidence-edge IDs, and semantic analysis has explicit scale caps. It never runs target npm scripts, executes target code, performs network requests during analysis, starts background services, collects telemetry, or requires Electron in the core.

## Quick start

Requirements: Node.js 22 or 24 and npm.

```bash
npm ci
npm run build
node dist/cli.js analyze /path/to/desktop-app --output ./controltrace-report
```

The output directory contains `report.html`, `report.json`, `report.md`, `report.sarif`, `agent-summary.md`, and `evidence.jsonl`. Stdout defaults to compact JSONL. Use `--format json`, `--format markdown`, `--format html`, `--format sarif`, or `--format summary` for other output.

```bash
node dist/cli.js analyze /path/to/desktop-app --runtime ./synthetic-events.jsonl --ci
node dist/cli.js analyze /path/to/desktop-app --baseline ./previous-report.json --suppressions ./suppressions.json
node dist/cli.js diff ./previous-report.json ./current-report.json
```

Exit codes: `0` success, `1` actionable unsuppressed findings with `--ci`, `2` CLI/analysis error, and `3` strict response-budget truncation. The default stdout budget is 65,536 bytes; override it with `--max-bytes`.

## Library

```js
import { analyze, writeReports } from 'controltrace';

const report = await analyze('/path/to/desktop-app', {
  maxFiles: 2000,
  runtimeJsonl: await (await import('node:fs/promises')).readFile('./synthetic-events.jsonl', 'utf8')
});
await writeReports(report, './controltrace-report');
console.log(report.stats, report.findings);
```

The package exports `analyze`, `inventoryWorkspace`, `loadPatterns`, `correlateRuntime`, `diffSnapshots`, report generators, and TypeScript types. JSON Schemas are in `schemas/`.

## Synthetic runtime JSONL

Each line is one event. Timestamps are optional; sequence numbers must be monotonic within a session. Duplicate session/sequence pairs are counted once.

```jsonl
{"session":"s1","task":"planning","operation":"run","sequence":1,"component":"detection","settingKey":"planning.detection","requested":true,"effective":true,"permissionDecision":"allow","effect":"executed"}
{"session":"s1","task":"planning","operation":"run","sequence":2,"component":"detection","settingKey":"planning.detection","requested":true,"effective":false,"permissionDecision":"deny","effect":"blocked"}
```

Behavioral verification requires both a value-consistent positive effect witness and an explicit negative-outcome control correlated with static evidence or an explicit `evidenceEdgeId`. Component names alone are not sufficient correlation, and a denied `executed` event is not a negative control. A saved preference alone is never proof of effect. Missing events, invalid lines, value mismatches, unknown edges, and out-of-order sequences are reported separately.

## Declarative patterns

`config/patterns.json` defines state hooks, call-expression patterns, ignored folders, superseded-control matching, traversal and semantic-analysis limits, truth-table bounds, and response limits. Patterns are data matched against TypeScript AST expression text and semantic symbols; the analyzer does not evaluate target code or pattern code. Provide another file with `--config`.

## Verification and fixtures

`fixtures/app` is an isolated synthetic React + preload + main application. It includes four planning controls, budget and reasoning controls, attachment/offline/local-host switches, plan-only and approval outcomes, an alternate detection path, secure IPC sender validation, and dynamic-channel unknowns. `fixtures/mutations.json` contains 39 labeled broken/control pairs, including Electron bridge and sender-validation cases. `fixtures/oracle.json` is the independent expected-output manifest.

```bash
npm test
```

Tests cover original and fully renamed controls, precision/recall/F1/discrimination/unknown rate per category, cold/warm timings, memory, node/edge counts, interprocedural wrapper paths, runtime value/edge witnesses, negative controls, Electron security cases, SARIF output, semantic scale caps, symlink escapes, cancellation, traversal caps, HTML escaping, suppressions, compact responses, and large unrelated inventories. See `docs/LIMITATIONS.md` for the boundaries of this vertical slice.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Integration guide](docs/INTEGRATION.md)
- [JSONL and schemas](docs/JSONL.md)
- [Research and design rationale](docs/RESEARCH.md)
- [Limitations](docs/LIMITATIONS.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)

MIT licensed. See `LICENSE`.
