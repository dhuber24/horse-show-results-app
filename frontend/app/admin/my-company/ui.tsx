'use client';

import type { ReactNode } from 'react';

/** Small pieces My Organizations' tabs share. */

export const inputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;
export const primaryButton = { backgroundColor: 'var(--accent)', color: 'var(--surface)' } as const;
export const inputClass = 'border rounded px-3 py-2 text-sm min-w-0';
export const panelClass = 'border rounded-lg p-4 space-y-4';
export const panelStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--surface)' } as const;

export function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent)' }}>
      {children}
    </span>
  );
}

/** A labelled box. `hint` sits under the label, in the muted colour. */
export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block space-y-1 ${className}`}>
      <span className="block text-sm font-medium" style={{ color: 'var(--foreground)' }}>
        {label}
      </span>
      {hint && (
        <span className="block text-xs" style={{ color: 'var(--muted)' }}>
          {hint}
        </span>
      )}
      {children}
    </label>
  );
}

export function TextBox({
  value,
  onChange,
  type = 'text',
  placeholder,
  autoComplete = 'off',
  maxLength,
  required,
}: {
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'email' | 'tel' | 'url';
  placeholder?: string;
  autoComplete?: string;
  maxLength?: number;
  required?: boolean;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoComplete={autoComplete}
      maxLength={maxLength}
      required={required}
      className={`${inputClass} w-full`}
      style={inputStyle}
    />
  );
}

export function Message({ message }: { message: { ok: boolean; text: string } | null }) {
  if (!message) return null;
  return (
    <p role={message.ok ? 'status' : 'alert'} className="text-sm" style={{ color: message.ok ? 'var(--success-strong)' : 'var(--error)' }}>
      {message.text}
    </p>
  );
}

/** "Jun 11, 2027" from a timestamp or a day. */
export function shortDate(value: string | null | undefined): string {
  if (!value) return '';
  const day = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  return day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
