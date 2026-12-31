// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';

import { buildShowHub } from '@/lib/show-hub';
import { signUpLink } from '@/lib/show-signup';
import type { MyShowStanding } from '@/lib/my-shows';
import ExhibitorStatusBanner from '../_components/ExhibitorStatusBanner';
import SignupClosedNotice from '../_components/SignupClosedNotice';
import type ClassEntryScreenType from './ClassEntryScreen';
import type FuturityEntryType from './FuturityEntry';
import type { ExhibitorFuturity } from './FuturityEntry';
import type { PreviewData, Signup } from './types';

// A show locked until its organization is on Pro again, as an exhibitor sees it (the
// owner, 2026-12-30: "block sign ups on locked shows"): nothing offers a sign-up or an
// entry, what they have can still be dropped, and the reason is not a date gone by.

// Not hoisted above a static import here, so these are loaded after it.
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

let ClassEntryScreen: typeof ClassEntryScreenType;
let FuturityEntry: typeof FuturityEntryType;
beforeAll(async () => {
  global.fetch = jest.fn(async () => ({ ok: false, json: async () => ({}) }) as Response) as unknown as typeof fetch;
  ClassEntryScreen = (await import('./ClassEntryScreen')).default;
  FuturityEntry = (await import('./FuturityEntry')).default;
});

const PAUSED = /isn’t taking sign-ups or new entries right now/;
const text = () => document.body.textContent ?? '';
const links = () => screen.queryAllByRole('link').map((a) => a.getAttribute('href'));

const LINE = {
  entry_id: 'en1',
  class_id: 'c1',
  class_number: '12',
  class_name: 'Amateur Trail',
  class_date: '2027-05-07',
  horse_id: 'h1',
  horse_name: 'Dusty',
  entry_fee_cents: 2500,
  sanction_fee_cents: 0,
};

function preview(signup: Signup | null, paused = true): PreviewData {
  return {
    signup,
    registration: {
      answered: true,
      signup_open: !paused,
      signup_paused: paused,
      registration_open: true,
      signup_deadline: '2027-05-01',
      class_entry_open: true,
      class_entry_closes: 'class_start',
    },
    show: {
      id: 's1',
      name: 'Spring Show',
      status: 'PUBLISHED',
      start_date: '2027-05-07',
      end_date: '2027-05-08',
      breed_association_code: null,
      offers_lodging: true,
    },
    exhibitor: { id: 'e1', full_name: 'Ann Rider' },
    registrations: [],
    classes: [],
    horses: [{ id: 'h1', name: 'Dusty', owns_horse: true }],
    existing_entries: [{ id: 'en1', class_id: 'c1', horse_id: 'h1' }],
    bill: {
      class_lines: signup ? [LINE] : [],
      reservation_lines: [],
      charge_lines: [],
      sanction_lines: [],
      futurity_lines: [],
      side_pot_lines: [],
      class_fee_total_cents: 0,
      class_sanction_total_cents: 0,
      sanction_total_cents: 0,
      reservation_total_cents: 0,
      charge_total_cents: 0,
      futurity_total_cents: 0,
      side_pot_total_cents: 0,
      total_cents: 0,
    },
  } as unknown as PreviewData;
}

const SIGNED_UP = {
  show_entry_id: 'se1',
  registered_at: '2027-02-01T15:00:00Z',
  back_number: 7,
  preferred_back_number: null,
  reservations: [],
} as unknown as Signup;

describe('the class page', () => {
  it('lets somebody signed up scratch, and enter nothing', () => {
    const { unmount } = render(<ClassEntryScreen showId="s1" preview={preview(SIGNED_UP, false)} />);
    expect(screen.queryAllByRole('combobox').length).toBeGreaterThan(0);
    unmount();

    render(<ClassEntryScreen showId="s1" preview={preview(SIGNED_UP)} />);
    expect(text()).toMatch(PAUSED);
    expect(text()).toContain('You can still scratch a class you’re in.');
    expect(screen.queryAllByRole('combobox')).toEqual([]);
    expect(screen.getByRole('button', { name: /withdraw|scratch|remove/i })).toBeTruthy();
  });

  it('sends somebody who isn’t to the office, to ask when', () => {
    render(<ClassEntryScreen showId="s1" preview={preview(null)} />);
    expect(text()).toMatch(PAUSED);
    expect(text()).toContain('Ask the show office when it will.');
    expect(text()).not.toMatch(/closed after/);
    expect(links()).not.toContain('/shows/s1/register');
  });
});

it('the notice names no day, unless it is the day that closed it', () => {
  const { unmount } = render(<SignupClosedNotice showId="s1" deadline="2027-05-01" paused />);
  expect(text()).toMatch(PAUSED);
  expect(text()).not.toMatch(/May|closed/);
  unmount();
  render(<SignupClosedNotice showId="s1" deadline="2027-05-01" />);
  expect(text()).toContain('Online sign-up closed after Sat, May 1.');
});

it('a futurity takes no new entry and lets one be withdrawn', () => {
  const futurity = {
    id: 'f1',
    name: 'Spring Futurity',
    classes: [],
    fee_tiers: [{ id: 't1', name: 'Open', description: null, amount_cents: 5000 }],
    membership_options: [],
    my_entries: [{ id: 'fe1', horse_id: 'h1', horse_name: 'Dusty', entered_classes: [] }],
  } as unknown as ExhibitorFuturity;
  render(
    <FuturityEntry
      showId="s1"
      futurities={[futurity]}
      horses={[
        { id: 'h1', name: 'Dusty' },
        { id: 'h2', name: 'Scout' },
      ]}
      signedUp
      paused
    />,
  );
  expect(text()).toMatch(PAUSED);
  expect(screen.queryAllByRole('combobox')).toEqual([]);
  expect(screen.getByRole('button', { name: 'Withdraw' })).toBeTruthy();
});

describe('the show page', () => {
  const show = { status: 'PUBLISHED', signup_open: false, signup_paused: true, entry_deadline: '2027-05-01' };
  const standing = { show_id: 's1', signed_up: true, entry_count: 1, cancelled_at: null } as unknown as MyShowStanding;
  const visitor = { signedIn: false, canSelfRegister: false, standing: null };

  it.each(['PUBLISHED', 'ACTIVE'])('sends a visitor to the office rather than to sign up (%s)', (status) => {
    const { signUp } = buildShowHub('s1', { ...show, status }, visitor);
    expect(signUp).toEqual(signUpLink('s1', status, false, true));
    expect(signUp?.href).toBe('/shows/s1/contact?about=entering');
    expect(signUp?.hint).toMatch(PAUSED);
  });

  it.each(['PUBLISHED', 'ACTIVE'])('offers an exhibitor their classes to drop, not to add (%s)', (status) => {
    const viewer = { signedIn: true, canSelfRegister: true, standing };
    const [classes] = buildShowHub('s1', { ...show, status }, viewer).mine;
    expect([classes.title, classes.description]).toEqual([
      'My Classes',
      'What you’re entered in. You can drop a class, but not enter one right now.',
    ]);
  });

  it('says so in their banner', () => {
    render(
      <ExhibitorStatusBanner showId="s1" showStatus="PUBLISHED" standing={standing} signupOpen={false} entriesPaused />,
    );
    expect(text()).toContain('Entered in 1 class. This show isn’t taking new entries right now.');
    expect(screen.getByRole('link', { name: 'My classes →' })).toBeTruthy();
  });
});
