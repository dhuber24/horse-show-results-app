import LoginForm from './LoginForm';
import Image from 'next/image';
import Link from 'next/link';
import { prefillEmail, safeNextPath } from '@/lib/safe-next';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string }>;
}) {
  const { next, email } = await searchParams;
  // Where the visitor was headed before they hit the sign-in wall — usually a
  // show's sign-up page. Carried onto the register link too, so choosing
  // "create an account" doesn't lose it.
  const nextPath = safeNextPath(next);
  // An invite link's address rides along too, so "create an account" starts
  // with it filled in.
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
        <div className="flex flex-col items-center text-center mb-8">
          {/* 220px wide: the lockup's stated minimum is 180px, below which the
              tagline closes up into a smudge. */}
          <Image
            src="/brand/gaitdesk-horizontal-800w.png"
            alt="GaitDesk"
            width={800}
            height={420}
            priority
            className="h-auto w-[220px]"
          />
          <p className="text-sm mt-3" style={{ color: 'var(--muted)' }}>Sign in to your account</p>
        </div>
        <div className="rounded-lg border p-6 shadow-sm" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
          <LoginForm next={nextPath ?? undefined} initialEmail={startEmail} />
        </div>
        <div className="text-center text-sm mt-4 space-y-1">
          <p style={{ color: 'var(--muted)' }}>
            New exhibitor?{' '}
            <Link href={withNext('/register')} className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
              Create an account
            </Link>
          </p>
          <p style={{ color: 'var(--muted)' }}>
            Are you a Show Manager or Secretary?{' '}
            <Link href="/register/show-office" className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
              Register here
            </Link>
          </p>
          <p style={{ color: 'var(--muted)' }}>
            Are you a Trainer?{' '}
            <Link href="/register/trainer" className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
              Register here
            </Link>
          </p>
          <p className="pt-2" style={{ color: 'var(--muted)' }}>
            Questions?{' '}
            <Link href="/faq" className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
              Read the FAQ
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
