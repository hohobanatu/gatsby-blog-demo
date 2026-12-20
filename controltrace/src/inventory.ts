import { readdir, realpath, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { InventoryIssue } from './types.js';

export interface InventoryOptions {
  maxFiles: number;
  ignores: string[];
  signal?: AbortSignal;
}

export interface InventoryResult {
  root: string;
  files: string[];
  issues: InventoryIssue[];
  truncated: boolean;
  cancelled: boolean;
}

const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']);

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function ignoreRegex(ignore: string): RegExp {
  const normalized = ignore.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  const escaped = normalized.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*');
  return new RegExp(`(^|/)${escaped}(/|$)`);
}

export async function inventoryWorkspace(root: string, options: InventoryOptions): Promise<InventoryResult> {
  const realRoot = await realpath(path.resolve(root));
  const ignores = options.ignores.map(ignoreRegex);
  const files: string[] = [];
  const issues: InventoryIssue[] = [];
  let truncated = false;
  let cancelled = false;

  const ignored = (absolute: string): boolean => {
    const relative = path.relative(realRoot, absolute).replaceAll(path.sep, '/');
    return ignores.some((regex) => regex.test(relative));
  };

  const walk = async (directory: string): Promise<void> => {
    if (cancelled || truncated) {
      return;
    }
    if (options.signal?.aborted) {
      cancelled = true;
      issues.push({ kind: 'cancelled', path: directory });
      return;
    }
    const realDirectory = await realpath(directory);
    if (!isWithin(realRoot, realDirectory)) {
      issues.push({ kind: 'external-symlink', path: directory });
      return;
    }
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (cancelled || truncated) {
        return;
      }
      if (options.signal?.aborted) {
        cancelled = true;
        issues.push({ kind: 'cancelled', path: path.join(directory, entry.name) });
        return;
      }
      const absolute = path.join(directory, entry.name);
      if (ignored(absolute)) {
        continue;
      }
      if (entry.isSymbolicLink()) {
        try {
          const target = await realpath(absolute);
          if (!isWithin(realRoot, target)) {
            issues.push({ kind: 'external-symlink', path: absolute });
          } else {
            issues.push({ kind: 'symlink-skipped', path: absolute });
          }
        } catch {
          issues.push({ kind: 'external-symlink', path: absolute });
        }
        continue;
      }
      if (entry.isDirectory()) {
        await walk(absolute);
        continue;
      }
      if (!entry.isFile() || !sourceExtensions.has(path.extname(entry.name))) {
        continue;
      }
      if (files.length >= options.maxFiles) {
        truncated = true;
        issues.push({ kind: 'traversal-capped', path: absolute });
        return;
      }
      files.push(path.relative(realRoot, absolute).replaceAll(path.sep, '/'));
    }
  };

  await walk(realRoot);
  return { root: realRoot, files, issues, truncated, cancelled };
}

export async function readSourceFiles(inventory: InventoryResult, signal?: AbortSignal): Promise<Map<string, string>> {
  const sources = new Map<string, string>();
  for (const file of inventory.files) {
    if (signal?.aborted) {
      inventory.cancelled = true;
      inventory.issues.push({ kind: 'cancelled', path: file });
      break;
    }
    sources.set(file, await readFile(path.join(inventory.root, file), 'utf8'));
  }
  return sources;
}
