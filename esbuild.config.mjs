import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, cpSync } from 'fs';
import { buildOptions as sharedOptions } from './esbuild.options.mjs';

const isWatch = process.argv.includes('--watch');

const buildOptions = { ...sharedOptions, minify: !isWatch };

async function build() {
  // Build TypeScript
  if (isWatch) {
    const ctx = await esbuild.context(buildOptions);
    await ctx.watch();
    console.log('Watching for changes...');
  } else {
    await esbuild.build(buildOptions);
  }

  // Copy static files
  mkdirSync('dist/popup', { recursive: true });
  mkdirSync('dist/styles', { recursive: true });
  mkdirSync('dist/assets', { recursive: true });

  copyFileSync('manifest.json', 'dist/manifest.json');
  copyFileSync('src/popup/popup.html', 'dist/popup/popup.html');
  copyFileSync('src/popup/popup.css', 'dist/popup/popup.css');
  copyFileSync('styles/overlay.css', 'dist/styles/overlay.css');

  try {
    cpSync('assets/icons', 'dist/assets/icons', { recursive: true });
  } catch {}

  console.log('Build complete.');
}

build().catch((e) => {
  console.error(e);
  process.exit(1);
});
