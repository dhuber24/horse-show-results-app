'use client';

import { signOut } from 'next-auth/react';

/** Sign out, then sign in as the invited address and come back to the link. */
export default function SwitchAccount({ email, here }: { email: string; here: string }) {
  const query = new URLSearchParams({ next: here, email });
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl: `/login?${query}` })}
      className="mt-4 px-4 py-2 rounded text-sm font-medium"
      style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
    >
      Sign out and sign in as {email}
    </button>
  );
}
