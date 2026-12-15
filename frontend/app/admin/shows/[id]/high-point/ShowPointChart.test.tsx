// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import type ShowPointChartType from './ShowPointChart';
import type { PointSystem } from '@/lib/high-point';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

// Loaded after the mock: it is not hoisted above a static import here.
let ShowPointChart: typeof ShowPointChartType;
beforeAll(async () => {
  ShowPointChart = (await import('./ShowPointChart')).default;
});

const template: PointSystem = {
  id: 't1',
  name: 'Valley Points',
  company_id: 'club',
  company_name: 'Valley Saddle Club',
  show_id: null,
  association_id: null,
  association_code: null,
  notes: null,
  awards: [{ min_entries: 1, place: 1, points: 5 }],
  show_count: 0,
  circuit_count: 0,
};

const own: PointSystem = { ...template, id: 'own', name: 'Spring Show High Point', company_id: null, company_name: null, show_id: 'show' };

const chart = (templates: PointSystem[], current: PointSystem | null = null) =>
  render(<ShowPointChart showId="show" showName="Spring Show" templates={templates} current={current} isAdmin={false} />);

// GaitDesk ships no charts (migration 224): an organization starts with none.
describe('a show whose organization has no templates yet', () => {
  it('offers only building one from scratch', () => {
    chart([]);
    expect(screen.getByRole('button', { name: 'Create a custom High Point System' })).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText(/templates below/)).toBeNull();
  });

  it('does not offer templates beside the show’s own chart', () => {
    chart([], own);
    expect(screen.getByRole('button', { name: 'Edit chart' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use one of your templates' })).toBeNull();
  });
});

describe('a show whose organization has templates', () => {
  it('lists them under the organization, and nothing pre-built', () => {
    chart([template]);
    expect(screen.getByText('Your organization’s templates')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Valley Points' })).toBeTruthy();
    expect(screen.queryByText(/GaitDesk standard|pre-built/i)).toBeNull();
  });

  it('offers them beside the show’s own chart', () => {
    chart([template], own);
    expect(screen.getByRole('button', { name: 'Use one of your templates' })).toBeTruthy();
  });
});
