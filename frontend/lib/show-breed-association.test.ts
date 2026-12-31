import { describe, expect, it } from '@jest/globals';
import type { AssociationOption } from '@/components/AssociationSelect';
import {
  breedCode,
  breedCodes,
  breedLabel,
  pickedAssociations,
  pickedLine,
  showBreeds,
  showNumbers,
  type ShowBreed,
} from './show-breed-association';

const breed = (code: string, name: string | null, over: Partial<ShowBreed> = {}): ShowBreed => ({
  association_id: `a-${code.toLowerCase()}`,
  code,
  name,
  show_number: null,
  region: null,
  ...over,
});
const APHA = breed('APHA', 'American Paint Horse Association');
const AQHA = breed('AQHA', 'American Quarter Horse Association');

describe('the breed associations a show runs under', () => {
  it('names a show under one by it', () => {
    expect(breedCode({ breed_associations: [APHA] })).toBe('APHA');
    expect(breedLabel({ breed_associations: [APHA] })).toBe('American Paint Horse Association (APHA)');
  });

  it('names a show under several by each, in its order', () => {
    const both = { breed_associations: [APHA, AQHA] };
    expect(breedCodes(both)).toEqual(['APHA', 'AQHA']);
    expect(breedCode(both)).toBe('APHA and AQHA');
    expect(breedLabel(both)).toBe(
      'American Paint Horse Association (APHA) and American Quarter Horse Association (AQHA)',
    );
  });

  it('names a show under none Open', () => {
    expect(showBreeds({ breed_associations: [] })).toEqual([]);
    expect(breedCode({ breed_associations: [] })).toBe('Open');
    expect(breedLabel({ breed_associations: [] })).toBe('Open');
    expect(breedCode({})).toBe('Open');
  });

  it('reads a show sent with one association and its number', () => {
    const before = {
      breed_association_id: 'a-apha',
      breed_association_code: 'APHA',
      breed_association_name: 'American Paint Horse Association',
      show_number: '1234',
      region: '5',
    };
    expect(showBreeds(before)).toEqual([
      breed('APHA', 'American Paint Horse Association', { show_number: '1234', region: '5' }),
    ]);
    expect(breedLabel({ breed_association_code: 'APHA' })).toBe('APHA');
    expect(breedCode({ breed_association_code: null })).toBe('Open');
  });
});

describe('the numbers a show has', () => {
  it('is the number alone at a show under one, or an Open show’s own', () => {
    expect(showNumbers({ breed_associations: [breed('APHA', null, { show_number: '1234' })] })).toBe('1234');
    expect(showNumbers({ breed_associations: [], show_number: '77' })).toBe('77');
    expect(showNumbers({ breed_associations: [APHA], show_number: null })).toBe('');
  });

  it('says whose each is at a show under several, leaving out one not given yet', () => {
    const paint = breed('APHA', null, { show_number: '1234' });
    expect(showNumbers({ breed_associations: [paint, breed('AQHA', null, { show_number: '5678' })] })).toBe(
      'APHA 1234 and AQHA 5678',
    );
    expect(showNumbers({ breed_associations: [paint, AQHA] })).toBe('APHA 1234');
    expect(showNumbers({ breed_associations: [APHA, AQHA] })).toBe('');
  });
});

describe('what is checked on Step 1', () => {
  const option = (code: string, association_type: AssociationOption['association_type']): AssociationOption => ({
    id: `a-${code.toLowerCase()}`,
    code,
    name: code,
    association_type,
  });
  const options = [option('APHA', 'breed'), option('AQHA', 'breed'), option('NSBA', 'club'), option('WSCA', 'club')];

  it('parts the breed associations from the clubs, in the order they are listed', () => {
    const picked = pickedAssociations(options, ['a-nsba', 'a-aqha', 'a-apha', 'a-gone']);
    expect(picked.breeds.map((a) => a.code)).toEqual(['APHA', 'AQHA']);
    expect(picked.clubs.map((a) => a.code)).toEqual(['NSBA']);
    expect(pickedLine(picked)).toBe('APHA and AQHA · NSBA');
  });

  it('calls a show with no breed association checked Open, whatever its clubs', () => {
    expect(pickedLine(pickedAssociations(options, []))).toBe('Open');
    expect(pickedLine(pickedAssociations(options, ['a-nsba', 'a-wsca']))).toBe('Open · NSBA and WSCA');
  });
});
