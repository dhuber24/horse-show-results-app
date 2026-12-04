'use client';

/**
 * The box every form where somebody makes their own account asks them to tick
 * (migration 220): the exhibitor, show office and trainer sign-ups, and an
 * emailed invite. The form sends `accept_terms`; the web server adds which
 * version (`withTermsVersion`), and the backend refuses an account without
 * both (`terms_acceptance.py`).
 *
 * The links open in a new tab, so reading the Terms never loses what has
 * been typed into the form.
 */
export const TERMS_NOT_ACCEPTED = 'Tick the box to agree to the Terms of Service and Privacy Policy.';

export default function TermsAgreement({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const link = { color: 'var(--accent)' } as const;
  return (
    <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        I agree to the{' '}
        <a href="/terms" target="_blank" rel="noopener" className="underline" style={link}>
          Terms of Service
        </a>{' '}
        and{' '}
        <a href="/privacy" target="_blank" rel="noopener" className="underline" style={link}>
          Privacy Policy
        </a>
        .
      </span>
    </label>
  );
}
