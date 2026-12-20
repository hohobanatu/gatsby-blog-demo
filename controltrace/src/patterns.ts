import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { PatternsConfig } from './types.js';

const defaultConfigPath = fileURLToPath(new URL('../config/patterns.json', import.meta.url));

export async function loadPatterns(configPath?: string): Promise<PatternsConfig> {
  const selected = configPath ?? defaultConfigPath;
  const parsed = JSON.parse(await readFile(selected, 'utf8')) as PatternsConfig;
  if (parsed.schemaVersion !== 'controltrace-patterns/1') {
    throw new Error('Unsupported patterns schema.');
  }
  if (!Array.isArray(parsed.stateHooks) || !Array.isArray(parsed.callPatterns)) {
    throw new Error('Patterns config must define stateHooks and callPatterns.');
  }
  for (const rule of parsed.callPatterns) {
    new RegExp(rule.regex);
  }
  new RegExp(parsed.supersededPattern);
  parsed.maxSemanticReferences ??= 5000;
  parsed.maxFunctionSummaries ??= 2000;
  if (parsed.maxSemanticReferences <= 0 || parsed.maxFunctionSummaries <= 0) {
    throw new Error('Semantic analysis limits must be positive.');
  }
  return parsed;
}

export function defaultPatternsPath(): string {
  return path.resolve(defaultConfigPath);
}
