// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ShowBillImport } from '@/lib/showbill-import';
import type { Show } from './ShowList';
import ShowsByOrganization from './ShowsByOrganization';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
// Next's own follows an address changed in place, so this one does too.
jest.mock('next/navigation', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  const replace = window.history.replaceState.bind(window.history);
  const heard = new Set<() => void>();
  window.history.replaceState = (...to: Parameters<typeof replace>) => {
    replace(...to);
    heard.forEach((tell) => tell());
  };
  const listen = (tell: () => void) => {
    heard.add(tell);
    return () => heard.delete(tell);
  };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(listen, () => window.location.search)) };
});

/**
 * My Shows by organization (the owner's request, 2026-12-29): the buttons the
 * organization pages have, opening on every organization's shows.
 */

const PAINT = { id: 'paint', name: 'Paint Club' };
const REINING = { id: 'reining', name: 'Reining Club' };
const NEW_CLUB = { id: 'new', name: 'New Club' };

const show = (name: string, company: { id: string; name: string } | null, status = 'DRAFT'): Show => ({
  id: name,
  name,
  venue: 'Fairgrounds',
  start_date: '2027-05-01',
  end_date: '2027-05-02',
  status,
  company_id: company?.id ?? null,
  company_name: company?.name ?? null,
});
const SHOWS = [
  show('Spring Paint Show', PAINT),
  show('Fall Paint Show', PAINT, 'PUBLISHED'),
  show('Reining Classic', REINING),
  // Hired for one show by a club she does not work for, and one from before
  // shows had an organization.
  show('Neighbor Show', { id: 'other', name: 'Other Club' }),
  show('Old Show', null),
];
const read = (name: string, company_id: string | null) =>
  ({ id: name, status: 'succeeded', original_filename: name, show_id: null, company_id }) as ShowBillImport;

const draw = (companies = [PAINT, REINING, NEW_CLUB], reads: ShowBillImport[] = []) =>
  render(<ShowsByOrganization shows={SHOWS} reads={reads} companies={companies} role="SHOW_MANAGER" />);

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const picked = () => screen.queryAllByRole('button', { pressed: true }).map((b) => b.textContent);
const listed = () => SHOWS.map((s) => s.name).filter((name) => screen.queryByText(name));
const card = (name: string) => screen.getByText(name).closest('li')!.textContent;

beforeEach(() => window.history.replaceState(null, '', '/admin/shows'));

describe('My Shows by organization', () => {
  it("opens on every organization's shows, and says whose each one is", () => {
    draw();
    expect(
      within(screen.getByRole('group', { name: 'Which organization' }))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All organizations', 'Paint Club', 'Reining Club', 'New Club']);
    expect(picked()).toEqual(['All organizations']);
    expect(listed()).toEqual(SHOWS.map((s) => s.name));
    expect(card('Reining Classic')).toContain('Fairgrounds · 2027-05-01 – 2027-05-02 · Reining Club');
    expect(card('Neighbor Show')).toContain('Other Club');
    expect(card('Old Show')).toContain('No organization');
  });

  it("lists the picked organization's shows, counts them, and keeps the pick in the address", async () => {
    draw();
    await press('Paint Club');
    expect(picked()).toEqual(['Paint Club']);
    expect(listed()).toEqual(['Spring Paint Show', 'Fall Paint Show']);
    expect(screen.getByRole('button', { name: 'All 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Draft 1' })).toBeTruthy();
    // They are all one organization's, so no card says so.
    expect(card('Fall Paint Show')).not.toContain('Paint Club');
    expect(window.location.search).toBe('?company=paint');

    await press('All organizations');
    expect(listed()).toEqual(SHOWS.map((s) => s.name));
    expect(window.location.search).toBe('');
  });

  it('keeps the status tab and the search from one organization to the next', async () => {
    draw();
    await press('Draft 4');
    await userEvent.type(screen.getByRole('searchbox'), 'classic');
    await press('Reining Club');
    expect(listed()).toEqual(['Reining Classic']);
    await press('Paint Club');
    expect(listed()).toEqual([]);
    expect(screen.getByText('No shows match your filters.')).toBeTruthy();
    expect(screen.getByRole('searchbox')).toHaveProperty('value', 'classic');
  });

  it('says so where an organization has no shows', async () => {
    draw();
    await press('New Club');
    expect(listed()).toEqual([]);
    expect(screen.getByText('New Club has no shows yet.')).toBeTruthy();
  });

  it("lists only the picked organization's show bills still being set up", async () => {
    draw(undefined, [read('paint.pdf', 'paint'), read('reining.pdf', 'reining'), read('early.pdf', null)]);
    const bills = () => ['paint.pdf', 'reining.pdf', 'early.pdf'].filter((name) => screen.queryByText(name));
    expect(bills()).toEqual(['paint.pdf', 'reining.pdf', 'early.pdf']);
    await press('Reining Club');
    expect(bills()).toEqual(['reining.pdf']);
    await press('New Club');
    expect(screen.queryByText(/being set up from a show bill/)).toBeNull();
    await press('All organizations');
    expect(bills()).toEqual(['paint.pdf', 'reining.pdf', 'early.pdf']);
  });

  it('opens on the organization in the address, and on all of them for one they are not in', () => {
    window.history.replaceState(null, '', '/admin/shows?company=reining');
    const { unmount } = draw();
    expect(picked()).toEqual(['Reining Club']);
    expect(listed()).toEqual(['Reining Classic']);
    unmount();

    window.history.replaceState(null, '', '/admin/shows?company=other');
    draw();
    expect(picked()).toEqual(['All organizations']);
    expect(listed()).toEqual(SHOWS.map((s) => s.name));
  });

  it('asks nothing of somebody in one organization, whatever the address says', () => {
    window.history.replaceState(null, '', '/admin/shows?company=paint');
    draw([PAINT]);
    expect(screen.queryByRole('group', { name: 'Which organization' })).toBeNull();
    expect(listed()).toEqual(SHOWS.map((s) => s.name));
    expect(card('Old Show')).not.toContain('No organization');
  });
});
