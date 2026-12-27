'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import BreedCheckboxGroup from '@/components/BreedCheckboxGroup';
import { registrableAssociations, registrationsWithoutBreed } from '@/lib/breed-associations';
import { stillToAdd } from '@/lib/still-to-add';
import TrainerSelect from '@/components/TrainerSelect';
import RiderInvites from './RiderInvites';
import RiderTie, { type HorseRider } from './RiderTie';
import { listNames } from '@/lib/horse-relationships';
import LevelsGrid from '@/components/LevelsGrid';
import AssociationSelect, { AssociationTypeBadge, AssociationType } from '@/components/AssociationSelect';
import HorseDocuments, {
  HorseDocument,
  HEALTH_DOC_TYPES,
  REGISTRATION_DOC_TYPES,
} from '@/components/HorseDocuments';

interface Breed { id: string; name: string; }
interface HorseColor { id: string; name: string; }
interface HorsePattern { id: string; name: string; }
interface Association { id: string; code: string; name: string; association_type: AssociationType; }
interface Registration { id: string; association_id: string; association_code: string; association_name: string; association_type: AssociationType; registration_number: string; registration_type?: string | null; }
type Rider = HorseRider;

interface Horse {
  id: string;
  /** Registered (association) name — required. */
  name: string;
  /** Optional stable/call name. */
  barn_name: string | null;
  owner_exhibitor_id: string | null;
  owner_exhibitor_name: string | null;
  owner_name: string | null;
  trainer_id: string | null;
  trainer_name: string | null;
  sire_name: string | null;
  dam_name: string | null;
  sex: string | null;
  foaling_date: string | null;
  breed_id: string | null;
  breed_ids?: string[];
  breed_names?: string[];
  color_id: string | null;
  pattern_id: string | null;
  age: number | null;
}

/** The page is a tab set; `?section=` deep-links to one tab. */
export type HorseSectionKey = 'details' | 'people' | 'health' | 'associations' | 'levels';

/** Which form fields each Save button is responsible for. */
type SaveOrigin = 'details' | 'people';

interface Props {
  horse: Horse;
  registrations: Registration[];
  documents: HorseDocument[];
  isOwner: boolean;
  /** The associations that level their classes this horse is registered with
   *  (migration 240): a Levels tab, empty for none. */
  levelCodes?: string[];
  /** That tab's label: the association's own name for them, AQHA's Skill Level
   *  (migration 245). */
  levelsLabel?: string;
  initialSection?: HorseSectionKey;
}

const TABS: { key: HorseSectionKey; label: string; ownerOnly?: boolean }[] = [
  { key: 'details', label: 'Details' },
  { key: 'people', label: 'People' },
  // Documents are only returned by the API for the owner, so non-owners get no tab.
  { key: 'health', label: 'Health', ownerOnly: true },
  { key: 'associations', label: 'Associations' },
  // Shown only for a horse registered with a body that levels its classes,
  // which gives the tab its label (`levelsLabel`).
  { key: 'levels', label: 'Levels' },
];

const CARD_STYLE = { borderColor: 'var(--border)', backgroundColor: 'var(--surface)' };
const ROW_STYLE = { borderColor: 'var(--border-subtle)', backgroundColor: 'var(--background)' };
const PRIMARY_BUTTON = { backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' };
const OWNER_BADGE = { backgroundColor: 'var(--warning-bg)', color: 'var(--warning)' };

function ReadOnlyField({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-dimmed)' }}>{label}</dt>
      <dd style={{ color: 'var(--foreground)' }}>{value || '-'}</dd>
    </div>
  );
}

function PanelIntro({ children }: { children: React.ReactNode }) {
  return <p className="text-sm" style={{ color: 'var(--muted)' }}>{children}</p>;
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-dimmed)' }}>{children}</p>
  );
}

function RegistrationRow({ reg, onRemove }: { reg: Registration; onRemove?: () => void }) {
  return (
    <li className="flex items-center justify-between p-3 rounded border" style={ROW_STYLE}>
      <div>
        <span className="font-mono text-sm font-semibold" style={{ color: 'var(--accent)' }}>{reg.association_code}</span>
        <span className="text-sm ml-2" style={{ color: 'var(--foreground)' }}>{reg.registration_number}</span>
        {reg.registration_type && (
          <span className="text-xs ml-2" style={{ color: 'var(--text-deep)' }}>{reg.registration_type}</span>
        )}
        <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{reg.association_name}</span>
        <span className="ml-2"><AssociationTypeBadge type={reg.association_type} /></span>
      </div>
      {onRemove && (
        <button onClick={onRemove} className="text-xs text-red-600 hover:text-red-800 ml-4 shrink-0">Remove</button>
      )}
    </li>
  );
}

function TabPanel({ id, active, children }: { id: HorseSectionKey; active: boolean; children: React.ReactNode }) {
  return (
    <div
      role="tabpanel"
      id={`panel-${id}`}
      aria-labelledby={`tab-${id}`}
      hidden={!active}
      tabIndex={0}
      /* Inactive panels stay mounted so switching tabs never discards a
         half-filled upload form or a document that was just added. */
      className={active ? 'rounded-lg border p-5 space-y-4' : 'hidden'}
      style={CARD_STYLE}
    >
      {children}
    </div>
  );
}

export default function EditMyHorseForm({
  horse,
  registrations: initialRegs,
  documents,
  isOwner,
  levelCodes = [],
  levelsLabel = 'Levels',
  initialSection,
}: Props) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: horse.name,
    barn_name: horse.barn_name ?? '',
    trainer_id: horse.trainer_id ?? '',
    trainer_name: horse.trainer_name ?? '',
    sex: horse.sex ?? '',
    sire_name: horse.sire_name ?? '',
    dam_name: horse.dam_name ?? '',
    foaling_date: horse.foaling_date ?? '',
    breed_ids: horse.breed_ids ?? (horse.breed_id ? [horse.breed_id] : []),
    color_id: horse.color_id ?? '',
    pattern_id: horse.pattern_id ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // Details and People edit one horse record but have their own Save button, so
  // status lands in the tab the user actually clicked in.
  const [saveOrigin, setSaveOrigin] = useState<SaveOrigin | null>(null);
  const [riders, setRiders] = useState<Rider[]>([]);

  const [breeds, setBreeds] = useState<Breed[]>([]);
  const [colors, setColors] = useState<HorseColor[]>([]);
  const [patterns, setPatterns] = useState<HorsePattern[]>([]);
  const [associations, setAssociations] = useState<Association[]>([]);
  const [registrations, setRegistrations] = useState<Registration[]>(initialRegs);
  // The registry's own type for the papers ("Solid Paint-Bred", "Appendix"),
  // optional (migration 225).
  const [newReg, setNewReg] = useState({ association_id: '', registration_number: '', registration_type: '' });
  const [regError, setRegError] = useState<string | null>(null);
  const [addingReg, setAddingReg] = useState(false);
  const [confirmRemoveRiderId, setConfirmRemoveRiderId] = useState<string | null>(null);

  const tabs = TABS.filter((t) => (!t.ownerOnly || isOwner) && (t.key !== 'levels' || levelCodes.length > 0));
  // A `?section=` pointing at a tab this viewer can't see falls back to Details.
  const [activeTab, setActiveTab] = useState<HorseSectionKey>(
    initialSection && tabs.some((t) => t.key === initialSection) ? initialSection : 'details'
  );

  useEffect(() => {
    fetch('/api/breeds').then((r) => r.json()).then(setBreeds).catch(() => {});
    fetch('/api/horse-colors').then((r) => r.json()).then(setColors).catch(() => {});
    fetch('/api/horse-patterns').then((r) => r.json()).then(setPatterns).catch(() => {});
    fetch('/api/associations').then((r) => r.json()).then(setAssociations).catch(() => {});
    fetch(`/api/horses/${horse.id}/riders`).then((r) => r.json()).then(setRiders).catch(() => {});
  }, [horse.id]);

  const selectTab = (key: HorseSectionKey) => {
    setActiveTab(key);
    document.getElementById(`tab-${key}`)?.focus();
  };

  // role="tablist" promises arrow-key navigation, so honour it.
  const handleTabKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.key === activeTab);
    if (e.key === 'ArrowRight') { e.preventDefault(); selectTab(tabs[(i + 1) % tabs.length].key); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); selectTab(tabs[(i - 1 + tabs.length) % tabs.length].key); }
    else if (e.key === 'Home') { e.preventDefault(); selectTab(tabs[0].key); }
    else if (e.key === 'End') { e.preventDefault(); selectTab(tabs[tabs.length - 1].key); }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSave = async (origin: SaveOrigin) => {
    setSaveOrigin(origin);
    if (!form.name.trim()) { setError('Registered name is required.'); return; }
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await fetch(`/api/horses/${horse.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: form.name.trim(),
        barn_name: form.barn_name.trim() || null,
        trainer_id: form.trainer_id || null,
        trainer_name: form.trainer_name.trim() || null,
        sex: form.sex || null,
        sire_name: form.sire_name.trim() || null,
        dam_name: form.dam_name.trim() || null,
        foaling_date: form.foaling_date || null,
        breed_ids: form.breed_ids,
        color_id: form.color_id || null,
        pattern_id: form.pattern_id || null,
      }),
    });
    setSaving(false);
    if (res.ok) {
      setSaved(true);
      router.refresh();
      setTimeout(() => setSaved(false), 3000);
    } else {
      setError('Failed to save changes.');
    }
  };

  const handleAddReg = async () => {
    if (!newReg.association_id || !newReg.registration_number.trim()) {
      setRegError('Select an association and enter a registration number.');
      return;
    }
    const trimmed = newReg.registration_number.trim();
    setAddingReg(true);
    setRegError(null);

    // The lookup answers 200 = already on file for some horse, 404 = clear.
    // Anything else means the check never ran, so refuse rather than fail open
    // and silently accept a number that may belong to another horse.
    const qs = new URLSearchParams({ association_id: newReg.association_id, registration_number: trimmed });
    let lookupRes: Response;
    try {
      lookupRes = await fetch(`/api/horses/registrations/lookup?${qs.toString()}`);
    } catch {
      setRegError('Could not check whether that number is already on file. Check your connection and try again.');
      setAddingReg(false);
      return;
    }
    if (lookupRes.ok) {
      const existing = await lookupRes.json();
      if (existing.horse_id && existing.horse_id !== horse.id) {
        const st = associations.find((s) => s.id === newReg.association_id);
        const owner = existing.owner_name ? ` (owner: ${existing.owner_name})` : '';
        setRegError(
          `${st?.code ?? 'Registration'} #${trimmed} is already on file for horse "${existing.horse_name}"${owner}. ` +
          `If this is the same horse, contact your show secretary.`
        );
        setAddingReg(false);
        return;
      }
    } else if (lookupRes.status !== 404) {
      setRegError('Could not check whether that number is already on file. Try again in a moment.');
      setAddingReg(false);
      return;
    }

    const res = await fetch(`/api/horses/${horse.id}/registrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        association_id: newReg.association_id,
        registration_number: trimmed,
        registration_type: newReg.registration_type.trim() || null,
      }),
    });
    setAddingReg(false);
    if (res.ok) {
      const created = await res.json();
      setRegistrations((prev) => [...prev, created]);
      setNewReg({ association_id: '', registration_number: '', registration_type: '' });
    } else {
      const err = await res.json().catch(() => ({}));
      setRegError(err.detail ?? 'Failed to add registration.');
    }
  };

  const handleDeleteReg = async (regId: string) => {
    const res = await fetch(`/api/horses/${horse.id}/registrations/${regId}`, { method: 'DELETE' });
    if (res.ok) setRegistrations((prev) => prev.filter((r) => r.id !== regId));
  };

  const handleRemoveRider = async (exhibitorId: string) => {
    const res = await fetch(`/api/horses/${horse.id}/riders/${exhibitorId}`, { method: 'DELETE' });
    if (res.ok) setRiders((prev) => prev.filter((r) => r.exhibitor_id !== exhibitorId));
  };

  const usedAssociationIds = new Set(registrations.map((r) => r.association_id));
  // A breed registry only for one of the horse's *saved* breeds — a number is
  // filed the moment it is added, against the breeds on file, not ticks on
  // the Details tab nobody has saved yet. Clubs always.
  const savedBreedIds = horse.breed_ids ?? (horse.breed_id ? [horse.breed_id] : []);
  const savedBreeds = breeds.filter((b) => savedBreedIds.includes(b.id));
  const availableAssociations = registrableAssociations(savedBreeds, associations).filter(
    (st) => !usedAssociationIds.has(st.id),
  );
  const regsWithoutBreed = registrationsWithoutBreed(registrations, savedBreeds, associations);
  const breedRegistryMissing =
    isOwner && !availableAssociations.some((a) => a.association_type === 'breed');

  // Parse year directly from the ISO string to avoid timezone shift on Jan 1 dates.
  const birthYear = form.foaling_date ? parseInt(form.foaling_date.split('-')[0], 10) : null;
  const displayAge = birthYear !== null ? Math.max(0, new Date().getFullYear() - birthYear) : horse.age;

  // Owner is always surfaced as a rider. Prepend them if absent from the fetched list.
  const displayRiders: Rider[] = (() => {
    if (!horse.owner_exhibitor_id || !horse.owner_exhibitor_name) return riders;
    if (riders.some((r) => r.exhibitor_id === horse.owner_exhibitor_id)) return riders;
    return [{ exhibitor_id: horse.owner_exhibitor_id, full_name: horse.owner_exhibitor_name }, ...riders];
  })();

  // With everybody who owns it together with them (migration 246).
  const ownerLabel = listNames([
    ...[horse.owner_exhibitor_name || horse.owner_name || ''].filter(Boolean),
    ...riders.filter((r) => r.is_co_owner).map((r) => r.full_name),
  ]) || null;

  // Read off what is saved, so a box somebody is halfway through still counts.
  const toAdd = isOwner ? stillToAdd(horse, registrations, documents, associations) : [];

  const saveRow = (origin: SaveOrigin) => (
    <div className="space-y-2">
      {saveOrigin === origin && error && <p className="text-red-600 text-sm">{error}</p>}
      {saveOrigin === origin && saved && <p className="text-green-700 text-sm">Changes saved.</p>}
      <button
        onClick={() => handleSave(origin)}
        disabled={saving}
        className="px-5 py-2 rounded font-medium disabled:opacity-50"
        style={PRIMARY_BUTTON}
      >
        {saving && saveOrigin === origin ? 'Saving...' : 'Save Changes'}
      </button>
    </div>
  );

  return (
    <div className="space-y-4">
      {toAdd.length > 0 && (
        <p className="text-sm rounded px-3 py-2" style={{ backgroundColor: 'var(--accent-bg)', color: 'var(--accent-hover)' }}>
          Still to add: {toAdd.join(', ')}.
        </p>
      )}
      <div
        role="tablist"
        aria-label="Horse record sections"
        onKeyDown={handleTabKeys}
        className="flex border-b overflow-x-auto"
        style={{ borderColor: 'var(--border)' }}
      >
        {tabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              id={`tab-${t.key}`}
              role="tab"
              aria-selected={active}
              aria-controls={`panel-${t.key}`}
              tabIndex={active ? 0 : -1}
              onClick={() => setActiveTab(t.key)}
              className="px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors"
              style={{
                color: active ? 'var(--foreground)' : 'var(--muted)',
                borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent',
              }}
            >
              {t.key === 'levels' ? levelsLabel : t.label}
            </button>
          );
        })}
      </div>

      {/* Details — who the horse is. */}
      <TabPanel id="details" active={activeTab === 'details'}>
        {isOwner ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Registered Name *</label>
                <input name="name" value={form.name} onChange={handleChange} maxLength={200} className="w-full border rounded px-3 py-2" />
                <p className="text-xs mt-1" style={{ color: 'var(--text-dimmed)' }}>
                  What the horse is entered and published under.
                </p>
              </div>
              <div className="sm:col-span-2">
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Barn Name</label>
                <input name="barn_name" value={form.barn_name} onChange={handleChange} maxLength={200} placeholder="Stable or call name" className="w-full border rounded px-3 py-2" />
              </div>
              <div>
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Sex</label>
                <select name="sex" value={form.sex} onChange={handleChange} className="w-full border rounded px-3 py-2">
                  <option value="">- Not specified -</option>
                  <option value="Mare">Mare</option>
                  <option value="Gelding">Gelding</option>
                  <option value="Stallion">Stallion</option>
                </select>
              </div>
              <div>
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>
                  Foaling Date
                  {displayAge !== null && displayAge !== undefined && (
                    <span className="ml-2 font-medium" style={{ color: 'var(--accent)' }}>(Show Age: {displayAge})</span>
                  )}
                </label>
                <input name="foaling_date" type="date" value={form.foaling_date} onChange={handleChange} className="w-full border rounded px-3 py-2" />
              </div>
              <div>
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Sire</label>
                <input name="sire_name" value={form.sire_name} onChange={handleChange} maxLength={200} placeholder="Registered name" className="w-full border rounded px-3 py-2" />
              </div>
              <div>
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Dam</label>
                <input name="dam_name" value={form.dam_name} onChange={handleChange} maxLength={200} placeholder="Registered name" className="w-full border rounded px-3 py-2" />
              </div>
              <div className="sm:col-span-2">
                <BreedCheckboxGroup
                  breeds={breeds}
                  selectedIds={form.breed_ids}
                  onChange={(breed_ids) => setForm((prev) => ({ ...prev, breed_ids }))}
                />
              </div>
              <div>
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Color</label>
                <select name="color_id" value={form.color_id} onChange={handleChange} className="w-full border rounded px-3 py-2">
                  <option value="">- Not specified -</option>
                  {colors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Pattern</label>
                <select name="pattern_id" value={form.pattern_id} onChange={handleChange} className="w-full border rounded px-3 py-2">
                  <option value="">- Not specified -</option>
                  {patterns.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <p className="text-xs mt-1" style={{ color: 'var(--text-dimmed)' }}>A Paint has both — the papers say something like &ldquo;Bay Tobiano&rdquo;.</p>
              </div>
            </div>
            {saveRow('details')}
          </>
        ) : (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <ReadOnlyField label="Barn Name" value={form.barn_name} />
            <ReadOnlyField label="Sex" value={form.sex} />
            <ReadOnlyField
              label="Foaling Date"
              value={form.foaling_date
                ? `${form.foaling_date}${displayAge !== null && displayAge !== undefined ? ` (show age ${displayAge})` : ''}`
                : null}
            />
            <ReadOnlyField label="Sire" value={form.sire_name} />
            <ReadOnlyField label="Dam" value={form.dam_name} />
            <ReadOnlyField
              label="Breeds"
              value={form.breed_ids.map((id) => breeds.find((b) => b.id === id)?.name).filter(Boolean).join(', ')}
            />
            <ReadOnlyField label="Color" value={colors.find((c) => c.id === form.color_id)?.name} />
            <ReadOnlyField label="Pattern" value={patterns.find((p) => p.id === form.pattern_id)?.name} />
          </dl>
        )}
      </TabPanel>

      {/* People — everyone attached to the horse, in one place. */}
      <TabPanel id="people" active={activeTab === 'people'}>
        <PanelIntro>Owner, trainer, and the riders who show this horse.</PanelIntro>

        <dl className="text-sm">
          <ReadOnlyField label="Owner" value={ownerLabel} />
        </dl>

        <div>
          <label className="text-sm block mb-1" style={{ color: 'var(--muted)' }}>Trainer</label>
          {isOwner ? (
            <TrainerSelect
              trainerId={form.trainer_id || null}
              trainerName={form.trainer_name || null}
              onChange={({ trainerId, trainerName }) => setForm((prev) => ({
                ...prev,
                trainer_id: trainerId ?? '',
                trainer_name: trainerName ?? '',
              }))}
            />
          ) : (
            <p style={{ color: 'var(--foreground)' }}>{form.trainer_name || '-'}</p>
          )}
        </div>

        <div className="space-y-2 border-t pt-4" style={{ borderColor: 'var(--bg-subtle)' }}>
          <SubHeading>Rider(s)</SubHeading>
          {displayRiders.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No riders linked.</p>
          ) : (
            <ul className="space-y-2">
              {displayRiders.map((r) => {
                const isOwnerRow = horse.owner_exhibitor_id && r.exhibitor_id === horse.owner_exhibitor_id;
                return (
                  <li key={r.exhibitor_id} className="p-3 rounded border text-sm space-y-2" style={{ ...ROW_STYLE, color: 'var(--foreground)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span>{r.full_name}</span>
                      <div className="flex items-center gap-2">
                        {isOwnerRow && (
                          <span className="text-xs px-1.5 py-0.5 rounded" style={OWNER_BADGE}>Owner</span>
                        )}
                        {r.is_co_owner && !isOwnerRow && (
                          <span className="text-xs px-1.5 py-0.5 rounded" style={OWNER_BADGE}>Co-owner</span>
                        )}
                        {isOwner && !isOwnerRow && (
                          <>
                            <button onClick={() => setConfirmRemoveRiderId(r.exhibitor_id)} className="text-xs text-red-600 hover:text-red-800">Remove</button>
                            {confirmRemoveRiderId === r.exhibitor_id && (
                              <span className="flex items-center gap-1">
                                <span className="text-xs" style={{ color: 'var(--foreground)' }}>Remove {r.full_name}?</span>
                                <button onClick={() => { handleRemoveRider(r.exhibitor_id); setConfirmRemoveRiderId(null); }} className="text-xs text-red-700 font-semibold hover:text-red-900">Yes</button>
                                <button onClick={() => setConfirmRemoveRiderId(null)} className="text-xs" style={{ color: 'var(--muted)' }}>Cancel</button>
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    {!isOwnerRow && (
                      <RiderTie
                        horseId={horse.id}
                        rider={r}
                        editable={isOwner}
                        onSaved={(saved) => setRiders((prev) => prev.map((x) => (x.exhibitor_id === saved.exhibitor_id ? saved : x)))}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {/* Riders are invited by email and added once they accept (migration
              235): there is no list of exhibitors to pick from. */}
          {isOwner && <RiderInvites horseId={horse.id} />}
        </div>

        {isOwner && saveRow('people')}
      </TabPanel>

      {/* Health — travel and competition paperwork. Owner-only data. */}
      {isOwner && (
        <TabPanel id="health" active={activeTab === 'health'}>
          <PanelIntro>
            Coggins, vaccination records, and health certificates. Shows check these before the horse ships in.
          </PanelIntro>
          <HorseDocuments
            horseId={horse.id}
            initialDocuments={documents}
            types={HEALTH_DOC_TYPES}
            emptyLabel="No health documents on file."
            uploadLabel="+ Upload Health Document"
          />
        </TabPanel>
      )}

      {/* Associations — the numbers, plus the papers backing them. */}
      <TabPanel id="associations" active={activeTab === 'associations'}>
        <PanelIntro>Breed registrations and club memberships carried by this horse.</PanelIntro>

        {registrations.length > 0 ? (
          <ul className="space-y-2">
            {registrations.map((r) => (
              <RegistrationRow
                key={r.id}
                reg={r}
                onRemove={isOwner ? () => handleDeleteReg(r.id) : undefined}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No registrations on file.</p>
        )}
        {regsWithoutBreed.length > 0 && (
          <p className="text-xs" style={{ color: 'var(--warning)' }}>
            {regsWithoutBreed.map((r) => r.association_code).join(', ')} is not a registry of a breed
            on the Details tab. Tick that breed there, or remove the number.
          </p>
        )}
        {breedRegistryMissing && (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            {savedBreeds.length === 0
              ? 'To add a breed registry number, tick and save the horse’s breed on the Details tab first.'
              : 'Breed registries are offered for the breeds saved on the Details tab.'}
          </p>
        )}

        {isOwner && availableAssociations.length > 0 && (
          <div className="flex flex-wrap gap-2 items-end pt-1">
            <div className="flex-1 min-w-[160px]">
              <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Association</label>
              <AssociationSelect
                associations={availableAssociations}
                value={newReg.association_id}
                onChange={(association_id) => setNewReg((p) => ({ ...p, association_id }))}
              />
            </div>
            <div className="flex-1 min-w-[160px]">
              <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Registration / Member #</label>
              <input value={newReg.registration_number} onChange={(e) => setNewReg((p) => ({ ...p, registration_number: e.target.value }))} placeholder="e.g. 1234567" className="w-full border rounded px-3 py-2 text-sm" />
            </div>
            <div className="flex-1 min-w-[140px]">
              <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Registration type</label>
              <input
                value={newReg.registration_type}
                onChange={(e) => setNewReg((p) => ({ ...p, registration_type: e.target.value }))}
                placeholder="Optional, as on the papers"
                maxLength={60}
                className="w-full border rounded px-3 py-2 text-sm"
              />
            </div>
            <button onClick={handleAddReg} disabled={addingReg} className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50" style={PRIMARY_BUTTON}>
              {addingReg ? 'Adding...' : 'Add'}
            </button>
          </div>
        )}
        {regError && <p className="text-red-600 text-sm">{regError}</p>}

        {isOwner && (
          <div className="border-t pt-4 space-y-3" style={{ borderColor: 'var(--bg-subtle)' }}>
            <SubHeading>Registration Papers</SubHeading>
            <PanelIntro>
              Scans of the registration certificates and membership cards behind the numbers above.
            </PanelIntro>
            <HorseDocuments
              horseId={horse.id}
              initialDocuments={documents}
              types={REGISTRATION_DOC_TYPES}
              emptyLabel="No registration papers on file."
              uploadLabel="+ Upload Registration Paper"
              associationCodes={Object.fromEntries(associations.map((a) => [a.id, a.code]))}
            />
          </div>
        )}
      </TabPanel>

      {levelCodes.length > 0 && (
        <TabPanel id="levels" active={activeTab === 'levels'}>
          {/* The owner reports them; registration asks a rider who is not the
              owner only where this does not answer (migration 240). */}
          <LevelsGrid
            url={`/api/horses/${horse.id}/levels`}
            subject="horse"
            codes={levelCodes}
            subjectName={horse.name}
            framed={false}
          />
        </TabPanel>
      )}
    </div>
  );
}
