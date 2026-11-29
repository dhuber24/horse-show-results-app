import { describe, expect, it } from '@jest/globals';

import { matchRank, type PickerOption } from './SearchPicker';

const dan: PickerOption = { id: 'd', label: 'Dan Huber', numbers: [42, 7], hint: 'Fancy Gun · Sonny' };
const ann: PickerOption = { id: 'a', label: 'Ann Danby', numbers: [410] };

describe('matchRank', () => {
  it('finds by a back number, with or without the #', () => {
    expect(matchRank(dan, '42')).toBe(2);
    expect(matchRank(dan, '#7')).toBe(2);
    expect(matchRank(ann, '42')).toBe(-1);
  });

  it('keeps a number found while it is still being typed', () => {
    expect(matchRank(dan, '4')).toBe(0);
    expect(matchRank(ann, '4')).toBe(0);
  });

  it('needs every word to match, name and number together', () => {
    expect(matchRank(dan, '42 dan')).toBe(2);
    expect(matchRank(ann, '410 dan')).toBe(2);
    expect(matchRank(dan, '42 ann')).toBe(-1);
  });

  it('ranks a name that starts with the query above one that only contains it', () => {
    expect(matchRank(dan, 'dan')).toBe(1);
    expect(matchRank(ann, 'dan')).toBe(0);
  });

  it('finds by the hint line, such as their horses', () => {
    expect(matchRank(dan, 'sonny')).toBe(0);
    expect(matchRank(ann, 'sonny')).toBe(-1);
  });
});
