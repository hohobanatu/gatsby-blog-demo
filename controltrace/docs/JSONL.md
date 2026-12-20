# JSONL and schemas

`evidence.jsonl` contains one compact JSON object per line with `type` equal to `node`, `edge`, `finding`, `truth-table`, `runtime-correlation`, or `summary`.

Synthetic runtime input uses one event per line. See the [README example](../README.md#synthetic-runtime-jsonl) and `schemas/runtime-event.schema.json`. Events may include `evidenceEdgeId` to require an explicit static edge. Component names alone do not establish correlation, and negative controls require an explicit negative outcome rather than a denied `executed` event. Correlation reports edge correlation count, requested/effective value mismatches, unknown edge IDs, lost events, and out-of-order sequences separately.

Schemas:

- `schemas/report.schema.json`: analysis report.
- `schemas/runtime-event.schema.json`: one runtime event.
- `schemas/runtime-jsonl.schema.json`: array form of runtime events for tooling that needs an array.
- `schemas/patterns.schema.json`: declarative analyzer configuration.
- `schemas/sarif.profile.schema.json`: minimal ControlTrace SARIF profile; generated SARIF references the official OASIS schema.

The CLI does not require a schema validator at runtime. Consumers can validate saved reports and event streams with any JSON Schema 2020-12 validator. Use `--format sarif` or `report.sarif` for standards-based code-scanning integrations.
