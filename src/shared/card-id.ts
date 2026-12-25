import { Card } from '../types';

/**
 * Pure card ID parsing and localization-safe resolution utilities.
 * Zero DOM dependencies so they can be shared by dom-scanner, game-state,
 * and unit tests.
 */

export interface CardLookupProvider {
  byId: (id: number) => Card | undefined;
  byName: (name: string) => Card | undefined;
}

export interface CardIdentifierInput {
  elementId: string;
  cardId?: number | null;
  cardName?: string | null;
}

/**
 * Parse a BGA card element ID into our internal numeric ID.
 *
 *   card_main_159      -> 159        (official card number)
 *   card_main_P36      -> 2036       (Prelude-box project cards P36-P42)
 *   card_prelude_P02   -> 2002       (prelude cards P01-P35)
 *   card_main_PC01     -> 2501       (Prelude 2)
 *   card_main_C05      -> 3005       (Colonies project cards)
 *   card_main_X01      -> 4001, X-1 -> 4101, XC02 -> 4502   (promo, unverified)
 *   card_main_T01/TO4  -> 5001/5004  (Turmoil, unverified)
 *   card_main_A01      -> 6001       (Ares, unverified)
 *   card_main_U001     -> 7001       (Underworld, unverified)
 *   card_corp_3        -> 1003       (BGA corp numbering)
 */
export function parseElementToCardId(elementId: string): number | null {
  if (!elementId) return null;
  // Skip _help reference cards, _tt tooltip clones, standard projects, and colony tiles
  if (elementId.includes('_help') || elementId.endsWith('_tt')) return null;
  if (elementId.includes('stanproj') || elementId.startsWith('card_colo_')) return null;

  // card_corp_N -> 1000 + N (BGA's own numbering)
  const corpMatch = elementId.match(/^card_corp_(\d+)$/);
  if (corpMatch) {
    return 1000 + parseInt(corpMatch[1], 10);
  }

  // card_prelude_PNN -> 2000 + N
  const preludeMatch = elementId.match(/^card_prelude_P(\d+)$/);
  if (preludeMatch) {
    return 2000 + parseInt(preludeMatch[1], 10);
  }

  // card_main_XXXX — numeric or prefixed
  const mainMatch = elementId.match(/^card_main_(.+)$/);
  if (!mainMatch) return null;
  const suffix = mainMatch[1];

  // Pure numeric: card_main_159 -> 159
  if (/^\d+$/.test(suffix)) {
    return parseInt(suffix, 10);
  }

  // Prelude 2: card_main_PC01 -> 2501
  if (/^PC\d+$/.test(suffix)) {
    return 2500 + parseInt(suffix.slice(2), 10);
  }

  // Prelude-box project cards: card_main_P36 -> 2036
  if (/^P\d+$/.test(suffix)) {
    return 2000 + parseInt(suffix.slice(1), 10);
  }

  // Colonies project cards: card_main_C05 -> 3005
  if (/^C\d+$/.test(suffix)) {
    return 3000 + parseInt(suffix.slice(1), 10);
  }

  // Promo corp: card_main_XC02 -> 4502
  if (/^XC\d+$/.test(suffix)) {
    return 4500 + parseInt(suffix.slice(2), 10);
  }

  // Promo: card_main_X01 -> 4001
  if (/^X\d+$/.test(suffix)) {
    return 4000 + parseInt(suffix.slice(1), 10);
  }

  // Promo negative: card_main_X-1 -> 4101
  if (/^X-\d+$/.test(suffix)) {
    return 4100 + parseInt(suffix.slice(2), 10);
  }

  // Turmoil: card_main_T01 or card_main_TO4 -> 5001 / 5004
  if (/^TO?\d+$/.test(suffix)) {
    const numStr = suffix.replace(/^TO?/, '');
    return 5000 + parseInt(numStr, 10);
  }

  // Ares: card_main_A01 -> 6001
  if (/^A\d+$/.test(suffix)) {
    return 6000 + parseInt(suffix.slice(1), 10);
  }

  // Underworld: card_main_U001, UX01, UC01, UP01 -> 7000 + N
  if (/^U/.test(suffix)) {
    const numStr = suffix.replace(/^U[A-Z]*0*/, '');
    const n = parseInt(numStr, 10);
    return Number.isNaN(n) ? null : 7000 + n;
  }

  return null;
}

/**
 * Resolve a card from DOM/bridge identifiers in a localization-safe order.
 *
 * ID resolution comes first for ALL mapped cards (including BGA-numbered
 * corporations 1001..1013 and 1019..1028), so localized display names (e.g.
 * Ukrainian) never break card matching. Name lookup serves as a fallback for
 * unmapped cards/corps or custom IDs.
 */
export function resolveCardFromIdentifiers(
  input: CardIdentifierInput,
  lookups: CardLookupProvider
): Card | null {
  const effectiveId = input.cardId ?? parseElementToCardId(input.elementId);

  if (effectiveId !== null) {
    const byId = lookups.byId(effectiveId);
    if (byId) return byId;
  }

  if (input.cardName) {
    const byName = lookups.byName(input.cardName);
    if (byName) return byName;
  }

  return null;
}

/**
 * Resolve a tableau card element to its canonical English DB name so
 * synergy checks keep working regardless of BGA UI language.
 * Falls back to the raw display name only if the card is unknown to our DB.
 */
export function resolveCanonicalCardName(
  elementId: string,
  displayName: string | null | undefined,
  lookups: CardLookupProvider
): string | null {
  const card = resolveCardFromIdentifiers(
    { elementId, cardName: displayName ?? null },
    lookups
  );
  if (card) return card.name;
  return displayName ?? null;
}
