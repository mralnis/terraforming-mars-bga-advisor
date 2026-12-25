import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTooltipPayload,
  computeTooltipPosition,
} from '../src/shared/tooltip-model.js';
import { ScoringResult } from '../src/types';

const sampleResult: ScoringResult = {
  cardId: 55,
  cardName: 'Kelp Farming',
  localizedName: 'Вирощування ламінарії',
  tier: 'S',
  baseScore: 87,
  contextScore: 98,
  reasoning: 'Strong plant production engine with VP.',
  synergies: ['Ecology Experts', 'Arctic Algae', 'Insects', 'EcoLine', 'Extra Ignored'],
  modifiers: [
    { name: 'Timing', value: 8, reason: 'Good timing for this generation' },
    { name: 'Tag synergy', value: 3, reason: 'Synergy: 2x plant' },
    { name: 'Affordability', value: 0, reason: 'Affordable' },
    { name: 'Requirements', value: -2, reason: 'Close to ocean threshold' },
  ],
};

describe('tooltip-model: buildTooltipPayload', () => {
  it('returns null when showTooltips is false, enabled is false, or prefs are missing', () => {
    assert.equal(buildTooltipPayload(sampleResult, { enabled: true, showTooltips: false }), null);
    assert.equal(buildTooltipPayload(sampleResult, { enabled: false, showTooltips: true }), null);
    assert.equal(buildTooltipPayload(sampleResult, null), null);
    assert.equal(buildTooltipPayload(sampleResult, undefined), null);
  });

  it('builds a full breakdown payload when showTooltips is true', () => {
    const payload = buildTooltipPayload(sampleResult, { enabled: true, showTooltips: true });
    assert.ok(payload);
    assert.equal(payload.cardId, 55);
    assert.equal(payload.cardName, 'Kelp Farming');
    assert.equal(payload.localizedName, 'Вирощування ламінарії');
    assert.equal(payload.tier, 'S');
    assert.equal(payload.baseScore, 87);
    assert.equal(payload.contextScore, 98);
    assert.equal(payload.totalDelta, 11);
    assert.equal(payload.formattedDelta, '+11');
    assert.equal(payload.reasoning, 'Strong plant production engine with VP.');
    assert.deepEqual(payload.synergies, ['Ecology Experts', 'Arctic Algae', 'Insects', 'EcoLine']);
    assert.equal(payload.modifiers.length, 3); // zero-value modifier filtered out
    assert.deepEqual(payload.modifiers[0], {
      name: 'Timing',
      value: 8,
      formattedValue: '+8',
      reason: 'Good timing for this generation',
      polarity: 'positive',
    });
    assert.deepEqual(payload.modifiers[2], {
      name: 'Requirements',
      value: -2,
      formattedValue: '-2',
      reason: 'Close to ocean threshold',
      polarity: 'negative',
    });
    assert.equal(payload.neutralModifierSummary, undefined);
  });

  it('omits localizedName when it matches cardName and provides neutral summary when all modifiers are 0', () => {
    const neutralResult: ScoringResult = {
      cardId: 1003,
      cardName: 'EcoLine',
      localizedName: 'ecoline',
      tier: 'A',
      baseScore: 86,
      contextScore: 86,
      modifiers: [{ name: 'Affordability', value: 0, reason: 'Corporation' }],
    };

    const payload = buildTooltipPayload(neutralResult, { enabled: true, showTooltips: true });
    assert.ok(payload);
    assert.equal(payload.localizedName, undefined);
    assert.equal(payload.formattedDelta, '0');
    assert.equal(payload.modifiers.length, 0);
    assert.equal(payload.neutralModifierSummary, 'No contextual adjustments for current state');
  });
});

describe('tooltip-model: computeTooltipPosition', () => {
  const tooltipSize = { width: 280, height: 140 };
  const viewport = { width: 1280, height: 720 };

  it('places tooltip centered above badge when space allows', () => {
    const pos = computeTooltipPosition(
      { left: 500, top: 400, right: 560, bottom: 420, width: 60, height: 20 },
      tooltipSize,
      viewport
    );
    assert.equal(pos.placement, 'above');
    assert.equal(pos.left, 390);
    assert.equal(pos.top, 252);
  });

  it('flips below badge when near the top of the viewport', () => {
    const pos = computeTooltipPosition(
      { left: 500, top: 40, right: 560, bottom: 60, width: 60, height: 20 },
      tooltipSize,
      viewport
    );
    assert.equal(pos.placement, 'below');
    assert.equal(pos.top, 68);
  });

  it('clamps horizontally inside left and right viewport margins', () => {
    const leftEdge = computeTooltipPosition(
      { left: 4, top: 400, right: 54, bottom: 420, width: 50, height: 20 },
      tooltipSize,
      viewport
    );
    assert.equal(leftEdge.left, 8);

    const rightEdge = computeTooltipPosition(
      { left: 1220, top: 400, right: 1270, bottom: 420, width: 50, height: 20 },
      tooltipSize,
      viewport
    );
    assert.equal(rightEdge.left, 992);
  });
});
