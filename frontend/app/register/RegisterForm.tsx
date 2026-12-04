'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { safeNextPath } from '@/lib/safe-next';
import TermsAgreement, { TERMS_NOT_ACCEPTED } from '@/components/TermsAgreement';

export default function RegisterForm({ next, initialEmail = '' }: { next?: string; initialEmail?: string }) {
  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    email: initialEmail,
    password: '',
    confirm_password: '',
  });
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async () => {
    if (!form.first_name.trim() || !form.last_name.trim() || !form.email || !form.password) {
      setError('All fields are required.');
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
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        email: form.email,
        password: form.password,
        accept_terms: agreed,
      }),
    });
    if (!res.ok) {
      const data = await res.json();
      setError(data.error || 'Registration failed.');
      setLoading(false);
      return;
    }
    await signIn('credentials', { email: form.email, password: form.password, redirect: false });
    // Onto setting up the profile, then wherever they were headed — a show's
    // sign-up button sends people here with `?next=`, and `/welcome` carries it
    // on. A full navigation, so the first server render carries the session
    // cookie `signIn` just set; if that sign-in failed, `/welcome` sends them
    // to the login screen.
    const nextPath = safeNextPath(next);
    window.location.assign(nextPath ? `/welcome?next=${encodeURIComponent(nextPath)}` : '/welcome');
  };

  return (
    <div className="space-y-4">
      {[
        { name: 'first_name', label: 'First Name', type: 'text', placeholder: 'Jane' },
        { name: 'last_name', label: 'Last Name', type: 'text', placeholder: 'Smith' },
        { name: 'email', label: 'Email', type: 'email', placeholder: 'you@example.com' },
        { name: 'password', label: 'Password', type: 'password', placeholder: '•••••••• (min 8 chars)' },
        { name: 'confirm_password', label: 'Confirm Password', type: 'password', placeholder: '••••••••' },
      ].map((field) => (
        <div key={field.name}>
          <label className="block text-sm font-medium mb-1" style={{ color: 'var(--foreground)' }}>{field.label}</label>
          <input name={field.name} type={field.type} placeholder={field.placeholder}
            value={(form as any)[field.name]} onChange={handleChange}
            className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }} />
        </div>
      ))}
      <TermsAgreement checked={agreed} onChange={setAgreed} />
      {error && (
        <p className="text-sm px-3 py-2 rounded" style={{ backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}>
          {error}
        </p>
      )}
      <button onClick={handleSubmit} disabled={loading}
        className="w-full py-2 rounded-lg font-medium transition disabled:opacity-50"
        style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}>
        {loading ? 'Creating account...' : 'Create Account'}
      </button>
    </div>
  );
}
