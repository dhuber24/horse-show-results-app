/**
 * How a published fee schedule reads.
 *
 * The grouping is the only thing standing between an exhibitor and a column of
 * amounts they cannot tell apart — a bag of shavings they order, a per-judge
 * assessment that simply arrives, and a stall-cleanout penalty the app never
 * charges anybody all look identical as "$25 (per …)". The cases below are the
 * ones where getting it wrong would put a fee under a heading that lies about
 * whether the exhibitor controls it.
 */
// Globals are imported rather than declared ambiently: `tsconfig.json` includes
// `**/*.ts`, so this file is type-checked by `npm run type-check`, and
// importing from `@jest/globals` keeps that passing without adding
// `@types/jest` to the dependency tree.
import { describe, expect, it } from '@jest/globals';

import type { ShowBreed } from './show-breed-association';
import {
  ALL_DAY_FEE_UNITS,
  AUTOMATIC_FEE_UNITS,
  CLASS_FEE_EDITOR_UNITS,
  CLASS_PRICE_UNITS,
  CLUB_SANCTION_UNITS,
  FEE_GROUPS,
  RESERVABLE_FEE_UNITS,
  UNIT_LABEL,
  canHaveEarlyRate,
  canHaveMinimumQuantity,
  chargesNobody,
  classPrice,
  classPriceJudges,
  groupFees,
  isClubSanctionUnit,
  judgesOfClasses,
  offersClassList,
} from './fee-units';

const fee = (unit: string, id = unit) => ({ id, unit });

function headingOf(unit: string): string | undefined {
  return groupFees([fee(unit)])[0]?.heading;
}

describe('groupFees', () => {
  it('puts the units an exhibitor books under the headings they book them by', () => {
    expect(headingOf('per_stall')).toBe('Stalls & bedding');
    expect(headingOf('per_bag')).toBe('Stalls & bedding');
  });

  it('keeps all three camping units under one heading', () => {
    // per_night, per_day and per_show are three ways a venue prices the same
    // spot, not three products. Splitting them files a $60-for-the-weekend
    // hook-up away from the nightly rate, where nobody looking for camping
    // finds it.
    for (const unit of ['per_night', 'per_day', 'per_show']) {
      expect(headingOf(unit)).toBe('Camping & hook-ups');
    }
  });

  it('separates what arrives automatically from what you order', () => {
    for (const unit of [
      'per_exhibitor',
      'per_horse',
      'per_judge_per_horse',
      'per_judge_per_exhibitor',
      'per_judge_per_entry',
      'per_entry',
    ]) {
      expect(headingOf(unit)).toBe('Added to every entry');
    }
  });

  it('files the units that bill nobody as published prices', () => {
    // `flat`, `per_class_per_horse` and `percent_of_entry` are in no billing
    // family — see the `build_bill` Sharp Edge. Printing them beside the
    // automatic charges would read as a bill.
    for (const unit of ['flat', 'per_class_per_horse', 'percent_of_entry']) {
      expect(headingOf(unit)).toBe('Other charges');
    }
  });

  it('does not lose a unit it has never heard of', () => {
    // A show publishes what it publishes. A fee that vanishes from the schedule
    // is worse than one under an imperfect heading, because somebody is still
    // going to be asked for it at the desk.
    expect(headingOf('per_fortnight_of_rain')).toBe('Other charges');
  });

  it('drops the groups a show has nothing in', () => {
    const groups = groupFees([fee('per_stall'), fee('per_bag')]);

    expect(groups).toHaveLength(1);
    expect(groups[0].fees).toHaveLength(2);
  });

  it('returns nothing at all for a show with no fees', () => {
    expect(groupFees([])).toEqual([]);
  });

  it('gives every group a note saying whether the amounts are the readers to control', () => {
    for (const group of FEE_GROUPS) {
      expect(group.note.length).toBeGreaterThan(0);
    }
  });
});

describe('CLUB_SANCTION_UNITS', () => {
  it('offers per class first — what every club charged before it had a choice', () => {
    expect(CLUB_SANCTION_UNITS[0]).toBe('per_entry');
  });

  it('leaves out the breed body\'s own per-entry assessment', () => {
    // `per_judge_per_entry` is APHA SC-125.B and its kin: a levy the breed
    // association makes the show collect, which lives in the show's own fee
    // catalog. A club billing per class entered is `per_entry` here.
    expect(isClubSanctionUnit('per_judge_per_entry')).toBe(false);
  });

  it('offers nothing an exhibitor books or the app cannot bill', () => {
    // Every club unit is charged from what somebody entered. A reservable unit
    // (a stall, a bag) or `flat` would be a rate with nothing to multiply.
    for (const unit of ['per_stall', 'per_bag', 'per_night', 'flat', 'percent_of_entry']) {
      expect(isClubSanctionUnit(unit)).toBe(false);
    }
  });

  it('has a label for every unit it offers', () => {
    // The picker renders `unitLabel`, and a unit with no label falls back to
    // its column value — "per judge per horse" in a list that says "per judge,
    // per horse" everywhere else.
    for (const unit of CLUB_SANCTION_UNITS) {
      expect(UNIT_LABEL[unit]).toBeTruthy();
    }
  });
});

describe('canHaveEarlyRate', () => {
  it('allows an early rate on a stall or a camping line', () => {
    for (const unit of ['per_stall', 'per_night', 'per_day', 'per_show']) {
      expect(canHaveEarlyRate(unit)).toBe(true);
    }
  });

  it('refuses one on bedding — there is no reserve-early convention for a bag count', () => {
    expect(canHaveEarlyRate('per_bag')).toBe(false);
  });

  it('refuses one on a unit that is not reservable at all', () => {
    expect(canHaveEarlyRate('per_horse')).toBe(false);
  });
});

describe('canHaveMinimumQuantity', () => {
  it('allows a minimum on bedding — a real venue policy about the grounds', () => {
    expect(canHaveMinimumQuantity('per_bag')).toBe(true);
  });

  it('refuses one on a stall count or a camping line', () => {
    for (const unit of ['per_stall', 'per_night', 'per_day', 'per_show']) {
      expect(canHaveMinimumQuantity(unit)).toBe(false);
    }
  });
});

describe('offersClassList', () => {
  it('offers a class list on every unit quoted per class', () => {
    for (const unit of ['per_entry', 'per_judge_per_entry', 'per_class_per_horse']) {
      expect(offersClassList(unit)).toBe(true);
    }
  });

  it('matches the units whose label says "per class", and no others', () => {
    // The rule is stated to managers in those words, so the list and the
    // labels must not drift apart.
    const labelled = Object.entries(UNIT_LABEL)
      .filter(([, label]) => label.includes('per class'))
      .map(([unit]) => unit)
      .sort();
    expect(labelled).toEqual(['per_class_per_horse', 'per_entry', 'per_judge_per_entry']);
  });

  it('does not offer one on a charge about the horse or the person', () => {
    for (const unit of ['per_horse', 'per_exhibitor', 'per_judge_per_horse', 'per_judge_per_exhibitor']) {
      expect(offersClassList(unit)).toBe(false);
    }
  });
});

describe('chargesNobody', () => {
  it('is true of the units that only print on the show bill', () => {
    // The withdrawn per-class-per-horse unit offers a class list, which reads
    // like pricing those classes — the row has to say nothing is charged.
    expect(chargesNobody('per_class_per_horse')).toBe(true);
    expect(chargesNobody('flat')).toBe(true);
    expect(chargesNobody('percent_of_entry')).toBe(true);
  });

  it('is false of everything that bills, a per-class fee included', () => {
    expect(chargesNobody('per_entry')).toBe(false);
    for (const unit of [...AUTOMATIC_FEE_UNITS, ...RESERVABLE_FEE_UNITS]) {
      expect(chargesNobody(unit)).toBe(false);
    }
  });

  it('splits the Show Fees step into charges and show-bill text, with nothing in between', () => {
    const shown = CLASS_FEE_EDITOR_UNITS.filter(chargesNobody).sort();
    expect(shown).toEqual(['per_class_per_horse']);
  });
});

describe('All Day fees (migration 186)', () => {
  it('bills — it caps class entry fees rather than printing on the show bill only', () => {
    for (const unit of ALL_DAY_FEE_UNITS) {
      expect(chargesNobody(unit)).toBe(false);
    }
  });

  it('offers a class list, so breed and All-Breed classes can each have their own', () => {
    for (const unit of ALL_DAY_FEE_UNITS) {
      expect(offersClassList(unit)).toBe(true);
    }
  });

  it('is offered in the Show Fees step', () => {
    for (const unit of ALL_DAY_FEE_UNITS) {
      expect(CLASS_FEE_EDITOR_UNITS as readonly string[]).toContain(unit);
    }
  });

  it('is published under a heading of its own, not with the charges added to every entry', () => {
    for (const unit of ALL_DAY_FEE_UNITS) {
      expect(headingOf(unit)).toBe('All Day fees');
    }
  });
});

describe("a class's own price", () => {
  it('has every unit a club’s fee has, and so much for each judge', () => {
    expect([...CLASS_PRICE_UNITS].sort()).toEqual([...CLUB_SANCTION_UNITS, 'per_judge_per_entry'].sort());
  });

  it('says what it is charged per, except where every entry pays it', () => {
    expect(classPrice(3600)).toBe('$36.00');
    expect(classPrice(3600, 'per_entry')).toBe('$36.00');
    expect(classPrice(900, 'per_judge_per_entry')).toBe('$9.00 per judge, per class');
    expect(classPrice(120000, 'per_horse')).toBe('$1,200.00 per horse');
  });
});

describe("the judges a show's own per-judge fee counts", () => {
  const under = (...codes: string[]) => ({
    breed_associations: codes.map(
      (code): ShowBreed => ({ association_id: code, code, name: null, show_number: null, region: null }),
    ),
  });
  const judge = (...codes: string[]) => ({ associations: codes.map((code) => ({ id: code, code })) });

  const cls = (association_code: string | null, more = {}) => ({ association_code, ...more });
  const EVERY = (count: number) => [{ whose: null, count, code: null }];

  it('is the ones carded with its association, or the whole panel at an Open show', () => {
    const panel = [judge('APHA'), judge('APHA', 'WSCA'), judge('WSCA')];
    expect(judgesOfClasses(panel, under('APHA'), [cls('APHA')])).toEqual(EVERY(2));
    expect(judgesOfClasses(panel, under(), [cls(null)])).toEqual(EVERY(3));
    // Nobody carded with it: the whole panel, rather than a fee that charges nobody.
    expect(judgesOfClasses(panel, under('PtHA'), [cls('PtHA')])).toEqual(EVERY(3));
    expect(judgesOfClasses([], under('APHA', 'AQHA'), [cls('APHA'), cls('AQHA')])).toEqual(EVERY(0));
  });

  it("are its association's for a class's own price, or those of a club that approves an open one", () => {
    const show = { ...under('APHA', 'AQHA'), sanctioning: [{ association_id: 'WSCA', code: 'WSCA' }] };
    const panel = [judge('APHA'), judge('APHA', 'WSCA'), judge('AQHA')];
    const approved = (association_code: string | null, ...sanctioning_codes: string[]) =>
      cls(association_code, { sanctioning_codes });
    expect(
      classPriceJudges(panel, show, [
        cls('APHA'),
        // Approved by a club as well, it is still AQHA's class.
        approved('AQHA', 'WSCA'),
        cls(null),
        approved(null, 'WSCA'),
        // A club that cards nobody: every judge judges its classes.
        approved(null, 'WSCA', 'MNSPHC'),
        // The show no longer runs under it.
        cls('PtHA'),
      ]),
    ).toEqual({
      APHA: { count: 2, code: 'APHA' },
      AQHA: { count: 1, code: 'AQHA' },
      '': { count: 3, code: null },
      WSCA: { count: 1, code: 'WSCA' },
      'MNSPHC, WSCA': { count: 3, code: null },
      PtHA: { count: 3, code: null },
    });
  });

  it("is each association's own for its classes, and the whole panel for an open one", () => {
    const panel = [judge('APHA'), judge('APHA'), judge('AQHA')];
    const [apha, aqha, open] = [
      { whose: 'APHA', count: 2, code: 'APHA' },
      { whose: 'AQHA', count: 1, code: 'AQHA' },
      { whose: 'open', count: 3, code: null },
    ];
    const of = (...codes: (string | null)[]) =>
      judgesOfClasses(
        panel,
        under('APHA', 'AQHA'),
        codes.map((code) => cls(code)),
      );
    expect(of('AQHA', 'APHA')).toEqual([apha, aqha]);
    expect(of(null, 'APHA', 'AQHA')).toEqual([apha, aqha, open]);
    expect(of('APHA', null)).toEqual([apha, open]);
    expect(of('AQHA')).toEqual(EVERY(1));
    // As many of each, and not the same ones: still two.
    expect(judgesOfClasses([judge('APHA'), judge('AQHA')], under('APHA', 'AQHA'), [])).toHaveLength(2);
  });

  it('goes by the breed associations until there are classes', () => {
    const panel = [judge('APHA'), judge()];
    expect(judgesOfClasses(panel, under('APHA', 'AQHA'), [])).toEqual([
      { whose: 'APHA', count: 1, code: 'APHA' },
      { whose: 'AQHA', count: 2, code: null },
    ]);
    expect(judgesOfClasses(panel, under(), [])).toEqual(EVERY(2));
  });

  it('leaves out the classes its fees do not reach', () => {
    const panel = [judge('APHA'), judge('NSBA')];
    const show = { ...under('APHA'), sanctioning: [{ association_id: 'NSBA', code: 'NSBA' }] };
    const others = [
      cls('NSBA', { sanctioning_codes: ['NSBA'] }),
      cls(null, { is_futurity_class: true }),
      cls(null, { is_free: true }),
    ];
    expect(judgesOfClasses(panel, show, [cls('APHA'), ...others])).toEqual(EVERY(1));
  });

  it('is one count where every association has the same judges', () => {
    const both = [judge('APHA', 'AQHA'), judge('APHA', 'AQHA')];
    expect(judgesOfClasses(both, under('APHA', 'AQHA'), [cls('APHA'), cls('AQHA'), cls(null)])).toEqual(EVERY(2));
  });
});
