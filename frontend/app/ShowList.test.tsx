// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ShowBreed } from '@/lib/show-breed-association';
import ShowList from './ShowList';

/** The public list's breed association filter: a show under two is found by either. */

const breed = (code: string): ShowBreed => ({
  association_id: `a-${code.toLowerCase()}`,
  code,
  name: `${code} in full`,
  show_number: null,
  region: null,
});
const show = (name: string, ...codes: string[]) => ({
  id: name,
  name,
  venue: 'Fairgrounds',
  start_date: '2027-06-11',
  end_date: '2027-06-13',
  status: 'PUBLISHED',
  breed_associations: codes.map(breed),
});
const SHOWS = [show('Paint Show', 'APHA'), show('Both Breeds', 'APHA', 'AQHA'), show('Everybody Welcome')];
const listed = () => SHOWS.map((s) => s.name).filter((name) => screen.queryByRole('link', { name }));

describe('the public list of shows', () => {
  it('finds a show under two breed associations by either one', async () => {
    render(<ShowList shows={SHOWS} />);
    expect(listed()).toEqual(['Paint Show', 'Both Breeds', 'Everybody Welcome']);
    expect(screen.queryByText('APHA and AQHA')).not.toBeNull();
    const filter = screen.getByRole<HTMLSelectElement>('combobox');
    expect(Array.from(filter.options).map((o) => o.textContent)).toEqual([
      'All shows',
      'APHA — APHA in full',
      'AQHA — AQHA in full',
      'Open',
    ]);
    const find = async (label: string) => {
      await userEvent.selectOptions(filter, label);
      await userEvent.click(screen.getByRole('button', { name: 'Search' }));
      return listed();
    };
    expect(await find('APHA — APHA in full')).toEqual(['Paint Show', 'Both Breeds']);
    expect(await find('AQHA — AQHA in full')).toEqual(['Both Breeds']);
    expect(await find('Open')).toEqual(['Everybody Welcome']);
  });
});
