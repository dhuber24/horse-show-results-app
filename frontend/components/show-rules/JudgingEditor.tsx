'use client';

import { useRef, useState } from 'react';
import FoldingSection from '@/components/FoldingSection';
import { OrganizationNote } from '@/components/OrganizationSetting';
import {
  useRegisterStepAutosave,
  useRegisterUnsavedChanges,
} from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import { countDifferences, judgingDifferences, type OrganizationSettings } from '@/lib/organization-settings';
import { MAX_PLACES_REQUIRED, type Judging } from '@/lib/show-rules';

/** What Places Required reads when it is off. */
const PLACES_OFF = 'Off — a class is posted with however many places the judge gives.';

/** What Ties reads when it is off. */
const TIES_OFF = 'Off — a tie may stand when the class is posted.';
import { SaveRow, type RulesOwner } from './parts';

/**
 * Judging & Results (migration 225): two rules about posting a class, each off
 * until the organizer turns it on.
 *
 * - **Places required**: how deep each judge must place before a class is
 *   posted. A class with fewer entries needs every entry placed
 *   (`routers/results.py`, `placing_shortfall`).
 * - **Ties must be broken**: in pattern and timed classes, two equal scores or
 *   times cannot both stand when the class is posted.
 */

type Draft = { placesOn: boolean; places: string; ties: boolean };

const draftOf = (j: Judging): Draft => ({
  placesOn: j.places_required != null,
  places: j.places_required == null ? '' : String(j.places_required),
  ties: j.ties_must_be_broken,
});

/** A number of places as typed: null for blank, NaN for anything but 1-20. */
function placesOf(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= MAX_PLACES_REQUIRED ? n : Number.NaN;
}

function requestOf(draft: Draft): { body: Judging } | { problem: string } {
  if (!draft.placesOn) return { body: { places_required: null, ties_must_be_broken: draft.ties } };
  const n = placesOf(draft.places);
  if (n == null || Number.isNaN(n))
    return { problem: `Places required: enter a whole number from 1 to ${MAX_PLACES_REQUIRED}, or turn it off.` };
  return { body: { places_required: n, ties_must_be_broken: draft.ties } };
}

const PLACES = 'places';
const TIES = 'ties';

export default function JudgingEditor({
  initial,
  onSave,
  owner,
  organization = null,
}: {
  initial: Judging;
  /** Saves and resolves to what was saved; throws an Error with the reason. */
  onSave: (body: Judging) => Promise<Judging>;
  owner: RulesOwner;
  /** A show's: its organization's settings, to highlight what is different. */
  organization?: OrganizationSettings | null;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const saved = useRef(draftOf(initial));
  // Both sections start open; a section is in here once it is folded.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const request = requestOf(draft);
  const changed = () => JSON.stringify(draft) !== JSON.stringify(saved.current);

  async function save(): Promise<boolean> {
    const req = requestOf(draft);
    if (!('body' in req)) {
      setError(req.problem);
      setFolded((prev) => ({ ...prev, [PLACES]: false }));
      return false;
    }
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const next = draftOf(await onSave(req.body));
      saved.current = next;
      setDraft(next);
      setDone(true);
      setFolded({ [PLACES]: true, [TIES]: true });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save these rules.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Leaving the tab or the step saves a finished change; one that cannot be
  // saved yet asks first.
  useRegisterStepAutosave(
    async () => {
      if (changed() && 'body' in requestOf(draft) && !(await save())) throw new Error('Judging & Results was not saved.');
    },
    () => changed() && 'body' in request,
  );
  useRegisterUnsavedChanges(() => changed() && !('body' in request));

  const set = (patch: Partial<Draft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDone(false);
    setError(null);
  };
  const toggle = (key: string) => () => setFolded((prev) => ({ ...prev, [key]: !prev[key] }));

  const n = placesOf(draft.places);
  const badPlaces = draft.placesOn && (n == null || Number.isNaN(n)) && error != null;
  const placesSummary = !draft.placesOn
    ? PLACES_OFF
    : n == null
      ? 'On — no number yet'
      : Number.isNaN(n)
        ? 'On — not a number'
        : `${n} place${n === 1 ? '' : 's'} required before a class is posted`;
  const different = organization
    ? judgingDifferences(organization, {
        places_required: !draft.placesOn ? null : (n ?? undefined),
        ties_must_be_broken: draft.ties,
      })
    : {};

  return (
    <div className="space-y-4">
      <OrganizationNote organization={organization?.organization} count={countDifferences(different)} />
      <FoldingSection
        title="Places Required"
        difference={different.places_required}
        hint="How many places each judge must give before a class can be posted. A class with fewer entries than that needs every entry placed."
        summary={placesSummary}
        open={!folded[PLACES]}
        onToggle={toggle(PLACES)}
      >
        <fieldset className="space-y-2">
          <legend className="sr-only">Places required</legend>
          <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
            <input
              type="radio"
              name="places-required"
              className="mt-1"
              checked={!draft.placesOn}
              onChange={() => set({ placesOn: false })}
            />
            <span>{PLACES_OFF}</span>
          </label>
          <div className="flex items-center gap-2 flex-wrap text-sm" style={{ color: 'var(--foreground)' }}>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="places-required"
                checked={draft.placesOn}
                onChange={() => set({ placesOn: true })}
              />
              Each judge places at least
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_PLACES_REQUIRED}
              value={draft.places}
              placeholder="—"
              onFocus={() => {
                if (!draft.placesOn) set({ placesOn: true });
              }}
              onChange={(e) => set({ placesOn: true, places: e.target.value })}
              aria-label="Places each judge must give"
              aria-invalid={badPlaces || (draft.placesOn && Number.isNaN(n))}
              className="w-20 border rounded px-2 py-1 text-sm"
              style={{
                borderColor: badPlaces || (draft.placesOn && Number.isNaN(n)) ? 'var(--error)' : 'var(--border)',
              }}
            />
            <span>places before a class is posted</span>
          </div>
        </fieldset>
      </FoldingSection>

      <FoldingSection
        title="Ties"
        difference={different.ties_must_be_broken}
        hint="In pattern and timed classes, two equal scores or times make a tie."
        summary={draft.ties ? 'Ties must be broken before a class is posted' : TIES_OFF}
        open={!folded[TIES]}
        onToggle={toggle(TIES)}
      >
        <fieldset className="space-y-2">
          <legend className="sr-only">Ties</legend>
          <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
            <input
              type="radio"
              name="ties"
              className="mt-1"
              checked={!draft.ties}
              onChange={() => set({ ties: false })}
            />
            <span>{TIES_OFF}</span>
          </label>
          <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
            <input
              type="radio"
              name="ties"
              className="mt-1"
              checked={draft.ties}
              onChange={() => set({ ties: true })}
            />
            <span>
              Ties must be broken
              <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                A pattern or timed class with a tie for a place cannot be posted until the tie is broken.
              </span>
            </span>
          </label>
        </fieldset>
      </FoldingSection>

      <SaveRow
        busy={busy}
        disabled={!changed()}
        saved={done && !changed()}
        error={error}
        onSave={() => void save()}
      />
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        {owner === 'organization'
          ? 'Every new show starts with these. Changing them changes no show that exists; each show can change its own in setup.'
          : 'Applies to classes posted from now on. A class already posted stays as it is.'}
      </p>
    </div>
  );
}
