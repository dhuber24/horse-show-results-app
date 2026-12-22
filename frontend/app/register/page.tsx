import RegisterForm from './RegisterForm';
import Link from 'next/link';
import { prefillEmail, safeNextPath } from '@/lib/safe-next';

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string }>;
}) {
  const { next, email } = await searchParams;
  const nextPath = safeNextPath(next);
  // A stalling-group invite (migration 216) sends a newcomer here on the way to
  // the group, with the address it was sent to.
  const joiningGroup = Boolean(nextPath?.includes('/stall-group/join/'));
  // So does a horse invite (migration 235): an owner asking them to ride their
  // horse, or offering it to them. The invite is for this address only.
  const answeringHorseInvite = Boolean(nextPath?.startsWith('/horse-invites/'));
  const startEmail = prefillEmail(email);
  const withNext = (href: string) => {
    const query = new URLSearchParams();
    if (nextPath) query.set('next', nextPath);
    if (startEmail) query.set('email', startEmail);
    const text = query.toString();
    return text ? `${href}?${text}` : href;
  };

  return (
    <main className="min-h-screen flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--background)' }}>
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <span className="text-5xl">🐴</span>
          <h1 className="text-2xl font-bold mt-3" style={{ color: 'var(--foreground)' }}>Create Exhibitor Account</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            {joiningGroup
              ? 'Make your account, and you’ll join the stalling group you were invited to.'
              : answeringHorseInvite
                ? 'Make your account with the address the invite was sent to, then answer the horse invite.'
                : 'Sign up to view your entries and results'}
          </p>
        </div>
        <div className="rounded-lg border p-6 shadow-sm" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
          <RegisterForm next={nextPath ?? undefined} initialEmail={startEmail} />
        </div>
        <div className="text-center text-sm mt-4 space-y-1">
          <p style={{ color: 'var(--muted)' }}>
            Already have an account?{' '}
            <Link href={withNext('/login')} className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
              Sign in
            </Link>
          </p>
          <p style={{ color: 'var(--muted)' }}>
            Registering as a Show Manager or Secretary?{' '}
            <Link href="/register/show-office" className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
              Register here
            </Link>
          </p>
          <p style={{ color: 'var(--muted)' }}>
            Registering as a Trainer?{' '}
            <Link href="/register/trainer" className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
              Register here
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
