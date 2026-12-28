/** @jest-environment jsdom */
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type ExhibitorsManagerType from '@/app/admin/exhibitors/ExhibitorsManager';
import type { RegistryRow } from '@/app/admin/exhibitors/ExhibitorsManager';
import type HorsesManagerType from '@/app/admin/horses/HorsesManager';
import type { RegistryHorse } from '@/app/admin/horses/HorsesManager';
import type TrainersManagerType from '@/app/admin/trainers/TrainersManager';
import type { RegistryTrainer } from '@/app/admin/trainers/TrainersManager';
import type UsersManagerType from '@/app/admin/users/UsersManager';
import type { RegistryUser } from '@/app/admin/users/UsersManager';
import type VenuesManagerType from '@/app/admin/venues/VenuesManager';
import type { RegistryVenue } from '@/app/admin/venues/VenuesManager';

/** The horse, trainer, exhibitor, venue and user pages. The Judge Registry, laid out the
 *  same, has its own: `app/admin/judges/JudgesManager.test.tsx`. */

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
// Reached through `lib/subscriptions`, and it loads next-auth, which Jest cannot.
jest.mock('../../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));

// Loaded after the mock: it is not hoisted above a static import here.
let HorsesManager: typeof HorsesManagerType;
let TrainersManager: typeof TrainersManagerType;
let ExhibitorsManager: typeof ExhibitorsManagerType;
let VenuesManager: typeof VenuesManagerType;
let UsersManager: typeof UsersManagerType;
beforeAll(async () => {
  HorsesManager = (await import('@/app/admin/horses/HorsesManager')).default;
  TrainersManager = (await import('@/app/admin/trainers/TrainersManager')).default;
  ExhibitorsManager = (await import('@/app/admin/exhibitors/ExhibitorsManager')).default;
  VenuesManager = (await import('@/app/admin/venues/VenuesManager')).default;
  UsersManager = (await import('@/app/admin/users/UsersManager')).default;
});

const realFetch = global.fetch;
/** jsdom has no layout, and so no `scrollIntoView`. */
const mockScroll = jest.fn();
beforeEach(() => {
  Element.prototype.scrollIntoView = mockScroll;
});
afterEach(() => {
  global.fetch = realFetch;
  mockScroll.mockClear();
  mockRefresh.mockClear();
});

const HORSE: RegistryHorse = {
  id: 'dusty',
  name: 'Dusty Trail',
  barn_name: 'Dusty',
  sex: 'Mare',
  owner_exhibitor_name: 'Pat Lane',
  owner_name: null,
  trainer_name: 'Lee Moss',
  breed_names: ['Paint', 'Quarter Horse'],
  color_name: 'Bay',
  pattern_name: 'Tobiano',
  age: 7,
  created_at: null,
};
const TRAINER: RegistryTrainer = {
  id: 'lee',
  user_id: 'user-lee',
  name: 'Lee Moss',
  business_name: 'Moss Performance',
  city: 'Ocala',
  state: 'FL',
  country: 'US',
  private_phone: null,
  phone: '555-0100',
  email: null,
  user_email: 'lee@example.com',
  horse_count: 0,
  created_at: '2026-03-04T12:00:00Z',
  is_public: true,
  is_pro: false,
  pro_request_plan: 'annual',
};
const WALK_UP: RegistryRow = {
  id: 'walk-up',
  full_name: 'Pat Lain',
  email: null,
  has_account: false,
  office_record: true,
  created_at: '2026-03-04T12:00:00Z',
  shows: 0,
  class_entries: 0,
};
const ACCOUNT: RegistryRow = { ...WALK_UP, id: 'account', full_name: 'Pat Lane', has_account: true, office_record: false, shows: 2 };

const VENUE: RegistryVenue = {
  id: 'fair',
  name: 'County Fairgrounds',
  address: '1 Fair Rd',
  city: 'Rochester',
  state: 'MN',
  zip: '55904',
  created_at: null,
};
const MANAGER: RegistryUser = {
  id: 'pat',
  full_name: 'Pat Lane',
  email: 'pat@example.com',
  role: 'SHOW_MANAGER',
  is_approved: false,
  is_tester: true,
  last_login_at: null,
  created_at: '2026-03-04T12:00:00Z',
};

type Answer = { ok?: boolean; body: unknown };

/** `answers` by "METHOD path"; every search is recorded. */
function serve(answers: Record<string, Answer>) {
  const calls: string[] = [];
  const searches: Record<string, string>[] = [];
  global.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
    const [path, query] = String(url).split('?');
    const call = `${init?.method ?? 'GET'} ${path}`;
    calls.push(call);
    if (query) searches.push(Object.fromEntries(new URLSearchParams(query)));
    const { ok = true, body } = answers[call] ?? { body: [] };
    return { ok, json: async () => body };
  }) as unknown as typeof fetch;
  return { calls, searches };
}

const search = (many: string, text: string) =>
  fireEvent.change(screen.getByLabelText(`Search ${many}`), { target: { value: text } });
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const showHorses = () =>
  render(<HorsesManager options={{ total: 108, breeds: [{ id: 'paint', name: 'Paint' }] }} />);
const showTrainers = (pro_requests = 0) =>
  render(<TrainersManager options={{ total: 7, listed: 5, pro_requests, states: ['FL'] }} />);
const showExhibitors = () => render(<ExhibitorsManager options={{ total: 42, with_account: 27 }} />);
const showVenues = () => render(<VenuesManager options={{ total: 7, states: ['MN'] }} />);
const showUsers = (pending = 0) =>
  render(<UsersManager options={{ total: 55, pending, roles: [{ role: 'SHOW_MANAGER', users: 6 }] }} />);

describe('every registry page', () => {
  it.each([
    ['horses', 'Find a horse', showHorses, '108 in the registry', '/api/horses/registry'],
    ['trainers', 'Find a trainer', showTrainers, '7 in the registry, 5 listed', '/api/trainers/search'],
    ['exhibitors', 'Find an exhibitor', showExhibitors, '42 on file, 27 with an account', '/api/exhibitors/registry'],
    ['venues', 'Find a venue', showVenues, '7 in the directory', '/api/venues/search'],
    ['users', 'Find a user', showUsers, '55 with a login', '/api/users/search'],
  ])('opens with the first %s on file, and how many there are', async (many, title, show, count, path) => {
    const row = { horses: HORSE, trainers: TRAINER, exhibitors: ACCOUNT, venues: VENUE, users: MANAGER }[many]!;
    const { calls, searches } = serve({ [`GET ${path}`]: { body: { total: 60, [many]: [row] } } });
    show();
    expect(screen.queryByText(title)).not.toBeNull();
    expect(screen.queryByText(count)).not.toBeNull();
    await screen.findByText('Showing 1 of 60');
    expect(screen.queryByText('full_name' in row ? row.full_name : row.name)).not.toBeNull();
    expect(searches).toEqual([{ limit: '50' }]);
    // Never the whole list: the next 50 are asked for.
    fireEvent.click(screen.getByText('Show more'));
    await waitFor(() => expect(searches[1]).toEqual({ limit: '100' }));
    expect(calls.filter((call) => call === `GET ${path}`)).toHaveLength(2);
  });

  it('stops at the 1,000 the API gives at most, and says how to see the rest', async () => {
    const { searches } = serve({ 'GET /api/users/search': { body: { total: 1200, users: [MANAGER] } } });
    showUsers();
    await screen.findByText('Showing 1 of 1200');
    for (let limit = 100; limit <= 1000; limit += 50) {
      fireEvent.click(screen.getByText('Show more'));
      await waitFor(() => expect(searches.at(-1)).toEqual({ limit: String(limit) }));
      await screen.findByText('Showing 1 of 1200');
    }
    expect(screen.queryByText('Show more')).toBeNull();
    expect(screen.queryByText('Search or choose a filter to see the rest.')).not.toBeNull();
  });

  it('tells nothing on file from nothing found', async () => {
    serve({ 'GET /api/venues/search': { body: { total: 0, venues: [] } } });
    showVenues();
    await screen.findByText('No venues on file yet.');
    search('venues', 'fair');
    await screen.findByText('No venues match your search.');
  });

  it('offers another try when an older API answers in another shape', async () => {
    serve({ 'GET /api/exhibitors/registry': { body: [ACCOUNT] } });
    showExhibitors();
    await screen.findByText(/Could not load the exhibitors\./);
    serve({ 'GET /api/exhibitors/registry': { body: { total: 1, exhibitors: [ACCOUNT] } } });
    fireEvent.click(screen.getByText('Try again'));
    await screen.findByText('Pat Lane');
  });
});

describe('HorsesManager', () => {
  it('sends the filters chosen and prints what is on file', async () => {
    const { searches } = serve({ 'GET /api/horses/registry': { body: { total: 1, horses: [HORSE] } } });
    showHorses();
    search('horses', 'dusty');
    choose('Filter by sex', 'Mare');
    choose('Filter by breed', 'paint');
    await screen.findByText('Dusty Trail');
    expect(searches).toEqual([{ limit: '50', q: 'dusty', sex: 'Mare', breed_id: 'paint' }]);
    for (const fact of ['Dusty', 'Pat Lane', 'Lee Moss', 'Paint, Quarter Horse', 'Bay Tobiano', '7']) {
      expect(screen.queryByText(fact)).not.toBeNull();
    }
  });

  it('takes a deleted horse off the page', async () => {
    const { calls } = serve({ 'GET /api/horses/registry': { body: { total: 1, horses: [HORSE] } } });
    showHorses();
    search('horses', 'dusty');
    fireEvent.click(await screen.findByText('Delete'));
    fireEvent.click(screen.getByText('Yes, delete'));
    await waitFor(() => expect(screen.queryByText('Dusty Trail')).toBeNull());
    expect(calls).toContain('DELETE /api/horses/dusty');
    expect(screen.queryByText('No horses match your search.')).not.toBeNull();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('keeps a horse that could not be deleted, and says why', async () => {
    serve({
      'GET /api/horses/registry': { body: { total: 1, horses: [HORSE] } },
      'DELETE /api/horses/dusty': { ok: false, body: { detail: 'Still entered at a show.' } },
    });
    showHorses();
    search('horses', 'dusty');
    fireEvent.click(await screen.findByText('Delete'));
    fireEvent.click(screen.getByText('Yes, delete'));
    await screen.findByText('Still entered at a show.');
    expect(screen.queryByText('Dusty Trail')).not.toBeNull();
  });
});

describe('TrainersManager', () => {
  it('sends the filters chosen and prints what is on file', async () => {
    const { searches } = serve({ 'GET /api/trainers/search': { body: { total: 1, trainers: [TRAINER] } } });
    showTrainers();
    choose('Filter by state', 'FL');
    choose('Filter by listing', 'listed');
    choose('Filter by plan', 'requested');
    choose('Filter by account', 'linked');
    await screen.findByText('Moss Performance');
    expect(searches).toEqual([
      { limit: '50', state: 'FL', listing: 'listed', plan: 'requested', account: 'linked' },
    ]);
    // No horses is a count, not nothing on file.
    for (const fact of ['Ocala, FL, US', 'lee@example.com', '0']) expect(screen.queryByText(fact)).not.toBeNull();
  });

  it('says who is asking for Pro before anybody is searched for', () => {
    serve({});
    showTrainers(2);
    expect(screen.queryByText(/2 asking for Trainer Registry Pro/)).not.toBeNull();
  });
});

describe('ExhibitorsManager', () => {
  const both = { 'GET /api/exhibitors/registry': { body: { total: 2, exhibitors: [WALK_UP, ACCOUNT] } } };

  it('offers a rename and a removal only where there is no login', async () => {
    serve(both);
    showExhibitors();
    choose('Filter by account', 'office');
    await screen.findByText('Pat Lane');
    expect(screen.getAllByText('Rename')).toHaveLength(1);
    expect(screen.getAllByText('Remove')).toHaveLength(1);
    expect(screen.getAllByText('Join with…')).toHaveLength(2);
  });

  it('keeps a record being renamed on screen when the search moves on', async () => {
    const { calls } = serve({ ...both, 'PATCH /api/exhibitors/walk-up': { body: {} } });
    showExhibitors();
    search('exhibitors', 'pat');
    fireEvent.click(await screen.findByText('Rename'));
    serve({ 'GET /api/exhibitors/registry': { body: { total: 0, exhibitors: [] } } });
    search('exhibitors', 'moss');
    await screen.findByText('No exhibitors match your search.');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Pat Layne' } });
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('Pat Layne');
    expect(calls).toContain('GET /api/exhibitors/registry');
  });

  it('joins two records found by two searches', async () => {
    serve({ 'GET /api/exhibitors/registry': { body: { total: 1, exhibitors: [WALK_UP] } } });
    showExhibitors();
    search('exhibitors', 'lain');
    fireEvent.click(await screen.findByText('Join with…'));
    const { calls } = serve({ 'GET /api/exhibitors/registry': { body: { total: 1, exhibitors: [ACCOUNT] } } });
    search('exhibitors', 'lane');
    fireEvent.click(await screen.findByText('Join with Pat Lain'));
    const confirm = await screen.findByText('Yes, join them');
    // Asked above the list, however far down it the second one was picked.
    expect(mockScroll.mock.contexts).toHaveLength(1);
    expect((mockScroll.mock.contexts[0] as Element).contains(confirm)).toBe(true);
    fireEvent.click(confirm);
    await screen.findByText(/Joined\. Everything now sits on/);
    // The record with the login is the one kept, and the search is run again.
    expect(calls).toContain('POST /api/exhibitors/account/merge');
    await waitFor(() => expect(calls.filter((c) => c === 'GET /api/exhibitors/registry')).toHaveLength(2));
    expect(mockRefresh).toHaveBeenCalled();
  });
});

describe('VenuesManager', () => {
  it('sends the filters chosen, and prints the whole address', async () => {
    const { searches } = serve({ 'GET /api/venues/search': { body: { total: 1, venues: [VENUE] } } });
    showVenues();
    search('venues', 'fair');
    choose('Filter by state', 'MN');
    await screen.findByText('1 Fair Rd, Rochester, MN 55904');
    expect(searches).toEqual([{ limit: '50', q: 'fair', state: 'MN' }]);
  });

  it('keeps a venue a show is held at, and says why', async () => {
    serve({
      'GET /api/venues/search': { body: { total: 1, venues: [VENUE] } },
      'DELETE /api/venues/fair': { ok: false, body: { detail: 'A show is held at this venue.' } },
    });
    showVenues();
    search('venues', 'fair');
    fireEvent.click(await screen.findByText('Delete'));
    fireEvent.click(screen.getByText('Yes, delete'));
    await screen.findByText('A show is held at this venue.');
    expect(screen.queryByText('County Fairgrounds')).not.toBeNull();
  });
});

describe('UsersManager', () => {
  const found = { 'GET /api/users/search': { body: { total: 60, users: [MANAGER] } } };
  const realUrl = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  afterEach(() => {
    URL.createObjectURL = realUrl.create;
    URL.revokeObjectURL = realUrl.revoke;
  });

  it('says how many hold each role in the filter', () => {
    serve({});
    showUsers();
    expect(screen.queryByText('Show Manager (6)')).not.toBeNull();
    expect(screen.queryByText('Scribe (0)')).not.toBeNull();
  });

  it('finds who is waiting for approval, and approves them in place', async () => {
    const { calls, searches } = serve(found);
    showUsers(1);
    fireEvent.click(screen.getByText('show them'));
    fireEvent.click(await screen.findByText('Approve'));
    await waitFor(() => expect(screen.queryByText('Pending')).toBeNull());
    expect(searches).toEqual([{ limit: '50', status: 'pending' }]);
    expect(calls).toContain('POST /api/users/pat/approve');
    expect(screen.queryByText('Pat Lane')).not.toBeNull();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('switches testing-only shows from the card, and puts it back when the save fails', async () => {
    const flag = 'PUT /api/users/pat/tester';
    const { calls } = serve({ ...found, [flag]: { body: { is_tester: false } } });
    showUsers();
    const button = await screen.findByRole('switch', { name: 'Sees testing-only shows: Pat Lane' });
    expect(screen.queryByText('Tester', { selector: 'span' })).not.toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByText('Tester', { selector: 'span' })).toBeNull());
    expect(calls).toContain(flag);
    expect(button.getAttribute('aria-checked')).toBe('false');

    serve({ ...found, [flag]: { ok: false, body: { error: 'Backend unavailable' } } });
    fireEvent.click(button);
    await screen.findByText('Backend unavailable');
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('Tester', { selector: 'span' })).toBeNull();
  });

  it('exports everybody the search matches, not only those on screen', async () => {
    const files: Blob[] = [];
    URL.createObjectURL = ((file: Blob) => (files.push(file), 'blob:')) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    const { calls, searches } = serve({ ...found, 'GET /api/users/export': { body: [MANAGER, MANAGER] } });
    showUsers();
    expect(screen.queryByText('Export all (CSV)')).not.toBeNull();
    choose('Filter by role', 'SHOW_MANAGER');
    await screen.findByText('Showing 1 of 60');
    fireEvent.click(screen.getByText('Export matches (CSV)'));
    await waitFor(() => expect(files).toHaveLength(1));
    expect(calls).toContain('GET /api/users/export');
    expect(searches.at(-1)).toEqual({ role: 'SHOW_MANAGER' });
  });

  it('says so when the export fails', async () => {
    serve({ 'GET /api/users/export': { ok: false, body: { error: 'Backend unavailable' } } });
    showUsers();
    fireEvent.click(screen.getByText('Export all (CSV)'));
    await screen.findByText('Backend unavailable');
  });
});
