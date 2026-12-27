// Globals are imported rather than declared ambiently: see `lib/safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import StaffAddHorseForm from './StaffAddHorseForm';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const APHA = { id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed' as const };
const sent: { registrations: unknown }[] = [];

beforeEach(() => {
  sent.length = 0;
  global.fetch = jest.fn(async (_url: unknown, init?: unknown) => {
    sent.push(JSON.parse((init as { body: string }).body));
    return { ok: true, status: 201, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;
});

describe('a registration number typed at the desk and never added', () => {
  it('is filed with the horse, and needs its association', async () => {
    render(
      <StaffAddHorseForm
        showId="s1" exhibitorId="e1" exhibitorName="Pat" associations={[APHA]}
        breeds={[{ id: 'paint', name: 'American Paint Horse' }]} colors={[]} patterns={[]}
        onCreated={() => {}} onCancel={() => {}}
      />,
    );
    const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create horse' }));
    fireEvent.change(screen.getByPlaceholderText('Name on the papers'), { target: { value: 'Zip' } });
    fireEvent.change(screen.getByPlaceholderText('Registration number'), { target: { value: ' 1234567 ' } });
    create();
    expect(screen.getByText(/Pick an association for the registration number/)).toBeTruthy();
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'American Paint Horse' }));
    fireEvent.change(screen.getByDisplayValue('Association'), { target: { value: 'apha' } });
    create();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].registrations).toEqual([{ association_id: 'apha', registration_number: '1234567' }]);
  });
});
