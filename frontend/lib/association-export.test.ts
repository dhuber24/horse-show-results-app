import { describe, expect, it } from '@jest/globals';
import { exportBodies } from './association-export';

describe('exportBodies', () => {
  it('offers the breed association and every sanctioning club', () => {
    expect(exportBodies({ breed_association_code: 'APHA', sanctioning: [{ code: 'NSBA' }, { code: 'WSCA' }] })).toEqual([
      'APHA',
      'NSBA',
      'WSCA',
    ]);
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
