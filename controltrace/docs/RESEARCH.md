# Research and design rationale

ControlTrace’s improvements are based on primary technical sources rather than variable-name heuristics alone.

## TypeScript semantic analysis

The [TypeScript Compiler API guide](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) distinguishes a whole-application `Program`, its `TypeChecker`, symbols, and types. ControlTrace creates a no-emit `Program` for the inventoried sources and records `semantic-reference`, `semantic-declaration`, function-summary, and data-flow edges. This helps with aliases, re-exports, renamed declarations, and wrapper implementations while preserving the workspace boundary. Semantic caps keep large graphs bounded; the analyzer still does not claim full whole-program or interprocedural value verification.

## Electron bridge and IPC security

The [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security) recommends validating the sender of all IPC messages and not exposing Electron APIs to untrusted content. The [contextBridge API documentation](https://www.electronjs.org/docs/latest/api/context-bridge) describes narrow proxied functions and the restrictions on passing raw IPC capabilities. ControlTrace therefore reports:

- `unsafe-context-bridge` when a preload exposure contains raw `ipcRenderer` capabilities.
- `missing-sender-validation` when a handler with a privileged config write does not validate the sender.

These are static security signals, not proof of exploitability; runtime sender and authorization tests remain necessary.

## SARIF interoperability

The [OASIS SARIF 2.1.0 specification](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) defines a standard interchange format for static-analysis output. ControlTrace emits `report.sarif` with tool rules, result levels, physical source locations, and property bags for evidence IDs, confidence, classification, and recommended tests. The official SARIF schema is referenced by the generated document; `schemas/sarif.profile.schema.json` describes ControlTrace’s minimal profile.

## Evaluation methodology

The [NIST CAS static-analysis study methodology](https://www.nist.gov/document/samate-document-cas-static-analysis-tool-study-methodology-december-2012) discusses precision, recall, F-score, and discrimination rate. The oracle report includes counts, precision, recall, F1, discrimination rate, and unknown rate per category. These measurements describe only the included synthetic mutation suite and renamed variant; they are not a benchmark claim for arbitrary applications.
