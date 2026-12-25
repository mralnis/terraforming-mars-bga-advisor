import * as esbuild from 'esbuild';
import { readdirSync, rmSync, mkdirSync } from 'fs';
// noinspection NodejsCodingAssistanceDisabled
import { spawnSync } from 'child_process';
import path from 'path';

const testDir = path.resolve('tests');
const outDir = path.resolve('dist-test');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const testFiles = readdirSync(testDir)
  .filter((f) => f.endsWith('.test.ts'))
  .sort()
  .map((f) => path.join(testDir, f));

if (testFiles.length === 0) {
  console.error('No test files found in tests/');
  process.exit(1);
}

await esbuild.build({
  entryPoints: testFiles,
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'esm',
  outdir: outDir,
  target: 'node22',
  sourcemap: true,
  outExtension: { '.js': '.mjs' },
});

const builtFiles = testFiles.map((f) =>
  path.join(outDir, path.basename(f).replace(/\.ts$/, '.mjs'))
);

const result = spawnSync(process.execPath, ['--test', ...builtFiles], {
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
