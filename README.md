# ControlTrace

ControlTrace is a standalone, read-only static analyzer for React/Electron TypeScript desktop applications. It builds an evidence graph from controlled UI input through event handlers, preload bridges, IPC channels, main handlers, persistence, runtime reads, execution branches, observable effects, and reverse UI readback.

## Repository information

- **ControlTrace source and documentation:** [`controltrace/`](controltrace/README.md)
- **Delivery-host note:** this GitHub repository was originally a Gatsby blog demo. Those legacy Gatsby files are unrelated to ControlTrace, are not dependencies, and are not analysis targets. They are preserved only because this repository is used as the delivery host for the ControlTrace change.
- **Analyzer safety:** ControlTrace does not execute target applications or their npm scripts, perform network requests during analysis, start background services, or collect telemetry.

## Quick start

```bash
cd controltrace
npm ci
npm run typecheck
npm test
node dist/cli.js analyze /path/to/desktop-app --output ./controltrace-report
```

The package provides a CLI, library API, declarative patterns, JSON Schemas, compact JSONL, HTML/JSON/Markdown reports, and SARIF 2.1.0 output.

## Documentation

- [ControlTrace README](controltrace/README.md)
- [Architecture](controltrace/docs/ARCHITECTURE.md)
- [Research and design rationale](controltrace/docs/RESEARCH.md)
- [Integration guide](controltrace/docs/INTEGRATION.md)
- [Limitations](controltrace/docs/LIMITATIONS.md)
- [Contributing](controltrace/CONTRIBUTING.md)
- [Security policy](controltrace/SECURITY.md)

ControlTrace is MIT licensed. See [`controltrace/LICENSE`](controltrace/LICENSE).
