/** @jest-environment jsdom */
import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  city: 'Ocala',
  state: 'FL',
  country: 'US',
  judge_types: ['All-around', 'Specialized'],
  certifications: ['NSBA', 'Reining'],
  is_active: true,
  associations: [],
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

    it('reads no judge until something is asked for, and none once it is cleared', async () => {
      const { fetchMock } = serve([PAT]);
      show();
      expect(screen.queryByText('Search or choose a filter to see judges.')).not.toBeNull();
      expect(screen.queryByText(/2 in the registry/)).not.toBeNull();
      search('  ');
      await new Promise((done) => setTimeout(done, 300));
      expect(fetchMock).not.toHaveBeenCalled();
      choose('Filter by state', 'FL');
      await screen.findByText('Pat Lane');
      fireEvent.click(screen.getByText('Clear'));
      expect(screen.queryByText('Pat Lane')).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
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
      await screen.findByText('Could not search the registry. Try again.');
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

    it('clears once a judge is added, so the new one shows', async () => {
      serve([PAT], LEE);
      show();
      search('pat');
      await screen.findByText('Pat Lane');
      fireEvent.click(screen.getByText('Add Judge'));
      fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Lee' } });
      fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Moss' } });
      fireEvent.click(screen.getByText('Add Judge'));
      await screen.findByText('Lee Moss');
      expect(screen.queryByText('Pat Lane')).toBeNull();
      expect(mockRefresh).toHaveBeenCalled();
    });
  });
});
