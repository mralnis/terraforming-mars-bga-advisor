import { scanForCards, resolveCard } from './dom-scanner.js';
import { scrapeGameState, scrapePlayerState } from './game-state.js';
import { shouldShowRatings } from './phase-detector.js';
import { getBridgeState } from './bridge-reader.js';
import { scoreCards } from '../scoring/context-scorer.js';
import {
  renderBadges,
  clearBadges,
  setPreferences,
  disposeOverlay,
} from './overlay-renderer.js';
import {
  INIT_GUARD_ATTR,
  createRafDebouncer,
  createStateSignature,
  hasRelevantMutations,
  isReplayFrameUrl,
  shouldAttachObserver,
} from '../shared/mutation-filter.js';
import { Card, Preferences, DEFAULT_PREFERENCES, GamePhase } from '../types';

const WINDOW_INIT_FLAG = '__tmAdvisorContentInitialized';
const MAX_INIT_RETRIES = 15;
const INIT_RETRY_MS = 1000;
const FALLBACK_POLL_MS = 5000;

let currentPrefs: Preferences = { ...DEFAULT_PREFERENCES };
let isProcessing = false;
let lastPhase: GamePhase = GamePhase.Unknown;
let lastStateSignature = '';
let observer: MutationObserver | null = null;
let fallbackInterval: ReturnType<typeof setInterval> | null = null;
let observedContainer: HTMLElement | null = null;
let disposed = false;

const debouncedProcess = createRafDebouncer(processCards, 250, {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
  requestAnimationFrame: (fn) => window.requestAnimationFrame(fn),
  cancelAnimationFrame: (handle) => window.cancelAnimationFrame(handle as number),
});

function isExtensionContextAlive(): boolean {
  try {
    // When running in a content script after extension reload, chrome.runtime.id becomes undefined.
    return Boolean(typeof chrome === 'undefined' || chrome.runtime?.id);
  } catch {
    return false;
  }
}

function cleanup(): void {
  if (disposed) return;
  disposed = true;
  debouncedProcess.cancel();
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (fallbackInterval !== null) {
    window.clearInterval(fallbackInterval);
    fallbackInterval = null;
  }
  if (observedContainer) {
    observedContainer.removeAttribute(INIT_GUARD_ATTR);
    observedContainer = null;
  }
  document.documentElement.removeAttribute(INIT_GUARD_ATTR);
  disposeOverlay();
}

/**
 * Main processing loop: detect cards, score them, render badges.
 */
function processCards(): void {
  if (disposed) return;
  if (!isExtensionContextAlive()) {
    cleanup();
    return;
  }
  if (isProcessing) return;
  if (!currentPrefs.enabled) {
    clearBadges();
    lastStateSignature = '';
    return;
  }

  isProcessing = true;

  try {
    const bridge = getBridgeState();
    const gameState = scrapeGameState(bridge);

    // Only show ratings during relevant phases
    if (!shouldShowRatings(gameState.phase)) {
      if (lastPhase !== gameState.phase) {
        clearBadges();
        lastPhase = gameState.phase;
        lastStateSignature = '';
      }
      return;
    }
    lastPhase = gameState.phase;

    // Scan DOM for card elements
    const detectedCards = scanForCards(bridge?.names);
    if (detectedCards.length === 0) {
      if (lastStateSignature !== '') {
        clearBadges();
        lastStateSignature = '';
      }
      return;
    }

    // Resolve to known cards (ID-first so localized names never break matching)
    const resolvedCards: Card[] = [];
    const cardNodes = new Map<number, HTMLElement>();
    const localizedNames = new Map<number, string>();
    const effectiveCosts: Record<number, number> = {};
    const bgaInvalidPrereq: Record<number, boolean> = {};

    for (const detected of detectedCards) {
      const card = resolveCard(detected);
      if (card) {
        resolvedCards.push(card);
        cardNodes.set(card.id, detected.domNode);
        if (detected.cardName) {
          localizedNames.set(card.id, detected.cardName);
        }
        // BGA-computed discounted cost: DOM attribute first, bridge second
        const bgaCost = detected.effectiveCost ?? bridge?.costs?.[detected.domNode.id];
        if (typeof bgaCost === 'number') effectiveCosts[card.id] = bgaCost;
        if (detected.invalidPrereq !== null) bgaInvalidPrereq[card.id] = detected.invalidPrereq;
      } else if (detected.cardName || detected.cardId) {
        const unknownKey = `unknown:${detected.cardId}:${detected.cardName}`;
        if (lastStateSignature !== unknownKey) {
          console.log(`[TM-Advisor] Unknown card: id=${detected.cardId}, name="${detected.cardName}"`);
        }
      }
    }

    if (resolvedCards.length === 0) return;

    // Scrape player state for context-aware scoring
    const playerState = scrapePlayerState(bridge);
    playerState.effectiveCosts = effectiveCosts;
    playerState.bgaInvalidPrereq = bgaInvalidPrereq;

    // Score all cards and preserve localized display labels for tooltips
    const results = scoreCards(resolvedCards, gameState, playerState).map((r) => {
      const localized = localizedNames.get(r.cardId);
      return localized ? { ...r, localizedName: localized } : r;
    });

    const tagsKey = `B${playerState.tags.building}S${playerState.tags.space}Sc${playerState.tags.science}Pl${playerState.tags.plant}`;
    const signature = createStateSignature({
      generation: gameState.generation,
      phase: gameState.phase,
      hasBridge: Boolean(bridge),
      mc: playerState.mc,
      mcProduction: playerState.mcProduction,
      terraformRating: playerState.terraformRating,
      tagsKey,
      playedCount: playerState.playedCards.length,
      results,
    });

    if (signature !== lastStateSignature) {
      lastStateSignature = signature;
      console.log(
        `[TM-Advisor] Gen ${gameState.generation} | Phase: ${gameState.phase} | Bridge: ${bridge ? 'on' : 'off'} | ` +
        `MC: ${playerState.mc}(+${playerState.mcProduction}) | TR: ${playerState.terraformRating} | ` +
        `Tags: B${playerState.tags.building} S${playerState.tags.space} Sc${playerState.tags.science} Pl${playerState.tags.plant} | ` +
        `Played: ${playerState.playedCards.length}`
      );
      for (const r of results.slice(0, 5)) {
        console.log(`  ${r.tier} ${r.contextScore} - ${r.cardName} (base: ${r.baseScore})`);
      }
    }

    // Always reconcile overlay positions & badges (safe no-op for unchanged DOM)
    renderBadges(results, cardNodes);
  } catch (error) {
    console.error('[TM-Advisor] Error processing cards:', error);
  } finally {
    isProcessing = false;
  }
}

/**
 * Find the authoritative game container. Never falls back to document.body so
 * outer wrappers (tablereplay, tableview) never get an observer.
 */
function findGameContainer(): HTMLElement | null {
  return document.getElementById('game_play_area');
}

/**
 * Set up MutationObserver to detect when cards appear or game state changes.
 */
function setupObserver(gameArea: HTMLElement): void {
  if (observer) return;

  observedContainer = gameArea;
  gameArea.setAttribute(INIT_GUARD_ATTR, 'true');
  document.documentElement.setAttribute(INIT_GUARD_ATTR, 'true');

  observer = new MutationObserver((mutations) => {
    if (disposed || !isExtensionContextAlive()) {
      cleanup();
      return;
    }
    if (hasRelevantMutations(mutations)) {
      debouncedProcess.schedule();
    }
  });

  observer.observe(gameArea, {
    childList: true,
    subtree: true,
    // Trackers store values in data-state; extension-owned attributes are ignored.
    attributes: true,
    attributeFilter: ['data-state'],
  });

  console.log(`[TM-Advisor] Observer attached to: ${gameArea.id}`);

  // Gentle fallback for state changes that don't mutate observed subtrees
  fallbackInterval = window.setInterval(() => {
    if (disposed || !isExtensionContextAlive()) {
      cleanup();
      return;
    }
    debouncedProcess.schedule();
  }, FALLBACK_POLL_MS);

  window.addEventListener('pagehide', cleanup, { once: true });
}

/**
 * Load preferences from chrome.storage.
 */
function loadPreferences(): void {
  // Set defaults synchronously so initial render never races storage.sync.get
  setPreferences(currentPrefs);

  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.sync) return;

    chrome.storage.sync.get('tmAdvisorPrefs', (result) => {
      if (disposed || !isExtensionContextAlive()) return;
      if (result?.tmAdvisorPrefs) {
        currentPrefs = {
          ...DEFAULT_PREFERENCES,
          ...(result.tmAdvisorPrefs as Partial<Preferences>),
        };
      }
      setPreferences(currentPrefs);
      lastStateSignature = '';
      debouncedProcess.schedule();
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (disposed || !isExtensionContextAlive()) return;
      if (areaName !== 'sync' || !changes.tmAdvisorPrefs) return;
      currentPrefs = {
        ...DEFAULT_PREFERENCES,
        ...(changes.tmAdvisorPrefs.newValue as Partial<Preferences> | undefined),
      };
      setPreferences(currentPrefs);
      lastStateSignature = '';
      debouncedProcess.schedule();
    });
  } catch {
    // chrome.storage may not be available (e.g. when injected manually in dev)
    setPreferences(currentPrefs);
  }
}

/**
 * Check if the current page URL/title looks like it could host Terraforming Mars.
 */
function isCandidateGameFrame(): boolean {
  const url = window.location.href.toLowerCase();
  return (
    url.includes('terraformingmars') ||
    url.includes('tablereplay') ||
    isReplayFrameUrl(url) ||
    url.includes('/replay/') ||
    document.title.toLowerCase().includes('terraforming mars') ||
    Boolean(document.getElementById('game_play_area')) ||
    Boolean(document.getElementById('hand_area'))
  );
}

function tryInitialize(retriesLeft: number): void {
  if (disposed) return;

  const gameArea = findGameContainer();
  const alreadyInitialized = Boolean(
    gameArea?.hasAttribute(INIT_GUARD_ATTR) ||
    document.documentElement.hasAttribute(INIT_GUARD_ATTR)
  );

  if (
    shouldAttachObserver({
      hasGamePlayArea: Boolean(gameArea),
      alreadyInitialized,
    })
  ) {
    console.log('[TM-Advisor] Terraforming Mars detected. Initializing...');
    loadPreferences();
    setupObserver(gameArea!);
    debouncedProcess.schedule();
    return;
  }

  if (alreadyInitialized) return;

  // Log once when a candidate frame lacks #game_play_area (e.g. gamepanel, lobby).
  if (retriesLeft === MAX_INIT_RETRIES && isCandidateGameFrame() && !gameArea) {
    console.log('[TM-Advisor] No #game_play_area in this frame yet (normal for gamepanel, lobby and replay wrapper).');
  }

  if (retriesLeft > 0 && isCandidateGameFrame()) {
    window.setTimeout(() => tryInitialize(retriesLeft - 1), INIT_RETRY_MS);
  }
}

// ===== INIT =====
function bootstrap(): void {
  const win = globalThis as unknown as Record<string, unknown>;
  if (win[WINDOW_INIT_FLAG]) return;

  win[WINDOW_INIT_FLAG] = true;
  console.log('[TM-Advisor] Content script loaded on BGA');

  tryInitialize(MAX_INIT_RETRIES);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
