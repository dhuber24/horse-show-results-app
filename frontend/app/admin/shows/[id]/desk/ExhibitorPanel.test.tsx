// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ExhibitorPanel from './ExhibitorPanel';
import type { ClassEligibility, Desk, DeskExhibitor } from './types';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const PAT: DeskExhibitor = {
  exhibitor_id: 'ex-1',
  exhibitor_name: 'Pat Lee',
  show_entry_id: 'se-1',
  back_number: 12,
  back_numbers: [12],
  preferred_back_number: null,
  signed_up: true,
  cancelled_at: null,
  stall_request: null,
  arrival_date: null,
  departure_date: null,
  entries: [],
  side_pot_ids: [],
  memberships: [],
  horses: [],
  waivers: [],
  emergency_contact: { status: 'missing', name: null, phone: null },
  contact: {
    email: 'pat@example.com',
    email_source: 'account',
    office_email: null,
    phone: '555-0100',
    address: null,
    city: null,
    state: null,
    zip: null,
    guardian_name: null,
    guardian_phone: null,
    has_any: true,
  },
  details_shared: true,
  paperwork_outstanding: 1,
  billed_cents: 0,
  net_paid_cents: 0,
  balance_cents: 0,
  bill: null,
  payment_count: 0,
};

/** What the backend sends for somebody who never registered: nothing to read,
 *  and nothing counted as outstanding. */
const HIDDEN: DeskExhibitor = {
  ...PAT,
  signed_up: false,
  details_shared: false,
  paperwork_outstanding: 0,
  contact: { ...PAT.contact, email: null, email_source: null, phone: null, has_any: false },
};

const desk = (exhibitor: DeskExhibitor, showStatus: string, signupOpen: boolean) =>
  ({
    show_id: 'show-1',
    show_name: 'Spring Show',
    show_status: showStatus,
    signup_open: signupOpen,
    breed_association_code: null,
    requires_physical_document_check: false,
    exhibitors: [exhibitor],
    classes: [],
    side_pots: [],
    futurities: [],
    totals: {},
  }) as unknown as Desk;

beforeEach(() => {
  window.localStorage.clear();
  // The bookings never answer: nothing here is about them.
  global.fetch = jest.fn(() => new Promise(() => {})) as unknown as typeof fetch;
});

const draw = (exhibitor: DeskExhibitor, showStatus = 'PUBLISHED', signupOpen = true) =>
  render(
    <ExhibitorPanel
      showId="show-1"
      desk={desk(exhibitor, showStatus, signupOpen)}
      exhibitor={exhibitor}
      associations={[]}
      breeds={[]}
      colors={[]}
      patterns={[]}
      onChanged={async () => {}}
      onRemoved={() => {}}
    />,
  );

const sections = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent ?? '');

describe('somebody who registered', () => {
  it('shows how to reach them and takes an emergency contact', () => {
    draw(PAT);
    expect(screen.queryByText(/details are hidden/)).toBeNull();
    expect(sections().join(' ')).toMatch(/Contact/);
    expect(screen.getByLabelText('Emergency contact name')).toBeTruthy();
  });
});

// What a division's rider ages are checked against (`backend/division_ages.py`):
// the desk could refuse somebody for having none on file and give no way to add one.
describe('a date of birth at the desk', () => {
  it('shows under Contact, even with nothing else on file', () => {
    draw({
      ...PAT,
      contact: {
        ...PAT.contact,
        email: null,
        email_source: null,
        phone: null,
        has_any: false,
        date_of_birth: '2012-04-03',
      },
    });
    expect(screen.getByText('No email, telephone number or address on file. None of it is required.')).toBeTruthy();
    expect(screen.getByText('Born')).toBeTruthy();
    expect(screen.getByText('Apr 3, 2012')).toBeTruthy();
  });

  it('is typed into the Contact form and sent alone when nothing else changed', async () => {
    const sent: RequestInit[] = [];
    global.fetch = jest.fn((url: string, init?: RequestInit) => {
      if (!url.endsWith('/contact')) return new Promise(() => {});
      sent.push(init ?? {});
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
    }) as unknown as typeof fetch;
    draw(PAT);
    fireEvent.click(screen.getByRole('button', { name: 'Edit contact details' }));
    fireEvent.change(screen.getByLabelText('Date of birth (optional)'), { target: { value: '2012-04-03' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save contact details' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].method).toBe('PATCH');
    expect(JSON.parse(sent[0].body as string)).toEqual({ date_of_birth: '2012-04-03' });
  });
});

describe('somebody on the roster who never registered', () => {
  it.each(['PUBLISHED', 'ACTIVE'])('says why their details are hidden, and what opens them: %s', (showStatus) => {
    draw(HIDDEN, showStatus);
    expect(screen.getByText(/Pat Lee’s details are hidden/)).toBeTruthy();
    expect(screen.getByText(/haven’t registered for this show/)).toBeTruthy();
    expect(screen.getByText(/once they register online for this show/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'move its last day' })).toBeNull();
  });

  it.each(['PUBLISHED', 'ACTIVE'])('shows the office how to let them once sign-up has closed: %s', (showStatus) => {
    draw(HIDDEN, showStatus, false);
    expect(screen.getByText(/once they register online for this show/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'move its last day' }).getAttribute('href')).toBe(
      '/admin/shows/show-1/edit',
    );
  });

  it('does not send them to register for a show that is over', () => {
    draw(HIDDEN, 'COMPLETED', false);
    expect(screen.getByText(/can’t register for it now/)).toBeTruthy();
    expect(screen.queryByText(/once they register online/)).toBeNull();
  });

  it('asks for nothing the backend would refuse to save', () => {
    draw(HIDDEN);
    expect(screen.queryByLabelText('Emergency contact name')).toBeNull();
    expect(screen.queryByRole('button', { name: /contact details/i })).toBeNull();
    expect(sections().join(' ')).not.toMatch(/Contact|Paperwork/);
    // Nothing to check is not the same as everything checked.
    expect(screen.queryByText(/good standing/)).toBeNull();
  });

  it('keeps their back number and their bill', () => {
    draw(HIDDEN);
    expect((screen.getByLabelText('Back #') as HTMLInputElement).value).toBe('12');
    expect(screen.getByRole('link', { name: /View exhibitor’s bill/ })).toBeTruthy();
  });

  it('keeps a release to chase', () => {
    draw({
      ...HIDDEN,
      paperwork_outstanding: 1,
      waivers: [
        {
          waiver_id: 'w-1',
          title: 'Liability release',
          is_required: true,
          futurity_id: null,
          status: 'unsigned',
          signed_name: null,
          signed_at: null,
          on_paper: false,
          signed_by_guardian: false,
          guardian_relationship: null,
          recorded_by_name: null,
        },
      ],
    });
    expect(screen.getByText(/Liability release/)).toBeTruthy();
    expect(screen.queryByLabelText('Emergency contact name')).toBeNull();
  });
});

it.each([
  ['a typed-in walk-up', { ...PAT, signed_up: false, contact: { ...PAT.contact!, email_source: 'office' } }, 'you would have to type them in again'],
  ['somebody who registered', PAT, 'they would have to sign up again'],
] as [string, DeskExhibitor, string][])('says what removing %s costs', (_who, exhibitor, cost) => {
  draw(exhibitor);
  fireEvent.click(screen.getByRole('button', { name: 'Remove from this show' }));
  expect(screen.getByText(/^Remove Pat Lee from this show\?/).textContent).toContain(`It cannot be undone — ${cost}.`);
});

it('does not say an account was typed in', () => {
  draw(HIDDEN);
  fireEvent.click(screen.getByRole('button', { name: 'Remove from this show' }));
  expect(screen.getByText(/^Remove Pat Lee from this show\?/).textContent).toContain('It cannot be undone.');
});

// Levels (migration 240): what the rider reported, by rider and by horse, never checked.
describe('levels reported', () => {
  const answer = {
    association_id: 'aqha',
    association_code: 'AQHA',
    eligibility_name: 'Skill Level',
    division: null,
    class_key: 'WESTERN PLEASURE',
    class_name: 'Western Pleasure',
    reported_at: '2026-12-23T21:22:52Z',
  };

  it('lists the rider’s and each horse’s, and says who answered at registration', () => {
    draw({
      ...PAT,
      levels: [
        { ...answer, subject: 'exhibitor', horse_id: null, horse_name: null, level: 'rookie', eligible: true, source: 'profile', reported_by_name: 'Pat Lee' },
        { ...answer, subject: 'exhibitor', horse_id: null, horse_name: null, division: 'Amateur', level: 'level_1', eligible: false, source: 'profile', reported_by_name: 'Pat Lee' },
        { ...answer, subject: 'horse', horse_id: 'h-1', horse_name: 'Dusty', level: 'rookie', eligible: true, source: 'registration', reported_by_name: 'Pat Lee' },
      ],
    });
    expect(screen.getByText('AQHA Skill Level — rider')).toBeTruthy();
    expect(screen.getByText('AQHA Skill Level — Dusty')).toBeTruthy();
    expect(screen.getByText(/Amateur Western Pleasure Level 1: No/)).toBeTruthy();
    expect(screen.getByText(/said at registration by Pat Lee/)).toBeTruthy();
    expect(screen.getByText('As they reported them. GaitDesk does not check levels.')).toBeTruthy();
  });

  it('says nothing when nobody reported any', () => {
    draw(PAT);
    expect(screen.queryByText(/GaitDesk does not check levels/)).toBeNull();
  });
});

// Migration 252: at a show that asks its office to check that horse and rider
// are eligible for the classes they entered.
describe('class eligibility at the desk', () => {
  const HALTER = { class_id: 'c-1', class_number: '1', class_name: 'Amateur Halter Mares', added: false };
  const REINING = { class_id: 'c-22', class_number: '22', class_name: 'Junior Reining', added: false };
  const NOT_DONE = { verification_id: null, verified_by_name: null, verified_at: null, note: null };
  const DONE = {
    verification_id: 'v-1',
    verified_by_name: 'Sam Reed',
    verified_at: '2026-12-28T15:00:00Z',
    note: null,
  };
  const riding = (check: ClassEligibility | null): DeskExhibitor => ({
    ...PAT,
    horses: [
      { horse_id: 'h-1', horse_name: 'Sadie', barn_name: null, age_check: null, registrations: [], class_eligibility: check },
    ],
  });
  /** Whatever the panel sends about sign-offs. */
  const listen = () => {
    const sent: { url: string; method?: string; body: unknown }[] = [];
    global.fetch = jest.fn((url: string, init?: RequestInit) => {
      if (!url.includes('/verifications')) return new Promise(() => {});
      sent.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null });
      return Promise.resolve({ ok: true, status: 201, json: async () => ({}) } as Response);
    }) as unknown as typeof fetch;
    return sent;
  };

  it('names the classes, and one press signs off the ones on screen', async () => {
    const sent = listen();
    draw(riding({ status: 'unverified', classes: [HALTER, REINING], ...NOT_DONE }));
    expect(screen.getByText('Horse and Exhibitor Class Eligibility')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Classes entered' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '1 Amateur Halter Mares',
      '22 Junior Reining',
    ]);
    expect(screen.getByText(/Check that Pat Lee and Sadie are both eligible for these classes/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'I checked it' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/shows/show-1/verifications',
      method: 'POST',
      body: { kind: 'class_eligibility', exhibitor_id: 'ex-1', horse_id: 'h-1', class_ids: ['c-1', 'c-22'] },
    });
  });

  it('comes back for a class entered since, and marks that class', () => {
    draw(riding({ status: 'stale', classes: [HALTER, { ...REINING, added: true }], ...DONE }));
    expect(screen.getByText(/Sam Reed checked this before the added class was entered/)).toBeTruthy();
    expect(screen.getByText(/both eligible for the added class, then press/)).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toContain('22 Junior Reining (added)');
    expect(screen.getByRole('button', { name: 'I checked it' })).toBeTruthy();
  });

  it('once checked, says who by and can be undone', async () => {
    const sent = listen();
    draw(riding({ status: 'verified', classes: [HALTER], ...DONE }));
    expect(screen.queryByText(/Check that Pat Lee/)).toBeNull();
    expect(screen.getByText(/Sam Reed ·/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(sent).toEqual([{ url: '/api/shows/show-1/verifications/v-1', method: 'DELETE', body: null }]));
  });

  it('is not there at a show that does not check it', () => {
    draw(riding(null));
    expect(screen.queryByText('Horse and Exhibitor Class Eligibility')).toBeNull();
  });
});
