'use client';

import { NewStaffFields, StaffAddedNote } from '@/components/NewStaff';
import type { NewStaff, StaffAdded } from '@/lib/new-staff';
import type { ShowOrganization } from '@/lib/show-organizations';

export type ExistingSecretary = {
  id: string;
  email: string;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
};

/** One more secretary than the organization's own, or none. */
export interface ExtraSecretary {
  mode: 'none' | 'pick' | 'create';
  /** `pick`: somebody with an account, '' until chosen. */
  id: string;
  /** `create`. */
  person: NewStaff;
}

/**
 * Who the show's secretaries are, on New Show's first step. Everybody on the staff of the
 * organization it is for works it (migration 156), so its secretaries are listed, not
 * picked (the owner, 2026-12-30). One more can be added: somebody the office has already,
 * or somebody new by name and email, as on Basics & Staff (`lib/new-staff.ts`).
 */
export default function SecretaryQuestion({
  organization,
  secretaries,
  callerUserId,
  value,
  onChange,
}: {
  /** Undefined only for an admin on a GaitDesk with none. */
  organization: ShowOrganization | undefined;
  /** Every secretary the caller can pick. */
  secretaries: ExistingSecretary[];
  callerUserId: string | null;
  value: ExtraSecretary;
  onChange: (next: ExtraSecretary) => void;
}) {
  const its = organization?.secretaries ?? [];
  const others = secretaries.filter((s) => !its.some((x) => x.id === s.id));
  const open = (mode: 'pick' | 'create') => onChange({ ...value, mode });
  return (
    <div className="space-y-3">
      {organization && its.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm" style={{ color: 'var(--foreground)' }}>
            {organization.personal
              ? 'You work every show you run, so you’re on this one:'
              : `${organization.name}’s show secretaries work every show it runs, so they’re on this one:`}
          </p>
          <ul className="divide-y rounded border text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
            {its.map((s) => (
              <li key={s.id} className="px-3 py-2" style={{ borderColor: 'var(--border-subtle)' }}>
                <span className="font-medium" style={{ color: 'var(--foreground)' }}>
                  {s.full_name}
                </span>
                {s.id === callerUserId && ' (you)'}
                <span className="block text-xs break-all" style={{ color: 'var(--muted)' }}>
                  {s.email}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {organization && its.length === 0 && (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          {organization.personal
            ? 'You have no show secretary yet.'
            : `${organization.name} has no show secretary on its staff yet.`}
        </p>
      )}

      {value.mode === 'none' ? (
        <button
          type="button"
          onClick={() => open(others.length > 0 ? 'pick' : 'create')}
          className="text-sm hover:underline"
          style={{ color: 'var(--accent)' }}
        >
          {its.length > 0 ? '+ Add another show secretary' : '+ Add a show secretary'}
        </button>
      ) : (
        <div className="space-y-3 rounded border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex gap-2 flex-wrap items-center">
            {(['pick', 'create'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={value.mode === mode}
                onClick={() => open(mode)}
                className="text-sm rounded px-3 py-1.5 border"
                style={{
                  borderColor: value.mode === mode ? 'var(--text-deep)' : 'var(--border)',
                  backgroundColor: value.mode === mode ? 'var(--warning-bg)' : 'var(--surface)',
                  color: value.mode === mode ? 'var(--text-deep)' : 'var(--foreground)',
                  fontWeight: value.mode === mode ? 600 : 400,
                }}
              >
                {mode === 'pick' ? 'Pick existing' : 'Create new'}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onChange({ ...value, mode: 'none' })}
              className="text-sm hover:underline"
              style={{ color: 'var(--muted)' }}
            >
              Cancel
            </button>
          </div>
          {value.mode === 'pick' &&
            (others.length > 0 ? (
              <label className="block">
                <span className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
                  Existing secretary, for this show only
                </span>
                <select
                  value={value.id}
                  onChange={(e) => onChange({ ...value, id: e.target.value })}
                  className="w-full border rounded px-3 py-2 text-sm"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <option value="">Choose someone…</option>
                  {others.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} ({s.email})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                There is nobody else to pick from. Use Create new, whether or not they have a GaitDesk account.
              </p>
            ))}
          {value.mode === 'create' && (
            <NewStaffFields
              value={value.person}
              onChange={(person) => onChange({ ...value, person })}
              organization={organization && !organization.personal ? organization.name : undefined}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The show is made, and something about its new secretary is worth reading before
 *  going on: they could not be added, or the email did not go and here is its link. */
export function SecretaryResult({
  showName,
  added,
  error,
  onContinue,
  onStaff,
}: {
  showName: string;
  added: StaffAdded | null;
  error: string | null;
  onContinue: () => void;
  onStaff: () => void;
}) {
  return (
    <section
      className="rounded-lg border p-5 space-y-4"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
    >
      <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
        {showName} is created
      </h2>
      {added && <StaffAddedNote added={added} />}
      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--error-strong)' }}>
          Its new show secretary was not added. {error}
        </p>
      )}
      <div className="flex gap-3 flex-wrap items-center">
        <button
          type="button"
          onClick={onContinue}
          className="text-sm rounded px-4 py-2"
          style={{ backgroundColor: 'var(--text-deep)', color: 'var(--surface)' }}
        >
          Continue to Judges →
        </button>
        {error && (
          <button
            type="button"
            onClick={onStaff}
            className="text-sm hover:underline"
            style={{ color: 'var(--accent)' }}
          >
            Add them on Basics &amp; Staff
          </button>
        )}
      </div>
    </section>
  );
}
