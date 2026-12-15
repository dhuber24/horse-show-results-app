// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import PointSystemsManager from './PointSystemsManager';
import type { PointSystem } from '@/lib/high-point';

const club = { id: 'club', name: 'Valley Saddle Club', personal: false };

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

const manager = (systems: PointSystem[], owners = [club]) =>
  render(<PointSystemsManager initialSystems={systems} associations={[]} owners={owners} isAdmin={false} />);

describe('a show manager or secretary', () => {
  it('starts with no templates and one button to create one', () => {
    manager([]);
    expect(screen.getByText('No templates yet')).toBeTruthy();
    const create = screen.getAllByRole('button', { name: /create a template/i });
    expect(create).toHaveLength(1);

    fireEvent.click(create[0]);
    expect(screen.getByRole('heading', { name: 'New template' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save template' })).toBeTruthy();
    expect(screen.queryByText('No templates yet')).toBeNull();
  });

  it('is told before typing a chart when there is no organization to keep it', () => {
    manager([], []);
    expect(screen.getByText(/isn’t in a show management organization yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /create a template/i })).toBeNull();
  });

  it('copies a template under a name of its own, since names are unique in a company', () => {
    manager([template]);
    fireEvent.click(screen.getByRole('button', { name: 'Make a copy' }));
    expect(screen.getByDisplayValue('Valley Points (copy)')).toBeTruthy();
  });

  it('is not asked whose rules a template follows, since it scores nothing', () => {
    manager([{ ...template, association_id: 'a1', association_code: 'APHA' }]);
    expect(screen.queryByText('APHA')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('does not read "used by 0 shows" under a template, since shows take a copy', () => {
    manager([template]);
    expect(screen.queryByText(/Used by/)).toBeNull();
  });

  it('is told when a show scores by the template itself', () => {
    manager([{ ...template, show_count: 1 }]);
    expect(screen.getByText(/Used by 1 show and 0 circuits/)).toBeTruthy();
  });
});

const otherClub = { id: 'other', name: 'Hill Country Riders', personal: false };

describe('a GaitDesk admin', () => {
  const admin = () =>
    render(
      <PointSystemsManager initialSystems={[template]} associations={[]} owners={[club, otherClub]} isAdmin />,
    );

  it('sees every organization’s systems, badged with their owner', () => {
    admin();
    expect(screen.getByRole('button', { name: '+ Add a points system' })).toBeTruthy();
    expect(screen.getByText('Valley Saddle Club')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use this template' }));
    expect(screen.getByText('Association tag')).toBeTruthy();
  });

  it('cannot keep a system under no organization, since GaitDesk ships none', () => {
    admin();
    fireEvent.click(screen.getByRole('button', { name: '+ Add a points system' }));
    expect(screen.queryByText(/GaitDesk standard/)).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('e.g. APHA open show points'), { target: { value: 'Club Points' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save points system' }));
    expect(screen.getByText('Choose the show management organization that keeps it.')).toBeTruthy();
  });
});
