'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { errorMessage } from '@/lib/api-error';

interface Props {
  user: {
    id: string;
    first_name: string;
    last_name: string;
    full_name: string;
    email: string;
  };
}

export default function EditUserForm({ user }: Props) {
  const router = useRouter();
  const [firstName, setFirstName] = useState(user.first_name);
  const [lastName, setLastName] = useState(user.last_name);
  const [email, setEmail] = useState(user.email);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isDirty =
    firstName.trim() !== user.first_name ||
    lastName.trim() !== user.last_name ||
    email.trim() !== user.email;

  const handleSave = async () => {
    if (!firstName.trim() || !lastName.trim() || !email.trim()) return;
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/users/${user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email: email.trim(),
      }),
    });
    setSaving(false);
    if (res.ok) {
      setMessage({ type: 'success', text: 'Profile updated.' });
      router.refresh();
    } else {
      const json = await res.json().catch(() => null);
      setMessage({ type: 'error', text: errorMessage(json, 'Failed to update profile.') });
    }
  };

  const inputClass = 'w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1';
  const inputStyle = { borderColor: 'var(--border)' };

  return (
    <div className="space-y-3">
      {/* Fields sized to what they hold: full width on a phone, the names side
          by side and the email no wider than an address needs from sm up. */}
      <div className="grid gap-3 sm:grid-cols-2 sm:max-w-lg">
        <div>
          <label className="block text-sm font-medium mb-1" style={{ color: 'var(--text-deep)' }}>First Name</label>
          <input
            value={firstName}
            onChange={e => setFirstName(e.target.value)}
            className={inputClass}
            style={inputStyle}
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1" style={{ color: 'var(--text-deep)' }}>Last Name</label>
          <input
            value={lastName}
            onChange={e => setLastName(e.target.value)}
            className={inputClass}
            style={inputStyle}
          />
        </div>
      </div>
      <div className="sm:max-w-md">
        <label className="block text-sm font-medium mb-1" style={{ color: 'var(--text-deep)' }}>Email</label>
        <input
          type="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          className={inputClass}
          style={inputStyle}
        />
      </div>
      <div className="flex items-center gap-3">
        <button
          onClick={handleSave}
          disabled={saving || !isDirty}
          title={!isDirty ? 'No changes to save' : saving ? 'Saving, please wait…' : undefined}
          className="px-4 py-2 rounded text-sm font-medium text-white disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          {saving ? 'Saving…' : 'Save Changes'}
        </button>
        {message && (
          <p className={`text-sm ${message.type === 'success' ? 'text-green-700' : 'text-red-600'}`}>
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}
