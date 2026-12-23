/**
 * The page between a show bill's read and the show made from it.
 *
 * The person settles the show's name, dates and breed association, who each judge the bill
 * names is, the venue, and the two notes drafted from the read; the backend
 * builds the rest (`tests/test_showbill_draft.py`). Pinned here: where the form
 * starts, what it refuses to send, what it sends, and the directory searches.
 */
import { describe, expect, it } from '@jest/globals';

import {
  classCodeSummary,
  defaultClassCodes,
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
      breed_association_id: 'a-apha',
      start_date: '2027-08-21',
      end_date: '2027-08-22',
      attach_showbill: true,
      judges: [{ kind: 'directory', judge_id: 'j-1' }, { kind: 'unsettled' }],
      venue: { kind: 'none' },
      public_notes: 'No dogs.',
      office_notes: 'To check, from the show bill:',
      class_codes: null,
    });
  });

  it('starts an unnamed breed association on Open', () => {
    const imp = anImport();
    imp.resolved!.breed_association_id = null;
    expect(startDefaults(imp).breed_association_id).toBe('');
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
    const body = startBody(form);
    expect(body.judges).toEqual([
      { judge_id: 'j-1' },
      { new: { first_name: 'Bob', last_name: 'Lee', email: null, phone: '555-0100', association_ids: ['a-apha', 'a-wsca'] } },
    ]);
    expect(body.venue).toEqual({
      new: { name: 'Double F Arena', address: '1 Arena Rd', city: 'Hinckley', state: 'MN', zip: '55037' },
    });
    expect(body.public_notes).toBeNull();
    expect(body.breed_association_id).toBe('a-apha');
    expect(startBody({ ...form, breed_association_id: '' }).breed_association_id).toBeNull();
    expect(startBody({ ...form, judges: [{ kind: 'leave_off' }], venue: { kind: 'none' } })).toMatchObject({
      judges: [{ leave_off: true }],
      venue: null,
    });
  });

  it('keeps both notes in one file', () => {
    const text = notesFile(startDefaults(anImport()), 'bill.pdf');
    expect(text).toContain('SHOW NOTES (exhibitors see these)\n\nNo dogs.');
    expect(text).toContain('OFFICE NOTES (only the show office)\n\nTo check, from the show bill:');
  });
});

describe('the class codes (2026-12-23, "match codes, keep the bill")', () => {
  function withMatches(): ShowBillImport {
    const imp = anImport();
    imp.extracted!.classes[1].association_class_code = 'HLT1';
    imp.resolved!.class_codes = {
      'a-apha': [
        { code: 'TRL1', name: 'Trail All Ages', division: 'Open' },
        { code: 'HLT9', name: 'Halter Mares', division: 'Open' },
      ],
      'a-ptha': [null, null],
    };
    return imp;
  }

  it('starts each class on the code the bill printed, else on its match', () => {
    expect(defaultClassCodes(withMatches(), 'a-apha')).toEqual(['TRL1', 'HLT1']);
    expect(defaultClassCodes(withMatches(), 'a-ptha')).toEqual([null, 'HLT1']);
  });

  it('offers no codes for an Open show or a list with no codes', () => {
    expect(defaultClassCodes(withMatches(), '')).toBeNull();
    expect(defaultClassCodes(withMatches(), 'a-aphc')).toBeNull();
  });

  it('says how many classes will carry a code, and how many the bill printed', () => {
    expect(classCodeSummary(withMatches(), ['TRL1', 'HLT1'], 'APHA')).toBe(
      'APHA codes on 2 of 2 classes, 1 printed on the bill',
    );
    expect(classCodeSummary(anImport(), [null, null], 'APHA')).toBe('APHA codes on 0 of 2 classes');
  });

  it('sends the codes only once the office has a set of them', () => {
    const form = settled(startDefaults(anImport()));
    expect(startBody(form)).not.toHaveProperty('class_codes');
    expect(startBody({ ...form, class_codes: ['TRL1', null] }).class_codes).toEqual(['TRL1', null]);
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
  it('counts the classes, judges, clubs, futurities and side pots read', () => {
    expect(readSummary(anImport())).toEqual({
      classes: 2,
      days: 2,
      judges: 2,
      // The breed body listed among the clubs is the show type, not a club.
      clubs: 2,
      clubsUnknown: 1,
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
