// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import LoginAsList from './LoginAsList';

const RIDER = { id: 'rider', full_name: 'Test Rider', email: 'r@example.com', role: 'EXHIBITOR' };

it('lists every role, and says which have no test account', () => {
  render(<LoginAsList accounts={[RIDER]} />);
  expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
    'Exhibitor', 'Show Manager', 'Show Secretary', 'Scribe', 'Gate Steward', 'Trainer', 'Judge',
  ]);
  expect(screen.getAllByText('No test account yet')).toHaveLength(6);
});

it('asks to log in as the account pressed, and prints a refusal beside it', async () => {
  const fetched = jest.fn<() => Promise<unknown>>().mockResolvedValue({ ok: false, json: async () => ({ detail: 'Not a test account.' }) });
  global.fetch = fetched as unknown as typeof fetch;
  render(<LoginAsList accounts={[RIDER]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Log in as Exhibitor, Test Rider' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Not a test account.');
  expect(fetched).toHaveBeenCalledWith('/api/login-as', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ user_id: 'rider' }),
  }));
});
