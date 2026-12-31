'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import JudgeListsInput from '@/components/JudgeListsInput';
import {
  Fact,
  RegistryCard,
  RegistryFacts,
  RegistryFinder,
  RegistrySection,
  registryDate,
  type RegistrySelect,
} from '@/components/registry/RegistryPage';
import { useRegistrySearch } from '@/components/registry/useRegistrySearch';
import { errorMessage } from '@/lib/api-error';
import {
  EMPTY_JUDGE_CARD,
  JUDGE_CARD_FIELDS,
  judgeCardsPayload,
  judgeCardsToForm,
  judgeCardText,
  type JudgeAssociationCard,
  type JudgeCardForm,
} from '@/lib/judge-association-cards';
import {
  EMPTY_JUDGE_DETAILS,
  JUDGE_LISTS,
  JUDGE_LOCATION_FIELDS,
  judgeDetailsPayload,
  judgeDetailsToForm,
  judgeListText,
  judgeLocation,
  type JudgeDetails,
} from '@/lib/judge-details';

export interface AssociationOption {
  id: string;
  code: string;
  name: string;
}

export interface Judge extends JudgeDetails {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  phone2: string | null;
  address: string | null;
  postal_code: string | null;
  is_active: boolean;
  associations: { id: string; code: string; name: string }[];
  cards: JudgeAssociationCard[];
  user_id: string | null;
  user_email: string | null;
  created_at: string | null;
}

/** `GET /judges/search/options`. */
export interface JudgeSearchOptions {
  total: number;
  active: number;
  judge_types: string[];
  states: string[];
}

interface Props {
  /** Null when they could not be read: the search box still works. */
  options: JudgeSearchOptions | null;
  associations: AssociationOption[];
}

/** Named as `GET /judges/search` takes them. */
const NO_FILTERS = { q: '', association_id: '', judge_type: '', state: '', status: '' };
type Filters = typeof NO_FILTERS;

const inputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;
const labelStyle = { color: 'var(--text-deep)' } as const;
/** The look of `FieldRow`'s label and this page's boxes. */
const listLook = { nameClass: 'uppercase tracking-wide', boxClass: 'py-2 bg-[var(--background)]' };

/** The contact boxes after the phone. `max` matches `JudgeCreate`. */
const CONTACT_FIELDS: { key: 'phone2' | 'address' | 'postal_code'; label: string; max: number; hint?: string }[] = [
  { key: 'phone2', label: 'Second phone', max: 50 },
  { key: 'address', label: 'Street address', max: 300, hint: 'Only GaitDesk admins see this' },
  { key: 'postal_code', label: 'Postal code', max: 20, hint: 'Only GaitDesk admins see this' },
];

const emptyForm = {
  first_name: '',
  last_name: '',
  email: '',
  phone: '',
  phone2: '',
  address: '',
  postal_code: '',
  ...EMPTY_JUDGE_DETAILS,
  association_ids: [] as string[],
  /** By association; one unchecked keeps what was typed until the form closes. */
  cards: {} as Record<string, JudgeCardForm>,
};
type FormState = typeof emptyForm;

function fullName(judge: Judge): string {
  return `${judge.first_name} ${judge.last_name}`.trim();
}

async function readError(res: Response, fallback: string): Promise<string> {
  return errorMessage(await res.json().catch(() => null), fallback);
}

function FieldRow({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium uppercase tracking-wide" style={labelStyle}>
        {label}
      </label>
      {children}
      {hint && <span className="text-xs" style={{ color: 'var(--muted)' }}>{hint}</span>}
    </div>
  );
}

function contactPayload(form: FormState) {
  return {
    phone2: form.phone2.trim() || null,
    address: form.address.trim() || null,
    postal_code: form.postal_code.trim() || null,
    cards: judgeCardsPayload(form.cards, form.association_ids),
  };
}

/** The association cards a judge holds, from `associations`: what a person
 *  is affiliated with. Each one checked opens what that association's own list
 *  says of them. */
function CardPicker({
  associations,
  selected,
  onToggle,
  cards,
  onCard,
  idPrefix,
}: {
  associations: AssociationOption[];
  selected: string[];
  onToggle: (id: string) => void;
  cards: Record<string, JudgeCardForm>;
  onCard: (id: string, card: JudgeCardForm) => void;
  idPrefix: string;
}) {
  if (associations.length === 0) {
    return <p className="text-xs" style={{ color: 'var(--muted)' }}>No associations are configured.</p>;
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {associations.map((association) => (
          <label
            key={association.id}
            htmlFor={`${idPrefix}-${association.id}`}
            className="flex items-center gap-2 text-sm"
            style={{ color: 'var(--text-deep)' }}
          >
            <input
              id={`${idPrefix}-${association.id}`}
              type="checkbox"
              checked={selected.includes(association.id)}
              onChange={() => onToggle(association.id)}
            />
            <span title={association.name}>{association.code}</span>
          </label>
        ))}
      </div>
      {associations
        .filter((association) => selected.includes(association.id))
        .map((association) => {
          const card = cards[association.id] ?? EMPTY_JUDGE_CARD;
          return (
            <fieldset key={association.id} className="border rounded p-3" style={{ borderColor: 'var(--border)' }}>
              <legend className="px-1 text-xs font-medium" style={labelStyle}>{association.code} card</legend>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {JUDGE_CARD_FIELDS.map(({ key, label, input }) => (
                  <FieldRow key={key} label={label} htmlFor={`${idPrefix}-${association.id}-${key}`}>
                    <input
                      {...input}
                      id={`${idPrefix}-${association.id}-${key}`}
                      aria-label={`${association.code} ${label}`}
                      value={card[key]}
                      onChange={(e) => onCard(association.id, { ...card, [key]: e.target.value })}
                      className="border rounded px-3 py-2 text-sm w-full"
                      style={inputStyle}
                    />
                  </FieldRow>
                ))}
              </div>
            </fieldset>
          );
        })}
    </div>
  );
}

export default function JudgesManager({ options, associations }: Props) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<FormState>(emptyForm);
  const [accountFor, setAccountFor] = useState<string | null>(null);
  const [accountForm, setAccountForm] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  /** Why the last change was refused: beside the judge it was asked of, or in
   *  the Add Judge form when `id` is null. */
  const [error, setError] = useState<{ id: string | null; message: string } | null>(null);
  /** What came of the last one, beside its judge. */
  const [notice, setNotice] = useState<{ id: string; message: string } | null>(null);
  const router = useRouter();
  const search = useRegistrySearch<Judge, Filters>({
    url: '/api/judges/search',
    rowsKey: 'judges',
    noFilters: NO_FILTERS,
    stays: (judge) => judge.id === editingId || judge.id === accountFor,
  });

  const replace = (updated: Judge) => {
    search.replace(updated);
    // The counts and the filters' lists come with the page.
    router.refresh();
  };

  const toggleIn = (setter: React.Dispatch<React.SetStateAction<FormState>>) => (id: string) =>
    setter((prev) => ({
      ...prev,
      association_ids: prev.association_ids.includes(id)
        ? prev.association_ids.filter((a) => a !== id)
        : [...prev.association_ids, id],
    }));

  const cardIn = (setter: React.Dispatch<React.SetStateAction<FormState>>) => (id: string, card: JudgeCardForm) =>
    setter((prev) => ({ ...prev, cards: { ...prev.cards, [id]: card } }));

  const handleCreate = async () => {
    if (!form.first_name.trim() || !form.last_name.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await fetch('/api/judges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        ...judgeDetailsPayload(form),
        ...contactPayload(form),
        association_ids: form.association_ids,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError({ id: null, message: await readError(res, 'Failed to add judge.') });
      return;
    }
    const created: Judge = await res.json();
    search.change(NO_FILTERS);
    search.hold(created);
    router.refresh();
    setForm(emptyForm);
    setIsAdding(false);
  };

  /** Cancel, on a judge's own forms: what refused them goes too. */
  const closeForms = () => {
    setEditingId(null);
    setAccountFor(null);
    setError(null);
  };

  const startEdit = (judge: Judge) => {
    setError(null);
    setNotice(null);
    setAccountFor(null);
    search.hold(judge);
    // Filled, then opened: a judge it can't read, from an older backend, must
    // not open it blank to be saved over them.
    setEditForm({
      first_name: judge.first_name,
      last_name: judge.last_name,
      email: judge.email ?? '',
      phone: judge.phone ?? '',
      ...judgeDetailsToForm(judge),
      phone2: judge.phone2 ?? '',
      address: judge.address ?? '',
      postal_code: judge.postal_code ?? '',
      association_ids: judge.associations.map((a) => a.id),
      cards: judgeCardsToForm(judge.cards),
    });
    setEditingId(judge.id);
  };

  const handleSaveEdit = async (judge: Judge) => {
    if (!editForm.first_name.trim() || !editForm.last_name.trim()) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/judges/${judge.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        first_name: editForm.first_name.trim(),
        last_name: editForm.last_name.trim(),
        email: editForm.email.trim() || null,
        phone: editForm.phone.trim() || null,
        ...judgeDetailsPayload(editForm),
        ...contactPayload(editForm),
        association_ids: editForm.association_ids,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError({ id: judge.id, message: await readError(res, 'Failed to save judge.') });
      return;
    }
    replace(await res.json());
    setEditingId(null);
  };

  const handleToggleActive = async (judge: Judge) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/judges/${judge.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: !judge.is_active }),
    });
    setBusy(false);
    if (!res.ok) {
      setError({ id: judge.id, message: await readError(res, 'Failed to update judge.') });
      return;
    }
    replace(await res.json());
  };

  const startAccount = (judge: Judge) => {
    setError(null);
    setNotice(null);
    setEditingId(null);
    search.hold(judge);
    setAccountFor(judge.id);
    setAccountForm({ email: judge.email ?? '', password: '' });
  };

  const handleCreateAccount = async (judge: Judge) => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/judges/${judge.id}/user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: accountForm.email.trim() || null,
        password: accountForm.password,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError({ id: judge.id, message: await readError(res, 'Failed to create the account.') });
      return;
    }
    const updated: Judge = await res.json();
    replace(updated);
    setAccountFor(null);
    setAccountForm({ email: '', password: '' });
    setNotice({
      id: updated.id,
      message: `${fullName(updated)} can now sign in as ${updated.user_email}. Pass on the password you just set — it is not shown again.`,
    });
  };

  const selects: RegistrySelect<Filters>[] = [
    {
      key: 'association_id',
      label: 'Filter by association',
      any: 'Any association',
      choices: associations.map((a) => [a.id, a.code]),
    },
    { key: 'judge_type', label: 'Filter by type', any: 'Any type', choices: (options?.judge_types ?? []).map((t) => [t, t]) },
    { key: 'state', label: 'Filter by state', any: 'Any state', choices: (options?.states ?? []).map((t) => [t, t]) },
    {
      key: 'status',
      label: 'Filter by status',
      any: 'Active and retired',
      choices: [
        ['active', 'Active'],
        ['retired', 'Retired'],
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <RegistrySection
        title="Judges"
        action={
          !isAdding && (
            <button
              onClick={() => {
                setError(null);
                setNotice(null);
                setIsAdding(true);
              }}
              className="px-4 py-2 rounded text-sm font-medium"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
            >
              Add Judge
            </button>
          )
        }
      >
        {isAdding && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FieldRow label="First name *" htmlFor="new-judge-first-name">
                <input
                  id="new-judge-first-name"
                  value={form.first_name}
                  onChange={(e) => setForm((p) => ({ ...p, first_name: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              <FieldRow label="Last name *" htmlFor="new-judge-last-name">
                <input
                  id="new-judge-last-name"
                  value={form.last_name}
                  onChange={(e) => setForm((p) => ({ ...p, last_name: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              <FieldRow label="Email" htmlFor="new-judge-email" hint="Identifies the judge alongside their name">
                <input
                  id="new-judge-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              <FieldRow label="Phone" htmlFor="new-judge-phone">
                <input
                  id="new-judge-phone"
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              {[...CONTACT_FIELDS, ...JUDGE_LOCATION_FIELDS].map((field) => (
                <FieldRow
                  key={field.key}
                  label={field.label}
                  htmlFor={`new-judge-${field.key}`}
                  hint={'hint' in field ? field.hint : undefined}
                >
                  <input
                    id={`new-judge-${field.key}`}
                    value={form[field.key]}
                    maxLength={field.max}
                    onChange={(e) => setForm((p) => ({ ...p, [field.key]: e.target.value }))}
                    className="border rounded px-3 py-2 text-sm"
                    style={inputStyle}
                  />
                </FieldRow>
              ))}
            </div>
            <JudgeListsInput
              {...listLook}
              value={form}
              onChange={(changed) => setForm((p) => ({ ...p, ...changed }))}
            />
            <FieldRow
              label="Carded with"
              htmlFor="new-judge-cards"
              hint="What this app has on record. It does not make a judge approved by that association."
            >
              <div id="new-judge-cards">
                <CardPicker
                  associations={associations}
                  selected={form.association_ids}
                  onToggle={toggleIn(setForm)}
                  cards={form.cards}
                  onCard={cardIn(setForm)}
                  idPrefix="new-judge-card"
                />
              </div>
            </FieldRow>
            <div className="flex items-center gap-3">
              <button
                onClick={handleCreate}
                disabled={busy}
                className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
              >
                {busy ? 'Adding…' : 'Add Judge'}
              </button>
              <button
                onClick={() => {
                  setForm(emptyForm);
                  setError(null);
                  setIsAdding(false);
                }}
                className="text-sm font-medium hover:underline"
                style={{ color: 'var(--muted)' }}
              >
                Cancel
              </button>
            </div>
            {error?.id === null && (
              <p className="text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>{error.message}</p>
            )}
          </div>
        )}
      </RegistrySection>

      <RegistryFinder
        search={search}
        one="a judge"
        many="judges"
        count={
          options &&
          `${options.total} in the registry${options.active !== options.total ? `, ${options.active} active` : ''}`
        }
        placeholder="Search by name, email, phone, judge number, place or certification…"
        selects={selects}
        onChange={() => setError(null)}
        isDimmed={(judge) => !judge.is_active}
      >
        {(judge) => (
          <>
            {editingId === judge.id ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FieldRow label="First name *" htmlFor={`edit-first-${judge.id}`}>
                    <input
                      id={`edit-first-${judge.id}`}
                      value={editForm.first_name}
                      onChange={(e) => setEditForm((p) => ({ ...p, first_name: e.target.value }))}
                      className="border rounded px-3 py-2 text-sm"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Last name *" htmlFor={`edit-last-${judge.id}`}>
                    <input
                      id={`edit-last-${judge.id}`}
                      value={editForm.last_name}
                      onChange={(e) => setEditForm((p) => ({ ...p, last_name: e.target.value }))}
                      className="border rounded px-3 py-2 text-sm"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Email" htmlFor={`edit-email-${judge.id}`}>
                    <input
                      id={`edit-email-${judge.id}`}
                      type="email"
                      value={editForm.email}
                      onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))}
                      className="border rounded px-3 py-2 text-sm"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Phone" htmlFor={`edit-phone-${judge.id}`}>
                    <input
                      id={`edit-phone-${judge.id}`}
                      value={editForm.phone}
                      onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))}
                      className="border rounded px-3 py-2 text-sm"
                      style={inputStyle}
                    />
                  </FieldRow>
                  {[...CONTACT_FIELDS, ...JUDGE_LOCATION_FIELDS].map((field) => (
                    <FieldRow
                      key={field.key}
                      label={field.label}
                      htmlFor={`edit-${field.key}-${judge.id}`}
                      hint={'hint' in field ? field.hint : undefined}
                    >
                      <input
                        id={`edit-${field.key}-${judge.id}`}
                        value={editForm[field.key]}
                        maxLength={field.max}
                        onChange={(e) => setEditForm((p) => ({ ...p, [field.key]: e.target.value }))}
                        className="border rounded px-3 py-2 text-sm"
                        style={inputStyle}
                      />
                    </FieldRow>
                  ))}
                </div>
                <JudgeListsInput
                  {...listLook}
                  value={editForm}
                  onChange={(changed) => setEditForm((p) => ({ ...p, ...changed }))}
                />
                <FieldRow label="Carded with" htmlFor={`edit-cards-${judge.id}`}>
                  <div id={`edit-cards-${judge.id}`}>
                    <CardPicker
                      associations={associations}
                      selected={editForm.association_ids}
                      onToggle={toggleIn(setEditForm)}
                      cards={editForm.cards}
                      onCard={cardIn(setEditForm)}
                      idPrefix={`edit-card-${judge.id}`}
                    />
                  </div>
                </FieldRow>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => handleSaveEdit(judge)}
                    disabled={busy}
                    className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
                  >
                    {busy ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    onClick={closeForms}
                    className="text-sm font-medium hover:underline"
                    style={{ color: 'var(--muted)' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <RegistryCard
                name={
                  <>
                    {fullName(judge)}
                    {!judge.is_active && (
                      <span className="ml-2 text-xs font-normal" style={{ color: 'var(--muted)' }}>Retired</span>
                    )}
                  </>
                }
                actions={
                  <>
                    <button onClick={() => startEdit(judge)} className="text-sm font-medium underline" style={{ color: 'var(--accent)' }}>
                      Edit
                    </button>
                    {!judge.user_id && accountFor !== judge.id && (
                      <button onClick={() => startAccount(judge)} className="text-sm font-medium underline" style={{ color: 'var(--accent)' }}>
                        Create login
                      </button>
                    )}
                    <button
                      onClick={() => handleToggleActive(judge)}
                      disabled={busy}
                      title={
                        judge.is_active
                          ? 'Keeps the record and its history — show setup stops offering them'
                          : 'Puts them back on the show setup picker'
                      }
                      className="text-sm disabled:opacity-50"
                      style={{ color: judge.is_active ? 'var(--muted)' : 'var(--accent)' }}
                    >
                      {judge.is_active ? 'Retire' : 'Reinstate'}
                    </button>
                  </>
                }
              >
                <RegistryFacts>
                  <Fact name="Email">{judge.email}</Fact>
                  <Fact name="Phone">{[judge.phone, judge.phone2].filter(Boolean).join(' · ')}</Fact>
                  <Fact name="Address">{[judge.address, judge.postal_code].filter(Boolean).join(', ')}</Fact>
                  <Fact name="Location">{judgeLocation(judge)}</Fact>
                  {JUDGE_LISTS.map(({ key, name }) => (
                    <Fact key={key} name={name} wide>{judgeListText(judge, key)}</Fact>
                  ))}
                  <Fact
                    name="Carded with"
                    none="None on file"
                    title="What this app has on record — not a statement that the association has approved them."
                  >
                    {judge.associations.map((a) => a.code).join(', ')}
                  </Fact>
                  {judge.associations.map((a) => {
                    const text = judgeCardText(judge.cards?.find((card) => card.association_id === a.id));
                    return text && <Fact key={a.id} name={`${a.code} card`} wide>{text}</Fact>;
                  })}
                  <Fact name="User account" none="None">
                    {judge.user_id && (
                      <Link href={`/admin/users/${judge.user_id}`} className="underline" style={{ color: 'var(--accent)' }}>
                        {judge.user_email ?? 'View user'}
                      </Link>
                    )}
                  </Fact>
                  <Fact name="Added">{registryDate(judge.created_at)}</Fact>
                </RegistryFacts>

                {accountFor === judge.id && (
                  <div className="mt-3 pt-3 border-t space-y-3" style={{ borderColor: 'var(--border)' }}>
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      Creates a Judge login for {fullName(judge)}. The name comes from this record.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <FieldRow label="Sign-in email *" htmlFor={`account-email-${judge.id}`}>
                        <input
                          id={`account-email-${judge.id}`}
                          type="email"
                          value={accountForm.email}
                          onChange={(e) => setAccountForm((p) => ({ ...p, email: e.target.value }))}
                          className="border rounded px-3 py-2 text-sm"
                          style={inputStyle}
                        />
                      </FieldRow>
                      <FieldRow
                        label="Temporary password *"
                        htmlFor={`account-password-${judge.id}`}
                        hint="At least 8 characters. Shown once — pass it on."
                      >
                        <input
                          id={`account-password-${judge.id}`}
                          type="text"
                          autoComplete="off"
                          value={accountForm.password}
                          onChange={(e) => setAccountForm((p) => ({ ...p, password: e.target.value }))}
                          className="border rounded px-3 py-2 text-sm"
                          style={inputStyle}
                        />
                      </FieldRow>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => handleCreateAccount(judge)}
                        disabled={busy || !accountForm.email.trim() || accountForm.password.length < 8}
                        title={
                          accountForm.password.length < 8
                            ? 'The password must be at least 8 characters'
                            : undefined
                        }
                        className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
                      >
                        {busy ? 'Creating…' : 'Create account'}
                      </button>
                      <button
                        onClick={closeForms}
                        className="text-sm font-medium hover:underline"
                        style={{ color: 'var(--muted)' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </RegistryCard>
            )}
            {error?.id === judge.id && (
              <p className="mt-2 text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>{error.message}</p>
            )}
            {notice?.id === judge.id && (
              <p
                className="mt-2 text-sm rounded border p-3"
                role="status"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--success-bg)', color: 'var(--text-deep)' }}
              >
                {notice.message}
              </p>
            )}
          </>
        )}
      </RegistryFinder>
    </div>
  );
}
