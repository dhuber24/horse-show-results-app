'use client';

import { signOut } from 'next-auth/react';

/** Sign out and come back to the invite, which then offers sign-in or sign-up
 *  under the address it was sent to. */
export default function SignOutToSwitch({ next }: { next: string }) {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl: next })}
      className="inline-block mt-2 text-sm font-medium px-3 py-2 rounded border"
      style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
    >
      Sign out and switch accounts
    </button>
  );
}
