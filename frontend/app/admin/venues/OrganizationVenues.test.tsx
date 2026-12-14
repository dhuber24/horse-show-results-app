// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import VenueOptions from '@/components/VenueOptions';
import OrganizationVenues, { type Venue } from './OrganizationVenues';

const venue = (id: string, name: string, city: string, creator: string | null = null): Venue => ({
  id, name, address: null, city, state: 'MN', zip: null, created_by_user_id: creator,
});
const ARENA = venue('v-1', 'Arena', 'Winona', 'me');
const COLISEUM = venue('v-2', 'Coliseum', 'Saint Paul');
const FAIR = venue('v-3', 'Fairgrounds', 'Rochester');

const draw = (lists: Record<string, string[] | null> = { a: ['v-1'], b: [] }) =>
  render(
    <OrganizationVenues
      companies={[{ id: 'a', name: 'Paint Club' }, { id: 'b', name: 'Reining Club' }]}
      initialDirectory={[ARENA, COLISEUM, FAIR]}
      initialLists={lists}
      initialCompanyId="a"
      currentUserId="me"
    />,
  );
const answer = (body: unknown, ok = true) => {
  const mock = jest.fn(async (_url: unknown, _init?: unknown) => ({ ok, json: async () => body }));
  global.fetch = mock as unknown as typeof fetch;
  return mock;
};
const own = () => within(screen.getByRole('region', { name: /'s venues$/ }));
const box = () => screen.getByRole('combobox', { name: 'Add a venue' });
const offered = () => screen.getAllByRole('option').map((o) => o.textContent);

describe("an organization's own venues", () => {
  it('adds one GaitDesk already has', async () => {
    const mock = answer(FAIR);
    draw();
    const user = userEvent.setup();
    await user.click(box());
    // Not the one already on the list.
    expect(offered()).toEqual(['ColiseumSaint Paul, MN', 'FairgroundsRochester, MN']);
    await user.type(box(), 'rochester');
    expect(offered()).toEqual(['FairgroundsRochester, MN']);
    await user.click(screen.getByRole('option'));

    expect(mock.mock.calls[0][0]).toBe('/api/my-company/a/venues/v-3');
    expect((mock.mock.calls[0][1] as { method: string }).method).toBe('PUT');
    expect(await own().findByText('Fairgrounds')).toBeTruthy();
  });

  it('creates one it does not have', async () => {
    const mock = answer(venue('v-4', 'Red Barn', 'Duluth', 'me'));
    draw();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Create a new venue/ }));
    await user.type(screen.getByRole('textbox', { name: 'Name *' }), 'Red Barn');
    // An address is how a venue already in GaitDesk is known, so it takes all of one.
    expect(screen.getByRole('button', { name: 'Create venue' })).toHaveProperty('disabled', true);
    await user.type(screen.getByRole('textbox', { name: 'Street address *' }), '1 Lake Ave');
    await user.type(screen.getByRole('textbox', { name: 'City *' }), 'Duluth');
    await user.type(screen.getByRole('textbox', { name: 'State *' }), 'MN');
    await user.type(screen.getByRole('textbox', { name: 'Zip *' }), '55802');
    await user.click(screen.getByRole('button', { name: 'Create venue' }));

    expect(mock.mock.calls[0][0]).toBe('/api/my-company/a/venues');
    expect(JSON.parse((mock.mock.calls[0][1] as { body: string }).body)).toMatchObject({ name: 'Red Barn', city: 'Duluth' });
    expect(await own().findByText('Red Barn')).toBeTruthy();
  });

  it('takes one off the list and leaves it in the directory', async () => {
    answer(null);
    draw();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Remove Arena' }));
    expect(await screen.findByText(/It is still in GaitDesk/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Arena' })).toBeNull();
    await user.click(box());
    expect(offered()).toContain('ArenaWinona, MN');
  });

  it('says why when the server refuses, and changes nothing', async () => {
    answer({ detail: 'That venue is no longer in GaitDesk.' }, false);
    draw();
    const user = userEvent.setup();
    await user.click(box());
    await user.click(screen.getByRole('option', { name: /Coliseum/ }));
    expect(await screen.findByText('That venue is no longer in GaitDesk.')).toBeTruthy();
    expect(own().queryByText('Coliseum')).toBeNull();
  });

  it('keeps each organization to its own list', async () => {
    draw();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reining Club' }));
    expect(own().getByText(/No venues yet/)).toBeTruthy();
  });

  it('does not call a list it could not read empty', () => {
    draw({ a: null, b: [] });
    expect(screen.getByRole('alert').textContent).toMatch(/could not be loaded/);
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe("a show's venue box", () => {
  it("offers the organization's own first, then the rest", () => {
    render(<select><VenueOptions venues={[ARENA, COLISEUM, FAIR]} ownIds={['v-3']} /></select>);
    expect(within(screen.getByRole('group', { name: "Your organization's venues" })).getAllByRole('option')).toHaveLength(1);
    expect(within(screen.getByRole('group', { name: 'Other venues in GaitDesk' })).getAllByRole('option')).toHaveLength(2);
  });

  it('is one plain list with nothing to put first', () => {
    render(<select><VenueOptions venues={[ARENA, FAIR]} /></select>);
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });
});
