'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { errorMessage } from '@/lib/api-error';
import TermsAgreement, { TERMS_NOT_ACCEPTED } from '@/components/TermsAgreement';

type FormState = {
  first_name: string;
  last_name: string;
  email: string;
  private_phone: string;
  public_email: string;
  password: string;
  confirm_password: string;
};

const inputClass = 'w-full border rounded-lg px-3 py-2 text-sm focus:outline-none disabled:opacity-70';
const inputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;

function TextField({
  name,
  label,
  type,
  placeholder,
  value,
  onChange,
  disabled,
}: {
  name: keyof FormState;
  label: string;
  type: string;
  placeholder: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <label htmlFor={`trainer-${name}`} className="block text-sm font-medium mb-1" style={{ color: 'var(--foreground)' }}>
        {label}
      </label>
      <input
        id={`trainer-${name}`}
        name={name}
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className={inputClass}
        style={disabled ? { ...inputStyle, backgroundColor: 'var(--bg-subtle)' } : inputStyle}
      />
    </div>
  );
}

function GroupHeading({ title, note }: { title: string; note: string }) {
  return (
    <div>
      <p className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>{title}</p>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>{note}</p>
    </div>
  );
}

export default function TrainerRegisterForm() {
  const router = useRouter();
  const [form, setForm] = useState<FormState>({
    first_name: '',
    last_name: '',
    email: '',
    private_phone: '',
    public_email: '',
    password: '',
    confirm_password: '',
  });
  // The public boxes show the private values while this is ticked, and the
  // private values are what is sent -- so editing the private email after
  // ticking it can't leave a stale copy behind.
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async () => {
    if (!form.first_name.trim() || !form.last_name.trim() || !form.email || !form.private_phone || !form.password) {
      setError('First name, last name, private email, private phone, and password are required.');
      return;
    }
    if (form.password !== form.confirm_password) {
      setError('Passwords do not match.');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (!agreed) {
      setError(TERMS_NOT_ACCEPTED);
      return;
    }

    setLoading(true);
    setError(null);

    const res = await fetch('/api/auth/register/trainer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        email: form.email,
        private_phone: form.private_phone,
        // Where message notices go; blank means the login email. No listing
        // shows an email or phone (2026-12-14), so no public phone is asked.
        public_email: form.public_email.trim() || null,
        password: form.password,
        accept_terms: agreed,
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(errorMessage(data, 'Registration failed.'));
      setLoading(false);
      return;
    }

    const signInResult = await signIn('credentials', {
      email: form.email,
      password: form.password,
      redirect: false,
    });
    if (signInResult?.error) {
      setError('Account created. Please log in to continue.');
      setLoading(false);
      return;
    }

    // The listing, whether it is public, and the plan are asked next.
    router.push('/welcome');
    router.refresh();
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <TextField name="first_name" label="First Name" type="text" placeholder="Jane" value={form.first_name} onChange={handleChange} />
        <TextField name="last_name" label="Last Name" type="text" placeholder="Smith" value={form.last_name} onChange={handleChange} />
      </div>

      <div className="space-y-4">
        <GroupHeading title="Private Contact" note="Your login and how the show office reaches you. Never shown publicly." />
        <TextField name="email" label="Private Email" type="email" placeholder="you@example.com" value={form.email} onChange={handleChange} />
        <TextField name="private_phone" label="Private Phone" type="tel" placeholder="(555) 123-4567" value={form.private_phone} onChange={handleChange} />
      </div>

      <div className="space-y-4">
        <GroupHeading
          title="Messages From Your Listing"
          note="Optional. Your listing never shows an email or phone: people message you through GaitDesk, and we email you a notice here. Leave blank to use your private email."
        />
        <TextField
          name="public_email"
          label="Email for Message Notices"
          type="email"
          placeholder="Same as private email"
          value={form.public_email}
          onChange={handleChange}
        />
      </div>

      <div className="space-y-4">
        <TextField name="password" label="Password" type="password" placeholder="Min 8 characters" value={form.password} onChange={handleChange} />
        <TextField name="confirm_password" label="Confirm Password" type="password" placeholder="Re-enter password" value={form.confirm_password} onChange={handleChange} />
      </div>

      <TermsAgreement checked={agreed} onChange={setAgreed} />

      {error && (
        <p className="text-sm px-3 py-2 rounded" style={{ backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}>
          {error}
        </p>
      )}

      <button
        onClick={handleSubmit}
        disabled={loading}
        title={loading ? 'Creating your account…' : undefined}
        className="w-full py-2 rounded-lg font-medium transition disabled:opacity-50"
        style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
      >
        {loading ? 'Creating account...' : 'Create Trainer Account'}
      </button>
    </div>
  );
}
