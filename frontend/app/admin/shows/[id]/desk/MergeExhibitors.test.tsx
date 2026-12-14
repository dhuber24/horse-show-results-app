// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MergeExhibitors from './MergeExhibitors';
import type { MergeCandidate } from '@/lib/exhibitor-merge';
import type { DeskExhibitor } from './types';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const TYPED_IN_AT_SPRING: MergeCandidate = {
  exhibitor_id: 'spring-sam',
  full_name: 'Sam Reed',
  email: 'sam@example.com',
  has_account: false,
  office_record: true,
  matched_on: 'email',
  created_at: '2026-04-01T00:00:00Z',
  summary: null,
};

/** A GaitDesk admin opening the matches of a Sam Reed who does or doesn't have an
 *  account: the record of them typed in at another show. Reading the desk back
 *  after a merge never finishes. */
async function openMatches({ account }: { account: boolean }) {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true,
    json: async () => (url.endsWith('/merge-candidates') ? [TYPED_IN_AT_SPRING] : []),
  })) as unknown as typeof fetch;
  const sam = {
    exhibitor_id: 'fall-sam',
    exhibitor_name: 'Sam Reed',
    back_number: 4,
    back_numbers: [4],
    entries: [],
    contact: { email: 'sam@example.com', email_source: account ? 'account' : 'office' },
  } as unknown as DeskExhibitor;
  render(
    <MergeExhibitors
      showId="fall"
      exhibitor={sam}
      onRoster={new Map([['fall-sam', 4]])}
      onMerged={() => new Promise(() => {})}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Review and merge them now?' }));
}

const compare = async () =>
  fireEvent.click(await screen.findByRole('button', { name: 'Merge into Sam Reed' }));

it('lists the other record, and that it is not on this show', async () => {
  await openMatches({ account: false });
  expect(await screen.findByText('Possible matches for Sam Reed')).toBeTruthy();
  expect(screen.getByText(/added by the office · Not on this show/)).toBeTruthy();
});

it('says what a show office stops reading when one of the two has an account', async () => {
  await openMatches({ account: true });
  await compare();
  expect(await screen.findByText(/only at shows they registered for online/)).toBeTruthy();
});

it('says nothing about it for two records the office typed in', async () => {
  await openMatches({ account: false });
  await compare();
  expect(await screen.findByRole('button', { name: 'Yes, merge them' })).toBeTruthy();
  expect(screen.queryByText(/has a GaitDesk account/)).toBeNull();
});

it('stops offering a record once it is merged, before the desk is read back', async () => {
  await openMatches({ account: false });
  await compare();
  const yes = await screen.findByRole('button', { name: 'Yes, merge them' });
  await waitFor(() => expect((yes as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(yes);
  await waitFor(() => expect(screen.queryByText('Possible matches for Sam Reed')).toBeNull());
});
