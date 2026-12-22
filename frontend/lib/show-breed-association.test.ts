import { describe, expect, it } from '@jest/globals';
import { breedCode, breedLabel } from './show-breed-association';

describe('the breed association a show runs under', () => {
  const apha = {
    breed_association_id: 'a-apha',
    breed_association_code: 'APHA',
    breed_association_name: 'American Paint Horse Association',
  };
  const open = { breed_association_id: null, breed_association_code: null, breed_association_name: null };

  it('names a breed show by its association', () => {
    expect(breedCode(apha)).toBe('APHA');
    expect(breedLabel(apha)).toBe('American Paint Horse Association (APHA)');
    expect(breedLabel({ breed_association_code: 'APHA' })).toBe('APHA');
  });

  it('names a show under none Open', () => {
    expect(breedCode(open)).toBe('Open');
    expect(breedLabel(open)).toBe('Open');
    expect(breedCode({})).toBe('Open');
  });
});
