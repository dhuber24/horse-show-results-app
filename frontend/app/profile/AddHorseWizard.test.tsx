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
    const { method = 'GET', body } = (init ?? {}) as { method?: string; body?: string | FormData };
    if (method !== 'GET') {
      sent.push({ url: String(url), body: body instanceof FormData ? Object.fromEntries(body) : body ? JSON.parse(body) : null });
    }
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
const LOOKUP = '/api/horses/registrations/lookup';
const ZIP = { horse_id: 'h1', horse_name: 'Zip N Zoom', owner_name: 'Pat Owner' };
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

describe('uploading a certificate', () => {
  const READ = '/api/exhibitors/me/certificates';
  const read = (value: string, status = 'read') => ({ value, status });
  const gone = { value: null, status: 'not_on_page' };
  const FULL = {
    name: read('Zip N Zoom'), registration_number: read('1234567'), registration_type: read('Regular Registry'),
    sex: read('Mare'), foaling_date: read('2019-04-12'), sire_name: read('Sire'), dam_name: read('Dam', 'check'),
  };
  const answer = (values: object, over: object = {}) => {
    answers[READ] = { json: {
      id: 'c1', association_id: 'apha', status: 'succeeded', error_message: null, filenames: ['front.pdf'],
      fields: { document: 'this_certificate', issued_by: null, values }, ...over,
    } };
  };
  const choose = (label: string | RegExp) =>
    fireEvent.change(screen.getByLabelText(label), { target: { files: [new File(['%PDF'], 'front.pdf', { type: 'application/pdf' })] } });
  const box = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

  beforeEach(() => {
    answers['/api/associations'] = { json: ASSOCIATIONS.map((a) => ({ ...a, reads_certificates: a.id === 'apha' })) };
    answers[LOOKUP] = { ok: false, status: 404, json: {} };
    answer(FULL);
  });
  const start = async () => {
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'American Paint Horse' }));
    await screen.findByLabelText('Upload the certificate');
  };

  it('fills in the horse and its number, and saves the certificate with it', async () => {
    await start();
    choose('Upload the certificate');
    await screen.findByText(/The details are filled in/);
    expect(sent[0]).toMatchObject({ url: READ, body: { association_id: 'apha' } });
    press('Next');
    // Nothing is missing, so nothing is asked.
    expect(current()).toBe('2. Horse');
    expect([box('Registered name *').value, box('Sex').value, box('Foaling Date').value]).toEqual(['Zip N Zoom', 'Mare', '2019-04-12']);
    expect(screen.getAllByText('Check this against the certificate.')).toHaveLength(1);
    press('Next'); press('Skip'); press('Skip');
    expect(screen.getByText(/1234567/)).toBeTruthy();
    press('Next');
    answers['/api/exhibitors/me/created-horses'] = { json: { id: 'h9', name: 'Zip N Zoom' } };
    press('Create Horse');
    await waitFor(() => expect(sent.at(-1)).toMatchObject({
      url: '/api/exhibitors/me/created-horses',
      body: {
        name: 'Zip N Zoom', certificate_read_ids: ['c1'],
        registrations: [{ association_id: 'apha', registration_number: '1234567', registration_type: 'Regular Registry' }],
      },
    }));
  });

  it('asks for what was missing and nothing else, and lets it be skipped', async () => {
    answer({ ...FULL, sire_name: gone, registration_number: { value: null, status: 'unreadable' } });
    await start();
    choose('Upload the certificate');
    await screen.findByText(/The details are filled in/);
    press('Next');
    expect(current()).toBe('2. Missing details');
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    expect(screen.getByText('Not on the page you uploaded.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeTruthy();
    fireEvent.change(box('APHA registration number'), { target: { value: '7654321' } });
    press('Next');
    await waitFor(() => expect(current()).toBe('3. Horse'));
    press('Next'); press('Skip'); press('Skip');
    expect(screen.getByText(/7654321/)).toBeTruthy();
  });

  it('does not let the name be skipped', async () => {
    answer({ ...FULL, name: { value: null, status: 'unreadable' } });
    await start();
    choose('Upload the certificate');
    await screen.findByText(/The details are filled in/);
    press('Next');
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    press('Next');
    expect(current()).toBe('2. Missing details');
    expect(screen.getByText('Registered name is required.')).toBeTruthy();
  });

  it('reads it again with another photo, and moves on when that has the rest', async () => {
    answer({ ...FULL, sire_name: gone });
    await start();
    choose('Upload the certificate');
    await screen.findByText(/The details are filled in/);
    press('Next');
    answer(FULL, { id: 'c2', filenames: ['front.pdf', 'back.pdf'] });
    choose(/Add another photo/);
    await waitFor(() => expect(current()).toBe('2. Horse'));
    expect(sent.at(-1)).toMatchObject({ url: READ, body: { add_to: 'c1' } });
    expect(box('Sire').value).toBe('Sire');
  });

  it('keeps what it had when another photo cannot be read, and says so', async () => {
    answer({ ...FULL, sire_name: gone });
    await start();
    choose('Upload the certificate');
    await screen.findByText(/The details are filled in/);
    press('Next');
    answer({}, { id: 'c2', status: 'failed', fields: {}, error_message: 'Could not read it.' });
    choose(/Add another photo/);
    expect(await screen.findByText('Could not read it.')).toBeTruthy();
    expect(current()).toBe('2. Missing details');
    press('Next');
    expect(box('Registered name *').value).toBe('Zip N Zoom');
  });

  it('stops at a horse already in GaitDesk, and offers it', async () => {
    answers[LOOKUP] = { json: ZIP };
    await start();
    choose('Upload the certificate');
    expect(await screen.findByText(/is already in GaitDesk/)).toBeTruthy();
    press('Next');
    expect(current()).toBe('1. Owner & Breed');
    answers['/api/exhibitors/me/linked-horses'] = { ok: false, status: 409, json: { detail: {
      code: 'OWNER_APPROVAL_REQUIRED', message: 'Pat Owner owns it.', owner_name: 'Pat Owner', horse_id: 'h1', horse_name: 'Zip',
    } } };
    press('Add this horse');
    await screen.findByRole('button', { name: 'Ask Pat Owner for approval' });
    expect(screen.queryByRole('button', { name: 'Add this horse' })).toBeNull();
    press('Mine is a different horse');
    press('Next');
    expect(current()).toBe('2. Missing details');
    expect(screen.getByText('The number read is another horse’s in GaitDesk, so type yours.')).toBeTruthy();
    // Left out, it would be the same horse twice.
    expect(screen.getByText(/What is marked \* is needed now/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    press('Next');
    expect(current()).toBe('2. Missing details');
    expect(screen.getByText(/Type the APHA number on this horse’s certificate/)).toBeTruthy();
    answers[LOOKUP] = { ok: false, status: 404, json: {} };
    fireEvent.change(box('APHA registration number *'), { target: { value: '1234568' } });
    press('Next');
    await waitFor(() => expect(current()).toBe('3. Horse'));
  });

  it('checks a number typed for a certificate before going on', async () => {
    answer({ ...FULL, registration_number: gone });
    await start();
    choose('Upload the certificate');
    await screen.findByText(/The details are filled in/);
    press('Next');
    answers[LOOKUP] = { json: ZIP };
    fireEvent.change(box('APHA registration number'), { target: { value: '01234567' } });
    press('Next');
    await screen.findByText(/APHA 01234567 is already in GaitDesk/);
    expect(current()).toBe('2. Missing details');
    press('Mine is a different horse');
    expect(box('APHA registration number *').value).toBe('');
    press('Next');
    expect(screen.getByText(/Type the APHA number on this horse’s certificate/)).toBeTruthy();
  });

  it('takes nothing from the wrong paper', async () => {
    answer({}, { fields: { document: 'other_certificate', issued_by: 'Jockey Club', values: {} } });
    await start();
    choose('Upload the certificate');
    expect(await screen.findByText(/from Jockey Club, not APHA/)).toBeTruthy();
    expect(sent.at(-1)!.url).toBe(`${READ}/c1`);
    press('Next');
    expect(box('Registered name *').value).toBe('');
  });

  it('goes on by hand when it could not be read, and keeps the file', async () => {
    answer({}, { status: 'failed', fields: {}, error_message: 'Enter the details by hand.' });
    await start();
    choose('Upload the certificate');
    expect(await screen.findByText('Enter the details by hand.')).toBeTruthy();
    press('Next');
    expect(current()).toBe('2. Horse');
    expect(JSON.parse(window.localStorage.getItem(DRAFT)!).certificates).toHaveLength(1);
  });

  it('takes back what it filled in when it is removed', async () => {
    await start();
    choose('Upload the certificate');
    await screen.findByText(/The details are filled in/);
    press('Remove');
    press('Next');
    expect(box('Registered name *').value).toBe('');
    expect(JSON.parse(window.localStorage.getItem(DRAFT)!)).toMatchObject({ certificates: [], pendingRegs: [] });
  });

  it('is not offered for a horse they only ride', async () => {
    await start();
    fireEvent.click(screen.getByRole('radio', { name: /do not own it/ }));
    expect(screen.queryByLabelText('Upload the certificate')).toBeNull();
  });
});

describe('a number typed that is already a horse’s here', () => {
  const number = () => screen.getAllByPlaceholderText('Reg #')[0] as HTMLInputElement;
  const type = (value: string) => fireEvent.change(number(), { target: { value } });
  const add = () => fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);
  const toRegistrations = async () => {
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'American Paint Horse' }));
    press('Next');
    fireEvent.change(screen.getByPlaceholderText('Name on the association papers'), { target: { value: 'Zip' } });
    press('Next'); press('Skip'); press('Skip');
    await waitFor(() => expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('apha'));
  };

  it('offers that horse, and goes no further until they say which it is', async () => {
    answers[LOOKUP] = { json: ZIP };
    await toRegistrations();
    type('01234567'); add();
    expect((await screen.findByRole('alert')).textContent).toMatch(/APHA 01234567 is already in GaitDesk: Zip N Zoom, owned by Pat Owner/);
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    press('Next');
    expect(current()).toBe('5. Registrations');
    expect(screen.getByText(/or say yours is a different one/)).toBeTruthy();
    answers['/api/exhibitors/me/linked-horses'] = { json: { id: 'h1' } };
    press('Add this horse');
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith({ id: 'h1' }));
    expect(sent).toEqual([{ url: '/api/exhibitors/me/linked-horses', body: { horse_id: 'h1' } }]);
  });

  it('drops the number when theirs is another horse, or it is typed again', async () => {
    answers[LOOKUP] = { json: ZIP };
    await toRegistrations();
    type('1234567'); add();
    await screen.findByRole('alert');
    type('123456');
    expect(screen.queryByRole('alert')).toBeNull();
    add();
    await screen.findByRole('alert');
    press('Mine is a different horse');
    expect(number().value).toBe('');
    press('Next');
    expect(current()).toBe('6. Review');
  });

  it('takes no number it could not check, and no note in place of one', async () => {
    answers[LOOKUP] = { ok: false, status: 502, json: {} };
    await toRegistrations();
    type('1234567'); add();
    expect(await screen.findByText(/Could not check whether that number is already on file/)).toBeTruthy();
    type('pending'); add();
    expect(await screen.findByText(/leave it out until you have it/)).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(DRAFT)!).pendingRegs).toEqual([]);
  });

  it('is not lost when it was typed and never added', async () => {
    answers[LOOKUP] = { json: ZIP };
    await toRegistrations();
    type('1234567');
    press('Next');
    await screen.findByRole('alert');
    expect(current()).toBe('5. Registrations');
    answers[LOOKUP] = { ok: false, status: 404, json: {} };
    type('1234568');
    press('Next');
    await waitFor(() => expect(current()).toBe('6. Review'));
    expect(screen.getByText('APHA 1234568')).toBeTruthy();
    // The step buttons check nothing, so Create Horse does.
    press('5. Registrations');
    press('Remove');
    type('1234569');
    press('6. Review');
    press('Create Horse');
    expect(current()).toBe('5. Registrations');
    expect(screen.getByText('Add the number you typed, or clear it.')).toBeTruthy();
    expect(sent).toEqual([]);
    // Unticking the breed takes its boxes away, and the number with them.
    press('1. Owner & Breed');
    fireEvent.click(screen.getByRole('checkbox', { name: 'American Paint Horse' }));
    press('6. Review');
    press('Create Horse');
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ body: { name: 'Zip', registrations: [] } }));
  });

  it('is offered when only Create Horse finds it', async () => {
    answers[LOOKUP] = { ok: false, status: 404, json: {} };
    await toRegistrations();
    type('1234567'); add();
    await screen.findByText('1234567');
    press('Next');
    answers['/api/exhibitors/me/created-horses'] = { ok: false, status: 409, json: { detail: {
      code: 'HORSE_ON_FILE', message: 'On file.', association_id: 'apha', registration_number: '1234567', ...ZIP,
    } } };
    press('Create Horse');
    expect((await screen.findByRole('alert')).textContent).toMatch(/APHA 1234567 is already in GaitDesk/);
    press('Create Horse');
    expect(sent).toHaveLength(1);
    press('Mine is a different horse');
    expect(screen.queryByText(/1234567/)).toBeNull();
  });
});
