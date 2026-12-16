// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AddExhibitorForm from './AddExhibitorForm';
import type { OnlineSignup } from './types';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const PAT = { id: 'ex-1', full_name: 'Pat Lee', has_account: true, office_record: false };

/** Draws the form on what `GET .../desk/addable-exhibitors` answers. Anybody it
 *  creates is `new-1`. */
async function draw({
  reachesEverybody = false,
  exhibitors = [] as (typeof PAT)[],
  signup = 'open' as OnlineSignup,
  onRoster = new Map<string, number | null>(),
} = {}) {
  const fetched = jest.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      url.endsWith('/desk/exhibitors/new')
        ? { exhibitor_id: 'new-1', exhibitor_name: 'Sam Reed' }
        : { reaches_everybody: reachesEverybody, exhibitors },
  }));
  global.fetch = fetched as unknown as typeof fetch;
  const onAdded = jest.fn(async (..._args: unknown[]) => {});
  render(
    <AddExhibitorForm
      showId="show-1"
      signup={signup}
      onRoster={onRoster}
      associations={[]}
      breeds={[]}
      colors={[]}
      patterns={[]}
      onAdded={onAdded}
      onCancel={() => {}}
    />,
  );
  await waitFor(() => expect(screen.getByPlaceholderText('Type a name…')).toBeTruthy());
  return { fetched, onAdded };
}

const type = (name: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: name } });

describe('a show office adding somebody', () => {
  it('is told who registers themselves, and that what it types stays with this show', async () => {
    await draw();
    expect(screen.getByText(/registers for this show online themselves/)).toBeTruthy();
    expect(screen.queryByText(/has closed/)).toBeNull();
    expect(screen.getByText(/What you type stays with this show/)).toBeTruthy();
  });

  it('is shown where to open a sign-up whose last day has passed', async () => {
    await draw({ signup: 'closed' });
    expect(screen.getByText(/Online sign-up has closed/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'move its last day' }).getAttribute('href')).toBe(
      '/admin/shows/show-1/edit',
    );
  });

  it.each<[OnlineSignup, RegExp]>([
    ['over', /The show is over, so online sign-up has closed/],
    ['draft', /once you publish it/],
  ])('is not sent to move the day of a show nobody could sign up for yet or any more: %s', async (signup, says) => {
    await draw({ signup });
    expect(screen.getByText(says)).toBeTruthy();
    expect(screen.getByText(/What you type stays with this show/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'move its last day' })).toBeNull();
  });

  it('finds somebody already on the show by name, and opens them', async () => {
    const { fetched, onAdded } = await draw({ exhibitors: [PAT], onRoster: new Map([['ex-1', 12]]) });
    // Nobody to pick from until a name is typed: it has nobody to add from a list.
    expect(screen.queryByRole('button', { name: /Pat Lee/ })).toBeNull();
    expect(screen.queryByText(/Nobody/)).toBeNull();
    type('pat');
    fireEvent.click(screen.getByRole('button', { name: /Pat Lee.*on this show, #12/ }));
    expect(onAdded).toHaveBeenCalledWith('ex-1');
    // Opened, not added again: the list is the only thing it ever asked for.
    expect(fetched).toHaveBeenCalledTimes(1);
    type('lou');
    expect(screen.getByText('Nobody on this show matches that name.')).toBeTruthy();
  });
});

it('asks about a horse for somebody just typed in, and never whether another show has them', async () => {
  const { fetched, onAdded } = await draw();
  type('Sam Reed');
  fireEvent.click(screen.getByRole('button', { name: '+ Create “Sam Reed” as a new exhibitor' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create & add to show' }));
  expect(await screen.findByText('Sam Reed is on the roster')).toBeTruthy();
  expect(onAdded).not.toHaveBeenCalled();
  // A match would tell an office about somebody who never registered for its show.
  expect(fetched.mock.calls.map(([url]) => url)).toEqual([
    '/api/shows/show-1/desk/addable-exhibitors',
    '/api/shows/show-1/desk/exhibitors/new',
  ]);
});

it("sends the date of birth typed in, which a division's rider ages are checked against", async () => {
  const { fetched } = await draw();
  type('Sam Reed');
  fireEvent.click(screen.getByRole('button', { name: '+ Create “Sam Reed” as a new exhibitor' }));
  const born = screen.getByLabelText(/Date of birth/) as HTMLInputElement;
  expect(born.type).toBe('date');
  fireEvent.change(born, { target: { value: '2012-04-03' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create & add to show' }));
  expect(await screen.findByText('Sam Reed is on the roster')).toBeTruthy();
  const [, init] = fetched.mock.calls[1] as unknown as [string, RequestInit];
  expect(JSON.parse(init.body as string)).toMatchObject({
    first_name: 'Sam',
    last_name: 'Reed',
    date_of_birth: '2012-04-03',
  });
});

it('sends no date of birth where none was typed', async () => {
  const { fetched } = await draw();
  type('Sam Reed');
  fireEvent.click(screen.getByRole('button', { name: '+ Create “Sam Reed” as a new exhibitor' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create & add to show' }));
  expect(await screen.findByText('Sam Reed is on the roster')).toBeTruthy();
  const [, init] = fetched.mock.calls[1] as unknown as [string, RequestInit];
  expect(JSON.parse(init.body as string).date_of_birth).toBeNull();
});

it('says none of that to a GaitDesk admin, who can add anybody', async () => {
  await draw({ reachesEverybody: true, exhibitors: [PAT] });
  expect(await screen.findByRole('button', { name: 'Pat Lee' })).toBeTruthy();
  expect(screen.queryByText(/stays with this show/)).toBeNull();
});
