# Integration guide

## CI

Run the CLI against a source snapshot, save the JSON report, and use the previous report as a baseline:

```bash
controltrace analyze . --output ./artifacts --baseline ./previous-report.json --suppressions ./suppressions.json --ci
```

A suppression must include a stable finding ID, rationale, and future expiry. Expired suppressions are reported and do not hide findings. CI exit code `1` means actionable unsuppressed findings; `3` means the response budget was exceeded and the result must not be treated as a complete pass. Use `--format sarif` for code-scanning systems that consume SARIF 2.1.0.

## Editor or agent

Use the library API and retain evidence IDs in review comments:

```js
const report = await analyze(workspaceRoot);
for (const finding of report.findings) {
  console.log(finding.id, finding.ref, finding.recommendedTest);
}
```

Open the referenced repo-relative file at the reported line and column. Treat `unknown` and `dynamic` as requests for runtime evidence, not as confirmed bugs.

## Custom patterns

Copy `config/patterns.json`, adjust AST expression regexes and ignore rules, and pass `--config ./patterns.json`. Do not put executable code in the patterns file. Keep traversal and response limits enabled for untrusted workspaces.

## Runtime instrumentation

Emit synthetic JSONL from a test harness, not from production telemetry. Include session, task, operation, monotonic sequence, component, setting key, requested/effective values, permission decision, and effect. Use both allowed and denied operations. ControlTrace does not collect runtime data itself.
