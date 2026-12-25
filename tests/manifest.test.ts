import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

describe('manifest: replay frame injection', () => {
  it('does not exclude frame.html, which hosts the replay game client', () => {
    const manifest = JSON.parse(readFileSync('manifest.json', 'utf-8'));
    for (const script of manifest.content_scripts) {
      assert.equal(script.all_frames, true);
      const excluded = (script.exclude_matches ?? []).filter((m: string) => m.includes('frame.html'));
      assert.deepEqual(excluded, [], `${script.js} must run in the replay frame`);
    }
  });
});
