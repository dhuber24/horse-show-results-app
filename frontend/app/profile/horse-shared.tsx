'use client';

/**
 * Types and small presentational pieces shared by the My Horses list and the
 * Add a Horse wizard. Lives outside both so neither has to import the other.
 */

export interface Breed { id: string; name: string; }
export interface HorseColor { id: string; name: string; }
// The second axis of a coat, split out of the colour list in migration 116. A
// Paint is a colour and a pattern — "Bay Tobiano" — and one list held only one.
export interface HorsePattern { id: string; name: string; }

export type AssociationType = 'breed' | 'club';
export interface Association {
  id: string;
  code: string;
  name: string;
  association_type: AssociationType;
  /** Whether its certificate can be uploaded to be read (migration 243). */
  reads_certificates?: boolean;
}

/** A registration queued in the wizard but not yet written to the horse. */
export interface PendingReg {
  association_id: string;
  association_code: string;
  association_name: string;
  association_type: AssociationType;
  registration_number: string;
  /** The registry's own type for the papers (migration 225), optional. */
  registration_type?: string | null;
}

export interface HorseRegistrationBrief {
  association_id: string;
  association_code: string;
  association_type: AssociationType;
  registration_number: string;
}

export interface HorseDocumentBrief {
  document_type: string;
  document_type_label: string;
  issue_date: string | null;
  expiry_date: string | null;
}

export interface MyHorse {
  id: string;
  /** Registered (association) name — required. */
  name: string;
  /** Optional stable/call name. */
  barn_name?: string | null;
  sex: string | null;
  age: number | null;
  breed_name: string | null;
  breed_names?: string[];
  color_name: string | null;
  pattern_name: string | null;
  owner_exhibitor_id: string | null;
  owner_exhibitor_name?: string | null;
  owner_name?: string | null;
  trainer_name?: string | null;
  sire_name?: string | null;
  dam_name?: string | null;
  created_by_exhibitor_id: string | null;
  created_at?: string;
  registrations?: HorseRegistrationBrief[];
  documents?: HorseDocumentBrief[];
}

/** Result of an exact association + registration-number lookup. */
export interface LookupMatch {
  horse_id: string;
  horse_name: string;
  owner_name: string | null;
}

/** Result of the fuzzy name / barn-name / registration-number search. */
export interface SearchMatch {
  horse_id: string;
  horse_name: string;
  barn_name?: string | null;
  owner_name: string | null;
  sex: string | null;
  breed_name: string | null;
  registrations: HorseRegistrationBrief[];
}

/** Breed registries and club memberships are different things, so they read
 *  differently: breed numbers are the horse's identity, club numbers are opt-in. */
export const REG_CHIP_STYLES: Record<AssociationType, { backgroundColor: string; color: string }> = {
  breed: { backgroundColor: 'var(--bg-subtle)', color: 'var(--accent)' },
  club: { backgroundColor: 'var(--accent-bg)', color: 'var(--accent-active)' },
};

export function RegChips({ registrations }: { registrations: HorseRegistrationBrief[] }) {
  if (!registrations.length) return null;
  // Breed first — it's the horse's primary identity at a show.
  const ordered = [...registrations].sort((a, b) =>
    a.association_type === b.association_type ? 0 : a.association_type === 'breed' ? -1 : 1
  );
  return (
    <div className="flex flex-wrap gap-1.5">
      {ordered.map((r) => (
        <span
          key={r.association_id}
          className="text-xs px-1.5 py-0.5 rounded"
          style={REG_CHIP_STYLES[r.association_type] ?? REG_CHIP_STYLES.breed}
          title={r.association_type === 'club' ? 'Club membership' : 'Breed registration'}
        >
          <span className="font-mono font-semibold">{r.association_code}</span>{' '}
          <span className="font-mono">{r.registration_number}</span>
        </span>
      ))}
    </div>
  );
}

/** Shared by the standalone "find a horse" panel and the wizard's owner step. */
export function SearchResultList({
  results,
  existingIds,
  onSelect,
  busyId,
  actionLabel,
}: {
  results: SearchMatch[];
  existingIds: Set<string>;
  onSelect: (horseId: string) => void;
  busyId: string | null;
  actionLabel: string;
}) {
  return (
    <ul className="divide-y rounded border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface)' }}>
      {results.map((match) => {
        const alreadyOnProfile = existingIds.has(match.horse_id);
        const detail = [match.sex, match.breed_name, match.owner_name && `owner: ${match.owner_name}`]
          .filter(Boolean) as string[];
        return (
          <li key={match.horse_id} className="flex flex-wrap items-center justify-between gap-2 p-3" style={{ borderColor: 'var(--bg-subtle)' }}>
            <div className="min-w-0">
              <p className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
                {match.horse_name}
                {match.barn_name && (
                  <span className="font-normal ml-1.5" style={{ color: 'var(--muted)' }}>&ldquo;{match.barn_name}&rdquo;</span>
                )}
              </p>
              {detail.length > 0 && (
                <p className="text-xs" style={{ color: 'var(--muted)' }}>{detail.join(' · ')}</p>
              )}
              <div className="mt-1"><RegChips registrations={match.registrations} /></div>
            </div>
            {alreadyOnProfile ? (
              <span className="text-xs shrink-0" style={{ color: 'var(--muted)' }}>Already on your profile</span>
            ) : (
              <button
                onClick={() => onSelect(match.horse_id)}
                disabled={busyId !== null}
                className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50 shrink-0"
                style={{ backgroundColor: 'var(--success-strong)', color: 'var(--success-bg)' }}
              >
                {busyId === match.horse_id ? 'Adding...' : actionLabel}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
