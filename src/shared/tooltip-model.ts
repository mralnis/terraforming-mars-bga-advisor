import { Preferences, ScoringResult, Tier } from '../types';

/**
 * Pure tooltip payload formatting and viewport-clamped positioning math.
 * Zero DOM dependencies so it can be unit tested directly in Node.
 */

export interface TooltipModifierRow {
  name: string;
  value: number;
  formattedValue: string;
  reason: string;
  polarity: 'positive' | 'negative' | 'neutral';
}

export interface TooltipPayload {
  cardId: number;
  cardName: string;
  localizedName?: string;
  tier: Tier;
  baseScore: number;
  contextScore: number;
  totalDelta: number;
  formattedDelta: string;
  reasoning?: string;
  synergies: string[];
  modifiers: TooltipModifierRow[];
  neutralModifierSummary?: string;
}

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SizeLike {
  width: number;
  height: number;
}

export interface Point {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

function formatSigned(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

/**
 * Format a ScoringResult into a view-ready tooltip payload.
 * Returns null when the extension or tooltips are disabled.
 */
export function buildTooltipPayload(
  result: ScoringResult,
  prefs: Pick<Preferences, 'enabled' | 'showTooltips'> | null | undefined
): TooltipPayload | null {
  if (!prefs?.enabled || !prefs.showTooltips) return null;

  const totalDelta = result.contextScore - result.baseScore;
  const modifiers: TooltipModifierRow[] = result.modifiers
    .filter((m) => m.value !== 0)
    .map((m) => ({
      name: m.name,
      value: m.value,
      formattedValue: formatSigned(m.value),
      reason: m.reason,
      polarity: m.value > 0 ? 'positive' : m.value < 0 ? 'negative' : 'neutral',
    }));

  const rawLocalized = result.localizedName?.trim();
  const localizedName =
    rawLocalized && rawLocalized.toLowerCase() !== result.cardName.trim().toLowerCase()
      ? rawLocalized
      : undefined;

  const rawReasoning = result.reasoning?.trim();
  const reasoning = rawReasoning ? rawReasoning : undefined;

  const synergies = (result.synergies ?? []).filter(Boolean).slice(0, 4);

  return {
    cardId: result.cardId,
    cardName: result.cardName,
    localizedName,
    tier: result.tier,
    baseScore: result.baseScore,
    contextScore: result.contextScore,
    totalDelta,
    formattedDelta: formatSigned(totalDelta),
    reasoning,
    synergies,
    modifiers,
    neutralModifierSummary:
      modifiers.length === 0 ? 'No contextual adjustments for current state' : undefined,
  };
}

/**
 * Compute viewport-clamped tooltip position relative to a badge rect.
 * Prefers placing the tooltip centered above the badge; flips below when
 * there isn't enough room above.
 */
export function computeTooltipPosition(
  anchor: RectLike,
  tooltip: SizeLike,
  viewport: SizeLike,
  options?: { gap?: number; margin?: number }
): Point {
  const gap = options?.gap ?? 8;
  const margin = options?.margin ?? 8;

  const preferredLeft = anchor.left + anchor.width / 2 - tooltip.width / 2;
  const maxLeft = Math.max(margin, viewport.width - tooltip.width - margin);
  const left = Math.min(Math.max(preferredLeft, margin), maxLeft);

  const aboveTop = anchor.top - tooltip.height - gap;
  const belowTop = anchor.bottom + gap;

  let placement: 'above' | 'below' = 'above';
  let top = aboveTop;

  if (aboveTop < margin && belowTop + tooltip.height <= viewport.height - margin) {
    placement = 'below';
    top = belowTop;
  } else if (aboveTop < margin) {
    // Neither side fits completely — pick whichever side has more space
    const spaceAbove = anchor.top - margin;
    const spaceBelow = viewport.height - margin - anchor.bottom;
    if (spaceBelow > spaceAbove) {
      placement = 'below';
      top = Math.min(belowTop, Math.max(margin, viewport.height - tooltip.height - margin));
    } else {
      top = margin;
    }
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    placement,
  };
}
