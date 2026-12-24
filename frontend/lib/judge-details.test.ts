import { describe, expect, it } from '@jest/globals';
import {
  EMPTY_JUDGE_DETAILS,
  judgeDetailsPayload,
  judgeDetailsToForm,
  judgeListText,
  judgeLocation,
  type JudgeDetails,
} from './judge-details';

describe('judge details', () => {
  it('sends a blank box as null and leaves an empty one out of its list', () => {
    expect(judgeDetailsPayload({ ...EMPTY_JUDGE_DETAILS, city: ' Ocala ' })).toEqual({
      city: 'Ocala',
      state: null,
      country: null,
      judge_types: [],
      certifications: [],
    });
  });

  it('sends either list without the other', () => {
    expect(judgeDetailsPayload({ ...EMPTY_JUDGE_DETAILS, judge_types: [' All-around ', ''] })).toMatchObject({
      judge_types: ['All-around'],
      certifications: [],
    });
    expect(judgeDetailsPayload({ ...EMPTY_JUDGE_DETAILS, certifications: ['', 'Reining'] })).toMatchObject({
      judge_types: [],
      certifications: ['Reining'],
    });
  });

  it('survives an edit that changes nothing, whatever is on file', () => {
    const judge = { city: 'Ocala', state: 'FL', country: null, judge_types: ['All-around'], certifications: ['NSBA', 'Reining'] };
    expect(judgeDetailsPayload(judgeDetailsToForm(judge))).toEqual(judge);
    const bare = { city: null, state: null, country: null, judge_types: [], certifications: [] };
    expect(judgeDetailsPayload(judgeDetailsToForm(bare))).toEqual(bare);
  });

  it('prints a list, and nothing for what an older backend sends', () => {
    const judge = { city: null, state: null, country: null, judge_types: ['All-around'], certifications: ['NSBA', 'Reining'] };
    expect(judgeListText(judge, 'judge_types')).toBe('All-around');
    expect(judgeListText(judge, 'certifications')).toBe('NSBA · Reining');
    // The website and the API deploy apart, so a page can be the newer of the two.
    const older = { certifications: [{ judge_type: 'All-around', certification: 'NSBA' }] } as unknown as JudgeDetails;
    expect(judgeListText(older, 'judge_types')).toBe('');
    expect(judgeListText(older, 'certifications')).toBe('');
  });

  it('prints only the parts of the location on file', () => {
    expect(judgeLocation({ city: 'Calgary', state: null, country: 'Canada' })).toBe('Calgary, Canada');
    expect(judgeLocation({ city: null, state: null, country: null })).toBe('');
  });
});
