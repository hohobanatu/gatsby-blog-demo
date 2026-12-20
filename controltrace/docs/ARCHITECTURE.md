# ControlTrace architecture

## Pipeline

1. **Inventory**: recursively enumerate TypeScript/JavaScript sources inside a real workspace root. Ignored folders, symlink skipping, external-symlink rejection, file caps, partial inventories, and cancellation are explicit in the report.
2. **Configuration and semantics**: read `tsconfig.json` with the TypeScript API, including `baseUrl` and `paths`; create a no-emit `Program` and `TypeChecker` for inventoried files; resolve relative imports, aliases, re-exports, and declaration references.
3. **Extraction**: traverse TypeScript AST nodes. Extract controlled state, event handlers, typed `window` calls, preload exposures and methods, IPC registration/invocation, config get/set/update/load, environment overrides, branches, switches, observable effects, and unsafe bridge exposures.
4. **Graph**: link controlled input → event handler → bridge → IPC channel → main handler → config write → persistence → runtime read → execution branch → observable effect → reverse UI readback. Function summaries and `data-flow-call`, `data-flow-write`, and `data-flow-read` edges connect wrapper implementations across files. Every node and edge has a repo-relative source location, symbol, kind, confidence, and evidence status.
5. **Rules**: derive findings from structural mismatches and missing links. Missing evidence in a partial inventory remains `unknown`; dynamic channels remain `dynamic`; literal-false gates are `unreachable` and intentionally disabled; environment overrides are feature-gated; configured superseded keys are not genuine bugs; cross-module persistence reads produce conditional `restart-required` evidence; raw IPC exposure and missing sender validation produce Electron security findings.
6. **Truth tables**: enumerate bounded boolean combinations per renderer file. Default, requested, saved, environment-overridden, restarted, and effective values are distinguished. Saved/restarted values are inference unless runtime evidence verifies an effect.
7. **Runtime correlation**: optionally correlate synthetic JSONL events by hashed setting/effect values and optional evidence-edge IDs; component names alone are not sufficient. Positive witnesses must have matching requested/effective values, and negative controls must have an explicit negative outcome. Semantic-reference and function-summary caps mark partial reports instead of allowing unbounded graphs.
8. **Delivery**: emit portable HTML, JSON, Markdown, SARIF 2.1.0, a small agent summary, compact JSONL, snapshot diffs, and baseline suppressions with rationale and expiry.

## Redaction and safety

String and numeric literal correlation uses hashes in public evidence. Findings contain generic messages and recommended tests rather than arbitrary source literals. HTML and Markdown output escape untrusted values. Analysis is read-only and does not invoke package scripts.

## Main modules

- `src/inventory.ts`: bounded workspace traversal.
- `src/analyzer.ts`: semantic Program/TypeChecker integration, interprocedural function summaries/data-flow edges, bounded extraction, security rules, findings, and truth tables.
- `src/runtime.ts`: JSONL validation and witness correlation.
- `src/report.ts`: escaped portable reports.
- `src/diff.ts`: snapshot comparison and suppressions.
- `src/cli.ts`: CLI, CI exit codes, and response budget.
