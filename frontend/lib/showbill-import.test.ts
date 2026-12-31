/**
 * The page between a show bill's read and the show made from it.
 *
 * The person settles the show's name, dates, breed associations and clubs, who each judge
 * the bill names is, the venue, and the two notes drafted from the read; the backend
 * builds the rest (`tests/test_showbill_draft.py`). Pinned here: where the form
 * starts, what it refuses to send, what it sends, and the directory searches.
 */
import { describe, expect, it } from '@jest/globals';

import type { AssociationOption } from '@/components/AssociationSelect';
import { pickedAssociations } from './show-breed-association';
import {
  associationsOnBill,
  billNames,
  clubLines,
  MAX_SUPPORTING_DOCUMENTS,
  MAX_UPLOAD_TOTAL_BYTES,
  newJudgeFromBill,
  newVenueFromBill,
  notesFile,
  readFilesLabel,
  readSourceNames,
  readSummary,
  searchJudges,
  searchVenues,
  startBody,
  startDefaults,
  startProblems,
  uploadSetProblem,
  type DirectoryJudge,
  type ShowBillImport,
  type StartForm,
} from './showbill-import';

function anImport(overrides: Partial<ShowBillImport> = {}): ShowBillImport {
  return {
    id: 'imp-1',
    status: 'succeeded',
    message: null,
    original_filename: 'bill.pdf',
    created_at: null,
    completed_at: null,
    show_id: null,
    extracted: {
      show: {
        name: 'Splash of Color',
        start_date: '2027-08-21',
        end_date: '2027-08-22',
        entry_deadline: null,
        breed_association: 'APHA',
        show_number: null,
        region: null,
        venue_name: 'Double F Arena',
        venue_address: '1 Arena Rd',
        venue_city: 'Hinckley',
        venue_state: 'MN',
        venue_zip: null,
        shavings_ban_outside: true,
        requires_coggins: null,
        requires_health_certificate: null,
        health_certificate_valid_days: null,
        requires_vaccination: null,
      },
      judges: [
        { first_name: 'Jane', last_name: 'Smith', associations: ['APHA'] },
        { first_name: 'Bob', last_name: 'Lee', associations: ['APHA', 'WSCA'] },
      ],
      clubs: [
        { code: 'WSCA', name: null, fee_amount_cents: null, fee_unit: null, fee_text: null },
        { code: 'APHA', name: null, fee_amount_cents: null, fee_unit: null, fee_text: null },
        { code: 'MNSPHC', name: null, fee_amount_cents: null, fee_unit: null, fee_text: null },
      ],
      class_rates: [],
      classes: [
        {
          date: '2027-08-21', number: '1', name: 'Trail', discipline: null, bracket: null,
          association_class_code: null, rate_key: null, club_codes: [], is_championship: false,
          is_futurity: false, futurity: null, side_pots: ['Novice Jackpot'], note: null,
        },
        {
          date: '2027-08-22', number: '2', name: 'Halter', discipline: null, bracket: null,
          association_class_code: null, rate_key: null, club_codes: [], is_championship: false,
          is_futurity: true, futurity: 'Color Futurity', side_pots: [], note: null,
        },
      ],
      fees: [],
      futurities: [{ name: 'Color Futurity' }],
      side_pots: [{ name: 'Novice Jackpot' }],
    },
    resolved: {
      breed_association_id: 'a-apha',
      venue_id: null,
      judges: [
        { suggested_judge_id: 'j-1', candidate_judge_ids: ['j-1'], matched_on: 'name', association_ids: ['a-apha'] },
        { suggested_judge_id: null, candidate_judge_ids: ['j-2'], matched_on: null, association_ids: ['a-apha', 'a-wsca'] },
      ],
      clubs: [
        { association_id: 'a-wsca', is_breed_association: false },
        { association_id: null, is_breed_association: true },
        { association_id: null, is_breed_association: false },
      ],
      classes: [],
    },
    drafted: { public_notes: 'No dogs.', office_notes: 'To check, from the show bill:' },
    ...overrides,
  };
}

const association = (
  id: string,
  code: string,
  association_type: AssociationOption['association_type'],
): AssociationOption => ({
  id,
  code,
  name: code,
  association_type,
});
const OPTIONS = [
  association('a-apha', 'APHA', 'breed'),
  association('a-aqha', 'AQHA', 'breed'),
  association('a-nsba', 'NSBA', 'club'),
  association('a-wsca', 'WSCA', 'club'),
];
const under = (...ids: string[]) => pickedAssociations(OPTIONS, ids);

function settled(form: StartForm): StartForm {
  return {
    ...form,
    judges: form.judges.map((c) => (c.kind === 'unsettled' ? { kind: 'leave_off' } : c)),
    venue: { kind: 'directory', venue_id: 'v-1' },
  };
}

describe('where the confirm page starts', () => {
  it('starts from what the bill said, with only exact matches settled', () => {
    expect(startDefaults(anImport())).toEqual({
      name: 'Splash of Color',
      association_ids: null,
      start_date: '2027-08-21',
      end_date: '2027-08-22',
      attach_showbill: true,
      judges: [{ kind: 'directory', judge_id: 'j-1' }, { kind: 'unsettled' }],
      venue: { kind: 'none' },
      public_notes: 'No dogs.',
      office_notes: 'To check, from the show bill:',
      classes: {},
    });
  });

  it('fills a new judge and a new venue in from the bill', () => {
    expect(newJudgeFromBill(anImport(), 1)).toEqual({
      first_name: 'Bob', last_name: 'Lee', email: '', phone: '', association_ids: ['a-apha', 'a-wsca'],
    });
    expect(newVenueFromBill(anImport())).toEqual({
      name: 'Double F Arena', address: '1 Arena Rd', city: 'Hinckley', state: 'MN', zip: '',
    });
  });
});

describe('the breed associations and clubs a bill names', () => {
  /** The bill's own breed association, or that it gives none; and its clubs, by id. */
  function bill(breed: string | null, breedIds: string[], clubs: [code: string, id: string | null][] = []) {
    const imp = anImport();
    imp.extracted!.show.breed_association = breed;
    imp.extracted!.clubs = clubs.map(([code]) => ({
      code, name: null, fee_amount_cents: null, fee_unit: null, fee_text: null,
    }));
    imp.resolved!.breed_association_id = breedIds[0] ?? null;
    imp.resolved!.breed_association_ids = breedIds;
    imp.resolved!.clubs = clubs.map(([, association_id]) => ({ association_id, is_breed_association: false }));
    return imp;
  }

  it('checks every one of them, not only the first', () => {
    const imp = bill('APHA', ['a-apha', 'a-aqha'], [['NSBA', 'a-nsba']]);
    expect(associationsOnBill(imp)).toEqual(['a-apha', 'a-aqha', 'a-nsba']);
    expect(billNames(imp, OPTIONS)).toBe('The bill names APHA, AQHA and NSBA.');
  });

  it('leaves it to the organization where the bill does not say', () => {
    expect(associationsOnBill(bill(null, []))).toBeNull();
    expect(billNames(bill(null, []), OPTIONS)).toBe('The bill names no breed association or club.');
  });

  it('checks none where the bill says it is an Open show, and its clubs all the same', () => {
    expect(associationsOnBill(bill('OPEN', []))).toEqual([]);
    expect(billNames(bill('OPEN', []), OPTIONS)).toBe('The bill says it is an Open show.');
    const withClub = bill('OPEN', [], [['WSCA', 'a-wsca']]);
    expect(associationsOnBill(withClub)).toEqual(['a-wsca']);
    expect(billNames(withClub, OPTIONS)).toBe('The bill says it is an Open show, and names WSCA.');
  });

  it('says which it names that GaitDesk does not list', () => {
    const imp = bill('IBHA', [], [['MNSPHC', null], ['WSCA', 'a-wsca']]);
    expect(associationsOnBill(imp)).toEqual(['a-wsca']);
    expect(billNames(imp, OPTIONS)).toBe('The bill names WSCA, IBHA and MNSPHC. GaitDesk does not list IBHA and MNSPHC.');
  });

  it('says what Create does with each club, on the bill or not', () => {
    const [nsba, wsca] = ['a-nsba', 'a-wsca'].map((id) => OPTIONS.find((a) => a.id === id)!);
    const imp = bill('APHA', ['a-apha'], [['NSBA', 'a-nsba']]);
    expect(clubLines(imp, [])).toEqual([]);
    expect(clubLines(imp, [nsba, wsca])).toEqual([
      'NSBA as a club that sanctions it, with the fees and classes the bill gives it',
      'WSCA as a club that sanctions it, with no fee or classes yet, because the bill doesn’t name it',
    ]);
    expect(clubLines(bill(null, []), [nsba, wsca])).toEqual([
      'NSBA and WSCA as clubs that sanction it, with no fee or classes yet, because the bill doesn’t name them',
    ]);
  });

  it('reads a bill matched before a show could run under two', () => {
    const imp = anImport();
    expect(imp.resolved).not.toHaveProperty('breed_association_ids');
    expect(associationsOnBill(imp)).toEqual(['a-apha', 'a-wsca']);
  });
});

describe('what Create refuses', () => {
  it('needs every judge settled and, from a manager, the venue', () => {
    const form = startDefaults(anImport());
    const problems = startProblems(form, anImport(), true);
    expect(problems).toEqual([
      'Find Bob Lee in the judge directory, add them, or leave them off.',
      'Find Double F Arena in the venue directory, or add it.',
    ]);
    expect(startProblems(settled(form), anImport(), true)).toEqual([]);
  });

  it('lets a secretary, who cannot add a venue, leave it blank', () => {
    const form = { ...settled(startDefaults(anImport())), venue: { kind: 'none' as const } };
    expect(startProblems(form, anImport(), false)).toEqual([]);
  });

  it('needs an email or a phone for a new judge, and a full address for a new venue', () => {
    const form: StartForm = {
      ...settled(startDefaults(anImport())),
      judges: [{ kind: 'directory', judge_id: 'j-1' }, { kind: 'new', ...newJudgeFromBill(anImport(), 1) }],
      venue: { kind: 'new', ...newVenueFromBill(anImport()) },
    };
    expect(startProblems(form, anImport(), true)).toEqual([
      'Add an email or a phone for Bob Lee: it is how the directory tells two judges of one name apart.',
      'A new venue needs its name and full address: street, city, state and ZIP.',
    ]);
  });

  it('refuses one judge picked twice, the basics, and notes over their limit', () => {
    const form: StartForm = {
      ...settled(startDefaults(anImport())),
      name: ' ',
      end_date: '2027-08-20',
      judges: [{ kind: 'directory', judge_id: 'j-1' }, { kind: 'directory', judge_id: 'j-1' }],
      public_notes: 'x'.repeat(5001),
    };
    expect(startProblems(form, anImport(), true)).toEqual([
      'The show needs a name.',
      'The end date is before the start date.',
      'The same judge is picked twice.',
      'The show notes are over 5,000 characters.',
    ]);
  });
});

describe('what Create sends', () => {
  it('sends each judge and the venue as the backend takes them, and blank notes as none', () => {
    const form: StartForm = {
      ...startDefaults(anImport()),
      judges: [
        { kind: 'directory', judge_id: 'j-1' },
        { kind: 'new', ...newJudgeFromBill(anImport(), 1), phone: ' 555-0100 ' },
      ],
      venue: { kind: 'new', ...newVenueFromBill(anImport()), zip: '55037' },
      public_notes: '  ',
    };
    const body = startBody(form, under('a-apha', 'a-aqha', 'a-nsba'));
    expect(body.judges).toEqual([
      { judge_id: 'j-1' },
      { new: { first_name: 'Bob', last_name: 'Lee', email: null, phone: '555-0100', association_ids: ['a-apha', 'a-wsca'] } },
    ]);
    expect(body.venue).toEqual({
      new: { name: 'Double F Arena', address: '1 Arena Rd', city: 'Hinckley', state: 'MN', zip: '55037' },
    });
    expect(body.public_notes).toBeNull();
    expect(body).toMatchObject({ breed_association_ids: ['a-apha', 'a-aqha'], club_ids: ['a-nsba'] });
    expect(startBody({ ...form, judges: [{ kind: 'leave_off' }], venue: { kind: 'none' } }, under())).toMatchObject({
      judges: [{ leave_off: true }],
      venue: null,
      // An Open show with no clubs, said rather than left out.
      breed_association_ids: [],
      club_ids: [],
    });
  });

  it('keeps both notes in one file', () => {
    const text = notesFile(startDefaults(anImport()), 'bill.pdf');
    expect(text).toContain('SHOW NOTES (exhibitors see these)\n\nNo dogs.');
    expect(text).toContain('OFFICE NOTES (only the show office)\n\nTo check, from the show bill:');
  });
});

describe('the classes the office changed on the confirm page', () => {
  it('are sent by their place on the bill, but for one given to an association unchecked since', () => {
    const form = settled(startDefaults(anImport()));
    expect(startBody(form, under('a-apha')).classes).toEqual({});
    const open = [{ association_id: null, code: null }];
    const aphas = [{ association_id: 'a-apha', code: 'TRL1' }];
    const changed = { ...form, classes: { 0: aphas, 1: open, 2: [{ association_id: 'a-aqha', code: '4400' }] } };
    expect(startBody(changed, under('a-apha')).classes).toEqual({ 0: aphas, 1: open });
  });
});

describe('searching the directories', () => {
  const directory: DirectoryJudge[] = [
    { id: 'j-1', first_name: 'Jane', last_name: 'Smith', email: 'jane@example.com', phone: null, associations: [] },
    { id: 'j-2', first_name: 'Robert', last_name: 'Lee', email: null, phone: '555-0100', associations: [] },
    { id: 'j-3', first_name: 'Rob', last_name: 'Leeds', email: null, phone: null, associations: [] },
  ];

  it('offers the bill’s candidates before anything is typed, and every word typed after', () => {
    expect(searchJudges(directory, '', ['j-2']).map((j) => j.id)).toEqual(['j-2']);
    expect(searchJudges(directory, 'rob lee', ['j-2']).map((j) => j.id)).toEqual(['j-2', 'j-3']);
    expect(searchJudges(directory, '555').map((j) => j.id)).toEqual(['j-2']);
  });

  it('finds a venue by its name or its city', () => {
    const venues = [
      { id: 'v-1', name: 'Double F Arena', address: null, city: 'Hinckley', state: 'MN' },
      { id: 'v-2', name: 'County Fairgrounds', address: null, city: 'Duluth', state: 'MN' },
    ];
    expect(searchVenues(venues, 'hinckley').map((v) => v.id)).toEqual(['v-1']);
    expect(searchVenues(venues, '')).toEqual([]);
  });
});

describe('what Create will make', () => {
  it('counts the classes, judges, futurities and side pots read', () => {
    expect(readSummary(anImport())).toEqual({
      classes: 2,
      days: 2,
      judges: 2,
      fees: 0,
      futurities: 1,
      sidePots: 1,
      stallPeriods: [],
      stallingNotes: false,
      vaccinationNotes: false,
    });
  });

  it('says where the bill\'s stall and vaccination notes will go', () => {
    const imp = anImport();
    imp.extracted!.show = { ...imp.extracted!.show, stall_notes: 'Unload between the barns.', vaccination_notes: 'EHV' };
    // The stall rules every period shares are the show's General stalling
    // notes (migration 207): they make no stall period on their own.
    expect(readSummary(imp)).toMatchObject({ stallPeriods: [], stallingNotes: true, vaccinationNotes: true });
  });

  it('names each stall period the bill sells stalls for', () => {
    const imp = anImport();
    imp.extracted!.stall_periods = [
      { name: 'Full show', stalls: [{ kind: 'box', amount_cents: 26000 }] },
      { name: 'Pleasure', stalls: [] },
      { name: 'Games', stalls: [] },
    ];
    expect(readSummary(imp)?.stallPeriods).toEqual(['Full show', 'Pleasure', 'Games']);
  });

  it('has nothing to say about a read that has not finished', () => {
    expect(readSummary(anImport({ extracted: null, resolved: null }))).toBeNull();
  });
});

describe('a show bill read with the show\'s other papers (migration 201)', () => {
  const MB = 1024 * 1024;

  it('takes the bill alone, or with up to four supporting documents', () => {
    expect(uploadSetProblem([5 * MB])).toBeNull();
    expect(uploadSetProblem([5 * MB, 1 * MB, 1 * MB, 1 * MB, 1 * MB])).toBeNull();
    expect(uploadSetProblem(Array(MAX_SUPPORTING_DOCUMENTS + 2).fill(MB))).toMatch(/at most 4/);
  });

  it('refuses a set too large to send to the model in one request', () => {
    expect(uploadSetProblem([10 * MB, 10 * MB])).toBeNull();
    expect(uploadSetProblem([10 * MB, 10 * MB, 1])).toMatch(/more than 20 MB together/);
    expect(MAX_UPLOAD_TOTAL_BYTES).toBe(20 * MB);
  });

  it('names a read by its bill, and counts what came with it', () => {
    expect(readFilesLabel({ original_filename: 'bill.pdf' })).toBe('bill.pdf');
    expect(readFilesLabel({ original_filename: 'bill.pdf', supporting_filenames: [] })).toBe('bill.pdf');
    expect(readFilesLabel({ original_filename: 'bill.pdf', supporting_filenames: ['rules.pdf', 'stalls.jpg'] })).toBe(
      'bill.pdf + 2 more',
    );
  });

  it('names every document in the kept notes, as the office notes do', () => {
    expect(readSourceNames({ original_filename: 'bill.pdf', supporting_filenames: ['rules.pdf'] })).toBe(
      'bill.pdf + rules.pdf',
    );
  });
});
