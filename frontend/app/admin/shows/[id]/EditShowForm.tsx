'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { errorMessage } from '@/lib/api-error';
import { UNANSWERED, saidNow, useDefaultsCheck } from '@/lib/association-defaults';
import { useRegisterStepAutosave } from './setup/_lib/StepAutosave';
import type { AssociationOption } from '@/components/AssociationSelect';
import VenueOptions from '@/components/VenueOptions';
import FoldingSection from '@/components/FoldingSection';
import OrganizationSetting, { OrganizationNote } from '@/components/OrganizationSetting';
import RegistrationQuestions from '@/components/RegistrationQuestions';
import ShowAssociationsQuestion from '@/components/ShowAssociationsQuestion';
import { formatDateRange } from '@/lib/my-shows';
import { countDifferences, stepOneDifferences, type OrganizationSettings } from '@/lib/organization-settings';
import type { SelfEntryCloses } from '@/lib/registration-window';
import {
  breedCode,
  pickedAssociations,
  pickedLine,
  showBreeds,
  type ShowBreedFields,
} from '@/lib/show-breed-association';
import { goesWithClub, type ShowClub } from '@/lib/show-clubs';

interface Venue {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
}

interface Show extends ShowBreedFields {
  id: string;
  name: string;
  venue: string | null;
  venue_id: string | null;
  /** The clubs that sanction it. */
  sanctioning?: { association_id: string; code: string; name: string }[] | null;
  start_date: string;
  end_date: string;
  entry_deadline: string | null;
  self_entry_closes: SelfEntryCloses | null;
  /** Migration 206: the last day of an `on_date` answer. */
  self_entry_closes_on?: string | null;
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

/** A breed association's own number for the show, and its region or zone, as the
 *  show bill prints them (migration 225). */
type ShowNumber = { show_number: string; region: string };
const NO_NUMBER: ShowNumber = { show_number: '', region: '' };
const numberOf = (row: { show_number?: string | null; region?: string | null }): ShowNumber => ({
  show_number: row.show_number ?? '',
  region: row.region ?? '',
});
/** Whose number an Open show's is, in `form.numbers`: nobody's. */
const OPEN = '';

// Who runs the show is not a detail of the show record — it is the staff roster:
// the company that runs it and its managers and secretaries, then everybody
// hired for this show alone -- guest managers and secretaries, scribes, gate
// stewards -- in `ShowCompanyStaff`. Step 1 renders both.
export default function EditShowForm({
  show,
  venues,
  associations,
  clubs,
  officeNotes,
  ownVenueIds = [],
  organization = null,
}: {
  show: Show;
  venues: Venue[];
  /** The venues on the show's company's own list (migration 223), offered first. */
  ownVenueIds?: string[];
  /** Its organization's settings, to highlight what is different; null for a show of none. */
  organization?: OrganizationSettings | null;
  /** The breed associations and clubs in use. Null is "could not be read": the
   *  show's own are then left out of the save, and stay as they are. */
  associations: AssociationOption[] | null;
  /** What each of the show's clubs charges and approves, for the page to say what
   *  goes when one is unchecked. Null is "could not be read". */
  clubs: ShowClub[] | null;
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
  const itsBreeds = showBreeds(show);
  const itsClubs = show.sanctioning ?? [];

  const [form, setForm] = useState({
    name: show.name,
    venue_id: show.venue_id ?? '',
    association_ids: [...itsBreeds, ...itsClubs].map((a) => a.association_id),
    // By breed association, and kept when one is unchecked, for checking it again.
    numbers: Object.fromEntries(
      itsBreeds.length > 0 ? itsBreeds.map((b) => [b.association_id, numberOf(b)]) : [[OPEN, numberOf(show)]],
    ) as Record<string, ShowNumber>,
    start_date: show.start_date,
    end_date: show.end_date,
    entry_deadline: show.entry_deadline ?? '',
    self_entry_closes: (show.self_entry_closes ?? '') as SelfEntryCloses | '',
    self_entry_closes_on: show.self_entry_closes_on ?? '',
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

  // What there is to check: the ones in use, and the show's own even once
  // retired, so that saving never takes one off by accident.
  const inUse = new Set(associations?.map((a) => a.id));
  const itsOwn = (rows: { association_id: string; code: string; name: string | null }[], type: 'breed' | 'club') =>
    rows
      .filter((a) => !inUse.has(a.association_id))
      .map((a) => ({ id: a.association_id, code: a.code, name: a.name ?? a.code, association_type: type }));
  const options: AssociationOption[] = [
    ...(associations ?? []),
    ...itsOwn(itsBreeds, 'breed'),
    ...itsOwn(itsClubs, 'club'),
  ];
  const picked = pickedAssociations(options, form.association_ids);
  const defaultsCheck = useDefaultsCheck({
    defaults: organization?.settings.association_ids,
    picked: form.association_ids,
    options,
    onBill: organization?.bill?.association_ids,
    // The ones it is saved with were confirmed then.
    settled: savedForm.current.association_ids,
  });
  const said = saidNow(error, defaultsCheck);

  const pickAssociations = (association_ids: string[]) =>
    setForm((prev) => {
      const [first] = pickedAssociations(options, association_ids).breeds;
      const wasOpen = pickedAssociations(options, prev.association_ids).breeds.length === 0;
      // An Open show's number and region are its association's once it has one.
      const numbers =
        first && wasOpen && !prev.numbers[first.id]
          ? { ...prev.numbers, [first.id]: prev.numbers[OPEN] ?? NO_NUMBER }
          : prev.numbers;
      return { ...prev, association_ids, numbers };
    });
  // What goes with each club unchecked, while it can still be checked again.
  const going = itsClubs
    .filter((club) => !form.association_ids.includes(club.association_id))
    .flatMap(({ association_id, code }) => {
      const club = clubs?.find((c) => c.association_id === association_id);
      if (!club) return clubs ? [] : [`Saving without ${code} takes its fee and its approval of classes off the show.`];
      return goesWithClub(club) ?? [];
    });
  const setNumber = (whose: string, key: keyof ShowNumber, value: string) =>
    setForm((prev) => ({
      ...prev,
      numbers: { ...prev.numbers, [whose]: { ...(prev.numbers[whose] ?? NO_NUMBER), [key]: value } },
    }));

  /** What the form saves. */
  const detailsOf = (f: typeof form) => {
    const { breeds, clubs: sanctionedBy } = pickedAssociations(options, f.association_ids);
    const numbered = (whose: string) => {
      const { show_number, region } = f.numbers[whose] ?? NO_NUMBER;
      return { show_number: show_number.trim() || null, region: region.trim() || null };
    };
    return {
      name: f.name,
      venue_id: f.venue_id || null,
      ...(associations
        ? {
            breed_associations: breeds.map((a) => ({ association_id: a.id, ...numbered(a.id) })),
            club_ids: sanctionedBy.map((a) => a.id),
            ...(breeds.length === 0 ? numbered(OPEN) : {}),
          }
        : {}),
      start_date: f.start_date,
      end_date: f.end_date,
      entry_deadline: f.entry_deadline || null,
      self_entry_closes: f.self_entry_closes || null,
      self_entry_closes_on: f.self_entry_closes === 'on_date' ? f.self_entry_closes_on : null,
      public_notes: f.public_notes.trim() || null,
      ...(officeNotesLoaded ? { office_notes: f.office_notes.trim() || null } : {}),
    };
  };
  const isDirty = () => JSON.stringify(detailsOf(form)) !== JSON.stringify(detailsOf(savedForm.current));

  // Back, Next, the tabs and the sidebar save the form on the way out, as every
  // other step does; the Save button stays for saving without leaving. A save
  // that fails (a missing name, a reversed date range) stays on the step with
  // its reason on screen.
  useRegisterStepAutosave(async () => {
    if (!isDirty()) return;
    if (!(await handleSave())) throw new Error('Show details could not be saved.');
  }, isDirty);

  /** True once saved; false with the reason on screen. */
  const handleSave = async (): Promise<boolean> => {
    if (!form.name || !form.start_date || !form.end_date) {
      setError('Name, start date, and end date are required.');
      setOpen(true);
      return false;
    }
    if (defaultsCheck.unanswered) {
      setError(UNANSWERED);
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
      body: JSON.stringify(detailsOf(form)),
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

  const different = organization ? stepOneDifferences(organization.settings, form, options, organization.bill) : {};

  // Folded, the show in one line: what the page is about, and enough to see a
  // wrong date or venue without opening it.
  const venue = venues.find((v) => v.id === form.venue_id);
  const summary = [
    form.name || 'No name yet',
    associations ? pickedLine(picked) : breedCode(show),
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
      <OrganizationNote organization={organization?.organization} count={countDifferences(different)} />
      {said && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
          role="alert"
        >
          {said}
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
        different={countDifferences(different)}
        summary={`${summary}${isDirty() ? ' (not saved yet)' : ''}`}
        open={open}
        onToggle={() => setOpen((prev) => !prev)}
      >
        <label className="block">
          <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
            Show name *
          </span>
          <input
            name="name"
            value={form.name}
            onChange={handleChange}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
          />
        </label>
        <label className="block">
          <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
            Venue (optional)
          </span>
          <select
            name="venue_id"
            value={form.venue_id}
            onChange={handleChange}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
          >
            <option value="">No venue selected</option>
            <VenueOptions venues={venues} ownIds={ownVenueIds} />
          </select>
        </label>
        <div className="flex flex-wrap gap-x-4 gap-y-3">
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              Start date *
            </span>
            <input
              name="start_date"
              type="date"
              value={form.start_date}
              onChange={handleChange}
              className="w-44 border rounded px-3 py-2"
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
              className="w-44 border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            />
          </label>
        </div>

        <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          {associations ? (
            <OrganizationSetting difference={different.association_ids} saysSo>
              <ShowAssociationsQuestion
                options={options}
                picked={form.association_ids}
                onChange={pickAssociations}
                hint="This decides which of your organization’s divisions, events and classes the later steps offer. Unchecking one takes nothing off the schedule."
                showId={show.id}
                check={defaultsCheck}
              >
                {/* A number and a region or zone from each breed association
                    (migration 225), or the ones an Open show's bill prints. Its
                    results and reports go out under them. */}
                {(picked.breeds.length > 0 ? picked.breeds : [null]).map((breed) => {
                  const whose = breed?.id ?? OPEN;
                  const { show_number, region } = form.numbers[whose] ?? NO_NUMBER;
                  return (
                    <div key={whose} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block">
                        <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
                          {breed ? `${breed.code} show number` : 'Show number'}
                        </span>
                        <input
                          value={show_number}
                          onChange={(e) => setNumber(whose, 'show_number', e.target.value)}
                          maxLength={50}
                          className="w-full border rounded px-3 py-2"
                          style={{ borderColor: COLORS.border }}
                          placeholder="As printed on the show bill, if any"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
                          {breed ? `${breed.code} region or zone` : 'Region or zone'}
                        </span>
                        <input
                          value={region}
                          onChange={(e) => setNumber(whose, 'region', e.target.value)}
                          maxLength={50}
                          className="w-full border rounded px-3 py-2"
                          style={{ borderColor: COLORS.border }}
                          placeholder={`If ${breed?.code ?? 'the association'} numbers them`}
                        />
                      </label>
                    </div>
                  );
                })}
                {going.length > 0 && (
                  <div
                    className="rounded border px-3 py-2 text-sm space-y-1"
                    role="status"
                    style={{ borderColor: 'var(--warning-border)', backgroundColor: COLORS.warnSoft, color: COLORS.warn }}
                  >
                    {going.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </div>
                )}
              </ShowAssociationsQuestion>
            </OrganizationSetting>
          ) : (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              The breed associations and clubs could not be loaded. Reload the page to change them, or the show number.
              Saving leaves them as they are.
            </p>
          )}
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
            different={different}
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
          <OrganizationSetting difference={different.public_notes}>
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
          </OrganizationSetting>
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
