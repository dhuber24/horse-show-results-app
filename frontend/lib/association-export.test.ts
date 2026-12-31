import { describe, expect, it } from '@jest/globals';
import { classesInNoFile, exportBodies } from './association-export';

describe('exportBodies', () => {
  it('offers the breed association and every sanctioning club', () => {
    expect(exportBodies({ breed_association_code: 'APHA', sanctioning: [{ code: 'NSBA' }, { code: 'WSCA' }] })).toEqual([
      'APHA',
      'NSBA',
      'WSCA',
    ]);
  });

  it('offers every breed association of a show under several, before the clubs', () => {
    const breed = (code: string) => ({ association_id: code, code, name: null, show_number: null, region: null });
    expect(
      exportBodies({
        breed_associations: [breed('APHA'), breed('AQHA')],
        breed_association_code: 'APHA',
        sanctioning: [{ code: 'NSBA' }],
      }),
    ).toEqual(['APHA', 'AQHA', 'NSBA']);
  });

  it('offers nothing for an Open show with no clubs', () => {
    expect(exportBodies({ breed_association_code: null, sanctioning: [] })).toEqual([]);
    expect(exportBodies({})).toEqual([]);
  });

  it('offers an Open show its clubs', () => {
    expect(exportBodies({ breed_association_code: null, sanctioning: [{ code: 'NSBA' }] })).toEqual(['NSBA']);
  });

  it('names a body once', () => {
    expect(exportBodies({ breed_association_code: 'AQHA', sanctioning: [{ code: 'aqha' }, { code: '' }] })).toEqual(['AQHA']);
  });
});

describe('classesInNoFile', () => {
  const [aqha, nsba, open] = [{ association_code: 'AQHA' }, { association_code: 'NSBA' }, { association_code: null }];
  const show = { breed_association_code: 'AQHA', sanctioning: [{ code: 'NSBA' }] };

  it('counts the open classes no club approves', () => {
    expect(classesInNoFile(show, [aqha, nsba, open, open, { association_code: null, sanctioning_codes: ['NSBA'] }])).toBe(2);
    expect(classesInNoFile({ breed_association_code: 'AQHA' }, [aqha, open])).toBe(1);
  });

  it('counts none where a club is sent the whole show', () => {
    expect(classesInNoFile(show, [aqha, open])).toBe(0);
  });
});
