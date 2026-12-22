// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import DeskClient from './DeskClient';
import type { DeskExhibitor } from './types';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const TYPED_IN = {
  exhibitor_id: 'typed-in',
  exhibitor_name: 'Pat Lee',
  show_entry_id: 'se-1',
  back_number: 12,
  back_numbers: [12],
  preferred_back_number: null,
  signed_up: false,
  cancelled_at: null,
  entries: [],
  side_pot_ids: [],
  memberships: [],
  horses: [],
  waivers: [],
  emergency_contact: { status: 'missing', name: null, phone: null },
  contact: { email: null, email_source: null, office_email: null, phone: null, has_any: false },
  details_shared: true,
  paperwork_outstanding: 0,
  billed_cents: 0,
  net_paid_cents: 0,
  balance_cents: 0,
  bill: null,
  payment_count: 0,
} as unknown as DeskExhibitor;

/** An account on the roster that never registered for this show. A lower back
 *  number, so it sorts ahead of the typed-in record. */
const HIDDEN = {
  ...TYPED_IN,
  exhibitor_id: 'account',
  show_entry_id: 'se-2',
  back_number: 3,
  back_numbers: [3],
  details_shared: false,
} as DeskExhibitor;

/** Draws the desk of a show with these records on its roster, for its office or a
 *  GaitDesk admin, and returns every address it asked. Only the desk itself answers. */
function draw(exhibitors: DeskExhibitor[], { admin = false } = {}) {
  const desk = {
    show_id: 'show-1',
    show_name: 'Spring Show',
    show_status: 'PUBLISHED',
    signup_open: true,
    breed_association_code: null,
    requires_physical_document_check: false,
    exhibitors,
    classes: [],
    side_pots: [],
    futurities: [],
    totals: { entries: 0 },
  };
  const urls: string[] = [];
  global.fetch = jest.fn((url: string) => {
    urls.push(url);
    return url === '/api/shows/show-1/desk'
      ? Promise.resolve({ ok: true, json: async () => desk })
      : new Promise(() => {});
  }) as unknown as typeof fetch;
  render(<DeskClient showId="show-1" associations={[]} breeds={[]} colors={[]} patterns={[]} canMerge={admin} />);
  return urls;
}

/** Opens Pat Lee's panel, and returns whose possible duplicates were looked up. */
async function openPat(exhibitors: DeskExhibitor[], { admin = false } = {}) {
  const urls = draw(exhibitors, { admin });
  fireEvent.click(await screen.findByRole('button', { name: /^Pat Lee/ }));
  return urls.filter((url) => url.includes('/merge')).map((url) => url.split('/').at(-2));
}

beforeEach(() => window.localStorage.clear());

const TWICE = [TYPED_IN, { ...TYPED_IN, exhibitor_id: 'typed-in-2' }];

describe('two records of one name on the desk', () => {
  it.each([
    ['both typed in', TWICE],
    ['one an account that never registered', [HIDDEN, TYPED_IN]],
  ])('are GaitDesk’s to join, not a show office’s: %s', async (_which, records) => {
    expect(await openPat(records)).toEqual([]);
    expect(screen.getByText(/only GaitDesk can/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ask GaitDesk to join them' }).getAttribute('href')).toBe(
      '/contact?topic=running_shows',
    );
    expect(screen.queryByText(/join the records/)).toBeNull();
  });

  it('can be joined by a GaitDesk admin, where they were noticed', async () => {
    expect(await openPat(TWICE, { admin: true })).toEqual(['typed-in']);
    expect(screen.getByText(/join the records: everything moves onto the one you keep/)).toBeTruthy();
    expect(screen.queryByText(/ask GaitDesk/)).toBeNull();
  });
});

it('never tells a show office that another record matches somebody', async () => {
  expect(await openPat([TYPED_IN])).toEqual([]);
});
