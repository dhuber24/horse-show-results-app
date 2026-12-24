// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AddHorseWizard from './AddHorseWizard';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const BREEDS = [
  { id: 'qh', name: 'American Quarter Horse' },
  { id: 'paint', name: 'American Paint Horse' },
];
const ASSOCIATIONS = [
  { id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed' },
  { id: 'aqha', code: 'AQHA', name: 'American Quarter Horse Association', association_type: 'breed' },
];
const FOUND = [{ horse_id: 'h1', horse_name: 'Dun It Right', owner_name: 'Pat Owner', registrations: [] }];
const DRAFT = 'gaitdesk:add-horse:me';

let answers: Record<string, { ok?: boolean; status?: number; json: unknown }>;
const sent: { url: string; body: unknown }[] = [];

beforeEach(() => {
  window.localStorage.clear();
  sent.length = 0;
  answers = {
    '/api/breeds': { json: BREEDS },
    '/api/horse-colors': { json: [] },
    '/api/horse-patterns': { json: [] },
    '/api/associations': { json: ASSOCIATIONS },
    '/api/horses/search': { json: FOUND },
  };
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method = 'GET', body } = (init ?? {}) as { method?: string; body?: string };
    if (method !== 'GET') sent.push({ url: String(url), body: body ? JSON.parse(body) : null });
    const { ok = true, status = 200, json } = answers[String(url).split('?')[0]] ?? { json: [] };
    return { ok, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;
});

const onLinked = jest.fn();
const open = () =>
  render(
    <AddHorseWizard exhibitorId="me" profileHorseIds={new Set()} onCreated={() => {}} onLinked={onLinked} onCancel={() => {}} />,
  );
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const current = () => document.querySelector('[aria-current="step"]')?.textContent;

describe('the first step of adding a horse', () => {
  it('asks the breed with the owner, and no longer on the Horse step', async () => {
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'American Paint Horse' }));
    expect(current()).toBe('1. Owner & Breed');
    press('Next');
    expect(current()).toBe('2. Horse');
    expect(screen.queryByRole('checkbox', { name: 'American Paint Horse' })).toBeNull();
  });

  it('offers the breed’s registry on the Registrations step', async () => {
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'American Paint Horse' }));
    press('Next');
    fireEvent.change(screen.getByPlaceholderText('Name on the association papers'), { target: { value: 'Zip' } });
    press('Next');
    press('Skip');
    press('Skip');
    expect(current()).toBe('5. Registrations');
    const registry = screen.getAllByRole('combobox')[0];
    await waitFor(() => expect((registry as HTMLSelectElement).value).toBe('apha'));
    expect(within(registry).queryByText(/AQHA/)).toBeNull();
  });

  it('leaves the breed out while a horse they ride is still being searched for', async () => {
    open();
    await screen.findByRole('checkbox', { name: 'American Paint Horse' });
    fireEvent.click(screen.getByRole('radio', { name: /do not own it/ }));
    expect(screen.queryByRole('checkbox', { name: 'American Paint Horse' })).toBeNull();
  });
});

describe('a horse found that somebody else owns', () => {
  it('offers to ask its owner, and says so once they are asked', async () => {
    answers['/api/exhibitors/me/linked-horses'] = {
      ok: false, status: 409,
      json: { detail: {
        code: 'OWNER_APPROVAL_REQUIRED', message: 'Dun It Right is owned by Pat Owner.',
        owner_name: 'Pat Owner', horse_id: 'h1', horse_name: 'Dun It Right',
      } },
    };
    answers['/api/horse-access-requests'] = {
      json: { approver_name: 'Pat Owner', approval_url: 'https://x.test/r/1', email_sent: true },
    };
    open();
    fireEvent.click(screen.getByRole('radio', { name: /do not own it/ }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Fancy Little Gun'), { target: { value: 'Dun It' } });
    press('Search');
    fireEvent.click(await screen.findByRole('button', { name: 'Select this horse' }));
    expect(await screen.findByText('Dun It Right is owned by Pat Owner.')).toBeTruthy();
    press('Ask Pat Owner for approval');
    expect(await screen.findByText(/is already in GaitDesk, and/)).toBeTruthy();
    expect(sent.at(-1)).toEqual({ url: '/api/horse-access-requests', body: { horse_id: 'h1', kind: 'link' } });
    expect(onLinked).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(DRAFT)).toBeNull();
  });
});

describe('a draft left half done', () => {
  const draft = (over: object) =>
    window.localStorage.setItem(DRAFT, JSON.stringify({ form: { name: 'Zip' }, pendingRegs: [], ...over }));

  it('comes back to its step by name', async () => {
    draft({ step: 'health', furthest: 'registrations' });
    open();
    await waitFor(() => expect(current()).toBe('4. Health'));
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(DRAFT)!)).toMatchObject({ step: 'health', furthest: 'registrations' }),
    );
  });

  it('still opens one saved before, by its step’s number', async () => {
    draft({ stepIndex: 1, furthest: 4 });
    open();
    await waitFor(() => expect(current()).toBe('2. Horse'));
    expect((screen.getByRole('button', { name: '5. Registrations' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('starts at the first step when the one it names is not there', async () => {
    draft({ owner: { mode: 'ride' }, step: 'health', furthest: 'health' });
    open();
    await waitFor(() => expect(current()).toBe('1. Owner & Breed'));
  });
});
