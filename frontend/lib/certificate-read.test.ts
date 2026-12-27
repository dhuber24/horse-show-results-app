import { describe, expect, it } from '@jest/globals';
import {
  Certificate, certificateLines, fieldNote, fillForm, isMissingSomething, missingFields, missingNumbers, notThatHorse, numberInDoubt, unfillForm,
} from './certificate-read';
import { stillToAdd } from './still-to-add';

const LISTS = {
  colors: [{ id: 'bay', name: 'Bay' }, { id: 'grey', name: 'Grey' }],
  patterns: [{ id: 'overo', name: 'Overo' }],
};
const BLANK = { name: '', sex: '', foaling_date: '', sire_name: '', dam_name: '', color_id: '', pattern_id: '' };
const is = (value: string | null, status = 'read') => ({ value, status }) as Certificate['values'][string];
const cert = (code: string, values: Certificate['values'], over: Partial<Certificate> = {}): Certificate => ({
  id: code, association_id: code.toLowerCase(), association_code: code, values, error: null, filenames: ['a.jpg'], onFile: null, ...over,
});

describe('filling the form', () => {
  it('fills empty boxes, the first certificate first, and leaves what was typed', () => {
    const certs = [cert('APHA', { name: is('Zip'), color: is('Gray') }), cert('AQHA', { name: is('Zap'), sex: is('Mare') })];
    expect(fillForm({ ...BLANK, sex: 'Gelding' }, certs, LISTS)).toEqual({ ...BLANK, name: 'Zip', sex: 'Gelding', color_id: 'grey' });
  });

  it('fills nothing from one whose horse may be on file', () => {
    const waiting = cert('APHA', { name: is('Zip') }, { onFile: { horse_id: 'h', horse_name: 'Zip', owner_name: null } });
    expect(fillForm(BLANK, [waiting], LISTS)).toEqual(BLANK);
    expect(fillForm(BLANK, [notThatHorse(waiting)], LISTS).name).toBe('Zip');
    // Its own number is then needed. One that only could not be read is not.
    expect(missingNumbers([notThatHorse(waiting)])[0]).toMatchObject({ number: expect.stringMatching(/another horse/), required: true });
    expect(missingNumbers([cert('AQHA', { registration_number: is(null, 'unreadable') })])[0].required).toBe(false);
  });

  it('takes back what one filled, but not what somebody changed', () => {
    const apha = cert('APHA', { name: is('Zip'), sire_name: is('Sire'), sex: is('Mare') });
    const aqha = cert('AQHA', { name: is('Zap') });
    expect(unfillForm({ ...BLANK, name: 'Zip', sire_name: 'Sire Two', sex: 'Mare' }, apha, [aqha], LISTS))
      .toEqual({ ...BLANK, name: 'Zap', sire_name: 'Sire Two' });
  });
});

describe('what is missing', () => {
  it('asks only for what this association prints and no certificate gave', () => {
    const back = cert('AQHA', { name: is('Zip'), sex: is(null, 'not_on_page'), sire_name: is(null, 'unreadable') });
    expect(missingFields([back], LISTS)).toEqual([
      { field: 'sex', why: 'Not on the page you uploaded.' },
      { field: 'sire_name', why: 'Couldn’t be read.' },
    ]);
    expect(missingFields([back, cert('APHA', { sex: is('Mare'), sire_name: is('S') })], LISTS)).toEqual([]);
  });

  it('offers another photo only of a certificate that left something out', () => {
    const [front, whole] = [cert('APHA', { registration_number: is(null, 'unreadable') }), cert('AQHA', { sex: is('Mare') })];
    const missing = missingFields([front, whole], LISTS);
    expect([front, whole].map((c) => isMissingSomething(c, LISTS, missing))).toEqual([true, false]);
  });

  it('says what was printed for a color GaitDesk has no match for, and not a solid pattern', () => {
    const papers = cert('APHA', { color: is('Champagne'), pattern: is(null) });
    expect(missingFields([papers], LISTS)).toEqual([{ field: 'color_id', why: 'The certificate says “Champagne”.' }]);
    // The colors are still loading.
    expect(missingFields([papers], { colors: [], patterns: [] })).toEqual([]);
  });

  it('asks for a number, and for a type only where one is printed', () => {
    expect(missingNumbers([cert('AQHA', { registration_number: is(null, 'unreadable') })]))
      .toMatchObject([{ number: 'Couldn’t be read.', type: null }]);
    expect(missingNumbers([cert('APHA', { registration_number: is('1'), registration_type: is('R') })])).toEqual([]);
    expect(missingNumbers([cert('AQHA', {}, { error: 'Could not read it.' })])).toEqual([]);
  });
});

describe('the note beside a box', () => {
  const apha = cert('APHA', { foaling_date: is('2019-04-12'), name: is('Vs Zip', 'check'), registration_number: is('123', 'check') });
  it('marks a doubt, and names a certificate that was read differently', () => {
    expect(fieldNote('name', 'VS Zip', [apha], LISTS)).toBe('Check this against the certificate.');
    expect(fieldNote('foaling_date', '2019-04-12', [apha], LISTS)).toBeNull();
    expect(fieldNote('foaling_date', '2019-04-13', [apha], LISTS)).toBe('GaitDesk read 4/12/2019 on the APHA certificate.');
    expect(fieldNote('foaling_date', '', [apha], LISTS)).toBeNull();
    expect(numberInDoubt([apha], 'apha', '123')).toBe(true);
    expect(numberInDoubt([apha], 'apha', '124')).toBe(false);
  });
});

describe('the lines on the first step', () => {
  const breed = 'breed' as const;
  const associations: Parameters<typeof certificateLines>[1] = [
    { id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: breed, reads_certificates: true },
    { id: 'aqha', code: 'AQHA', name: 'American Quarter Horse Association', association_type: breed },
    { id: 'fqhr', code: 'FQHR', name: 'Foundation Quarter Horse Registry', association_type: breed },
    { id: 'nsba', code: 'NSBA', name: 'National Snaffle Bit Association', association_type: 'club' as const },
  ];
  const breeds = [{ id: 'p', name: 'American Paint Horse' }, { id: 'q', name: 'American Quarter Horse' }, { id: 'm', name: 'Morgan' }];
  const show = (b: typeof breeds, a = associations, c: Certificate[] = []) =>
    certificateLines(b, a, c).map((l) => [l.label, Boolean(l.association)]);

  it('has one for each registry, to upload to or to enter by hand', () => {
    expect(show(breeds)).toEqual([['APHA certificate', true], ['AQHA certificate', false], ['Morgan', false]]);
  });
  it('is not there while no association is read', () => {
    expect(show(breeds, associations.map((a) => ({ ...a, reads_certificates: false })))).toEqual([]);
  });
  it('keeps the line of a certificate whose breed was unticked', () => {
    expect(show([], associations, [cert('APHA', {})])).toEqual([['APHA certificate', true]]);
  });
});

it('says what a horse still lacks, and a certificate whose number was skipped', () => {
  const horse = { sex: 'Mare', foaling_date: null, sire_name: '', dam_name: 'D', color_id: 'bay' };
  const associations = [{ id: 'apha', code: 'APHA' }, { id: 'aqha', code: 'AQHA' }];
  expect(stillToAdd(horse, [{ association_id: 'aqha' }], [{ association_id: 'apha' }, { association_id: null }], associations))
    .toEqual(['foaling date', 'sire', 'APHA number']);
});
