/** Shared esbuild options, used by the build and by the bundle isolation test. */
export const buildOptions = {
  entryPoints: {
    'content/main': 'src/content/main.ts',
    'content/page-bridge': 'src/content/page-bridge.ts',
    'background/service-worker': 'src/background/service-worker.ts',
    'popup/popup': 'src/popup/popup.ts',
  },
  bundle: true,
  outdir: 'dist',
  // IIFE, not ESM: page-bridge shares the page's global scope, so top-level names
  // would overwrite BGA globals such as the `_()` translation function.
  format: 'iife',
  sourcemap: true,
  target: 'chrome120',
};
