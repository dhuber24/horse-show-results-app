// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RiderTie, { type HorseRider } from './RiderTie';

declare const jest: typeof import('@jest/globals').jest;

const BO: HorseRider = {
  exhibitor_id: 'bo', full_name: 'Bo Rider', is_co_owner: false, relationship_to_owner: null, joint_codes: [],
};
const saved: HorseRider[] = [];
let sent: { url: string; body: unknown }[] = [];
let refuse: string | null = null;

beforeEach(() => {
  saved.length = 0;
  sent = [];
  refuse = null;
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const body = JSON.parse((init as { body: string }).body);
    sent.push({ url: String(url), body });
    return { ok: !refuse, json: async () => (refuse ? { detail: refuse } : { ...BO, ...body }) } as Response;
  }) as unknown as typeof fetch;
});

const show = (rider: HorseRider, editable = true) =>
  render(<RiderTie horseId="h-1" rider={rider} editable={editable} onSaved={(r) => saved.push(r)} />);

describe('how a rider stands to a horse', () => {
  it('the owner says they co-own it, saved as it is ticked', async () => {
    show(BO);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Co-owns this horse' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(sent).toEqual([{ url: '/api/horses/h-1/riders/bo', body: { is_co_owner: true } }]);
  });

  it('the owner says how they are related, and a rider is never the owner’s Self', async () => {
    show(BO);
    const select = screen.getByLabelText('Relationship to owner (optional)');
    expect(screen.queryByRole('option', { name: 'Self' })).toBeNull();
    await userEvent.selectOptions(select, 'Spouse');
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(sent[0].body).toEqual({ relationship_to_owner: 'Spouse' });
  });

  it('says what went wrong, and keeps what was there', async () => {
    refuse = 'Not your horse';
    show(BO);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Co-owns this horse' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not your horse');
    expect(saved).toHaveLength(0);
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });

  it('anybody else reads it', () => {
    show({ ...BO, relationship_to_owner: 'Spouse', joint_codes: ['APHA'] }, false);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Relationship to owner: Spouse · On the same APHA membership as the owner')).toBeTruthy();
  });
});
