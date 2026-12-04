// Globals are imported rather than declared ambiently: see api-error.test.ts.
import { describe, expect, it } from '@jest/globals';

import { withTermsVersion } from './acceptance';
import { TERMS_EFFECTIVE } from './terms';

describe('stamping which Terms were agreed to (migration 220)', () => {
  it('adds the version the site publishes and keeps the rest', () => {
    expect(withTermsVersion({ email: 'jane@example.com', accept_terms: true })).toEqual({
      email: 'jane@example.com',
      accept_terms: true,
      terms_version: TERMS_EFFECTIVE,
    });
  });

  it('never takes the version from the browser', () => {
    expect(withTermsVersion({ accept_terms: true, terms_version: 'January 1, 2020' }).terms_version).toBe(
      TERMS_EFFECTIVE,
    );
  });

  it('copes with a body that is not an object', () => {
    expect(withTermsVersion(null)).toEqual({ terms_version: TERMS_EFFECTIVE });
    expect(withTermsVersion(['x'])).toEqual({ terms_version: TERMS_EFFECTIVE });
  });
});
