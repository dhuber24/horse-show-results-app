import { describe, expect, it } from '@jest/globals';
import {
  EMPTY_JUDGE_DETAILS,
  certificationLabel,
  judgeDetailsPayload,
  judgeDetailsProblem,
  judgeDetailsToForm,
  judgeLocation,
  judgeMatches,
} from './judge-details';

describe('judge details', () => {
  it('sends a blank box as null and leaves out a blank line', () => {
    expect(judgeDetailsPayload({ ...EMPTY_JUDGE_DETAILS, city: ' Ocala ' })).toEqual({
      city: 'Ocala',
      state: null,
      country: null,
      certifications: [],
    });
  });

  it('survives an edit that changes nothing, every certification with it', () => {
    const judge = {
      city: 'Ocala',
      state: 'FL',
      country: null,
      certifications: [
        { judge_type: 'All-around', certification: null },
        { judge_type: 'Specialized', certification: 'Reining' },
      ],
    };
    expect(judgeDetailsPayload(judgeDetailsToForm(judge))).toEqual(judge);
  });

  it('asks for a type where only the certification was typed', () => {
    const line = { judge_type: ' ', certification: 'Reining' };
    expect(judgeDetailsProblem({ ...EMPTY_JUDGE_DETAILS, certifications: [line] })).not.toBeNull();
    expect(judgeDetailsProblem(EMPTY_JUDGE_DETAILS)).toBeNull();
  });

  it('prints only the parts of the location on file', () => {
    expect(judgeLocation({ city: 'Calgary', state: null, country: 'Canada' })).toBe('Calgary, Canada');
    expect(judgeLocation({ city: null, state: null, country: null })).toBe('');
  });

  it('prints a type the directory repeats once', () => {
    expect(certificationLabel({ judge_type: 'Specialized', certification: 'Reining' })).toBe('Specialized: Reining');
    expect(certificationLabel({ judge_type: 'All-around', certification: null })).toBe('All-around');
    expect(
      certificationLabel({ judge_type: 'Versatility Ranch Horse', certification: 'Versatility Ranch Horse' }),
    ).toBe('Versatility Ranch Horse');
  });
});

describe('judgeMatches', () => {
  const judge = {
    first_name: 'ALLEN R',
    last_name: 'MITCHELS',
    email: 'allen@example.com',
    phone: '(219) 555-0110',
    city: 'SÃO PAULO',
    state: null,
    country: 'BRAZIL',
    user_email: null,
    certifications: [{ judge_type: 'Specialized', certification: 'Reining' }],
    associations: [{ code: 'AQHA', name: 'American Quarter Horse Association' }],
  };

  it.each([
    '',
    '  ',
    'mitch',
    'mitchels allen',
    'allen mitchels',
    'ALLEN@example',
    'sao paulo',
    'reining brazil',
    'aqha',
    '2195550110',
    '219-555',
    '(219) 555-0110',
  ])('finds the judge by "%s"', (query) => {
    expect(judgeMatches(judge, query)).toBe(true);
  });

  it.each(['mitchels bob', 'cutting', '2195550199', 'r2195550110'])('does not find them by "%s"', (query) => {
    expect(judgeMatches(judge, query)).toBe(false);
  });
});
