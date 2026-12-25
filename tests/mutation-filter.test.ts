import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTENSION_ROOT_ID,
  EXTENSION_TOOLTIP_ROOT_ID,
  INIT_GUARD_ATTR,
  createRafDebouncer,
  createStateSignature,
  hasRelevantMutations,
  isExtensionAttributeName,
  isExtensionOwnedNode,
  isUtilityFrameUrl,
  shouldAttachObserver,
  shouldIgnoreMutation,
} from '../src/shared/mutation-filter.js';
import { GamePhase } from '../src/types';

describe('mutation-filter: extension ownership', () => {
  it('detects extension roots, classes, and nested text nodes', () => {
    const root = { id: EXTENSION_ROOT_ID };
    const tooltipRoot = { id: EXTENSION_TOOLTIP_ROOT_ID };
    const badge = {
      className: 'tm-advisor-badge tier-a',
      parentElement: root,
    };
    const badgeTextNode = {
      nodeType: 3,
      parentNode: badge,
    };
    const cardNode = { id: 'card_main_159', className: 'card main' };

    assert.equal(isExtensionOwnedNode(root), true);
    assert.equal(isExtensionOwnedNode(tooltipRoot), true);
    assert.equal(isExtensionOwnedNode(badge), true);
    assert.equal(isExtensionOwnedNode(badgeTextNode), true);
    assert.equal(isExtensionOwnedNode(cardNode), false);
  });

  it('recognizes extension attributes by prefix', () => {
    assert.equal(isExtensionAttributeName('data-tm-advisor-bridge'), true);
    assert.equal(isExtensionAttributeName(INIT_GUARD_ATTR), true);
    assert.equal(isExtensionAttributeName('data-state'), false);
    assert.equal(isExtensionAttributeName(null), false);
  });

  it('ignores childList TextNode updates inside a badge (prevents feedback loop)', () => {
    const badge = { className: 'tm-advisor-badge tier-s' };
    const textNode = { nodeType: 3, parentNode: badge };

    assert.equal(
      shouldIgnoreMutation({
        type: 'childList',
        target: badge,
        addedNodes: [textNode],
        removedNodes: [],
      }),
      true
    );
  });

  it('ignores adding/removing extension badges and tooltips inside game_play_area', () => {
    const gamePlayArea = {
      id: 'game_play_area',
      hasAttribute: (name: string) => name === INIT_GUARD_ATTR,
    };
    const badge = { className: 'tm-advisor-badge tier-b' };
    const tooltip = { id: 'tm-advisor-tooltip', className: 'tm-advisor-tooltip' };

    assert.equal(
      shouldIgnoreMutation({
        type: 'childList',
        target: gamePlayArea,
        addedNodes: [badge],
        removedNodes: [],
      }),
      true
    );

    assert.equal(
      shouldIgnoreMutation({
        type: 'childList',
        target: gamePlayArea,
        addedNodes: [],
        removedNodes: [tooltip],
      }),
      true
    );
  });

  it('ignores extension attribute mutations and characterData inside extension nodes', () => {
    const badgeText = {
      nodeType: 3,
      parentNode: { className: 'tm-advisor-badge tier-a' },
    };

    assert.equal(
      shouldIgnoreMutation({
        type: 'attributes',
        target: { id: 'game_play_area' },
        attributeName: 'data-tm-advisor-bridge',
      }),
      true
    );

    assert.equal(
      shouldIgnoreMutation({
        type: 'characterData',
        target: badgeText,
      }),
      true
    );
  });

  it('accepts real BGA tracker data-state mutations even on initialized game_play_area', () => {
    const gamePlayArea = {
      id: 'game_play_area',
      hasAttribute: (name: string) => name === INIT_GUARD_ATTR,
    };
    const tracker = {
      id: 'tracker_m_ff0000',
      parentElement: gamePlayArea,
    };

    assert.equal(
      shouldIgnoreMutation({
        type: 'attributes',
        target: tracker,
        attributeName: 'data-state',
      }),
      false
    );
  });

  it('accepts mixed batches when at least one non-extension node changes', () => {
    const handArea = { id: 'hand_area' };
    const badge = { className: 'tm-advisor-badge tier-a' };
    const newCard = { id: 'card_main_40', className: 'card main' };

    assert.equal(
      hasRelevantMutations([
        { type: 'childList', target: handArea, addedNodes: [badge], removedNodes: [] },
      ]),
      false
    );

    assert.equal(
      hasRelevantMutations([
        { type: 'childList', target: handArea, addedNodes: [badge], removedNodes: [] },
        { type: 'childList', target: handArea, addedNodes: [newCard], removedNodes: [] },
      ]),
      true
    );
  });
});

describe('mutation-filter: iframe gating & init guards', () => {
  it('identifies replay utility frame.html URLs', () => {
    assert.equal(isUtilityFrameUrl('https://boardgamearena.com/frame.html'), true);
    assert.equal(isUtilityFrameUrl('https://en.boardgamearena.com/archive/frame.html?v=1'), true);
    assert.equal(isUtilityFrameUrl('https://boardgamearena.com/1/terraformingmars?table=123'), false);
    assert.equal(isUtilityFrameUrl('https://boardgamearena.com/archive/replay/260610/?table=1'), false);
  });

  it('only attaches observer when not initialized, not a utility frame, and game_play_area exists', () => {
    assert.equal(
      shouldAttachObserver({
        url: 'https://boardgamearena.com/frame.html',
        hasGamePlayArea: true,
        alreadyInitialized: false,
      }),
      false
    );
    assert.equal(
      shouldAttachObserver({
        url: 'https://boardgamearena.com/tablereplay?version=1',
        hasGamePlayArea: false,
        alreadyInitialized: false,
      }),
      false
    );
    assert.equal(
      shouldAttachObserver({
        url: 'https://boardgamearena.com/tablereplay?version=1',
        hasGamePlayArea: true,
        alreadyInitialized: true,
      }),
      false
    );
    assert.equal(
      shouldAttachObserver({
        url: 'https://boardgamearena.com/1/terraformingmars?table=42',
        hasGamePlayArea: true,
        alreadyInitialized: false,
      }),
      true
    );
  });
});

describe('mutation-filter: debounce + rAF deduplication', () => {
  it('coalesces a burst of mutations into a single rAF-scheduled execution', () => {
    let nextId = 1;
    const timeouts = new Map<number, () => void>();
    const rafs = new Map<number, () => void>();
    let runs = 0;

    const debouncer = createRafDebouncer(
      () => {
        runs++;
      },
      200,
      {
        setTimeout: (fn) => {
          const id = nextId++;
          timeouts.set(id, fn);
          return id;
        },
        clearTimeout: (handle) => {
          timeouts.delete(handle as number);
        },
        requestAnimationFrame: (fn) => {
          const id = nextId++;
          rafs.set(id, fn);
          return id;
        },
        cancelAnimationFrame: (handle) => {
          rafs.delete(handle as number);
        },
      }
    );

    // Burst of 10 rapid mutation notifications
    for (let i = 0; i < 10; i++) debouncer.schedule();

    assert.equal(timeouts.size, 1);
    assert.equal(rafs.size, 0);
    assert.equal(debouncer.isPending(), true);
    assert.equal(runs, 0);

    // Flush debounce timeout -> queues single rAF
    for (const [id, fn] of Array.from(timeouts.entries())) {
      timeouts.delete(id);
      fn();
    }
    assert.equal(rafs.size, 1);
    assert.equal(runs, 0);

    // Flush rAF -> runs callback exactly once
    for (const [id, fn] of Array.from(rafs.entries())) {
      rafs.delete(id);
      fn();
    }
    assert.equal(runs, 1);
    assert.equal(debouncer.isPending(), false);
  });

  it('cancels pending timeout and rAF cleanly', () => {
    const timeouts = new Map<number, () => void>();
    const rafs = new Map<number, () => void>();
    let runs = 0;

    const debouncer = createRafDebouncer(
      () => {
        runs++;
      },
      100,
      {
        setTimeout: (fn) => {
          timeouts.set(1, fn);
          return 1;
        },
        clearTimeout: (h) => timeouts.delete(h as number),
        requestAnimationFrame: (fn) => {
          rafs.set(2, fn);
          return 2;
        },
        cancelAnimationFrame: (h) => rafs.delete(h as number),
      }
    );

    debouncer.schedule();
    debouncer.cancel();
    assert.equal(timeouts.size, 0);
    assert.equal(rafs.size, 0);
    assert.equal(runs, 0);
  });
});

describe('mutation-filter: state signature deduplication', () => {
  it('produces identical signatures for unchanged state and changes when scores shift', () => {
    const base = {
      generation: 1,
      phase: GamePhase.CorporationSelect,
      hasBridge: true,
      mc: 0,
      mcProduction: 0,
      terraformRating: 20,
      tagsKey: 'B0S0Sc0Pl0',
      playedCount: 0,
      results: [
        { cardId: 1003, tier: 'A' as const, contextScore: 86 },
        { cardId: 55, tier: 'S' as const, contextScore: 98 },
      ],
    };

    const sig1 = createStateSignature(base);
    const sig2 = createStateSignature({ ...base });
    const sig3 = createStateSignature({
      ...base,
      results: [
        { cardId: 1003, tier: 'A' as const, contextScore: 85 },
        { cardId: 55, tier: 'S' as const, contextScore: 98 },
      ],
    });

    assert.equal(sig1, sig2);
    assert.notEqual(sig1, sig3);
  });
});
