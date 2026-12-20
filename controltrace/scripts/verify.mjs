import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const deliverables = path.join(packageRoot, 'deliverables');
const work = await mkdtemp(path.join(tmpdir(), 'controltrace-verify-'));
const logLines = [];

function log(message) {
  logLines.push(message);
  console.log(message);
}

async function run(command, args, cwd = packageRoot) {
  log(`$ ${command} ${args.join(' ')} (cwd: ${cwd})`);
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.stdout) log(result.stdout.trimEnd());
  if (result.stderr) log(result.stderr.trimEnd());
  if (result.status !== 0) throw new Error(`Command failed: ${command} ${args.join(' ')} (exit ${result.status})`);
  return result;
}

async function filesUnder(directory, base = directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(absolute, base));
    else if (entry.isFile()) files.push(path.relative(base, absolute).replaceAll(path.sep, '/'));
  }
  return files.sort();
}

async function writeManifest(directory) {
  const files = (await filesUnder(directory)).filter((file) => file !== 'MANIFEST.json');
  const entries = [];
  for (const file of files) {
    const hash = createHash('sha256').update(await readFile(path.join(directory, file))).digest('hex');
    entries.push({ path: file, sha256: hash });
  }
  await writeFile(path.join(directory, 'MANIFEST.json'), JSON.stringify({ schemaVersion: 'controltrace-manifest/1', files: entries }, null, 2) + '\n');
}

async function verifyManifest(directory) {
  const manifest = JSON.parse(await readFile(path.join(directory, 'MANIFEST.json'), 'utf8'));
  for (const entry of manifest.files) {
    const hash = createHash('sha256').update(await readFile(path.join(directory, entry.path))).digest('hex');
    if (hash !== entry.sha256) throw new Error(`Manifest mismatch: ${entry.path}`);
  }
  log(`Manifest verified: ${directory} (${manifest.files.length} files)`);
}

async function zipDirectory(directory, destination) {
  await writeManifest(directory);
  await run('zip', ['-qr', destination, '.'], directory);
}

async function extractAndVerify(archive, destination) {
  await mkdir(destination, { recursive: true });
  await run('unzip', ['-q', archive, '-d', destination]);
  await verifyManifest(destination);
}

async function copyIfExists(source, destination) {
  try {
    await cp(source, destination, { recursive: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

try {
  await mkdir(deliverables, { recursive: true });
  log(`ControlTrace verification workspace: ${work}`);
  await run('npm', ['ci', '--no-audit', '--no-fund']);
  await run('npm', ['run', 'clean']);
  await run('npm', ['run', 'typecheck']);
  await run('npm', ['run', 'build']);
  await run('npm', ['test']);

  const { analyze, writeReports } = await import('../dist/index.js');
  const fixtureRoot = path.join(packageRoot, 'fixtures/app');
  const runtimeJsonl = await readFile(path.join(packageRoot, 'examples/runtime.jsonl'), 'utf8');
  const report = await analyze(fixtureRoot, { runtimeJsonl });
  const reportDirectory = path.join(work, 'report');
  await writeReports(report, reportDirectory);
  log(`Synthetic report generated: ${report.stats.nodeCount} nodes, ${report.stats.edgeCount} edges, ${report.stats.findingCount} findings`);

  const packDirectory = path.join(work, 'pack');
  await mkdir(packDirectory, { recursive: true });
  await run('npm', ['pack', '--pack-destination', packDirectory]);
  const tarball = (await readdir(packDirectory)).find((file) => file.endsWith('.tgz'));
  if (!tarball) throw new Error('npm pack did not produce a tarball.');
  const tarballPath = path.join(packDirectory, tarball);

  const consumer = path.join(work, 'consumer');
  await mkdir(consumer, { recursive: true });
  await writeFile(path.join(consumer, 'package.json'), JSON.stringify({ name: 'controltrace-consumer', private: true, type: 'module' }, null, 2) + '\n');
  await run('npm', ['install', tarballPath, '--no-audit', '--no-fund'], consumer);
  await run(process.execPath, ['--input-type=module', '-e', `import { analyze } from 'controltrace'; const report = await analyze(process.argv[1]); if (!report.stats.nodeCount) throw new Error('empty report'); console.log('external consumer:', report.stats.nodeCount, 'nodes');`, fixtureRoot], consumer);
  await run(process.execPath, [path.join(consumer, 'node_modules/controltrace/dist/cli.js'), '--version'], consumer);

  const standalone = path.join(work, 'standalone');
  await mkdir(standalone, { recursive: true });
  for (const entry of ['dist', 'config', 'schemas', 'docs', 'README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'LICENSE', 'package.json', 'package-lock.json']) {
    await copyIfExists(path.join(packageRoot, entry), path.join(standalone, entry));
  }
  await run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], standalone);
  await run(process.execPath, ['dist/cli.js', 'analyze', fixtureRoot, '--format', 'summary'], standalone);

  const sourceStage = path.join(work, 'source-stage');
  await mkdir(sourceStage, { recursive: true });
  await cp(packageRoot, sourceStage, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(packageRoot, source);
      if (!relative) return true;
      const first = relative.split(path.sep)[0];
      return !['node_modules', 'dist', 'deliverables', 'verification', '.git'].includes(first) && !relative.endsWith('.tgz');
    }
  });
  const sourceZip = path.join(deliverables, 'ControlTrace-source.zip');
  await zipDirectory(sourceStage, sourceZip);

  const distStage = path.join(work, 'dist-stage');
  await mkdir(distStage, { recursive: true });
  for (const entry of ['dist', 'config', 'schemas', 'docs', 'README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'LICENSE', 'package.json', 'package-lock.json']) {
    await copyIfExists(path.join(packageRoot, entry), path.join(distStage, entry));
  }
  const distZip = path.join(deliverables, 'dist.zip');
  await zipDirectory(distStage, distZip);

  const extractedSource = path.join(work, 'extracted-source');
  await extractAndVerify(sourceZip, extractedSource);
  await run('npm', ['ci', '--no-audit', '--no-fund'], extractedSource);
  await run('npm', ['run', 'typecheck'], extractedSource);
  await run('npm', ['test'], extractedSource);
  const extractedDist = path.join(work, 'extracted-dist');
  await extractAndVerify(distZip, extractedDist);
  await run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], extractedDist);
  await run(process.execPath, ['dist/cli.js', '--version'], extractedDist);

  const evidenceStage = path.join(work, 'evidence-stage');
  await mkdir(evidenceStage, { recursive: true });
  await copyIfExists(path.join(packageRoot, 'verification/results.json'), path.join(evidenceStage, 'results.json'));
  await copyIfExists(reportDirectory, path.join(evidenceStage, 'report'));
  await mkdir(path.join(evidenceStage, 'fixtures'), { recursive: true });
  await copyIfExists(path.join(packageRoot, 'fixtures/mutations.json'), path.join(evidenceStage, 'fixtures/mutations.json'));
  await copyIfExists(path.join(packageRoot, 'fixtures/oracle.json'), path.join(evidenceStage, 'fixtures/oracle.json'));
  await copyIfExists(path.join(packageRoot, 'examples'), path.join(evidenceStage, 'examples'));
  const evidenceZip = path.join(deliverables, 'evidence.zip');
  await zipDirectory(evidenceStage, evidenceZip);
  const extractedEvidence = path.join(work, 'extracted-evidence');
  await extractAndVerify(evidenceZip, extractedEvidence);

  await copyIfExists(path.join(packageRoot, 'verification/results.json'), path.join(deliverables, 'results.json'));
  log('Archives, clean extraction, manifests, npm ci, typecheck, tests, build, SARIF output, external npm pack consumer, and standalone dist verified.');
  log('SHA256SUMS.txt is generated after this log is finalized.');
  await writeFile(path.join(deliverables, 'verification.log'), logLines.join('\n') + '\n');

  const checksumFiles = ['ControlTrace-source.zip', 'dist.zip', 'evidence.zip', 'results.json', 'verification.log'];
  const checksumLines = [];
  for (const file of checksumFiles) {
    const hash = createHash('sha256').update(await readFile(path.join(deliverables, file))).digest('hex');
    checksumLines.push(`${hash}  ${file}`);
  }
  await writeFile(path.join(deliverables, 'SHA256SUMS.txt'), checksumLines.join('\n') + '\n');
  log(`Deliverables written to ${deliverables}`);
} catch (error) {
  await mkdir(deliverables, { recursive: true });
  logLines.push(`VERIFICATION FAILED: ${error instanceof Error ? error.message : String(error)}`);
  await writeFile(path.join(deliverables, 'verification.log'), logLines.join('\n') + '\n');
  throw error;
} finally {
  await rm(work, { recursive: true, force: true });
}
