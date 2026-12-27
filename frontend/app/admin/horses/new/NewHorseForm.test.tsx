// Globals are imported rather than declared ambiently: see `lib/safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import NewHorseForm from './NewHorseForm';

const APHA = { id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed' as const };
let onFile: object | null;
const sent: { url: string; body: unknown }[] = [];

beforeEach(() => {
  sent.length = 0;
  push.mockClear();
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    if (String(url).includes('lookup')) return { ok: onFile !== null, json: async () => onFile } as Response;
    sent.push({ url: String(url), body: JSON.parse((init as { body: string }).body) });
    return { ok: true, json: async () => ({ id: 'h1' }) } as Response;
  }) as unknown as typeof fetch;
});

describe('a registration number typed on the admin’s form and never added', () => {
  it('is checked and filed with the horse', async () => {
    render(<NewHorseForm breeds={[]} colors={[]} patterns={[]} exhibitors={[]} trainers={[]} associations={[APHA]} />);
    const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create Horse' }));
    fireEvent.change(screen.getByPlaceholderText('Name on the association papers'), { target: { value: 'Zip' } });
    fireEvent.change(screen.getByDisplayValue('Select...'), { target: { value: 'apha' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 1234567'), { target: { value: '1234567' } });
    onFile = { horse_name: 'Dun It Right', owner_name: 'Pat Owner' };
    create();
    expect(await screen.findByText(/already on file for horse "Dun It Right" \(owner: Pat Owner\)/)).toBeTruthy();
    expect(sent).toEqual([]);
    onFile = null;
    create();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/horses/h1'));
    expect(sent.map((s) => s.url)).toEqual(['/api/horses', '/api/horses/h1/registrations']);
    expect(sent[1].body).toEqual({ association_id: 'apha', registration_number: '1234567' });
  });
});
