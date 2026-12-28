import { NextResponse } from 'next/server';
import { auth, unstable_update } from '@/auth';

/**
 * Log In As. The session is switched by `auth.ts`, which asks the backend
 * whether it may; a refusal leaves the session as it was, so what came back is
 * checked rather than assumed.
 */
type LoginAsUpdate = Parameters<typeof unstable_update>[0];

export async function POST(req: Request) {
  if (!(await auth())?.user) return NextResponse.json({ detail: 'Sign in first.' }, { status: 401 });
  const userId = (await req.json().catch(() => null))?.user_id;
  if (typeof userId !== 'string') return NextResponse.json({ detail: 'Choose an account.' }, { status: 400 });

  const session = await unstable_update({ loginAs: userId } as unknown as LoginAsUpdate);
  if (!session?.loginAs || session.user.id !== userId) {
    return NextResponse.json(
      { detail: 'Could not log in as that account. Check that it still has "Sees testing-only shows" turned on.' },
      { status: 403 },
    );
  }
  return NextResponse.json({ role: session.user.role });
}

/** Back to the admin's own account. Already there is a success. */
export async function DELETE() {
  if (!(await auth())?.user) return NextResponse.json({ detail: 'Sign in first.' }, { status: 401 });
  const session = await unstable_update({ loginAs: null } as unknown as LoginAsUpdate);
  if (!session || session.loginAs) {
    return NextResponse.json({ detail: 'Could not go back to your admin account. Try again.' }, { status: 502 });
  }
  return NextResponse.json({ role: session.user.role });
}
