# Limitations

ControlTrace 1.0 is a correct narrow vertical slice, not a complete program-verification system.

- Pattern matching is structural and heuristic. Semantic declaration edges and function summaries improve alias and wrapper coverage but do not prove arbitrary semantic equivalence, full interprocedural value flow, or all JavaScript metaprogramming cases.
- Computed IPC channels and other dynamic values remain `unknown` or `dynamic` until deterministic runtime evidence is supplied.
- A partial inventory can make missing-link findings `unknown`; it never converts missing static evidence into proof.
- Truth-table saved and restarted values are inferred from requested values. Effective behavior is verified only when both positive and negative runtime witnesses are present.
- Cross-module persistence reads are marked `restart-required` conditionally because static analysis cannot prove when a main process reloads configuration; this is not a genuine-bug classification.
- Literal values are hashed in public evidence. Source snippets and arbitrary user data are not emitted.
- The synthetic fixture and oracle measure this implementation on the included mutation suite. They are not a claim of precision or recall on arbitrary real applications.
- The alternate detection path is an independent fixture implementation used to reduce overfitting; it is not a second production analyzer.
- Semantic `Program`/`TypeChecker` edges and function summaries improve declaration and wrapper resolution but do not provide full interprocedural data-flow verification. Dynamic persistence keys remain `dynamic`, and semantic caps produce partial reports.
- Electron security findings are static signals; sender validation and bridge exposure still require isolated runtime security tests.
- F1 and discrimination metrics describe the synthetic oracle pairs, not an independent real-world benchmark.
- No target application is executed, no npm scripts are run, and no network, Electron runtime, background service, or telemetry is used by the core.
- HTML source links are relative and work when the report is kept with the analyzed workspace; the HTML remains portable as a self-contained report otherwise.
