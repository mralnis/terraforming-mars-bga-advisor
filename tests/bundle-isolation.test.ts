import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as esbuild from 'esbuild';
import { buildOptions } from '../esbuild.options.mjs';

/**
 * page-bridge.js runs in the page's MAIN world as a classic script, so any
 * top-level declaration becomes a page global. A minified helper named `_`
 * once replaced BGA's translation function and broke lobby and replay pages.
 */
describe('bundle isolation: page-bridge in the MAIN world', () => {
  for (const minify of [true, false]) {
    it(`adds no page globals except its init flag (minify: ${minify})`, async () => {
      const built = await esbuild.build({
        ...buildOptions,
        entryPoints: ['src/content/page-bridge.ts'],
        sourcemap: false,
        minify,
        write: false,
      });

      const translate = (s: string) => s;
      const page: Record<string, unknown> = {
        _: translate,
        setInterval: () => 1,
        clearInterval: () => {},
        addEventListener: () => {},
        location: { href: 'https://boardgamearena.com/gamepanel?id=1924' },
        document: { getElementById: () => null },
      };
      page.window = page;
      const before = new Set(Object.keys(page));

      vm.createContext(page);
      vm.runInContext(built.outputFiles[0].text, page);

      assert.equal(page._, translate, "BGA's _() must not be replaced");
      const added = Object.keys(page).filter((k) => !before.has(k));
      assert.deepEqual(added, ['__tmAdvisorBridgeInitialized']);
    });
  }
});
