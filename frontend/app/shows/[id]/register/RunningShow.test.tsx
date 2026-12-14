// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';

import type { MyShowStanding } from '@/lib/my-shows';
import ExhibitorStatusBanner from '../_components/ExhibitorStatusBanner';
import type ClassEntryScreenType from './ClassEntryScreen';
import type RegisterShowFormType from './RegisterShowForm';
import type { PreviewData, Signup } from './types';

// What an exhibitor finds at a show that is under way and still taking sign-ups:
// a first sign-up goes through like any other, and what was booked is the
// office's to change afterwards.

// Neither mock is hoisted above a static import here, so both screens are
// loaded after them.
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
jest.mock('next-auth/react', () => ({ signIn: jest.fn(), useSession: () => ({ data: null }) }));

let ClassEntryScreen: typeof ClassEntryScreenType;
let RegisterShowForm: typeof RegisterShowFormType;
beforeAll(async () => {
  // The wizard notes on the server that a registration was started.
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }) as Response) as unknown as typeof fetch;
  ClassEntryScreen = (await import('./ClassEntryScreen')).default;
  RegisterShowForm = (await import('./RegisterShowForm')).default;
});

const SIGNUP: Signup = {
  show_entry_id: 'se1',
  registered_at: '2026-12-12T15:00:00Z',
  back_number: 7,
  preferred_back_number: null,
  arrival_date: null,
  departure_date: null,
  notes: null,
  stall_request: null,
  reservations: [],
};

function preview(open: boolean, signup: Signup | null = null): PreviewData {
  return {
    signup,
    profile: {
      complete: true,
      missing: [],
      checklist: [],
      exhibitor: {
        id: 'e1',
        full_name: 'Ann Rider',
        date_of_birth: null,
        phone: null,
        address: null,
        city: null,
        state: null,
        zip: null,
        emergency_contact_name: null,
        emergency_contact_phone: null,
        parent_guardian_name: null,
        parent_guardian_phone: null,
      },
    },
    registrations: [],
    cancellation: { self_service: false, days_until_show: 0, days_before: 0, deadline: null },
    registration: {
      answered: true,
      signup_open: open,
      registration_open: open,
      signup_deadline: '2026-12-14',
      class_entry_open: true,
      class_entry_closes: 'class_start',
    },
    show: {
      id: 's1',
      name: 'Winter Classic',
      status: 'ACTIVE',
      start_date: '2026-12-12',
      end_date: '2026-12-14',
      show_type_code: 'OPEN',
      offers_lodging: true,
    },
    exhibitor: { id: 'e1', full_name: 'Ann Rider' },
    classes: [],
    horses: [{ id: 'h1', name: 'Dusty', is_solid_paint_bred: false, owns_horse: true }],
    existing_entries: [],
    bill: {
      class_lines: [],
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
  };
}

describe('the class page at a running show', () => {
  it('sends somebody not signed up to sign up while sign-up is open', () => {
    render(<ClassEntryScreen showId="s1" preview={preview(true)} />);
    expect(screen.getByText(/still taking sign-ups/)).toBeTruthy();
    const links = screen.getAllByRole('link').map(a => a.getAttribute('href'));
    expect(links).toContain('/shows/s1/register');
  });

  it('sends them to the office once it has closed', () => {
    render(<ClassEntryScreen showId="s1" preview={preview(false)} />);
    expect(screen.getByText(/online sign-up has closed/)).toBeTruthy();
    const links = screen.getAllByRole('link').map(a => a.getAttribute('href'));
    expect(links).not.toContain('/shows/s1/register');
    expect(links.some(href => href?.startsWith('/shows/s1/contact'))).toBe(true);
  });
});

describe('the registration steps at a running show', () => {
  it('leaves the stalls step open to a first sign-up', () => {
    render(<RegisterShowForm showId="s1" preview={preview(true)} futurities={[]} signupData={null} />);
    expect(screen.queryByText(/The show office changes these now/)).toBeNull();
  });

  it('shuts it once they are signed up, and says whose it is', () => {
    render(
      <RegisterShowForm showId="s1" preview={preview(true, SIGNUP)} futurities={[]} signupData={null} />,
    );
    expect(screen.getAllByText(/The show office changes these now/).length).toBeGreaterThan(0);
    expect(screen.getByText(/still change your details, memberships and horses/)).toBeTruthy();
  });
});

describe('the show page banner at a running show', () => {
  const standing: MyShowStanding = {
    show_id: 's1',
    signed_up: false,
    registered_at: null,
    cancelled_at: null,
    cancellation: null,
    back_number: null,
    entry_count: 2,
    arrival_date: null,
    departure_date: null,
    waivers_outstanding: 0,
    offers_lodging: true,
  };
  const links = () => screen.queryAllByRole('link').map(a => a.getAttribute('href'));

  it('offers sign-up to somebody the office entered, only while it is open', () => {
    const { unmount } = render(
      <ExhibitorStatusBanner showId="s1" showStatus="ACTIVE" standing={standing} signupOpen />,
    );
    expect(links()).toContain('/shows/s1/register');
    unmount();
    render(
      <ExhibitorStatusBanner showId="s1" showStatus="ACTIVE" standing={standing} signupOpen={false} />,
    );
    expect(links()).not.toContain('/shows/s1/register');
  });

  it('does not offer somebody signed up a change to their stalls', () => {
    render(
      <ExhibitorStatusBanner
        showId="s1"
        showStatus="ACTIVE"
        standing={{ ...standing, signed_up: true, registered_at: '2026-12-12T15:00:00Z' }}
        signupOpen
      />,
    );
    expect(screen.queryByText(/Change stalls/)).toBeNull();
  });
});
