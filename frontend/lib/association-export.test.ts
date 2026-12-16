import { describe, expect, it } from '@jest/globals';
import { exportBodies } from './association-export';

describe('exportBodies', () => {
  it('offers the breed body and every sanctioning club', () => {
    expect(exportBodies({ show_type_code: 'APHA', sanctioning: [{ code: 'NSBA' }, { code: 'WSCA' }] })).toEqual([
      'APHA',
      'NSBA',
      'WSCA',
    ]);
  });

  it('offers nothing for an Open show with no clubs', () => {
    expect(exportBodies({ show_type_code: 'OPEN', sanctioning: [] })).toEqual([]);
    expect(exportBodies({})).toEqual([]);
  });

  it('offers an Open show its clubs', () => {
    expect(exportBodies({ show_type_code: 'OPEN', sanctioning: [{ code: 'NSBA' }] })).toEqual(['NSBA']);
  });

  it('names a body once', () => {
    expect(exportBodies({ show_type_code: 'AQHA', sanctioning: [{ code: 'aqha' }, { code: '' }] })).toEqual(['AQHA']);
  });
});
