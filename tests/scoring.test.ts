import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreCard, scoreCards } from '../src/scoring/context-scorer.js';
import { getCardById } from '../src/data/cards.js';
import { GamePhase, GameState, PlayerState, Tag } from '../src/types';

function makeTags(overrides: Partial<Record<Tag, number>> = {}): Record<Tag, number> {
  const base = {} as Record<Tag, number>;
  for (const tag of Object.values(Tag)) base[tag] = 0;
  return { ...base, ...overrides };
}

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    corporation: null,
    mc: 20,
    mcProduction: 0,
    steel: 0,
    steelProduction: 0,
    titanium: 0,
    titaniumProduction: 0,
    energy: 0,
    energyProduction: 0,
    heat: 0,
    heatProduction: 0,
    plants: 0,
    plantProduction: 0,
    terraformRating: 20,
    tags: makeTags(),
    playedCards: [],
    cities: 0,
    greeneries: 0,
    ...overrides,
  };
}

describe('scoring: context-scorer', () => {
  it('suppresses affordability penalties during corporation_select', () => {
    const kelp = getCardById(55)!;
    const game: GameState = {
      generation: 1,
      phase: GamePhase.CorporationSelect,
      temperature: -30,
      oxygen: 0,
      oceansPlaced: 0,
    };
    const player = makePlayer({ mc: 0 });
    const result = scoreCard(kelp, game, player);
    const afford = result.modifiers.find((m) => m.name === 'Affordability');
    assert.ok(afford);
    assert.equal(afford.value, 0);
    assert.ok(Array.isArray(result.synergies));
  });

  it('applies BGA invalidPrereq penalty in Action phase but ignores it in Draft phase', () => {
    const kelp = getCardById(55)!;
    const player = makePlayer({ bgaInvalidPrereq: { [kelp.id]: true } });

    const actionRes = scoreCard(
      kelp,
      { generation: 2, phase: GamePhase.Action, temperature: -28, oxygen: 1, oceansPlaced: 0 },
      player
    );
    const draftRes = scoreCard(
      kelp,
      { generation: 2, phase: GamePhase.Draft, temperature: -28, oxygen: 1, oceansPlaced: 0 },
      player
    );

    assert.equal(actionRes.modifiers.find((m) => m.name === 'Requirements')?.value, -30);
    assert.notEqual(draftRes.modifiers.find((m) => m.name === 'Requirements')?.value, -30);
  });

  it('clamps contextScore to [0, 100] and sorts scoreCards descending', () => {
    const cards = [getCardById(1003)!, getCardById(55)!, getCardById(2031)!].filter(Boolean);
    const game: GameState = {
      generation: 1,
      phase: GamePhase.CorporationSelect,
      temperature: -30,
      oxygen: 0,
      oceansPlaced: 0,
    };
    const results = scoreCards(cards, game, makePlayer());
    assert.ok(results.length >= 2);
    for (let i = 0; i < results.length; i++) {
      assert.ok(results[i].contextScore >= 0 && results[i].contextScore <= 100);
      if (i > 0) {
        assert.ok(results[i - 1].contextScore >= results[i].contextScore);
      }
    }
  });
});
