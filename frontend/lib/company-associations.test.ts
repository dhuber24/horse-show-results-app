import { describe, expect, it } from '@jest/globals';

import { listsOf, offeredAssociations, showsLine, type CompanyAssociation } from './company-associations';

const puts = (code: string, offered: boolean): CompanyAssociation => ({
  code,
  name: code,
  association_type: 'breed',
  offered,
  gives_codes: false,
});
const [APHA, NSBA] = [puts('APHA', true), puts('NSBA', true)];
const [AQHA, WSCA] = [puts('AQHA', false), puts('WSCA', false)];

describe('what an organization is offered, by the shows it puts on', () => {
  it('says what shows it puts on, and whose names there are not to pick from yet', () => {
    // The owner's own words, 2026-12-28.
    const below =
      'The Divisions, Events, and Classes configuration below will be used for all shows you put on for this Organization.';
    expect(showsLine([APHA])).toBe(`This organization puts on APHA shows. ${below}`);
    expect(showsLine([WSCA])).toBe(
      `This organization puts on WSCA shows. ${below} GaitDesk does not have WSCA’s divisions, events and classes to pick from yet, so add your own.`,
    );
    expect(showsLine([APHA, AQHA, NSBA, WSCA])).toBe(
      `This organization puts on APHA, AQHA, NSBA and WSCA shows. ${below} GaitDesk does not have AQHA’s and WSCA’s divisions, events and classes to pick from yet, so add your own.`,
    );
  });

  it('says nothing where the question has no answer', () => {
    expect(showsLine([])).toBeNull();
  });

  it('offers only the ones GaitDesk has names for', () => {
    expect(offeredAssociations({ associations: [APHA, AQHA, NSBA] })).toEqual([APHA, NSBA]);
    expect(offeredAssociations({})).toEqual([]);
  });

  it('names one association’s list, and several as yours', () => {
    expect(listsOf(['APHA'])).toBe('APHA’s list');
    expect(listsOf(['APHA', 'NSBA'])).toBe('your associations’ lists');
  });
});
