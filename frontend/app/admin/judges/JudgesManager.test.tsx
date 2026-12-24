/** @jest-environment jsdom */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import JudgesManager, { type Judge } from './JudgesManager';

const PAT: Judge = {
  id: 'pat',
  first_name: 'Pat',
  last_name: 'Lane',
  email: 'pat@example.com',
  phone: '555-0100',
  city: 'Ocala',
  state: 'FL',
  country: 'US',
  certifications: [
    { judge_type: 'All-around', certification: 'NSBA' },
    { judge_type: 'Specialized', certification: 'Reining' },
  ],
  is_active: true,
  associations: [],
  user_id: null,
  user_email: null,
  created_at: null,
};

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

function answerWith(judge: Judge) {
  const fetchMock = jest.fn(async (_url: unknown, _init?: RequestInit) => ({ ok: true, json: async () => judge }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return () => JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
}

describe('JudgesManager', () => {
  it('prints where a judge is based, their type and certification', () => {
    render(<JudgesManager initialJudges={[PAT]} associations={[]} />);
    expect(screen.queryByText('Ocala, FL, US')).not.toBeNull();
    expect(screen.queryByText('All-around: NSBA · Specialized: Reining')).not.toBeNull();
  });

  it('sends every directory field for a new judge', async () => {
    const sent = answerWith(PAT);
    render(<JudgesManager initialJudges={[]} associations={[]} />);
    fireEvent.click(screen.getByText('Add Judge'));
    const typed: [string, string][] = [
      ['First name *', 'Pat'],
      ['Last name *', 'Lane'],
      ['City', 'Ocala'],
      ['State', 'FL'],
      ['Country', 'US'],
      ['Type 1', 'All-around'],
      ['Certification 1', 'NSBA'],
      ['Type 2', 'Specialized'],
      ['Certification 2', 'Reining'],
    ];
    fireEvent.click(screen.getByText('+ Add a type'));
    for (const [label, value] of typed) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByText('Add Judge'));
    await waitFor(() => expect(screen.queryByText('Ocala, FL, US')).not.toBeNull());
    expect(sent()).toMatchObject({
      city: 'Ocala',
      state: 'FL',
      country: 'US',
      certifications: PAT.certifications,
    });
  });

  it('keeps the other certifications when one is removed', async () => {
    const left = [{ judge_type: 'Specialized', certification: 'Reining' }];
    const sent = answerWith({ ...PAT, certifications: left });
    render(<JudgesManager initialJudges={[PAT]} associations={[]} />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.click(screen.getByLabelText('Remove line 1'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.queryByText('Specialized: Reining')).not.toBeNull());
    expect(sent()).toMatchObject({ city: 'Ocala', state: 'FL', certifications: left });
  });

  it('gives examples of a type and a certification', () => {
    render(<JudgesManager initialJudges={[]} associations={[]} />);
    fireEvent.click(screen.getByText('Add Judge'));
    expect(screen.getByLabelText('Type 1').getAttribute('placeholder')).toBe('e.g. Specialized');
    expect(screen.getByLabelText('Certification 1').getAttribute('placeholder')).toBe('e.g. Reining');
  });

  it('will not save a certification with no type', () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<JudgesManager initialJudges={[PAT]} associations={[]} />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByLabelText('Type 1'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Save'));
    expect(screen.queryByText('Give each certification a type.')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('search', () => {
    const LEE: Judge = { ...PAT, id: 'lee', first_name: 'Lee', last_name: 'Moss', email: 'lee@example.com', certifications: [] };
    const search = (text: string) =>
      fireEvent.change(screen.getByLabelText('Search judges'), { target: { value: text } });

    it('narrows the list, says how many are left, and brings them back', () => {
      render(<JudgesManager initialJudges={[PAT, LEE]} associations={[]} />);
      search('reining');
      expect(screen.queryByText('Pat Lane')).not.toBeNull();
      expect(screen.queryByText('Lee Moss')).toBeNull();
      expect(screen.queryByText('Showing 1 of 2')).not.toBeNull();
      search('nobody');
      expect(screen.queryByText('No judges match your search.')).not.toBeNull();
      search('');
      expect(screen.queryByText('Lee Moss')).not.toBeNull();
    });

    it('keeps a judge being edited on screen when the search moves on', () => {
      render(<JudgesManager initialJudges={[PAT, LEE]} associations={[]} />);
      search('reining');
      fireEvent.click(screen.getByText('Edit'));
      search('moss');
      expect(screen.queryByDisplayValue('Lane')).not.toBeNull();
    });

    it('clears once a judge is added, so the new one shows', async () => {
      answerWith(LEE);
      render(<JudgesManager initialJudges={[PAT]} associations={[]} />);
      search('pat');
      fireEvent.click(screen.getByText('Add Judge'));
      fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Lee' } });
      fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Moss' } });
      fireEvent.click(screen.getByText('Add Judge'));
      await waitFor(() => expect(screen.queryByText('Lee Moss')).not.toBeNull());
    });
  });
});
