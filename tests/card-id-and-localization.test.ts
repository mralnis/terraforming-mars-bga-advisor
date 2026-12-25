import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseElementToCardId,
  resolveCanonicalCardName,
  resolveCardFromIdentifiers,
} from '../src/shared/card-id.js';
import { getCardById, getCardByName } from '../src/data/cards.js';
import { playedCardSynergyModifier } from '../src/scoring/synergy-engine.js';
import { CardEvaluation } from '../src/types';

const lookups = { byId: getCardById, byName: getCardByName };

describe('card-id: parseElementToCardId', () => {
  it('parses all BGA card element prefixes accurately', () => {
    assert.equal(parseElementToCardId('card_main_159'), 159);
    assert.equal(parseElementToCardId('card_main_P36'), 2036);
    assert.equal(parseElementToCardId('card_prelude_P02'), 2002);
    assert.equal(parseElementToCardId('card_main_PC01'), 2501);
    assert.equal(parseElementToCardId('card_main_C05'), 3005);
    assert.equal(parseElementToCardId('card_main_X01'), 4001);
    assert.equal(parseElementToCardId('card_main_X-1'), 4101);
    assert.equal(parseElementToCardId('card_main_XC02'), 4502);
    assert.equal(parseElementToCardId('card_main_T01'), 5001);
    assert.equal(parseElementToCardId('card_main_TO4'), 5004);
    assert.equal(parseElementToCardId('card_main_A01'), 6001);
    assert.equal(parseElementToCardId('card_main_U001'), 7001);
    assert.equal(parseElementToCardId('card_corp_3'), 1003);
  });

  it('ignores reference copies, tooltip clones, standard projects, and colony tiles', () => {
    assert.equal(parseElementToCardId('card_main_51_help'), null);
    assert.equal(parseElementToCardId('card_main_51_tt'), null);
    assert.equal(parseElementToCardId('card_stanproj_1'), null);
    assert.equal(parseElementToCardId('card_colo_5'), null);
  });
});

describe('localization: Ukrainian BGA card names', () => {
  it('returns undefined from getCardByName for non-Latin localized text instead of matching empty key', () => {
    assert.equal(getCardByName('Еколайн'), undefined);
    assert.equal(getCardByName('Вирощування ламінарії'), undefined);
    assert.equal(getCardByName('   '), undefined);
  });

  it('resolves Ukrainian project, prelude, and corporation cards via element ID', () => {
    const project = resolveCardFromIdentifiers(
      { elementId: 'card_main_55', cardName: 'Вирощування ламінарії' },
      lookups
    );
    assert.ok(project);
    assert.equal(project.id, 55);
    assert.equal(project.name, 'Kelp Farming');

    const corp = resolveCardFromIdentifiers(
      { elementId: 'card_corp_3', cardName: 'Еколайн' },
      lookups
    );
    assert.ok(corp);
    assert.equal(corp.id, 1003);
    assert.equal(corp.name, 'EcoLine');

    const prelude = resolveCardFromIdentifiers(
      { elementId: 'card_prelude_P02', cardName: 'Аквіферні турбіни' },
      lookups
    );
    assert.ok(prelude);
    assert.equal(prelude.id, 2002);
    assert.equal(prelude.name, 'Aquifer Turbines');
  });

  it('falls back to English name lookup when an ID is unmapped', () => {
    const corp = resolveCardFromIdentifiers(
      { elementId: 'card_corp_999', cardName: 'CrediCor' },
      lookups
    );
    assert.ok(corp);
    assert.equal(corp.name, 'CrediCor');
  });

  it('resolves tableau cards to canonical English names even with Ukrainian bridge names', () => {
    assert.equal(
      resolveCanonicalCardName('card_corp_3', 'Еколайн', lookups),
      'EcoLine'
    );
    assert.equal(
      resolveCanonicalCardName('card_main_55', 'Вирощування ламінарії', lookups),
      'Kelp Farming'
    );
  });

  it('does not trigger false-positive synergies for non-Latin strings normalizing to empty', () => {
    const evaluation: CardEvaluation = {
      cardId: 55,
      name: 'Kelp Farming',
      tier: 'A',
      baseScore: 87,
      reasoning: '',
      synergies: ['Arctic Algae', 'Тест'],
      timingBias: 0,
      tagSynergyWeights: {},
    };

    const result = playedCardSynergyModifier(evaluation, ['Еколайн', 'Невідома карта']);
    assert.equal(result.value, 0);
  });
});
