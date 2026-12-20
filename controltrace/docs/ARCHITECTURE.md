# ControlTrace architecture

## Pipeline

1. **Inventory**: recursively enumerate TypeScript/JavaScript sources inside a real workspace root. Ignored folders, symlink skipping, external-symlink rejection, file caps, partial inventories, and cancellation are explicit in the report.
2. **Configuration**: read `tsconfig.json` with the TypeScript API, including `baseUrl` and `paths`; resolve relative imports, aliases, and re-exports to inventoried files.
3. **Extraction**: parse each source file with the TypeScript Compiler API. Extract controlled state, event handlers, typed `window` calls, preload exposures and methods, IPC registration/invocation, config get/set/update/load, environment overrides, branches, switches, and observable effects.
4. **Graph**: link controlled input → event handler → bridge → IPC channel → main handler → config write → persistence → runtime read → execution branch → observable effect → reverse UI readback. Every node and edge has a repo-relative source location, symbol, kind, confidence, and evidence status.
5. **Rules**: derive findings from structural mismatches and missing links. Missing evidence in a partial inventory remains `unknown`; dynamic channels remain `dynamic`; literal-false gates are `unreachable` and intentionally disabled; environment overrides are feature-gated; configured superseded keys are not genuine bugs; cross-module persistence reads produce conditional `restart-required` evidence rather than a bug claim.
6. **Truth tables**: enumerate bounded boolean combinations per renderer file. Default, requested, saved, environment-overridden, restarted, and effective values are distinguished. Saved/restarted values are inference unless runtime evidence verifies an effect.
7. **Runtime correlation**: optionally correlate synthetic JSONL events by hashed setting/effect values and component names. Positive and negative witnesses are both required for behavioral verification.
8. **Delivery**: emit portable HTML, JSON, Markdown, a small agent summary, compact JSONL, snapshot diffs, and baseline suppressions with rationale and expiry.

## Redaction and safety

String and numeric literal correlation uses hashes in public evidence. Findings contain generic messages and recommended tests rather than arbitrary source literals. HTML and Markdown output escape untrusted values. Analysis is read-only and does not invoke package scripts.

## Main modules

- `src/inventory.ts`: bounded workspace traversal.
- `src/analyzer.ts`: AST extraction, graph construction, findings, and truth tables.
- `src/runtime.ts`: JSONL validation and witness correlation.
- `src/report.ts`: escaped portable reports.
- `src/diff.ts`: snapshot comparison and suppressions.
- `src/cli.ts`: CLI, CI exit codes, and response budget.
