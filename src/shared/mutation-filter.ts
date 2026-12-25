import { OVERLAY_PREFIX } from './constants.js';
import { GamePhase, ScoringResult } from '../types';

/**
 * Pure mutation filtering, frame gating, log deduplication, and
 * debounce/rAF scheduling helpers. No browser globals required.
 */

export const EXTENSION_ATTR_PREFIX = `data-${OVERLAY_PREFIX}`;
export const EXTENSION_CLASS_PREFIX = `${OVERLAY_PREFIX}-`;
export const EXTENSION_ROOT_ID = `${OVERLAY_PREFIX}-root`;
export const EXTENSION_TOOLTIP_ROOT_ID = `${OVERLAY_PREFIX}-tooltip-root`;
export const INIT_GUARD_ATTR = `${EXTENSION_ATTR_PREFIX}-initialized`;

export interface NodeLike {
  nodeType?: number;
  id?: string;
  className?: unknown;
  classList?: { contains?: (token: string) => boolean; [Symbol.iterator]?: () => IterableIterator<string> };
  parentNode?: NodeLike | null;
  parentElement?: NodeLike | null;
  hasAttribute?: (name: string) => boolean;
  getAttributeNames?: () => string[];
}

export interface MutationRecordLike {
  type: string;
  target?: NodeLike | null;
  attributeName?: string | null;
  addedNodes?: ArrayLike<NodeLike>;
  removedNodes?: ArrayLike<NodeLike>;
}

const ELEMENT_NODE = 1;

function hasExtensionIdentity(node: NodeLike | null | undefined): boolean {
  if (!node) return false;

  if (typeof node.id === 'string' && node.id.length > 0) {
    if (
      node.id === EXTENSION_ROOT_ID ||
      node.id === EXTENSION_TOOLTIP_ROOT_ID ||
      node.id.startsWith(EXTENSION_CLASS_PREFIX)
    ) {
      return true;
    }
  }

  // Class checks — support both DOMTokenList and plain test objects
  const iter = node.classList?.[Symbol.iterator];
  if (typeof iter === 'function') {
    for (const cls of iter.call(node.classList)) {
      if (cls.startsWith(EXTENSION_CLASS_PREFIX)) return true;
    }
  } else if (typeof node.className === 'string' && node.className.length > 0) {
    const classes = node.className.split(/\s+/);
    if (classes.some((cls) => cls.startsWith(EXTENSION_CLASS_PREFIX))) return true;
  }

  // Attribute checks for extension-owned marker attributes (note: do NOT mark
  // game_play_area as extension-owned just because it carries INIT_GUARD_ATTR).
  if (typeof node.hasAttribute === 'function') {
    if (
      node.hasAttribute(`${EXTENSION_ATTR_PREFIX}-owned`) ||
      node.hasAttribute(`${EXTENSION_ATTR_PREFIX}-instance`)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true if the node itself or any ancestor is owned by TM Advisor.
 * Handles Text/Comment nodes (e.g. from badge.textContent updates) by walking
 * up parentNode / parentElement.
 */
export function isExtensionOwnedNode(node: NodeLike | null | undefined): boolean {
  let current: NodeLike | null | undefined = node;
  let depth = 0;
  while (current && depth < 12) {
    if (hasExtensionIdentity(current)) return true;
    current = current.parentElement ?? current.parentNode ?? null;
    depth++;
  }
  return false;
}

export function isExtensionAttributeName(attrName: string | null | undefined): boolean {
  if (!attrName) return false;
  return attrName.startsWith(EXTENSION_ATTR_PREFIX);
}

/**
 * Determine whether a single MutationRecord should be ignored because it was
 * caused by the extension itself or carries no relevant change.
 */
export function shouldIgnoreMutation(mutation: MutationRecordLike): boolean {
  const target = mutation.target ?? null;

  if (mutation.type === 'attributes') {
    return isExtensionAttributeName(mutation.attributeName) || isExtensionOwnedNode(target);
  }

  if (mutation.type === 'characterData') {
    return isExtensionOwnedNode(target);
  }

  if (mutation.type === 'childList') {
    // Ignore mutations occurring inside an extension-owned container (e.g.
    // updating badge.textContent produces a childList with TextNode children).
    if (isExtensionOwnedNode(target)) return true;

    const added = mutation.addedNodes ?? [];
    const removed = mutation.removedNodes ?? [];
    if (added.length === 0 && removed.length === 0) return true;

    for (let i = 0; i < added.length; i++) {
      if (!isExtensionOwnedNode(added[i])) return false;
    }
    for (let i = 0; i < removed.length; i++) {
      if (!isExtensionOwnedNode(removed[i])) return false;
    }
    // Every added/removed node belongs to the extension.
    return true;
  }

  return true;
}

/**
 * Return true iff at least one mutation record is relevant to game state/cards.
 */
export function hasRelevantMutations(mutations: readonly MutationRecordLike[]): boolean {
  return mutations.some((m) => !shouldIgnoreMutation(m));
}

/**
 * Identify replay utility iframes (e.g. frame.html) that should not host an
 * advisor observer.
 */
export function isUtilityFrameUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return /\/frame\.html(?:[?#]|$)/.test(lower);
}

/**
 * Determine whether this frame should attach the MutationObserver.
 * Never attaches inside utility iframes or when game_play_area is absent.
 */
export function shouldAttachObserver(params: {
  url: string;
  hasGamePlayArea: boolean;
  alreadyInitialized: boolean;
}): boolean {
  if (params.alreadyInitialized) return false;
  if (isUtilityFrameUrl(params.url)) return false;
  return params.hasGamePlayArea;
}

/**
 * Build a compact deterministic signature for deduplicating scoring logs and
 * avoiding redundant renders when state/cards haven't changed.
 */
export function createStateSignature(params: {
  generation: number;
  phase: GamePhase;
  hasBridge: boolean;
  mc: number;
  mcProduction: number;
  terraformRating: number;
  tagsKey: string;
  playedCount: number;
  results: readonly Pick<ScoringResult, 'cardId' | 'contextScore' | 'tier'>[];
}): string {
  const cardSig = params.results
    .map((r) => `${r.cardId}:${r.tier}${r.contextScore}`)
    .join(',');
  return [
    params.generation,
    params.phase,
    params.hasBridge ? 1 : 0,
    params.mc,
    params.mcProduction,
    params.terraformRating,
    params.tagsKey,
    params.playedCount,
    cardSig,
  ].join('|');
}

export interface SchedulerTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  requestAnimationFrame: (fn: () => void) => unknown;
  cancelAnimationFrame: (handle: unknown) => void;
}

export interface DebouncedRunner {
  schedule: () => void;
  cancel: () => void;
  isPending: () => boolean;
}

/**
 * Coalesces bursts of mutations with a debounce timeout followed by a
 * requestAnimationFrame tick so DOM reads/writes happen once per frame after
 * bursts settle.
 */
export function createRafDebouncer(
  callback: () => void,
  delayMs: number,
  timers: SchedulerTimers
): DebouncedRunner {
  let timeoutHandle: unknown = null;
  let rafHandle: unknown = null;

  const cancel = () => {
    if (timeoutHandle !== null) {
      timers.clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    if (rafHandle !== null) {
      timers.cancelAnimationFrame(rafHandle);
      rafHandle = null;
    }
  };

  const schedule = () => {
    if (timeoutHandle !== null) {
      timers.clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    if (rafHandle !== null) {
      timers.cancelAnimationFrame(rafHandle);
      rafHandle = null;
    }
    timeoutHandle = timers.setTimeout(() => {
      timeoutHandle = null;
      rafHandle = timers.requestAnimationFrame(() => {
        rafHandle = null;
        callback();
      });
    }, delayMs);
  };

  const isPending = () => timeoutHandle !== null || rafHandle !== null;

  return { schedule, cancel, isPending };
}

// Re-export element node type constant only if needed elsewhere
export const NODE_TYPE_ELEMENT = ELEMENT_NODE;
