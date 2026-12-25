import { ScoringResult, Preferences } from '../types';
import { OVERLAY_PREFIX } from '../shared/constants.js';
import { tierMeetsMinimum } from '../shared/utils.js';
import {
  EXTENSION_ATTR_PREFIX,
  EXTENSION_ROOT_ID,
  EXTENSION_TOOLTIP_ROOT_ID,
} from '../shared/mutation-filter.js';
import {
  buildTooltipPayload,
  computeTooltipPosition,
} from '../shared/tooltip-model.js';

const BADGE_CLASS = `${OVERLAY_PREFIX}-badge`;
const DIM_RECT_CLASS = `${OVERLAY_PREFIX}-dim-rect`;
const TOOLTIP_ID = `${OVERLAY_PREFIX}-tooltip`;
const OWNED_ATTR = `${EXTENSION_ATTR_PREFIX}-owned`;
const INSTANCE_ATTR = `${EXTENSION_ATTR_PREFIX}-instance`;
const INSTANCE_TOKEN = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

interface BadgeEntry {
  cardId: number;
  cardNode: HTMLElement;
  badge: HTMLButtonElement;
  dimRect: HTMLDivElement;
  result: ScoringResult;
  shouldDim: boolean;
}

let badgeHost: HTMLDivElement | null = null;
let badgeLayer: HTMLDivElement | null = null;
let tooltipHost: HTMLDivElement | null = null;
let tooltipEl: HTMLDivElement | null = null;

let currentPrefs: Preferences | null = null;
let hoveredCardId: number | null = null;
let repositionRaf: number | null = null;
let listenersAttached = false;

const entries = new Map<number, BadgeEntry>();

function applyShadowStyles(shadow: ShadowRoot): void {
  let cssUrl: string | null = null;
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      cssUrl = chrome.runtime.getURL('styles/overlay.css');
    }
  } catch {
    cssUrl = null;
  }

  if (cssUrl) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssUrl;
    shadow.appendChild(link);
    return;
  }

  // Dev inline-injection fallback (no chrome.runtime): clone static CSS
  // injected by scripts/build-slim-test.mjs if present.
  const devStyle = document.getElementById('tm-advisor-dev-style');
  if (devStyle?.textContent) {
    const style = document.createElement('style');
    style.textContent = devStyle.textContent;
    shadow.appendChild(style);
  }
}

function createHost(id: string, zIndex: string): { host: HTMLDivElement; shadow: ShadowRoot } {
  const existing = document.getElementById(id);
  if (existing && existing.getAttribute(INSTANCE_ATTR) !== INSTANCE_TOKEN) {
    existing.remove();
  }

  const host = document.createElement('div');
  host.id = id;
  host.setAttribute(OWNED_ATTR, 'true');
  host.setAttribute(INSTANCE_ATTR, INSTANCE_TOKEN);
  host.style.position = 'fixed';
  host.style.top = '0';
  host.style.left = '0';
  host.style.width = '0';
  host.style.height = '0';
  host.style.overflow = 'visible';
  host.style.pointerEvents = 'none';
  host.style.zIndex = zIndex;

  const shadow = host.attachShadow({ mode: 'open' });
  applyShadowStyles(shadow);
  document.body.appendChild(host);
  return { host, shadow };
}

function ensureBadgeLayer(): HTMLDivElement {
  if (badgeHost?.isConnected && badgeLayer) return badgeLayer;

  const { host, shadow } = createHost(EXTENSION_ROOT_ID, '500');
  badgeHost = host;
  badgeLayer = document.createElement('div');
  badgeLayer.className = `${OVERLAY_PREFIX}-layer`;
  badgeLayer.setAttribute(OWNED_ATTR, 'true');
  shadow.appendChild(badgeLayer);
  attachViewportListeners();
  return badgeLayer;
}

function ensureTooltipEl(): HTMLDivElement {
  if (tooltipHost?.isConnected && tooltipEl) return tooltipEl;

  const { host, shadow } = createHost(EXTENSION_TOOLTIP_ROOT_ID, '2147483647');
  tooltipHost = host;
  tooltipEl = document.createElement('div');
  tooltipEl.id = TOOLTIP_ID;
  tooltipEl.className = `${OVERLAY_PREFIX}-tooltip`;
  tooltipEl.setAttribute(OWNED_ATTR, 'true');
  tooltipEl.setAttribute('role', 'tooltip');
  // Essential layout defaults even before stylesheet finishes loading
  tooltipEl.style.position = 'fixed';
  tooltipEl.style.zIndex = '2147483647';
  tooltipEl.style.pointerEvents = 'none';
  tooltipEl.style.display = 'none';
  shadow.appendChild(tooltipEl);
  return tooltipEl;
}

function onViewportChange(): void {
  scheduleReposition();
}

function attachViewportListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
  window.addEventListener('resize', onViewportChange, { passive: true });
}

function detachViewportListeners(): void {
  if (!listenersAttached) return;
  listenersAttached = false;
  window.removeEventListener('scroll', onViewportChange, true);
  window.removeEventListener('resize', onViewportChange);
}

function scheduleReposition(): void {
  if (repositionRaf !== null) return;
  repositionRaf = requestAnimationFrame(() => {
    repositionRaf = null;
    repositionAll();
  });
}

function isPointVisibleInViewport(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
}

function positionEntry(entry: BadgeEntry): boolean {
  const { cardNode, badge, dimRect, shouldDim } = entry;
  if (!cardNode.isConnected) {
    badge.style.display = 'none';
    dimRect.style.display = 'none';
    return false;
  }

  const rect = cardNode.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    badge.style.display = 'none';
    dimRect.style.display = 'none';
    return false;
  }

  const anchorX = rect.left + rect.width / 2;
  const anchorY = rect.bottom - 4;
  const visible =
    rect.right > 0 &&
    rect.left < window.innerWidth &&
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    isPointVisibleInViewport(anchorX, Math.min(Math.max(anchorY, rect.top), rect.bottom));

  if (!visible) {
    badge.style.display = 'none';
    dimRect.style.display = 'none';
    return false;
  }

  badge.style.display = 'block';
  badge.style.left = `${Math.round(anchorX)}px`;
  badge.style.top = `${Math.round(anchorY)}px`;

  if (shouldDim) {
    dimRect.style.display = 'block';
    dimRect.style.left = `${Math.round(rect.left)}px`;
    dimRect.style.top = `${Math.round(rect.top)}px`;
    dimRect.style.width = `${Math.round(rect.width)}px`;
    dimRect.style.height = `${Math.round(rect.height)}px`;
    dimRect.classList.toggle('is-hovered', hoveredCardId === entry.cardId);
  } else {
    dimRect.style.display = 'none';
  }

  return true;
}

function repositionAll(): void {
  for (const entry of entries.values()) {
    positionEntry(entry);
  }
  if (hoveredCardId !== null) {
    const hovered = entries.get(hoveredCardId);
    if (hovered && hovered.badge.style.display !== 'none') {
      positionTooltipForBadge(hovered.badge);
    } else {
      hideTooltip();
    }
  }
}

export function setPreferences(prefs: Preferences): void {
  currentPrefs = prefs;
  if (!prefs.enabled || !prefs.showTooltips) {
    hideTooltip();
  }
}

/**
 * Render or update rating badges inside the isolated Shadow DOM overlay.
 * Never mutates, styles, or appends children to BGA's dojo.js-managed nodes.
 */
export function renderBadges(results: ScoringResult[], cardNodes: Map<number, HTMLElement>): void {
  if (!currentPrefs?.enabled || !currentPrefs.showBadges) {
    clearBadges();
    return;
  }

  const layer = ensureBadgeLayer();
  const activeIds = new Set<number>();

  for (const result of results) {
    const cardNode = cardNodes.get(result.cardId);
    if (!cardNode || !cardNode.isConnected) continue;

    if (!tierMeetsMinimum(result.tier, currentPrefs.minTierToShow)) {
      removeEntry(result.cardId);
      continue;
    }

    activeIds.add(result.cardId);
    const shouldDim =
      currentPrefs.dimLowTier && (result.tier === 'D' || result.tier === 'F');

    let entry = entries.get(result.cardId);
    if (!entry) {
      const dimRect = document.createElement('div');
      dimRect.className = DIM_RECT_CLASS;
      dimRect.setAttribute(OWNED_ATTR, 'true');
      dimRect.style.display = 'none';

      const badge = document.createElement('button');
      badge.type = 'button';
      badge.dataset.cardId = String(result.cardId);
      badge.setAttribute(OWNED_ATTR, 'true');
      badge.setAttribute(INSTANCE_ATTR, INSTANCE_TOKEN);

      const cardId = result.cardId;
      badge.addEventListener('mouseenter', () => onBadgeEnter(cardId));
      badge.addEventListener('focus', () => onBadgeEnter(cardId));
      badge.addEventListener('mouseleave', () => onBadgeLeave(cardId));
      badge.addEventListener('blur', () => onBadgeLeave(cardId));

      layer.appendChild(dimRect);
      layer.appendChild(badge);

      entry = { cardId, cardNode, badge, dimRect, result, shouldDim };
      entries.set(result.cardId, entry);
    } else {
      entry.cardNode = cardNode;
      entry.result = result;
      entry.shouldDim = shouldDim;
    }

    const className = `${BADGE_CLASS} tier-${result.tier.toLowerCase()}`;
    const text = `${result.tier} ${result.contextScore}`;
    if (entry.badge.className !== className) entry.badge.className = className;
    if (entry.badge.textContent !== text) entry.badge.textContent = text;
    entry.badge.setAttribute(
      'aria-label',
      `${result.cardName}: Tier ${result.tier}, score ${result.contextScore} (base ${result.baseScore})`
    );
  }

  // Remove badges for cards that disappeared from rateable zones
  for (const cardId of Array.from(entries.keys())) {
    if (!activeIds.has(cardId)) {
      removeEntry(cardId);
    }
  }

  repositionAll();

  // Keep an open tooltip fresh in place without hiding/resetting it across
  // MutationObserver or state-update passes.
  if (hoveredCardId !== null) {
    const hovered = entries.get(hoveredCardId);
    if (hovered) {
      updateTooltipContent(hovered);
    } else {
      hideTooltip();
    }
  }
}

function removeEntry(cardId: number): void {
  const entry = entries.get(cardId);
  if (!entry) return;
  entry.badge.remove();
  entry.dimRect.remove();
  entries.delete(cardId);
  if (hoveredCardId === cardId) {
    hideTooltip();
  }
}

/**
 * Remove all injected badges, dim overlays, and tooltips.
 */
export function clearBadges(): void {
  for (const entry of entries.values()) {
    entry.badge.remove();
    entry.dimRect.remove();
  }
  entries.clear();
  hideTooltip();
}

/**
 * Tear down overlay hosts and global listeners (e.g. pagehide / reload cleanup).
 */
export function disposeOverlay(): void {
  clearBadges();
  if (repositionRaf !== null) {
    cancelAnimationFrame(repositionRaf);
    repositionRaf = null;
  }
  detachViewportListeners();
  badgeHost?.remove();
  badgeHost = null;
  badgeLayer = null;
  tooltipHost?.remove();
  tooltipHost = null;
  tooltipEl = null;
}

function onBadgeEnter(cardId: number): void {
  const entry = entries.get(cardId);
  if (!entry) return;
  hoveredCardId = cardId;
  if (entry.shouldDim) entry.dimRect.classList.add('is-hovered');
  updateTooltipContent(entry);
}

function onBadgeLeave(cardId: number): void {
  const entry = entries.get(cardId);
  if (entry?.shouldDim) entry.dimRect.classList.remove('is-hovered');
  if (hoveredCardId === cardId) {
    hideTooltip();
  }
}

function updateTooltipContent(entry: BadgeEntry): void {
  const payload = buildTooltipPayload(entry.result, currentPrefs);
  if (!payload) {
    if (tooltipEl) tooltipEl.style.display = 'none';
    return;
  }

  const tooltip = ensureTooltipEl();
  tooltip.textContent = '';

  // Header
  const header = document.createElement('div');
  header.className = `${OVERLAY_PREFIX}-tooltip-header`;

  const titles = document.createElement('div');
  titles.className = `${OVERLAY_PREFIX}-tooltip-titles`;

  const nameEl = document.createElement('span');
  nameEl.className = `${OVERLAY_PREFIX}-tooltip-name`;
  nameEl.textContent = payload.cardName;
  titles.appendChild(nameEl);

  if (payload.localizedName) {
    const locEl = document.createElement('span');
    locEl.className = `${OVERLAY_PREFIX}-tooltip-localized`;
    locEl.textContent = payload.localizedName;
    titles.appendChild(locEl);
  }

  const tierPill = document.createElement('span');
  tierPill.className = `${BADGE_CLASS} ${OVERLAY_PREFIX}-badge-inline tier-${payload.tier.toLowerCase()}`;
  tierPill.textContent = `${payload.tier} ${payload.contextScore}`;

  header.appendChild(titles);
  header.appendChild(tierPill);
  tooltip.appendChild(header);

  // Scores summary
  const scores = document.createElement('div');
  scores.className = `${OVERLAY_PREFIX}-tooltip-scores`;

  const baseSpan = document.createElement('span');
  baseSpan.textContent = `Base: ${payload.baseScore}`;

  const contextSpan = document.createElement('span');
  contextSpan.textContent = `Context: ${payload.contextScore}`;

  const deltaSpan = document.createElement('span');
  deltaSpan.textContent = `Delta: ${payload.formattedDelta}`;
  if (payload.totalDelta > 0) deltaSpan.className = `${OVERLAY_PREFIX}-score-positive`;
  else if (payload.totalDelta < 0) deltaSpan.className = `${OVERLAY_PREFIX}-score-negative`;

  scores.appendChild(baseSpan);
  scores.appendChild(contextSpan);
  scores.appendChild(deltaSpan);
  tooltip.appendChild(scores);

  // Reasoning (when present)
  if (payload.reasoning) {
    const reasoningEl = document.createElement('div');
    reasoningEl.className = `${OVERLAY_PREFIX}-tooltip-reasoning`;
    reasoningEl.textContent = payload.reasoning;
    tooltip.appendChild(reasoningEl);
  }

  // Modifiers breakdown
  if (payload.modifiers.length > 0) {
    const mods = document.createElement('div');
    mods.className = `${OVERLAY_PREFIX}-tooltip-mods`;

    for (const mod of payload.modifiers) {
      const row = document.createElement('div');
      row.className = `${OVERLAY_PREFIX}-mod-row`;

      const val = document.createElement('span');
      val.className = `${OVERLAY_PREFIX}-mod-value is-${mod.polarity}`;
      val.textContent = mod.formattedValue;

      const text = document.createElement('span');
      text.className = `${OVERLAY_PREFIX}-mod-text`;

      const modName = document.createElement('span');
      modName.className = `${OVERLAY_PREFIX}-mod-name`;
      modName.textContent = `${mod.name}: `;

      text.appendChild(modName);
      text.appendChild(document.createTextNode(mod.reason));

      row.appendChild(val);
      row.appendChild(text);
      mods.appendChild(row);
    }

    tooltip.appendChild(mods);
  } else if (payload.neutralModifierSummary) {
    const neutral = document.createElement('div');
    neutral.className = `${OVERLAY_PREFIX}-tooltip-neutral`;
    neutral.textContent = payload.neutralModifierSummary;
    tooltip.appendChild(neutral);
  }

  // Key synergies
  if (payload.synergies.length > 0) {
    const syn = document.createElement('div');
    syn.className = `${OVERLAY_PREFIX}-tooltip-synergies`;

    const label = document.createElement('span');
    label.className = `${OVERLAY_PREFIX}-tooltip-synergies-label`;
    label.textContent = 'Synergies: ';

    syn.appendChild(label);
    syn.appendChild(document.createTextNode(payload.synergies.join(', ')));
    tooltip.appendChild(syn);
  }

  tooltip.style.display = 'block';
  positionTooltipForBadge(entry.badge);
}

function positionTooltipForBadge(badge: HTMLElement): void {
  if (!tooltipEl || tooltipEl.style.display === 'none') return;

  const anchor = badge.getBoundingClientRect();
  const ttRect = tooltipEl.getBoundingClientRect();
  const pos = computeTooltipPosition(
    anchor,
    { width: ttRect.width || 240, height: ttRect.height || 100 },
    { width: window.innerWidth, height: window.innerHeight }
  );

  tooltipEl.style.left = `${pos.left}px`;
  tooltipEl.style.top = `${pos.top}px`;
}

function hideTooltip(): void {
  hoveredCardId = null;
  if (tooltipEl) {
    tooltipEl.style.display = 'none';
  }
}
