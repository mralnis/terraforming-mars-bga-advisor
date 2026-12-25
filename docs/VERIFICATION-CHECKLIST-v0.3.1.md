# E2E / Manual Verification Checklist — `bga-tm-advisor` v0.3.1

Target browser: Chrome **159.x** (unpacked build from `dist/`).

## 0. Build & Load

1. Run clean checks and build:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Reload** on **BGA Terraforming Mars Advisor** (or **Load unpacked** → select `dist/`).
4. Confirm version shows **`0.3.1`** both on the extension card and in the popup footer.
5. Verify popup toggle **Show tooltips** is ON (default).

---

## 1. Archive Replay (`tablereplay?version=...` with `frame.html`)

1. Open a Terraforming Mars replay URL (`tablereplay?version=...` or `/archive/replay/...`).
2. Open DevTools (`F12`) → **Console** tab.
3. Reload the replay page.
4. Confirm:
   - `[TM-Advisor] Observer attached to: game_play_area` appears **exactly once** (inside the `frame.html` iframe, which hosts the replay client; never on `body` or the outer `tablereplay` page).
   - Scoring summary (`Gen 1 | Phase: corporation_select`) is **not** spammed dozens of times when the replay is idle.
   - No `TypeError: Cannot read properties of null (reading 'ownerDocument')` or other `dojo.js` errors appear.
   - In **Elements**, `#game_play_area` has `data-tm-advisor-initialized="true"`.
   - `#tm-advisor-root` and `#tm-advisor-tooltip-root` are attached to `document.body` (Shadow DOM), and BGA `#card_*` elements have **no** injected `.tm-advisor-badge` child nodes and **no** `.tm-advisor-dim` class mutations.
5. Step forward/backward through several replay moves (corporation select → draft → buy → action):
   - Badges reposition smoothly and update scores once per state change.
   - Zero duplicate observer logs across state changes.

---

## 2. Live Terraforming Mars Table (`embedded_tableview` / `#gameIframe`)

1. Open a live Terraforming Mars table (`/tableview?table=...`).
2. Confirm in DevTools Console (switch frame context selector to `#gameIframe` if needed):
   - `[TM-Advisor] Observer attached to: game_play_area` appears **once** (inside `#gameIframe` only, **not** on the outer `/tableview` wrapper).
   - `Bridge: on` appears in the scoring summary log.
   - Badges render cleanly on visible cards in `#hand_area` (`draft_*`, `draw_*`, `hand_*`).
   - Scroll `#hand_area` / resize the window → badges track their cards smoothly.
3. Play/draft a card (or wait for a turn/state update):
   - No `dojo.js` `ownerDocument` errors.
   - Badges disappear cleanly for cards leaving `#hand_area` into `#tableau_*`.
   - Low-tier (D/F) cards show the subtle dim overlay only while **Dim D/F tier cards** is enabled; hovering reveals the card without mutating its DOM class.

---

## 3. Tooltip Rendering & CSP Check

1. Hover over a badge (e.g. `A 86`, `S 98`):
   - A styled dark tooltip appears **above** (or **below** if near the top edge) the badge, never clipped off-screen.
   - Tooltip sits **above** BGA's native card popup (`z-index: 2147483647`).
   - Content includes:
     - Card name (plus localized display subtitle when different from English DB name)
     - Tier & context score pill
     - `Base`, `Context`, and signed `Delta`
     - Non-zero modifier breakdown rows (`Timing`, `Tag synergy`, `Affordability`, `Card synergy`, `Requirements`) with color-coded values and reasons (or neutral message when all modifiers are `0`)
     - Key synergies (when available)
2. Keep hovering across a turn/state update:
   - Tooltip stays open and updates its breakdown in place (no flicker or reset).
3. Focus a badge via keyboard (`Tab`):
   - Tooltip displays and hides properly on `blur`.
4. Open the extension popup and toggle **Show tooltips** OFF:
   - Currently visible tooltip hides immediately and hovering badges shows no tooltip.
5. Toggle **Show tooltips** ON again:
   - Hovering badges immediately restores tooltips without page reload.
6. Check DevTools Console for any CSP violations (no `blob:` or blocked stylesheet errors; `styles/overlay.css` loads via `manifest.json` + `web_accessible_resources`).

---

## 4. Localization Compatibility (e.g. Ukrainian BGA)

1. Switch BGA interface language to Ukrainian (or another non-English locale).
2. Open a replay or live table.
3. Confirm:
   - Project cards (`card_main_*`), preludes (`card_prelude_*`), and corporations (`card_corp_*`) are still matched by element ID and receive accurate badges.
   - Tableau cards resolve to canonical English names internally so played-card synergies remain accurate.
   - Tooltips show the canonical English card name and, when different, the localized BGA display name underneath.

---

## Quick DevTools Console Verification Snippet

Run in the game frame context in DevTools Console:

```js
({
  initializedAttr: document.getElementById('game_play_area')?.getAttribute('data-tm-advisor-initialized'),
  badgeHost: !!document.getElementById('tm-advisor-root')?.shadowRoot,
  tooltipHost: !!document.getElementById('tm-advisor-tooltip-root')?.shadowRoot,
  badgesInsideDojoCards: document.querySelectorAll('#hand_area .tm-advisor-badge').length,
  dimClassesOnDojoCards: document.querySelectorAll('#hand_area .tm-advisor-dim').length,
  badgesInOverlay: document.getElementById('tm-advisor-root')?.shadowRoot?.querySelectorAll('.tm-advisor-badge').length ?? 0,
})
```

Expected:
- `initializedAttr`: `"true"`
- `badgeHost`: `true`
- `tooltipHost`: `true`
- `badgesInsideDojoCards`: `0`
- `dimClassesOnDojoCards`: `0`
- `badgesInOverlay`: matches visible rateable cards

---

## 5. `gamepanel` — Expected Skip (No Overlay)

`https://boardgamearena.com/gamepanel?game=terraformingmars&table=<id>` is a
BGA metasite page (game lobby / info panel). The extension content scripts
load here because the manifest matches `*://boardgamearena.com/*`, but
`#game_play_area` is absent, so the advisor correctly skips initialization.

**How to verify:**
1. Open a `gamepanel` URL in Chrome with the extension loaded.
2. Open DevTools → **Console** and filter by `TM-Advisor`.
3. Confirm exactly one log line:
   ```
   [TM-Advisor] No #game_play_area in this frame yet (normal for gamepanel, lobby and replay wrapper).
   ```
4. Confirm **no** `[TM-Advisor] Observer attached` line appears.
5. Confirm **no** badges or Shadow DOM roots (`#tm-advisor-root`) are injected.

**Out-of-scope BGA host errors** — the following are platform faults unrelated
to the extension; filter them out by using the `TM-Advisor` Console filter:

| Error | Source | Reason |
|---|---|---|
| `null.toString()` / `null.replace()` | `ly_metasite.js`, `dojo.js` | BGA metasite JS bugs |
| `gamestats.js` network errors | BGA analytics | Third-party script |
| CSP `blob:` violations | BGA page | Host CSP policy |
| `web-vitals` fetch errors | `unpkg.com` | Third-party CDN |
| `tableinfos.html` / `getGames.html` XHR errors | BGA metasite | Host API calls |

---

## 6. CI & Release Flow

### Every push / pull request — `ci.yml`

GitHub Actions runs automatically on every push and every pull request:

1. `npm ci` — clean install
2. `npm run typecheck` — TypeScript strict check
3. `npm test` — all `node:test` suites (28 assertions)
4. `npm run build` — esbuild bundle to `dist/`

All four steps must be green before merging.

### Publishing a release — `release.yml`

1. Bump `version` in `manifest.json` (and `src/popup/popup.html` footer if desired).
2. Commit, push, and create a **GitHub Release** (tag e.g. `v0.3.2`).
3. The `release.yml` workflow triggers automatically on `release: published`:
   - Runs the same four-step gate as CI.
   - Smoke-checks that all required `dist/` outputs exist (`manifest.json`, bundled scripts, `styles/overlay.css`, `popup/`).
   - Packages `dist/` into `bga-tm-advisor-<tag>.zip`.
   - Uploads the zip as a release asset via `gh release upload`.
4. Download the zip from the GitHub Release page, unzip, and **Load unpacked** the `dist/` folder in `chrome://extensions`.

> `workflow_dispatch` is also enabled on `release.yml` for manual dry runs without publishing a release.
