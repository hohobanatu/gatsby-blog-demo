# Security policy

## Supported versions

ControlTrace 1.0.x receives security fixes. Older versions should be upgraded before use on untrusted workspaces.

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the repository maintainer. Do not open a public issue with exploit details, credentials, or user data.

## Analyst safety boundaries

ControlTrace is designed to inspect untrusted source without executing it. It does not run target npm scripts, start target services, or perform network requests during analysis. Workspace traversal rejects external symlink escapes and supports ignore rules, file caps, partial inventories, and cancellation.

Static findings are evidence, not exploit confirmation. Validate security-sensitive behavior with isolated runtime tests and positive/negative witnesses.
