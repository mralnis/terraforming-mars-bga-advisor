import { DetectedCard } from '../types';
import { getCardById, getCardByName } from '../data/cards.js';
import {
  parseElementToCardId,
  resolveCardFromIdentifiers,
} from '../shared/card-id.js';

/**
 * BGA Terraforming Mars DOM Scanner
 *
 * Element patterns verified against a live game (2026-06-10, see
 * scripts/bga-live-capture.json):
 *   <div id="card_main_159" class="card main …">      — project card #159
 *   <div id="card_main_P36" class="card main …">      — Prelude-box PROJECT card
 *   <div id="card_main_C05" class="card main …">      — Colonies project card
 *   <div id="card_prelude_P02" class="card …">        — prelude card
 *   <div id="card_corp_3" class="card corp …">        — corporation (BGA numbering!)
 *   <div id="card_main_51_help" …>                    — reference copy (IGNORE)
 *   <div id="card_main_51_tt" …>                      — tooltip clone (IGNORE)
 *   <div id="card_stanproj_1" …>                      — standard project (IGNORE)
 *   <div id="card_colo_5" …>                          — colony TILE, not a card (IGNORE —
 *                                                       would collide with C## ids)
 *
 * Containers (only the CURRENT player's exist, suffix = color hex):
 *   #hand_area > #hand_{color}   — hand
 *   #hand_area > #draw_{color}   — cards offered to buy / drafted so far
 *   #hand_area > #draft_{color}  — cards offered to draft
 * Played cards live in #tableau_{color} (outside hand_area, not scanned).
 */

/**
 * Relevant containers: the player's hand/draw/draft zones. All of them are
 * children of #hand_area, so accept anything inside it. The id-prefix check
 * additionally covers potential future zones named hand_/draw_/draft_*
 * rendered elsewhere (e.g. corporation select).
 */
const RELEVANT_CONTAINERS = ['draw_', 'hand_', 'draft_'];

function isInRelevantContainer(el: HTMLElement): boolean {
  let parent: HTMLElement | null = el.parentElement;
  while (parent) {
    if (parent.id) {
      if (parent.id === 'hand_area') return true;
      for (const prefix of RELEVANT_CONTAINERS) {
        if (parent.id.startsWith(prefix)) return true;
      }
    }
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Check if an element is visible on the page.
 */
function isVisible(el: HTMLElement): boolean {
  if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * Extract numeric card ID from element ID, falling back to BGA data attributes
 * when present so localized pages always resolve without relying on English text.
 */
function extractCardId(el: HTMLElement): number | null {
  const fromId = parseElementToCardId(el.id);
  if (fromId !== null) return fromId;

  const dataCardId = el.dataset.cardId ?? el.dataset.card_id ?? el.dataset.id;
  if (dataCardId) {
    const parsedFromAttr = parseElementToCardId(dataCardId);
    if (parsedFromAttr !== null) return parsedFromAttr;
    if (/^\d+$/.test(dataCardId)) return parseInt(dataCardId, 10);
  }

  return null;
}

/**
 * Scan the BGA page for visible card elements in relevant areas.
 *
 * @param bridgeNames element id → card name map from the page bridge
 *                    (gamedatas.token_types); used as a fallback and for
 *                    localized display labels.
 */
export function scanForCards(bridgeNames?: Record<string, string>): DetectedCard[] {
  const detected: DetectedCard[] = [];

  // card_colo_* (colony tiles) intentionally NOT selected.
  const cardElements = document.querySelectorAll<HTMLElement>(
    'div.card[id^="card_main_"], div.card[id^="card_corp_"], div.card[id^="card_prelude_"]'
  );

  for (const el of cardElements) {
    if (el.id.includes('_help') || el.id.endsWith('_tt')) continue;
    if (!isVisible(el)) continue;
    if (!isInRelevantContainer(el)) continue;

    const cardId = extractCardId(el);
    if (cardId === null) continue;

    const cardName = bridgeNames?.[el.id] ?? (el.title || null);

    // BGA publishes its own playability data on hand cards
    // (see bga-mars CardHand.ts): discounted cost + prereq validity.
    const costAttr = el.dataset.discount_cost ?? el.dataset.cost;
    const parsedCost = costAttr !== undefined ? parseInt(costAttr, 10) : NaN;
    const effectiveCost = Number.isNaN(parsedCost) ? null : parsedCost;
    const invalidPrereq =
      el.dataset.invalid_prereq !== undefined ? el.dataset.invalid_prereq !== '0' : null;

    detected.push({
      domNode: el,
      cardId,
      spritePosition: null,
      cardName,
      effectiveCost,
      invalidPrereq,
    });
  }

  return detected;
}

/**
 * Resolve a detected card to a known card in our database.
 * Uses ID-first matching for full localization compatibility (e.g. Ukrainian BGA).
 */
export function resolveCard(detected: DetectedCard) {
  return resolveCardFromIdentifiers(
    {
      elementId: detected.domNode.id,
      cardId: detected.cardId,
      cardName: detected.cardName,
    },
    { byId: getCardById, byName: getCardByName }
  );
}
