// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import LoginAsControls from './LoginAsControls';
import { switchAccount } from '../../lib/login-as';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('../../lib/login-as', () => ({
  ...jest.requireActual<typeof import('../../lib/login-as')>('../../lib/login-as'),
  switchAccount: jest.fn(),
}));
const mockFlush = jest.fn<() => Promise<void>>();
jest.mock('../admin/shows/[id]/setup/_lib/StepAutosave', () => ({ useStepAutosaveFlush: () => mockFlush }));

const switched = jest.mocked(switchAccount);
const ACCOUNTS = [
  { id: 'rider', full_name: 'Test Rider', email: 'r@example.com', role: 'EXHIBITOR' },
  { id: 'scribe', full_name: 'Test Scribe', email: 's@example.com', role: 'SCRIBE' },
];

beforeEach(() => {
  mockFlush.mockReset().mockResolvedValue(undefined);
  switched.mockReset().mockResolvedValue(null);
});

it('offers every test account but the one in use, under its role', () => {
  render(<LoginAsControls accounts={ACCOUNTS} currentId="rider" />);
  expect(within(screen.getByRole('group', { name: 'Scribe' })).getByRole('option').textContent).toBe('Test Scribe');
  expect(screen.queryByText('Test Rider')).toBeNull();
});

it('still offers the way back when there is nobody to switch to', async () => {
  render(<LoginAsControls accounts={[]} currentId="rider" />);
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back to admin' }));
  await waitFor(() => expect(switched).toHaveBeenCalledWith(null));
});

it('saves the setup step on screen first, and stays put when it cannot', async () => {
  mockFlush.mockRejectedValue(new Error('no name'));
  render(<LoginAsControls accounts={ACCOUNTS} currentId="rider" />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'scribe' } });
  await screen.findByRole('alert');
  expect(switched).not.toHaveBeenCalled();
});

it('says what went wrong and lets the admin try again', async () => {
  switched.mockResolvedValue('Could not log in as that account.');
  render(<LoginAsControls accounts={ACCOUNTS} currentId="rider" />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'scribe' } });
  expect((await screen.findByRole('alert')).textContent).toBe('Could not log in as that account.');
  expect(switched).toHaveBeenCalledWith('scribe');
  expect((screen.getByRole('button', { name: 'Back to admin' }) as HTMLButtonElement).disabled).toBe(false);
});
