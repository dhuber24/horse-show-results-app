'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { errorMessage } from '@/lib/api-error';
import { useRegisterStepAutosave } from './setup/_lib/StepAutosave';
import VenueOptions from '@/components/VenueOptions';
import FoldingSection from '@/components/FoldingSection';
import RegistrationQuestions from '@/components/RegistrationQuestions';
import { formatDateRange } from '@/lib/my-shows';
import type { SelfEntryCloses } from '@/lib/registration-window';
import { OPEN_LABEL, type BreedAssociationOption } from '@/lib/show-breed-association';

interface Venue {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
}

interface Show {
  id: string;
  name: string;
  venue: string | null;
  venue_id: string | null;
  /** The breed association it runs under; null for an Open show (migration 236). */
  breed_association_id: string | null;
  breed_association_code: string | null;
  breed_association_name?: string | null;
  start_date: string;
  end_date: string;
  entry_deadline: string | null;
  self_entry_closes: SelfEntryCloses | null;
  /** Migration 206: the last day of an `on_date` answer. */
  self_entry_closes_on?: string | null;
  /** The association's number for the show, and its region or zone, as the
   *  show bill prints them (migration 225). Generic: the office knows which
   *  body it runs under. */
  show_number?: string | null;
  region?: string | null;
  /** Migration 184. For exhibitors: the show page and the show bill. */
  public_notes?: string | null;
}

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  warn: 'var(--text-deep)',
  warnSoft: 'var(--warning-bg)',
} as const;

// Who runs the show is not a detail of the show record — it is the staff roster:
// the company that runs it and its managers and secretaries, then everybody
// hired for this show alone -- guest managers and secretaries, scribes, gate
// stewards -- in `ShowCompanyStaff`. Step 1 renders both.
export default function EditShowForm({
  show,
  venues,
  breedAssociations,
  officeNotes,
  ownVenueIds = [],
}: {
  show: Show;
  venues: Venue[];
  /** The venues on the show's company's own list (migration 223), offered first. */
  ownVenueIds?: string[];
  /** The active breed associations; the show's own is kept on the list even
   *  once retired, so saving never turns it Open by accident. */
  breedAssociations: BreedAssociationOption[];
  /**
   * The office's own notes (migration 184), read from their own endpoint
   * because the show payload is public. `undefined` is "could not be read":
   * the box is then disabled and left out of the save, since saving the empty
   * box it would otherwise show is how a failed read wipes the notes.
   */
  officeNotes?: string | null;
}) {
  const router = useRouter();
  const officeNotesLoaded = officeNotes !== undefined;

  const [form, setForm] = useState({
    name: show.name,
    venue_id: show.venue_id ?? '',
    breed_association_id: show.breed_association_id ?? '',
    start_date: show.start_date,
    end_date: show.end_date,
    entry_deadline: show.entry_deadline ?? '',
    self_entry_closes: (show.self_entry_closes ?? '') as SelfEntryCloses | '',
    self_entry_closes_on: show.self_entry_closes_on ?? '',
    show_number: show.show_number ?? '',
    region: show.region ?? '',
    public_notes: show.public_notes ?? '',
    office_notes: officeNotes ?? '',
  });
  // What the form opened with, and was last saved as: leaving with anything
  // else typed is unsaved work, and the step's guard asks before losing it.
  const savedForm = useRef(form);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Open until it is saved, then folded to its one line (`FoldingSection`);
  // a save that fails opens it again, so the box at fault is in view.
  const [open, setOpen] = useState(true);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const isDirty = () => JSON.stringify(form) !== JSON.stringify(savedForm.current);

  // Back, Next, the tabs and the sidebar save the form on the way out, as every
  // other step does; the Save button stays for saving without leaving. A save
  // that fails (a missing name, a reversed date range) stays on the step with
  // its reason on screen.
  useRegisterStepAutosave(async () => {
    if (!isDirty()) return;
    if (!(await handleSave())) throw new Error('Show details could not be saved.');
  }, isDirty);

  const breedChoices: BreedAssociationOption[] =
    show.breed_association_id && !breedAssociations.some((a) => a.id === show.breed_association_id)
      ? [
          ...breedAssociations,
          {
            id: show.breed_association_id,
            code: show.breed_association_code ?? '',
            name: show.breed_association_name ?? '',
          },
        ]
      : breedAssociations;
  const selectedBreed = breedChoices.find((a) => a.id === form.breed_association_id);

  /** True once saved; false with the reason on screen. */
  const handleSave = async (): Promise<boolean> => {
    if (!form.name || !form.start_date || !form.end_date) {
      setError('Name, start date, and end date are required.');
      setOpen(true);
      return false;
    }
    if (form.self_entry_closes === 'on_date') {
      if (!form.self_entry_closes_on) {
        setError('Choose the last day exhibitors can enter and scratch their own classes online.');
        setOpen(true);
        return false;
      }
      if (form.self_entry_closes_on > form.end_date) {
        setError('The last day for exhibitors’ own class changes can be no later than the show’s last day.');
        setOpen(true);
        return false;
      }
    }
    setSaving(true);
    setError(null);
    setSuccess(null);

    const res = await fetch(`/api/shows/${show.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: form.name,
        venue_id: form.venue_id || null,
        breed_association_id: form.breed_association_id || null,
        start_date: form.start_date,
        end_date: form.end_date,
        entry_deadline: form.entry_deadline || null,
        self_entry_closes: form.self_entry_closes || null,
        self_entry_closes_on: form.self_entry_closes === 'on_date' ? form.self_entry_closes_on : null,
        show_number: form.show_number.trim() || null,
        region: form.region.trim() || null,
        public_notes: form.public_notes.trim() || null,
        ...(officeNotesLoaded ? { office_notes: form.office_notes.trim() || null } : {}),
      }),
    });
    setSaving(false);
    if (res.ok) {
      savedForm.current = form;
      setSuccess('Show details saved.');
      setOpen(false);
      router.refresh();
      return true;
    }
    const data = await res.json().catch(() => null);
    // Read through `errorMessage` rather than off `detail`: a reversed date
    // range is a Pydantic 422, whose `detail` is a list of objects, and
    // setting that here threw during render instead of printing the reason.
    setError(errorMessage(data, 'Failed to update show.'));
    setOpen(true);
    return false;
  };

  // Folded, the show in one line: what the page is about, and enough to see a
  // wrong date or venue without opening it.
  const venue = venues.find((v) => v.id === form.venue_id);
  const summary = [
    form.name || 'No name yet',
    selectedBreed?.code ?? OPEN_LABEL,
    form.start_date && form.end_date ? formatDateRange(form.start_date, form.end_date) : null,
    venue?.name ?? 'No venue',
  ]
    .filter(Boolean)
    .join(' · ');

  const handleDelete = async () => {
    setDeleting(true);
    const res = await fetch(`/api/shows/${show.id}`, { method: 'DELETE' });
    setDeleting(false);
    if (res.ok) {
      router.push('/admin');
    } else {
      setConfirmDelete(false);
      setError('Failed to delete show.');
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
          role="alert"
        >
          {error}
        </div>
      )}
      {success && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--success-border)', backgroundColor: 'var(--success-bg)', color: 'var(--success-strong)' }}
        >
          {success}
        </div>
      )}

      <FoldingSection
        title="Show details"
        summary={`${summary}${isDirty() ? ' (not saved yet)' : ''}`}
        open={open}
        onToggle={() => setOpen((prev) => !prev)}
      >
        <input
          name="name"
          value={form.name}
          onChange={handleChange}
          className="w-full border rounded px-3 py-2"
          style={{ borderColor: COLORS.border }}
          placeholder="Show name *"
        />
        <label className="block">
          <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
            Breed association
          </span>
          <select
            name="breed_association_id"
            value={form.breed_association_id}
            onChange={handleChange}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
          >
            <option value="">{OPEN_LABEL} (no breed association)</option>
            {breedChoices.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </select>
        </label>
        <select
          name="venue_id"
          value={form.venue_id}
          onChange={handleChange}
          className="w-full border rounded px-3 py-2"
          style={{ borderColor: COLORS.border }}
        >
          <option value="">Select a venue (optional)</option>
          <VenueOptions venues={venues} ownIds={ownVenueIds} />
        </select>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              Start date *
            </span>
            <input
              name="start_date"
              type="date"
              value={form.start_date}
              onChange={handleChange}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            />
          </label>
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              End date *
            </span>
            <input
              name="end_date"
              type="date"
              value={form.end_date}
              onChange={handleChange}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            />
          </label>
        </div>

        {/* The association's own identifiers (migration 225), under generic
            names: the office knows which body it runs under. Read by the
            association export and the show's records. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              Show number
            </span>
            <input
              name="show_number"
              value={form.show_number}
              onChange={handleChange}
              maxLength={50}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
              placeholder={
                selectedBreed
                  ? `The ${selectedBreed.code} number, as on the show bill`
                  : 'As printed on the show bill, if any'
              }
            />
          </label>
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              Region or zone
            </span>
            <input
              name="region"
              value={form.region}
              onChange={handleChange}
              maxLength={50}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
              placeholder="If the association numbers them"
            />
          </label>
        </div>

        {/* Its own block rather than a date among the dates: the entry deadline
            used to be an optional box here that closed nothing. It is the first
            of two questions every show answers now (migration 159). */}
        <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <RegistrationQuestions
            entryDeadline={form.entry_deadline}
            selfEntryCloses={form.self_entry_closes}
            selfEntryClosesOn={form.self_entry_closes_on}
            endDate={form.end_date}
            onSelfEntryClosesOn={(value) => setForm((prev) => ({ ...prev, self_entry_closes_on: value }))}
            onEntryDeadline={(value) => setForm((prev) => ({ ...prev, entry_deadline: value }))}
            onSelfEntryCloses={(value) => setForm((prev) => ({ ...prev, self_entry_closes: value }))}
          />
        </div>

        {/* Migration 184. Optional, and two boxes rather than one with a
            "private" tick: which audience a sentence is for is decided once,
            by which box it was typed in, not by a control that can be missed. */}
        <div className="border-t pt-3 space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <h3 className="text-sm font-semibold" style={{ color: COLORS.text }}>
              Show notes
            </h3>
            <p className="text-xs mt-0.5" style={{ color: COLORS.muted }}>
              Optional.
            </p>
          </div>
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              Notes for exhibitors — printed on the show page and the show bill
            </span>
            <textarea
              name="public_notes"
              value={form.public_notes}
              onChange={(e) => setForm((prev) => ({ ...prev, public_notes: e.target.value }))}
              rows={4}
              maxLength={5000}
              className="w-full border rounded px-3 py-2 text-sm"
              style={{ borderColor: COLORS.border }}
              placeholder="Office hours, parking and trailers, dogs on a leash, golf carts…"
            />
          </label>
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              Office notes — only this show&apos;s office staff see these
            </span>
            <textarea
              name="office_notes"
              value={form.office_notes}
              onChange={(e) => setForm((prev) => ({ ...prev, office_notes: e.target.value }))}
              rows={4}
              maxLength={5000}
              disabled={!officeNotesLoaded}
              title={officeNotesLoaded ? undefined : 'The office notes could not be loaded. Reload the page to edit them.'}
              className="w-full border rounded px-3 py-2 text-sm disabled:opacity-50"
              style={{ borderColor: COLORS.border }}
              placeholder="Standing reminders for the staff: who has the gate keys, ribbons to order…"
            />
            {!officeNotesLoaded && (
              <span className="block text-xs mt-1" role="alert" style={{ color: 'var(--error)' }}>
                The office notes could not be loaded. Reload the page to edit them — saving
                leaves them as they are.
              </span>
            )}
          </label>
        </div>

        <div className="flex items-center justify-between pt-2">
          <button
            onClick={handleSave}
            disabled={saving}
            className="text-sm rounded px-4 py-2 disabled:opacity-50"
            style={{ backgroundColor: COLORS.warn, color: 'var(--surface)' }}
          >
            {saving ? 'Saving…' : 'Save show details'}
          </button>
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <span className="text-xs" style={{ color: COLORS.warn }}>
                Delete show and all its data?
              </span>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="text-xs text-red-600 hover:underline disabled:opacity-50"
              >
                {deleting ? 'Deleting…' : 'Yes, delete'}
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="text-xs hover:underline"
                style={{ color: COLORS.muted }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="text-sm text-red-600 hover:text-red-800"
            >
              Delete Show
            </button>
          )}
        </div>
      </FoldingSection>
    </div>
  );
}
