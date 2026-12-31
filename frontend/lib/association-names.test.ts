import { describe, expect, it } from '@jest/globals';

import { splitsByWay, type DivisionChoice } from './association-names';

const row = (name: string) => ({ name, age_min: null, age_max: null });
const choice = (splits: string[], ways?: string[][]): DivisionChoice => ({
  ...row('Youth'),
  splits: splits.map(row),
  ways,
});
const named = (groups: { name: string }[][]) => groups.map((group) => group.map((s) => s.name));

describe('the splits of a division that go together', () => {
  it('is all of them where its association splits it one way', () => {
    const apha = choice(['13 & Under', '18 & Under']);
    expect(named(splitsByWay(apha, apha.splits))).toEqual([['13 & Under', '18 & Under']]);
    expect(splitsByWay(apha, [])).toEqual([]);
  });

  it('is each way’s own where there are more, less what the list has already', () => {
    const aqha = choice(
      ['13 & Under', '14-18', '11 & Under', '12-14', '15-18'],
      [
        ['13 & Under', '14-18'],
        ['11 & Under', '12-14', '15-18'],
      ],
    );
    const left = aqha.splits.filter((s) => s.name !== '14-18');
    expect(named(splitsByWay(aqha, left))).toEqual([['13 & Under'], ['11 & Under', '12-14', '15-18']]);
  });

  it('shows each split once, one in no way last and one in two ways with the first', () => {
    const either = choice(
      ['13 & Under', '14-18', '14-15', '16-18', 'Masters'],
      [
        ['13 & Under', '14-18'],
        ['13 & Under', '14-15', '16-18'],
      ],
    );
    expect(named(splitsByWay(either, either.splits))).toEqual([
      ['13 & Under', '14-18'],
      ['14-15', '16-18'],
      ['Masters'],
    ]);
  });
});
