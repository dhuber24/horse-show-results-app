/**
 * The screen's half of the card rule. `cardStanding` is the only real logic
 * here — everything else is a lookup — and the thing worth pinning about it is
 * that it warns *before* the card runs out. A card is renewed annually, so a
 * warning that first appeared on 31 December would be one nobody could act on.
 */
// Globals are imported rather than declared ambiently: `tsconfig.json` includes
// `**/*.ts`, so these files are type-checked by `npm run type-check`, and
// importing from `@jest/globals` keeps that passing without adding
// `@types/jest` to the dependency tree.
import { describe, expect, it } from '@jest/globals';

import { cardExpiry, cardKindKey, cardKindLabel, cardStanding } from './competition-cards';

describe('cardExpiry', () => {
  it('is the last day of the card year', () => {
    expect(cardExpiry(2026)).toBe('2026-12-31');
  });
});

describe('cardStanding', () => {
  it('reads a card for a year already gone as expired', () => {
    expect(cardStanding(2025, new Date(2026, 0, 1))).toBe('expired');
  });

  it('reads a card bought ahead as current', () => {
    // Renewing in December is the normal case; a 2027 card is not "expiring".
    expect(cardStanding(2027, new Date(2026, 11, 15))).toBe('current');
  });

  it('warns through the last two months of the card year', () => {
    expect(cardStanding(2026, new Date(2026, 9, 31))).toBe('current');
    expect(cardStanding(2026, new Date(2026, 10, 1))).toBe('expiring');
    expect(cardStanding(2026, new Date(2026, 11, 31))).toBe('expiring');
  });

  it('still calls this year’s card current in the spring', () => {
    expect(cardStanding(2026, new Date(2026, 3, 12))).toBe('current');
  });
});

describe('cardKindLabel', () => {
  it('reads a kind as it was typed', () => {
    expect(cardKindLabel('Novice Amateur')).toBe('Novice Amateur');
    expect(cardKindLabel('Walk-Trot 11-18')).toBe('Walk-Trot 11-18');
  });

  it('reads a code filed before migration 225 as words', () => {
    expect(cardKindLabel('NOVICE_AMATEUR')).toBe('Novice Amateur');
    expect(cardKindLabel('YOUTH_WALK_TROT_11_18')).toBe('Youth Walk Trot 11 18');
  });
});

describe('cardKindKey', () => {
  it('is one card however it was typed', () => {
    expect(cardKindKey('Novice Amateur')).toBe(cardKindKey('NOVICE_AMATEUR'));
    expect(cardKindKey(' novice  amateur ')).toBe(cardKindKey('Novice-Amateur'));
    expect(cardKindKey(null)).toBe('');
  });
});
