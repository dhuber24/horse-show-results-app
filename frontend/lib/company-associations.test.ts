import { describe, expect, it } from '@jest/globals';

import { listsOf, offeredAssociations, showsLine, type CompanyAssociation } from './company-associations';

const puts = (
  code: string,
  offered: boolean,
  association_type: CompanyAssociation['association_type'] = 'breed',
): CompanyAssociation => ({
  code,
  name: code,
  association_type,
  offered,
  gives_codes: false,
});
const [APHA, NSBA] = [puts('APHA', true), puts('NSBA', true, 'club')];
const [PTHA, WSCA] = [puts('PtHA', false), puts('WSCA', false, 'club')];

describe('what an organization is offered, by the shows it puts on', () => {
  // The owner's own words, 2026-12-28.
  const below =
    'The Divisions, Events, and Classes configuration below will be used for all shows you put on for this Organization.';
  const starts =
    'Each new show starts with the ones from the breed associations and clubs checked on its Step 1, plus your own. An Open show with no clubs starts with just your own.';

  it('says what shows it puts on, and whose names there are not to pick from yet', () => {
    expect(showsLine([WSCA])).toBe(
      `This organization puts on WSCA shows. ${below} ${starts} GaitDesk does not have WSCA’s divisions, events and classes to pick from yet, so add your own.`,
    );
    const both = showsLine([APHA, PTHA, NSBA, WSCA])!;
    expect(both.startsWith(`This organization puts on APHA, PtHA, NSBA and WSCA shows. ${below} `)).toBe(true);
    expect(
      both.endsWith(
        ' GaitDesk does not have PtHA’s and WSCA’s divisions, events and classes to pick from yet, so add your own.',
      ),
    ).toBe(true);
  });

  it('says what a new show starts with, by its own Step 1', () => {
    expect(showsLine([APHA, NSBA])).toBe(`This organization puts on APHA and NSBA shows. ${below} ${starts}`);
  });

  it('says nothing where the question has no answer', () => {
    expect(showsLine([])).toBeNull();
  });

  it('offers only the ones GaitDesk has names for', () => {
    expect(offeredAssociations({ associations: [APHA, PTHA, NSBA] })).toEqual([APHA, NSBA]);
    expect(offeredAssociations({})).toEqual([]);
  });

  it('names one association’s list, and several as yours', () => {
    expect(listsOf(['APHA'])).toBe('APHA’s list');
    expect(listsOf(['APHA', 'NSBA'])).toBe('your associations’ lists');
  });
});
