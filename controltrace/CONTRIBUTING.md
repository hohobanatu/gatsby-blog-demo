# Contributing to ControlTrace

Thank you for improving ControlTrace. Keep the analyzer read-only: never execute an inspected application, run its npm scripts, or add network/telemetry behavior to the core.

## Development setup

Use Node.js 22 or 24 and npm:

```bash
npm ci
npm run typecheck
npm test
```

The package uses strict TypeScript, ESM, and the TypeScript Compiler API. Keep dependencies limited to what the package already uses unless a change requires otherwise.

## Tests and fixtures

- `fixtures/app` is synthetic source only. Do not install or execute it.
- `fixtures/mutations.json` contains labeled broken/control pairs.
- `fixtures/oracle.json` is the independent expected-output manifest. Update it deliberately when adding a mutation; do not derive expectations from analyzer output.
- Run the full suite after changing extraction or rules. Include original and fully renamed controls.

## Verification and delivery

```bash
npm run verify
```

Verification covers clean installation, typechecking, build, tests, npm-pack consumption, standalone distribution, archive extraction, manifests, and checksums. Regenerate `deliverables/` after source changes and review the diff before committing.

## Pull request checklist

- Add focused regression coverage for every behavioral change.
- Update architecture, limitations, research, and user documentation when behavior changes.
- Preserve literal redaction and HTML escaping.
- Keep generated archives, results, logs, and checksums consistent with the final source.
