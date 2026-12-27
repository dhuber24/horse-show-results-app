'use client';

import { useState } from 'react';
import BreedCheckboxGroup from '@/components/BreedCheckboxGroup';
import { registrableAssociations, registrationsWithoutBreed } from '@/lib/breed-associations';

export interface AssociationOption {
  id: string;
  code: string;
  name: string;
  association_type: 'breed' | 'club';
}

export interface LookupOption {
  id: string;
  name: string;
}

interface PendingReg {
  association_id: string;
  registration_number: string;
}

const SEXES = ['Mare', 'Gelding', 'Stallion'];

/**
 * Show staff adding a horse for an exhibitor who is at the desk without one on
 * their profile. The exhibitor ends up owning it — staff are filling in a form
 * on their behalf, not taking the horse.
 *
 * The fields offered are deliberately the ones the paperwork sweep asks about:
 * registered name, foaling date, and association registration numbers. Anything
 * else the exhibitor can fill in later from their own profile.
 *
 * **Breeds are ticked, not picked** — a Paint can be double-registered with
 * AQHA — and a registration number can be filed only with a registry of a
 * ticked breed, or a club (`registrableAssociations`). Unticking a breed whose
 * number was already added holds the save until one or the other is fixed.
 */
export default function StaffAddHorseForm({
  showId,
  exhibitorId,
  exhibitorName,
  associations,
  breeds,
  colors,
  patterns,
  onCreated,
  onCancel,
}: {
  showId: string;
  exhibitorId: string;
  exhibitorName: string;
  associations: AssociationOption[];
  breeds: LookupOption[];
  colors: LookupOption[];
  patterns: LookupOption[];
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({
    name: '',
    barn_name: '',
    foaling_date: '',
    sex: '',
    color_id: '',
    pattern_id: '',
    sire_name: '',
    dam_name: '',
  });
  const [breedIds, setBreedIds] = useState<string[]>([]);
  const [regs, setRegs] = useState<PendingReg[]>([]);
  const [newReg, setNewReg] = useState<PendingReg>({ association_id: '', registration_number: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedBreeds = breeds.filter((b) => breedIds.includes(b.id));
  const usedAssociationIds = new Set(regs.map((r) => r.association_id));
  const availableAssociations = registrableAssociations(selectedBreeds, associations).filter(
    (a) => !usedAssociationIds.has(a.id),
  );
  const withoutBreed = registrationsWithoutBreed(regs, selectedBreeds, associations);
  // One typed and not added yet is filed too: left out, the horse would be
  // saved without it and compared with none.
  const typed = { ...newReg, registration_number: newReg.registration_number.trim() };
  const toFile = typed.association_id && typed.registration_number ? [...regs, typed] : regs;

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const addReg = () => {
    if (!newReg.association_id || !newReg.registration_number.trim()) {
      setError('Pick an association and enter the registration number.');
      return;
    }
    setError(null);
    setRegs((prev) => [...prev, { ...newReg, registration_number: newReg.registration_number.trim() }]);
    setNewReg({ association_id: '', registration_number: '' });
  };

  const submit = async () => {
    if (!form.name.trim()) {
      setError('The registered name is required — it is what the horse is entered under.');
      return;
    }
    if (typed.registration_number && !typed.association_id) {
      setError('Pick an association for the registration number, or clear it.');
      return;
    }
    if (withoutBreed.length > 0) {
      setError(
        `${withoutBreed.map((r) => associations.find((a) => a.id === r.association_id)?.code).join(', ')} ` +
          'is not a registry of a breed ticked above. Tick the breed, or remove the number.',
      );
      return;
    }
    setSaving(true);
    setError(null);

    const body: Record<string, unknown> = {
      name: form.name.trim(),
      registrations: toFile,
    };
    if (form.barn_name.trim()) body.barn_name = form.barn_name.trim();
    if (form.foaling_date) body.foaling_date = form.foaling_date;
    if (form.sex) body.sex = form.sex;
    if (breedIds.length > 0) body.breed_ids = breedIds;
    if (form.color_id) body.color_id = form.color_id;
    if (form.pattern_id) body.pattern_id = form.pattern_id;
    if (form.sire_name.trim()) body.sire_name = form.sire_name.trim();
    if (form.dam_name.trim()) body.dam_name = form.dam_name.trim();

    const res = await fetch(`/api/shows/${showId}/exhibitors/${exhibitorId}/horses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    setSaving(false);

    if (res.ok) {
      onCreated();
      return;
    }
    const err = await res.json().catch(() => ({}));
    const detail = err.detail;
    setError(typeof detail === 'string' ? detail : detail?.message ?? 'Could not create the horse.');
  };

  const inputStyle = { borderColor: 'var(--border)' };

  return (
    // `@container` so the field grid below answers to the width of *this card*
    // rather than the width of the window. A `sm:` breakpoint is a viewport
    // measurement, which is the wrong question for a form that can be dropped
    // into a 20rem roster column on a wide screen — it read as two columns and
    // wrung every field out to nothing.
    <div className="@container mt-2 rounded border p-3 space-y-3" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
      <div className="flex items-center justify-between">
        <h5 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
          Add a horse for {exhibitorName}
        </h5>
        <button type="button" onClick={onCancel} className="text-xs hover:underline" style={{ color: 'var(--muted)' }}>
          Cancel
        </button>
      </div>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        {exhibitorName} will own this horse and it will appear on their profile.
      </p>

      <div className="grid @sm:grid-cols-2 gap-2">
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Registered name *
          <input
            name="name" value={form.name} onChange={handleChange}
            placeholder="Name on the papers"
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          />
        </label>
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Barn name
          <input
            name="barn_name" value={form.barn_name} onChange={handleChange}
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          />
        </label>
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Foaling date
          <input
            name="foaling_date" type="date" value={form.foaling_date} onChange={handleChange}
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          />
        </label>
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Sex
          <select
            name="sex" value={form.sex} onChange={handleChange}
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          >
            <option value="">— Not specified —</option>
            {SEXES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        {/* Ticked, not picked: a horse can be registered with more than one
            breed registry. Full width, because a checkbox list squeezed into
            half a narrow card is a column of one-word lines. */}
        <div className="@sm:col-span-2 text-xs">
          <BreedCheckboxGroup
            breeds={breeds}
            selectedIds={breedIds}
            onChange={(ids) => {
              setBreedIds(ids);
              setNewReg((p) => ({ ...p, association_id: '' }));
            }}
            label="Breeds — tick each one it is registered as"
          />
        </div>
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Color
          <select
            name="color_id" value={form.color_id} onChange={handleChange}
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          >
            <option value="">— Not specified —</option>
            {colors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        {/* The coat's second axis, independent of the colour (migration 116).
            A Paint is "Bay Tobiano" and an Appaloosa "Bay Blanket": offering
            only the colour made staff choose which half to keep, and the half
            they dropped is the one that identifies the horse at a distance —
            and the one the association wants reported. */}
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Coat pattern
          <select
            name="pattern_id" value={form.pattern_id} onChange={handleChange}
            title="Tobiano, Overo, Tovero, Sabino and the Appaloosa patterns. Separate from the colour — a horse has both."
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          >
            <option value="">— None / not specified —</option>
            {patterns.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Sire
          <input
            name="sire_name" value={form.sire_name} onChange={handleChange}
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          />
        </label>
        <label className="text-xs" style={{ color: 'var(--muted)' }}>
          Dam
          <input
            name="dam_name" value={form.dam_name} onChange={handleChange}
            className="w-full border rounded px-2 py-1.5 text-sm mt-0.5" style={inputStyle}
          />
        </label>
      </div>

      <div className="pt-2 border-t" style={{ borderColor: 'var(--bg-subtle)' }}>
        <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--accent)' }}>Registrations</p>
        {regs.length > 0 && (
          <ul className="space-y-1 mb-2">
            {regs.map((r) => {
              const assoc = associations.find((a) => a.id === r.association_id);
              const stranded = withoutBreed.includes(r);
              return (
                <li
                  key={r.association_id}
                  className="flex items-center justify-between text-sm px-2 py-1 rounded"
                  style={
                    stranded
                      ? { backgroundColor: 'var(--warning-bg)', color: 'var(--warning)' }
                      : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-deep)' }
                  }
                >
                  <span>
                    <span className="font-mono font-semibold">{assoc?.code ?? '—'}</span>
                    <span className="ml-2 font-mono text-xs">{r.registration_number}</span>
                    {stranded && <span className="ml-2 text-xs">— its breed is not ticked</span>}
                  </span>
                  <button
                    type="button"
                    onClick={() => setRegs((prev) => prev.filter((x) => x.association_id !== r.association_id))}
                    className="text-xs text-red-600 hover:text-red-800"
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {/* `min-w-0` on both controls, and nothing here sized by its content.
            A <select> is as wide as its longest <option> by default, and
            "APHA — American Paint Horse Association" is wider than the card
            this form sits in — so without it the row pushed straight through
            the border. Wrapping rather than shrinking to nothing, because
            three controls squeezed onto one line of a narrow column are three
            controls nobody can read. */}
        <div className="flex flex-wrap gap-2">
          <select
            value={newReg.association_id}
            onChange={(e) => setNewReg((p) => ({ ...p, association_id: e.target.value }))}
            className="border rounded px-2 py-1.5 text-sm min-w-0 flex-1 basis-40" style={inputStyle}
          >
            <option value="">
              {selectedBreeds.length === 0 ? 'Association — tick a breed for its registry' : 'Association'}
            </option>
            {availableAssociations.map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
            ))}
          </select>
          <input
            value={newReg.registration_number}
            onChange={(e) => setNewReg((p) => ({ ...p, registration_number: e.target.value }))}
            placeholder="Registration number"
            className="flex-1 basis-40 min-w-0 border rounded px-2 py-1.5 text-sm" style={inputStyle}
          />
          <button
            type="button"
            onClick={addReg}
            className="shrink-0 text-sm px-3 py-1.5 rounded border hover:bg-amber-50"
            style={{ borderColor: 'var(--border)', color: 'var(--accent)' }}
          >
            Add
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        type="button"
        onClick={submit}
        disabled={saving}
        className="px-4 py-2 rounded text-sm font-medium text-white disabled:opacity-50"
        style={{ backgroundColor: 'var(--accent)' }}
      >
        {saving ? 'Creating…' : 'Create horse'}
      </button>
    </div>
  );
}
