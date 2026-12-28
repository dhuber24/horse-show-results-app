'use client';

import { signOut } from 'next-auth/react';

export default function SignOutButton() {
  return (
    <button
      onClick={() => signOut({ callbackUrl: '/login' })}
      className="text-sm px-3 py-2 rounded font-medium transition whitespace-nowrap"
      style={{ backgroundColor: 'var(--foreground)', color: 'var(--border)' }}>
      Sign Out
    </button>
  );
}
