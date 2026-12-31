/** @jest-environment jsdom */
import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type JudgesManagerType from './JudgesManager';
import type { Judge } from './JudgesManager';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

// Loaded after the mock: it is not hoisted above a static import here.
let JudgesManager: typeof JudgesManagerType;
beforeAll(async () => {
  JudgesManager = (await import('./JudgesManager')).default;
});

const PAT: Judge = {
  id: 'pat',
  first_name: 'Pat',
  last_name: 'Lane',
  email: 'pat@example.com',
  phone: '555-0100',
  phone2: null,
  address: null,
  postal_code: null,
  city: 'Ocala',
  state: 'FL',
  country: 'US',
  judge_types: ['All-around', 'Specialized'],
  certifications: ['NSBA', 'Reining'],
  is_active: true,
  associations: [],
  cards: [],
  user_id: null,
  user_email: null,
  created_at: null,
};

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
  mockRefresh.mockClear();
});

const OPTIONS = { total: 2, active: 2, judge_types: ['All-around', 'Specialized'], states: ['FL'] };
const CARDS = [{ id: 'aqha', code: 'AQHA', name: 'American Quarter Horse Association' }];

/** A search finds `found`; anything saved comes back as `saved`. */
function serve(found: Judge[], saved: Judge = PAT, total = found.length) {
  const searches: URLSearchParams[] = [];
  const bodies: unknown[] = [];
  const fetchMock = jest.fn(async (url: unknown, init?: RequestInit) => {
    const [path, query] = String(url).split('?');
    if (path === '/api/judges/search') {
      searches.push(new URLSearchParams(query));
      return { ok: true, json: async () => ({ total, judges: found }) };
    }
    bodies.push(JSON.parse(String(init?.body)));
    return { ok: true, json: async () => saved };
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return { fetchMock, searches, sent: () => bodies[0] };
}

const show = () => render(<JudgesManager options={OPTIONS} associations={CARDS} />);
const search = (text: string) =>
  fireEvent.change(screen.getByLabelText('Search judges'), { target: { value: text } });
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('JudgesManager', () => {
  it('prints where a judge is based, their types and their certifications', async () => {
    serve([PAT]);
    show();
    search('pat');
    await screen.findByText('Ocala, FL, US');
    expect(screen.queryByText('All-around · Specialized')).not.toBeNull();
    expect(screen.queryByText('NSBA · Reining')).not.toBeNull();
  });

  it('sends every directory field for a new judge', async () => {
    const { sent } = serve([]);
    show();
    fireEvent.click(screen.getByText('Add Judge'));
    const typed: [string, string][] = [
      ['First name *', 'Pat'],
      ['Last name *', 'Lane'],
      ['City', 'Ocala'],
      ['State', 'FL'],
      ['Country', 'US'],
      ['Type 1', 'All-around'],
      ['Type 2', 'Specialized'],
      ['Certification 1', 'NSBA'],
      ['Certification 2', 'Reining'],
    ];
    fireEvent.click(screen.getByText('+ Add a type'));
    fireEvent.click(screen.getByText('+ Add a certification'));
    for (const [label, value] of typed) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByText('Add Judge'));
    await waitFor(() => expect(screen.queryByText('Ocala, FL, US')).not.toBeNull());
    expect(sent()).toMatchObject({
      city: 'Ocala',
      state: 'FL',
      country: 'US',
      judge_types: PAT.judge_types,
      certifications: PAT.certifications,
    });
  });

  it.each([
    ['a type with no certification', 'Type 1', { judge_types: ['Progressive'], certifications: [] }],
    ['a certification with no type', 'Certification 1', { judge_types: [], certifications: ['Progressive'] }],
  ])('saves %s', async (_what, box, lists) => {
    const { sent } = serve([]);
    show();
    fireEvent.click(screen.getByText('Add Judge'));
    for (const [label, value] of [['First name *', 'Pat'], ['Last name *', 'Lane'], [box, 'Progressive']]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByText('Add Judge'));
    await screen.findByText('Pat Lane');
    expect(sent()).toMatchObject(lists);
  });

  const AQHA_CARD = {
    association_id: 'aqha',
    judge_number: '8052027',
    status: 'Provisional',
    year_approved: 1981,
    shows_judged: 257,
    listed_on: '2026-08-20',
  };

  it("prints a card's details, and an edit sends them back", async () => {
    const lee: Judge = { ...PAT, phone2: '555-0199', address: '9 Viking Ln', associations: CARDS, cards: [AQHA_CARD] };
    const { sent } = serve([lee], lee);
    show();
    search('pat');
    await screen.findByText('No. 8052027 · Provisional · approved 1981 · 257 shows as of 8/20/2026');
    screen.getByText('555-0100 · 555-0199');
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByLabelText('AQHA Status'), { target: { value: 'Active' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(sent()).toMatchObject({
        phone2: '555-0199',
        address: '9 Viking Ln',
        association_ids: ['aqha'],
        cards: [{ ...AQHA_CARD, status: 'Active' }],
      }),
    );
  });

  it('sends no details for a card that was unchecked', async () => {
    const { sent } = serve([{ ...PAT, associations: CARDS, cards: [AQHA_CARD] }]);
    show();
    search('pat');
    fireEvent.click(await screen.findByText('Edit'));
    fireEvent.click(screen.getByLabelText('AQHA'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(sent()).toMatchObject({ association_ids: [], cards: [] }));
  });

  it('adds a box to one list and not the other', () => {
    show();
    fireEvent.click(screen.getByText('Add Judge'));
    fireEvent.click(screen.getByText('+ Add a type'));
    expect(screen.queryByLabelText('Type 2')).not.toBeNull();
    expect(screen.queryByLabelText('Certification 2')).toBeNull();
    fireEvent.click(screen.getByLabelText('Remove type 2'));
    fireEvent.click(screen.getByText('+ Add a certification'));
    expect(screen.queryByLabelText('Type 2')).toBeNull();
    expect(screen.queryByLabelText('Certification 2')).not.toBeNull();
  });

  it('leaves the types alone when a certification is removed', async () => {
    const { sent } = serve([PAT], { ...PAT, certifications: ['Reining'] });
    show();
    search('pat');
    fireEvent.click(await screen.findByText('Edit'));
    fireEvent.click(screen.getByLabelText('Remove certification 1'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.queryByText('Reining')).not.toBeNull());
    expect(sent()).toMatchObject({ city: 'Ocala', state: 'FL', judge_types: PAT.judge_types, certifications: ['Reining'] });
  });

  it('leaves a judge just retired on screen, and asks for the counts again', async () => {
    const { sent } = serve([PAT], { ...PAT, is_active: false });
    show();
    search('pat');
    fireEvent.click(await screen.findByText('Retire'));
    await screen.findByText('Reinstate');
    expect(screen.queryByText('Pat Lane')).not.toBeNull();
    expect(sent()).toEqual({ is_active: false });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  describe('says what came of a change where it was asked for, not under fifty judges', () => {
    /** The search finds Pat; whatever is saved is refused with `detail`. */
    const refuse = (detail: unknown) => {
      global.fetch = jest.fn(async (url: unknown) =>
        String(url).startsWith('/api/judges/search')
          ? { ok: true, json: async () => ({ total: 1, judges: [PAT] }) }
          : { ok: false, json: async () => ({ detail }) },
      ) as unknown as typeof fetch;
    };
    const card = async () => within((await screen.findByText('Pat Lane')).closest('li')!);
    const makeLogin = async () => {
      show();
      const pat = await card();
      fireEvent.click(pat.getByText('Create login'));
      fireEvent.change(pat.getByLabelText(/Temporary password/), { target: { value: 'long-enough' } });
      fireEvent.click(pat.getByText('Create account'));
      return pat;
    };

    it('a refused new judge, in the form', async () => {
      // As the API refuses a value that is too long: a list, not a sentence.
      refuse([{ type: 'string_too_long', loc: ['body', 'phone'], msg: 'String should have at most 50 characters' }]);
      show();
      const pat = (await screen.findByText('Pat Lane')).closest('li')!;
      fireEvent.click(screen.getByText('Add Judge'));
      fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Lee' } });
      fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Moss' } });
      fireEvent.click(screen.getByText('Add Judge'));
      const refusal = await screen.findByText('phone: String should have at most 50 characters');
      expect(refusal.compareDocumentPosition(pat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('a refused login, on the judge, until it is cancelled', async () => {
      refuse('pat@example.com already has an account.');
      const pat = await makeLogin();
      await pat.findByText('pat@example.com already has an account.');
      fireEvent.click(pat.getByText('Cancel'));
      expect(pat.queryByRole('alert')).toBeNull();
    });

    it('a login made, on the judge', async () => {
      serve([PAT], { ...PAT, user_id: 'user-pat', user_email: 'pat@example.com' });
      await (await makeLogin()).findByText(/can now sign in as pat@example\.com/);
    });
  });

  it('names both lists on screen, with an example in each box', () => {
    show();
    fireEvent.click(screen.getByText('Add Judge'));
    for (const [name, box, example] of [
      ['Types', 'Type 1', 'e.g. Specialized'],
      ['Certifications', 'Certification 1', 'e.g. Reining'],
    ]) {
      expect(screen.queryByText(name)).not.toBeNull();
      expect(screen.getByLabelText(box).getAttribute('placeholder')).toBe(example);
    }
  });

  it('still names them once they are filled in', async () => {
    serve([PAT]);
    show();
    search('pat');
    fireEvent.click(await screen.findByText('Edit'));
    expect(screen.queryByDisplayValue('Reining')).not.toBeNull();
    expect(screen.queryByText('Types')).not.toBeNull();
    expect(screen.queryByText('Certifications')).not.toBeNull();
  });

  describe('search', () => {
    const LEE: Judge = { ...PAT, id: 'lee', first_name: 'Lee', last_name: 'Moss', email: 'lee@example.com', judge_types: [], certifications: [] };

    it('opens with the first judges on file, and goes back to them once cleared', async () => {
      const { searches } = serve([PAT], PAT, 60);
      show();
      expect(screen.queryByText(/2 in the registry/)).not.toBeNull();
      await screen.findByText('Pat Lane');
      choose('Filter by state', 'FL');
      await waitFor(() => expect(searches).toHaveLength(2));
      fireEvent.click(screen.getByText('Clear'));
      await waitFor(() => expect(searches).toHaveLength(3));
      expect(searches.map((s) => Object.fromEntries(s))).toEqual([
        { limit: '50' },
        { limit: '50', state: 'FL' },
        { limit: '50' },
      ]);
    });

    it('sends every filter chosen, and only those', async () => {
      const { searches } = serve([PAT]);
      show();
      search(' reining ');
      choose('Filter by association', 'aqha');
      choose('Filter by type', 'Specialized');
      choose('Filter by status', 'retired');
      await screen.findByText('Showing 1 of 1');
      expect(searches.map((s) => Object.fromEntries(s))).toEqual([
        { limit: '50', q: 'reining', association_id: 'aqha', judge_type: 'Specialized', status: 'retired' },
      ]);
    });

    it('says how many match and brings more when asked', async () => {
      const { searches } = serve([PAT], PAT, 60);
      show();
      choose('Filter by association', 'aqha');
      await screen.findByText('Showing 1 of 60');
      fireEvent.click(screen.getByText('Show more'));
      await waitFor(() => expect(searches[1]?.get('limit')).toBe('100'));
    });

    it('says when nobody matches', async () => {
      serve([]);
      show();
      search('nobody');
      await screen.findByText('No judges match your search.');
    });

    it('says when the search failed, and drops the judges it no longer describes', async () => {
      serve([PAT]);
      show();
      search('pat');
      await screen.findByText('Pat Lane');
      global.fetch = jest.fn(async () => ({ ok: false })) as unknown as typeof fetch;
      search('lee');
      await screen.findByText('Try again');
      expect(screen.queryByText('Pat Lane')).toBeNull();
    });

    it('keeps a judge being edited on screen when the search moves on', async () => {
      serve([PAT]);
      show();
      search('reining');
      fireEvent.click(await screen.findByText('Edit'));
      serve([LEE]);
      search('moss');
      await screen.findByText('Lee Moss');
      expect(screen.queryByDisplayValue('Lane')).not.toBeNull();
    });

    it('reads the list again once a judge is added with nothing searched for', async () => {
      const { searches } = serve([PAT], LEE);
      show();
      await screen.findByText('Showing 1 of 1');
      fireEvent.click(screen.getByText('Add Judge'));
      fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Lee' } });
      fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Moss' } });
      fireEvent.click(screen.getByText('Add Judge'));
      await screen.findByText('Lee Moss');
      await screen.findByText('Showing 1 of 1');
      expect(searches).toHaveLength(2);
    });

    it('clears once a judge is added, and shows the new one', async () => {
      const { searches } = serve([PAT], LEE);
      show();
      search('pat');
      await screen.findByText('Pat Lane');
      fireEvent.click(screen.getByText('Add Judge'));
      fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Lee' } });
      fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Moss' } });
      fireEvent.click(screen.getByText('Add Judge'));
      await screen.findByText('Lee Moss');
      await waitFor(() => expect(Object.fromEntries(searches.at(-1)!)).toEqual({ limit: '50' }));
      expect(screen.queryByText('Lee Moss')).not.toBeNull();
      expect(mockRefresh).toHaveBeenCalled();
    });
  });
});
