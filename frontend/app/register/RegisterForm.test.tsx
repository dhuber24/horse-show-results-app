// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type RegisterFormType from './RegisterForm';

// next-auth ships ES modules Jest does not transform, and the mock is not
// hoisted above a static import here -- so the form is loaded after it. It
// only reaches `signIn` once an account is made, which these tests never do.
jest.mock('next-auth/react', () => ({ signIn: jest.fn() }));
let RegisterForm: typeof RegisterFormType;
beforeAll(async () => {
  RegisterForm = (await import('./RegisterForm')).default;
});

// The Terms box on the exhibitor sign-up (migration 220). Every sign-up form
// shares `TermsAgreement`; this one stands for them.

function mockFetch(): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = [];
  global.fetch = jest.fn(async (_url: unknown, init?: unknown) => {
    bodies.push(JSON.parse(String((init as { body?: string } | undefined)?.body ?? '{}')));
    // Refused, so the form stops before signing in.
    return { ok: false, json: async () => ({ error: 'Email already registered' }) } as Response;
  }) as unknown as typeof fetch;
  return bodies;
}

async function fillIn() {
  const user = userEvent.setup();
  render(<RegisterForm />);
  await user.type(screen.getByPlaceholderText('Jane'), 'Jane');
  await user.type(screen.getByPlaceholderText('Smith'), 'Smith');
  await user.type(screen.getByPlaceholderText('you@example.com'), 'jane@example.com');
  await user.type(screen.getByPlaceholderText(/min 8 chars/), 'correct-horse');
  await user.type(screen.getByPlaceholderText('••••••••'), 'correct-horse');
  return user;
}

describe('agreeing to the Terms at sign-up', () => {
  it('links the Terms of Service and Privacy Policy in a new tab', () => {
    render(<RegisterForm />);
    const terms = screen.getByRole('link', { name: 'Terms of Service' });
    expect(terms.getAttribute('href')).toBe('/terms');
    expect(terms.getAttribute('target')).toBe('_blank');
    expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe('/privacy');
  });

  it('makes no account until the box is ticked', async () => {
    const bodies = mockFetch();
    const user = await fillIn();
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(screen.getByText(/tick the box to agree to the terms of service/i)).toBeTruthy();
    expect(bodies).toEqual([]);
  });

  it('sends the agreement with the account', async () => {
    const bodies = mockFetch();
    const user = await fillIn();
    await user.click(screen.getByRole('checkbox', { name: /i agree to the terms of service/i }));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ email: 'jane@example.com', accept_terms: true });
    // Which version is the web server's to say, never the browser's.
    expect(bodies[0]).not.toHaveProperty('terms_version');
  });
});
