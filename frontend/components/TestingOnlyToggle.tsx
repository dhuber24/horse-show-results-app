'use client';

import { useState } from 'react';
import ToggleSwitch from './ToggleSwitch';

interface Props {
  /** The route handler that reads and writes the flag (GET/PUT). */
  endpoint: string;
  /** The flag's field in the request and response body. */
  field: 'is_testing' | 'is_tester';
  initial: boolean;
  label: string;
  description: string;
  /** On a list's card: the description is the label's tooltip, and the switch
   *  is named for whose it is, since the page has one per card. */
  compactFor?: string;
  /** Told what was saved, for a page that prints the flag elsewhere too. */
  onSaved?: (on: boolean) => void;
}

/**
 * A GaitDesk admin's switch for testing-only shows (migration 221): marks a
 * show testing-only, or lets an account see such shows. Saves on the click --
 * one switch has nothing to gather first -- and flips back if the
 * save fails. Rendered only to admins; the backend refuses anybody else.
 */
export default function TestingOnlyToggle({ endpoint, field, initial, label, description, compactFor, onSaved }: Props) {
  const [on, setOn] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = async (next: boolean) => {
    setOn(next);
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: next }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOn(!next);
        setError(json.detail || json.error || 'Could not save. Try again.');
        return;
      }
      setOn(Boolean(json[field]));
      onSaved?.(Boolean(json[field]));
    } catch {
      setOn(!next);
      setError('Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-1">
      {/* The switch sits right after its label, not across the card from it. */}
      <div className="flex items-center gap-3 flex-wrap">
        <span
          className={compactFor ? 'text-sm' : 'text-sm font-medium'}
          style={{ color: compactFor ? 'var(--text-deep)' : 'var(--foreground)' }}
          title={compactFor ? description : undefined}
        >
          {label}
        </span>
        <ToggleSwitch
          on={on}
          onToggle={() => toggle(!on)}
          ariaLabel={compactFor ? `${label}: ${compactFor}` : label}
          disabled={saving}
          title={saving ? 'Saving, please wait…' : undefined}
        />
        {saving && <span className="text-xs" style={{ color: 'var(--muted)' }}>Saving…</span>}
      </div>
      {!compactFor && <p className="text-xs" style={{ color: 'var(--muted)' }}>{description}</p>}
      {error && (
        <p className="text-xs" style={{ color: 'var(--error-strong)' }} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
