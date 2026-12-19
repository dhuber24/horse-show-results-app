'use client';

import { useState, useEffect } from 'react';
import { TapOrClick } from '@/components/LayoutMode';
import {
  cardBody,
  cardYearChoices,
  cardYearText,
  groupCards,
  MAX_CARD_NAME_LENGTH,
  runsByYear,
  startingExpiry,
  type AssociationCard,
  type MembershipTerm,
} from '@/lib/membership-cards';

interface Association {
  id: string;
  code: string;
  name: string;
  association_type: 'breed' | 'club' | 'saddle_club';
  /** The cards it issues (migration 230); empty where its members type theirs. */
  cards?: AssociationCard[];
  /** How its memberships run (migration 232): every one ending December 31,
   *  which the add form starts the date at, or from the day bought. */
  membership_term?: MembershipTerm | null;
}
export interface Registration {
  id: string;
  association_id: string;
  association_code: string;
  association_name: string;
  /**
   * Breed registry or club body. What decides whether the expiry below is
   * required — a breed membership has to be current on the day of the show.
   */
  association_type?: 'breed' | 'club' | 'saddle_club' | null;
  /** Null on a saddle club, which issues no numbers (migration 193). */
  member_number: string | null;
  /** When it lapses. null means unknown, not current (migration 117). */
  expires_at: string | null;
  /**
   * The card they hold (migration 230): `card_id` where it is one of the
   * association's own, `card_name` as it reads either way. Both null is "not
   * given".
   */
  card_id?: string | null;
  card_name?: string | null;
  /** The year a calendar-year card is for (migration 232); null for any other. */
  card_year?: number | null;
  /** A life membership (migration 232): no date, and never lapses. */
  is_life?: boolean;
}
interface Certificate {
  id: string;
  document_type: string;
  original_filename: string;
  issue_date: string | null;
  expiry_date: string | null;
  association_id: string | null;
}

interface Props {
  exhibitorId: string;
  initialRegistrations?: Registration[];
  certificates?: Certificate[];
  onCertificateUploaded?: (cert: Certificate) => void;
  onCertificateDeleted?: (certId: string) => void;
  /**
   * The list after an add, an edit or a removal, for a parent that shows
   * something from it: the welcome step's Continue or Skip, and the show
   * registration step's refresh of its checklist.
   */
  onRegistrationsChanged?: (regs: Registration[]) => void;
  /**
   * Where the membership rows are written. The profile's own list by default;
   * a show's registration passes its own endpoint (migration 145), so a number
   * added or removed there stays with that show and the profile is untouched.
   */
  registrationsUrl?: string;
  /**
   * Whether to offer uploading a scan of the card. Off on a show's
   * registration: the scan is filed on the profile, which that screen must
   * never write.
   */
  showCertificates?: boolean;
}

const UNCERTIFIED_CODES = ['OPEN'];

/** The add form, empty. `card_year` is the picked year as the select holds it;
 *  `is_life` ticks Life in place of the date (migration 232). */
const BLANK_NEW = {
  association_id: '', member_number: '', expires_at: '', is_life: false,
  card_id: '', card_name: '', card_year: '',
};

/** A picked year as the select holds it, as the server takes it. */
const yearOrNull = (value: string): number | null => (value ? Number(value) : null);

type CertStatus = 'expired' | 'soon' | 'valid' | 'undated';

function certStatus(expiry: string | null): CertStatus {
  if (!expiry) return 'undated';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const exp = new Date(expiry + 'T00:00:00');
  const days = Math.floor((exp.getTime() - today.getTime()) / 86400000);
  if (days < 0) return 'expired';
  if (days <= 30) return 'soon';
  return 'valid';
}

function formatDate(d: string | null) {
  if (!d) return null;
  return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Where a membership stands today.
 *
 * Deliberately a different function from `certStatus` above, which grades the
 * scanned card someone uploaded. This grades the membership itself, and it has
 * a fourth answer the certificate does not: `unknown`. A NULL expiry has meant
 * *unknown*, never *current*, since migration 117 — which is exactly why a
 * breed membership may no longer be filed without one.
 *
 * Today is the right clock here and nowhere else: the profile has no show in
 * hand, the same exception the profile horse card already makes for health
 * paperwork. A show office judges the same date against the show's end date.
 */
type MembershipStatus = 'expired' | 'soon' | 'valid' | 'unknown' | 'life';

/** A life membership (migration 232) has no date and never lapses. */
function membershipStatus(reg: Pick<Registration, 'expires_at' | 'is_life'>): MembershipStatus {
  if (reg.is_life) return 'life';
  if (!reg.expires_at) return 'unknown';
  const graded = certStatus(reg.expires_at);
  return graded === 'undated' ? 'unknown' : graded;
}

const MEMBERSHIP_STATUS_STYLE: Record<MembershipStatus, { color: string; label: string }> = {
  life:    { color: 'var(--success-strong)', label: 'Life membership' },
  expired: { color: 'var(--error)', label: 'Lapsed' },
  soon:    { color: 'var(--warning)', label: 'Expires soon' },
  valid:   { color: 'var(--success-strong)', label: 'Current' },
  unknown: { color: 'var(--muted)', label: 'No expiry on file' },
};

const STATUS_STYLE: Record<CertStatus, { color: string; label: string }> = {
  expired:  { color: 'var(--error)', label: 'Expired' },
  soon:     { color: 'var(--warning)', label: 'Expiring soon' },
  valid:    { color: 'var(--success-strong)', label: 'On file' },
  undated:  { color: 'var(--muted)', label: 'On file' },
};

export default function ExhibitorRegistrations({
  exhibitorId,
  initialRegistrations,
  certificates = [],
  onCertificateUploaded,
  onCertificateDeleted,
  onRegistrationsChanged,
  registrationsUrl,
  showCertificates = true,
}: Props) {
  const regsUrl = registrationsUrl ?? `/api/exhibitors/${exhibitorId}/registrations`;
  const [regs, setRegs] = useState<Registration[]>(initialRegistrations ?? []);
  const [associations, setAssociations] = useState<Association[]>([]);
  const [newReg, setNewReg] = useState(BLANK_NEW);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteRegId, setConfirmDeleteRegId] = useState<string | null>(null);
  const [deletingRegId, setDeletingRegId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Per-registration certificate upload state
  const [uploadOpenFor, setUploadOpenFor] = useState<string | null>(null); // association_id
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadDates, setUploadDates] = useState({ issue_date: '', expiry_date: '' });
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmDeleteCertId, setConfirmDeleteCertId] = useState<string | null>(null);
  const [deletingCertId, setDeletingCertId] = useState<string | null>(null);

  // Supplying an expiry a row was filed without. Needed because the breed rule
  // is newer than the rows: without it the only way to satisfy the rule on an
  // old membership would be to delete it and retype the number.
  const [expiryEditFor, setExpiryEditFor] = useState<string | null>(null); // registration id
  const [expiryDraft, setExpiryDraft] = useState('');
  const [lifeDraft, setLifeDraft] = useState(false);
  const [savingExpiryFor, setSavingExpiryFor] = useState<string | null>(null);

  // Saying, or changing, which card a membership carries (migration 230). A row
  // filed before cards were asked for has none, and its exhibitor adds it here.
  const [cardEditFor, setCardEditFor] = useState<string | null>(null); // registration id
  const [cardDraft, setCardDraft] = useState({ card_id: '', card_name: '', card_year: '' });
  const [savingCardFor, setSavingCardFor] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/associations').then((r) => r.json()).then(setAssociations).catch(() => {});
  }, []);

  /** Every write goes through here so the sections below never miss one. */
  const commitRegs = (next: Registration[]) => {
    setRegs(next);
    onRegistrationsChanged?.(next);
  };

  const usedAssociationIds = new Set(regs.map((r) => r.association_id));
  const availableAssociations = associations.filter(
    (st) => !UNCERTIFIED_CODES.includes(st.code) && !usedAssociationIds.has(st.id)
  );

  /**
   * A breed membership must say when it lapses; a club one need not.
   *
   * A breed body's good standing is a condition of showing (APHA RG-030) and the
   * desk is the last chance to catch a lapsed card — so a number with no date
   * beside it is one the office can report nothing about. A club membership is
   * the softer case: several clubs sell one at the gate and plenty run to no
   * fixed date, and refusing the number over the missing date would lose the
   * number too.
   *
   * `association_type` rides on the row from the backend; the lookup is the
   * fallback for a payload cached from before it did. Either way this is only
   * the affordance — `POST`/`PATCH` refuse the blank regardless.
   */
  const isBreed = (reg: Pick<Registration, 'association_id' | 'association_type'>) =>
    (reg.association_type ?? associations.find((a) => a.id === reg.association_id)?.association_type) === 'breed';

  const selectedAssociation = associations.find((a) => a.id === newReg.association_id) ?? null;
  const expiryRequired = selectedAssociation?.association_type === 'breed';
  // A saddle club issues no member numbers (migration 193): WSCA lists its
  // riders by name, so the membership is the club and nothing else.
  const numberOptional = selectedAssociation?.association_type === 'saddle_club';

  /**
   * The card (migration 230), **always optional** (the owner's call,
   * 2026-12-18): plenty of shows ask for none — an open show, grade horses.
   * Picked from the association's own list where it has one, so a card that is
   * given is the exact one (an Amateur, not an Amateur Walk-Trot); typed for any
   * other body but a saddle club, whose membership is the club and nothing else.
   */
  const cardsFor = (associationId: string) =>
    associations.find((a) => a.id === associationId)?.cards ?? [];
  const isSaddleClub = (reg: Pick<Registration, 'association_id' | 'association_type'>) =>
    (reg.association_type ?? associations.find((a) => a.id === reg.association_id)?.association_type) === 'saddle_club';
  const selectedCards = selectedAssociation?.cards ?? [];
  const hasCardList = selectedCards.length > 0;
  const cardTyped = !!selectedAssociation && !hasCardList && !numberOptional;

  /**
   * A calendar-year card's year (migration 232): APHA's six show cards and
   * AQHA's Level 1 cards run January 1 to December 31, apart from the
   * membership's own date, so the card says which year. Asked as soon as such
   * a card is picked, starting at this year.
   */
  const today = new Date();
  const thisYear = String(today.getFullYear());
  const cardOf = (associationId: string, cardId: string | null | undefined) =>
    cardId ? cardsFor(associationId).find((c) => c.id === cardId) ?? null : null;
  const newCardByYear = runsByYear(cardOf(newReg.association_id, newReg.card_id));

  const handleAddReg = async () => {
    if (!newReg.association_id || (!numberOptional && !newReg.member_number.trim())) {
      setError(newReg.association_id ? 'Enter a membership ID.' : 'Select an association or club.');
      return;
    }
    if (expiryRequired && !newReg.expires_at && !newReg.is_life) {
      setError(
        `An expiry date is required for a ${selectedAssociation?.code} membership — it has to be current on the day of the show. Tick Life for a life membership.`,
      );
      return;
    }
    setSaving(true);
    setError(null);
    const res = await fetch(regsUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        association_id: newReg.association_id,
        member_number: newReg.member_number.trim() || null,
        expires_at: newReg.is_life ? null : newReg.expires_at || null,
        is_life: newReg.is_life,
        ...cardBody(
          newReg.card_id,
          cardTyped ? newReg.card_name : '',
          newCardByYear ? yearOrNull(newReg.card_year) : null,
        ),
      }),
    });
    setSaving(false);
    if (res.ok) {
      const created = await res.json();
      commitRegs([...regs, created]);
      setNewReg(BLANK_NEW);
    } else {
      const err = await res.json().catch(() => ({}));
      setError(err.detail ?? 'Failed to save membership ID.');
    }
  };

  const handleDeleteReg = async (regId: string) => {
    setDeletingRegId(regId);
    const res = await fetch(`${regsUrl}/${regId}`, { method: 'DELETE' });
    setDeletingRegId(null);
    if (res.ok || res.status === 204) {
      commitRegs(regs.filter((r) => r.id !== regId));
    }
    setConfirmDeleteRegId(null);
  };

  const openExpiryEdit = (reg: Registration) => {
    setExpiryDraft(reg.expires_at ?? '');
    setLifeDraft(!!reg.is_life);
    setExpiryEditFor(reg.id);
  };

  const handleSaveExpiry = async (reg: Registration) => {
    if (isBreed(reg) && !expiryDraft && !lifeDraft) {
      setError(`An expiry date is required for a ${reg.association_code} membership, or tick Life.`);
      return;
    }
    setSavingExpiryFor(reg.id);
    setError(null);
    const res = await fetch(`${regsUrl}/${reg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      // Life clears the date; a date ends a life membership (migration 232).
      body: JSON.stringify(lifeDraft ? { is_life: true } : { expires_at: expiryDraft || null, is_life: false }),
    });
    setSavingExpiryFor(null);
    if (res.ok) {
      const updated: Registration = await res.json();
      // Matched on the association, which is unique on either list: a show's
      // registration answers with its own row, whose id is not the profile row
      // the screen was prefilled with.
      commitRegs(regs.map((r) => (r.association_id === updated.association_id ? updated : r)));
      setExpiryEditFor(null);
    } else {
      const err = await res.json().catch(() => ({}));
      setError(err.detail ?? 'Failed to save the expiry date.');
    }
  };

  const openCardEdit = (reg: Registration) => {
    const listed = cardsFor(reg.association_id).some((c) => c.id === reg.card_id);
    setCardDraft({
      card_id: listed ? (reg.card_id ?? '') : '',
      card_name: cardsFor(reg.association_id).length > 0 ? '' : (reg.card_name ?? ''),
      card_year: reg.card_year
        ? String(reg.card_year)
        : runsByYear(cardOf(reg.association_id, reg.card_id)) ? thisYear : '',
    });
    setCardEditFor(reg.id);
    setError(null);
  };

  const handleSaveCard = async (reg: Registration) => {
    // Nothing picked or typed clears the card: it is optional.
    const listed = cardsFor(reg.association_id).length > 0;
    setSavingCardFor(reg.id);
    setError(null);
    const res = await fetch(`${regsUrl}/${reg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cardBody(
        cardDraft.card_id,
        listed ? '' : cardDraft.card_name,
        runsByYear(cardOf(reg.association_id, cardDraft.card_id)) ? yearOrNull(cardDraft.card_year) : null,
      )),
    });
    setSavingCardFor(null);
    if (res.ok) {
      const updated: Registration = await res.json();
      // Matched on the association, as the expiry is: a show's registration
      // answers with its own row.
      commitRegs(regs.map((r) => (r.association_id === updated.association_id ? updated : r)));
      setCardEditFor(null);
    } else {
      const err = await res.json().catch(() => ({}));
      setError(err.detail ?? 'Failed to save the card.');
    }
  };

  const openUpload = (associationId: string) => {
    setUploadOpenFor(associationId);
    setUploadFile(null);
    setUploadDates({ issue_date: '', expiry_date: '' });
    setUploadError(null);
  };

  const handleUploadCert = async (reg: Registration) => {
    if (!uploadFile) { setUploadError('Choose a file to upload.'); return; }
    setUploading(true);
    setUploadError(null);
    const fd = new FormData();
    fd.append('file', uploadFile);
    fd.append('document_type', 'MEMBERSHIP_CARD');
    fd.append('association_id', reg.association_id);
    if (uploadDates.issue_date) fd.append('issue_date', uploadDates.issue_date);
    if (uploadDates.expiry_date) fd.append('expiry_date', uploadDates.expiry_date);
    const res = await fetch(`/api/exhibitors/${exhibitorId}/documents`, { method: 'POST', body: fd });
    setUploading(false);
    if (res.ok) {
      const created: Certificate = await res.json();
      onCertificateUploaded?.(created);
      setUploadOpenFor(null);
    } else {
      const err = await res.json().catch(() => ({}));
      setUploadError(err.detail ?? 'Upload failed.');
    }
  };

  const handleDeleteCert = async (certId: string) => {
    setDeletingCertId(certId);
    const res = await fetch(`/api/exhibitors/${exhibitorId}/documents/${certId}`, { method: 'DELETE' });
    setDeletingCertId(null);
    if (res.ok || res.status === 204) {
      onCertificateDeleted?.(certId);
    }
    setConfirmDeleteCertId(null);
  };

  return (
    <div className="space-y-3">
      {regs.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No membership IDs on file.</p>
      ) : (
        <ul className="space-y-3">
          {regs.map((reg) => {
            const cert = certificates.find(
              (d) => d.association_id === reg.association_id && d.document_type === 'MEMBERSHIP_CARD'
            ) ?? null;
            const status = cert ? certStatus(cert.expiry_date) : null;
            const isUploadOpen = uploadOpenFor === reg.association_id;
            const memberStatus = membershipStatus(reg);
            const memberStyle = MEMBERSHIP_STATUS_STYLE[memberStatus];
            const expiryMissing = memberStatus === 'unknown' && isBreed(reg);
            const isEditingExpiry = expiryEditFor === reg.id;
            const rowCards = cardsFor(reg.association_id);
            const showCard = rowCards.length > 0 || !isSaddleClub(reg);
            const isEditingCard = cardEditFor === reg.id;
            const heldCard = cardOf(reg.association_id, reg.card_id);
            const heldYear = runsByYear(heldCard) && reg.card_year ? cardYearText(reg.card_year, today) : null;
            const draftByYear = runsByYear(cardOf(reg.association_id, cardDraft.card_id));

            return (
              <li key={reg.id} className="rounded-lg border p-3 space-y-2" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--background)' }}>
                {/* Registration row */}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-sm font-semibold mr-2" style={{ color: 'var(--accent)' }}>
                      {reg.association_code}
                    </span>
                    <span className="text-sm" style={{ color: 'var(--foreground)' }}>{reg.member_number ?? 'Member'}</span>
                    <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>({reg.association_name})</span>
                  </div>
                  {confirmDeleteRegId === reg.id ? (
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-xs" style={{ color: 'var(--text-deep)' }}>Remove?</span>
                      <button onClick={() => handleDeleteReg(reg.id)} disabled={deletingRegId === reg.id}
                        className="text-xs text-red-600 hover:text-red-800 disabled:opacity-50">
                        {deletingRegId === reg.id ? 'Removing…' : 'Yes'}
                      </button>
                      <button onClick={() => setConfirmDeleteRegId(null)}
                        className="text-xs hover:underline" style={{ color: 'var(--muted)' }}>Cancel</button>
                    </span>
                  ) : (
                    <button onClick={() => setConfirmDeleteRegId(reg.id)}
                      className="text-xs text-red-600 hover:text-red-800 shrink-0">Remove</button>
                  )}
                </div>

                {/* Membership standing. Kept above the certificate line and
                    separate from it: this is when the membership lapses, that
                    is whether a scan of the card is on file, and a current
                    membership with no scan is a perfectly ordinary situation. */}
                <div className="border-t pt-2" style={{ borderColor: 'var(--bg-subtle)' }}>
                  {isEditingExpiry ? (
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="min-w-[140px]">
                        <label htmlFor={`expiry-${reg.id}`} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                          Expires{isBreed(reg) ? '' : ' (optional)'}
                        </label>
                        <input id={`expiry-${reg.id}`} type="date" value={lifeDraft ? '' : expiryDraft}
                          disabled={lifeDraft}
                          onChange={(e) => setExpiryDraft(e.target.value)}
                          className="w-full border rounded px-2 py-1 text-xs disabled:opacity-60" style={{ borderColor: 'var(--border)' }} />
                      </div>
                      {/* A life membership has no date (migration 232). */}
                      <label className="flex items-center gap-1.5 text-xs pb-1.5" style={{ color: 'var(--foreground)' }}>
                        <input type="checkbox" checked={lifeDraft} onChange={(e) => setLifeDraft(e.target.checked)} />
                        Life
                      </label>
                      <button onClick={() => handleSaveExpiry(reg)} disabled={savingExpiryFor === reg.id}
                        className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
                        style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}>
                        {savingExpiryFor === reg.id ? 'Saving…' : 'Save'}
                      </button>
                      <button onClick={() => setExpiryEditFor(null)}
                        className="px-3 py-1.5 rounded text-xs border"
                        style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs" style={{ color: memberStyle.color }}>
                        {memberStatus === 'unknown'
                          ? (expiryMissing ? 'Expiry date needed' : memberStyle.label)
                          : memberStatus === 'life'
                            ? memberStyle.label
                            : `${memberStyle.label} — expires ${formatDate(reg.expires_at)}`}
                      </span>
                      <button
                        onClick={() => openExpiryEdit(reg)}
                        className="text-xs font-medium hover:underline"
                        style={{ color: expiryMissing ? 'var(--error)' : 'var(--accent)' }}
                        title={expiryMissing
                          ? `${reg.association_code} membership has to be current on the day of the show, so the office needs its expiry date`
                          : 'Change when this membership lapses'}
                      >
                        {reg.expires_at || reg.is_life ? 'Change expiry' : 'Add expiry'}
                      </button>
                    </div>
                  )}
                </div>

                {/* The card (migration 230), optional: which one they hold, if
                    any, so the office sees an Amateur Walk-Trot rather than an
                    Amateur. Its own line, as the expiry is. No card is an
                    ordinary answer, not a gap: many shows ask for none. */}
                {showCard && (
                <div className="border-t pt-2" style={{ borderColor: 'var(--bg-subtle)' }}>
                  {isEditingCard ? (
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[160px]">
                        <label htmlFor={`card-${reg.id}`} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                          {rowCards.length > 0 ? `${reg.association_code} card` : 'Card (optional)'}
                        </label>
                        {rowCards.length > 0 ? (
                          <select id={`card-${reg.id}`} value={cardDraft.card_id}
                            onChange={(e) => setCardDraft((d) => ({
                              card_id: e.target.value,
                              card_name: '',
                              card_year: runsByYear(cardOf(reg.association_id, e.target.value)) ? d.card_year || thisYear : '',
                            }))}
                            className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }}>
                            <option value="">No card</option>
                            {groupCards(rowCards).map((group) => (
                              <optgroup key={group.label} label={group.label}>
                                {group.cards.map((card) => (
                                  <option key={card.id} value={card.id}>{card.name}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        ) : (
                          <input id={`card-${reg.id}`} value={cardDraft.card_name}
                            maxLength={MAX_CARD_NAME_LENGTH}
                            placeholder="e.g. Amateur"
                            onChange={(e) => setCardDraft({ card_id: '', card_name: e.target.value, card_year: '' })}
                            className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }} />
                        )}
                      </div>
                      {draftByYear && (
                        <div className="min-w-[90px]">
                          <label htmlFor={`card-year-${reg.id}`} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                            For the year
                          </label>
                          <select id={`card-year-${reg.id}`} value={cardDraft.card_year}
                            onChange={(e) => setCardDraft((d) => ({ ...d, card_year: e.target.value }))}
                            className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }}>
                            <option value="">Not given</option>
                            {cardYearChoices(today, reg.card_year).map((y) => (
                              <option key={y} value={y}>{y}</option>
                            ))}
                          </select>
                        </div>
                      )}
                      <button onClick={() => handleSaveCard(reg)}
                        disabled={savingCardFor === reg.id}
                        title={savingCardFor === reg.id ? 'Saving the card' : undefined}
                        className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
                        style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}>
                        {savingCardFor === reg.id ? 'Saving…' : 'Save'}
                      </button>
                      <button onClick={() => setCardEditFor(null)}
                        className="px-3 py-1.5 rounded text-xs border"
                        style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs" style={{ color: 'var(--muted)' }}>
                        {reg.card_name ? (
                          <>
                            Card: <span className="font-medium" style={{ color: 'var(--foreground)' }}>{reg.card_name}</span>
                            {/* A calendar-year card's year (migration 232),
                                muted once it has ended: shown, never flagged. */}
                            {heldYear && (
                              <span style={{ color: heldYear.ended ? 'var(--muted)' : 'var(--foreground)' }}>
                                {' · '}{heldYear.text}
                              </span>
                            )}
                            {runsByYear(heldCard) && !reg.card_year && ' · year not given'}
                          </>
                        ) : 'No card given'}
                      </span>
                      <button onClick={() => openCardEdit(reg)}
                        className="text-xs font-medium hover:underline"
                        style={{ color: 'var(--accent)' }}
                        title={reg.card_name
                          ? 'Change or remove the card this membership carries'
                          : `Say which ${reg.association_code} card you hold, if any`}>
                        {reg.card_name ? 'Change card' : 'Add card'}
                      </button>
                    </div>
                  )}
                </div>
                )}

                {/* Certificate status */}
                {showCertificates && (
                <div className="border-t pt-2" style={{ borderColor: 'var(--bg-subtle)' }}>
                  {cert && status ? (
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="text-xs space-y-0.5">
                        <span style={{ color: STATUS_STYLE[status].color }}>
                          {STATUS_STYLE[status].label}
                          {cert.expiry_date ? ` — expires ${formatDate(cert.expiry_date)}` : ''}
                        </span>
                        <div style={{ color: 'var(--muted)' }}>{cert.original_filename}</div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <a href={`/api/exhibitors/${exhibitorId}/documents/${cert.id}/download`}
                          className="text-xs font-medium hover:underline" style={{ color: 'var(--accent)' }}>
                          Download
                        </a>
                        {confirmDeleteCertId === cert.id ? (
                          <span className="flex items-center gap-2">
                            <span className="text-xs" style={{ color: 'var(--text-deep)' }}>Remove?</span>
                            <button onClick={() => handleDeleteCert(cert.id)} disabled={deletingCertId === cert.id}
                              className="text-xs text-red-600 hover:text-red-800 disabled:opacity-50">
                              {deletingCertId === cert.id ? 'Removing…' : 'Yes'}
                            </button>
                            <button onClick={() => setConfirmDeleteCertId(null)}
                              className="text-xs hover:underline" style={{ color: 'var(--muted)' }}>Cancel</button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmDeleteCertId(cert.id)}
                            className="text-xs text-red-600 hover:text-red-800">Remove</button>
                        )}
                      </div>
                    </div>
                  ) : isUploadOpen ? null : (
                    <button onClick={() => openUpload(reg.association_id)}
                      className="text-xs font-medium hover:underline" style={{ color: 'var(--accent)' }}>
                      + Attach certificate
                    </button>
                  )}

                  {/* Inline upload form */}
                  {isUploadOpen && (
                    <div className="space-y-2 mt-1">
                      <label className="flex flex-col items-center justify-center w-full rounded-lg border-2 border-dashed px-4 py-4 cursor-pointer transition-colors hover:bg-amber-50/40"
                        style={{ borderColor: 'var(--border)' }}>
                        <input type="file" accept=".pdf,image/*"
                          onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                          className="sr-only" />
                        {uploadFile ? (
                          <span className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>{uploadFile.name}</span>
                        ) : (
                          <>
                            <span className="text-xl mb-1">📎</span>
                            <span className="text-sm font-medium" style={{ color: 'var(--accent)' }}><TapOrClick word="Tap" /> to choose a file</span>
                            <span className="text-xs mt-0.5" style={{ color: 'var(--text-dimmed)' }}>PDF or image — max 10 MB</span>
                          </>
                        )}
                      </label>
                      <div className="flex gap-2">
                        <div className="flex-1">
                          <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Issue date</label>
                          <input type="date" value={uploadDates.issue_date}
                            onChange={(e) => setUploadDates((p) => ({ ...p, issue_date: e.target.value }))}
                            className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }} />
                        </div>
                        <div className="flex-1">
                          <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>Expiry date</label>
                          <input type="date" value={uploadDates.expiry_date}
                            onChange={(e) => setUploadDates((p) => ({ ...p, expiry_date: e.target.value }))}
                            className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }} />
                        </div>
                      </div>
                      {uploadError && <p className="text-red-600 text-xs">{uploadError}</p>}
                      <div className="flex gap-2">
                        <button onClick={() => handleUploadCert(reg)} disabled={uploading}
                          className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
                          style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}>
                          {uploading ? 'Uploading…' : 'Upload'}
                        </button>
                        <button onClick={() => setUploadOpenFor(null)}
                          className="px-3 py-1.5 rounded text-xs border"
                          style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {availableAssociations.length > 0 && (
        <div className="flex flex-wrap gap-2 items-end pt-1">
          <div className="flex-1 min-w-[140px]">
            <select value={newReg.association_id}
              aria-label="Association or club"
              onChange={(e) => {
                // A body whose memberships all end December 31 starts the date
                // there (migration 232); any date typed is the one kept.
                const term = associations.find((a) => a.id === e.target.value)?.membership_term;
                setNewReg((p) => ({
                  ...p,
                  association_id: e.target.value,
                  card_id: '',
                  card_name: '',
                  card_year: '',
                  is_life: false,
                  expires_at: startingExpiry(term, today),
                }));
              }}
              className="w-full border rounded px-3 py-2 text-sm">
              <option value="">Association or club…</option>
              {availableAssociations.filter((a) => a.association_type !== 'saddle_club').map((st) => (
                <option key={st.id} value={st.id}>{st.code} — {st.name}</option>
              ))}
              {/* Saddle clubs (migration 193) by name: their codes are made up. */}
              {availableAssociations.some((a) => a.association_type === 'saddle_club') && (
                <optgroup label="Saddle clubs">
                  {availableAssociations.filter((a) => a.association_type === 'saddle_club').map((st) => (
                    <option key={st.id} value={st.id}>{st.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          {/* The card (migration 230), optional, as soon as the body is known:
              picked from its list where it has one, typed where it has none. */}
          {hasCardList && (
            <div className="flex-1 min-w-[160px]">
              <label htmlFor="new-membership-card" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Card (optional)
              </label>
              <select id="new-membership-card" value={newReg.card_id}
                onChange={(e) => setNewReg((p) => ({
                  ...p,
                  card_id: e.target.value,
                  card_year: runsByYear(cardOf(p.association_id, e.target.value)) ? p.card_year || thisYear : '',
                }))}
                className="w-full border rounded px-3 py-2 text-sm">
                <option value="">No card</option>
                {groupCards(selectedCards).map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.cards.map((card) => (
                      <option key={card.id} value={card.id}>{card.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          )}
          {newCardByYear && (
            <div className="min-w-[90px]">
              <label htmlFor="new-membership-card-year" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                For the year
              </label>
              <select id="new-membership-card-year" value={newReg.card_year}
                onChange={(e) => setNewReg((p) => ({ ...p, card_year: e.target.value }))}
                className="w-full border rounded px-3 py-2 text-sm">
                <option value="">Not given</option>
                {cardYearChoices(today).map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          )}
          {cardTyped && (
            <div className="flex-1 min-w-[140px]">
              <label htmlFor="new-membership-card-name" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Card (optional)
              </label>
              <input id="new-membership-card-name" value={newReg.card_name}
                maxLength={MAX_CARD_NAME_LENGTH}
                placeholder="e.g. Amateur"
                onChange={(e) => setNewReg((p) => ({ ...p, card_name: e.target.value }))}
                className="w-full border rounded px-3 py-2 text-sm" />
            </div>
          )}
          <div className="flex-1 min-w-[120px]">
            <input value={newReg.member_number}
              onChange={(e) => setNewReg((p) => ({ ...p, member_number: e.target.value }))}
              placeholder={numberOptional ? 'No number needed' : 'Membership ID'}
              disabled={numberOptional}
              className="w-full border rounded px-3 py-2 text-sm disabled:opacity-60" />
          </div>
          {/* Required on a breed body, optional on a club — see `isBreed`.
              The show office checks membership standing at the desk, and a
              number with no expiry beside it can only be reported as unknown. */}
          <div className="min-w-[140px]">
            <label htmlFor="new-membership-expiry" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
              Expires{expiryRequired ? ' *' : selectedAssociation ? ' (optional)' : ''}
            </label>
            <input id="new-membership-expiry" type="date" value={newReg.is_life ? '' : newReg.expires_at}
              required={expiryRequired && !newReg.is_life}
              disabled={newReg.is_life}
              onChange={(e) => setNewReg((p) => ({ ...p, expires_at: e.target.value }))}
              className="w-full border rounded px-3 py-2 text-sm disabled:opacity-60"
              style={expiryRequired && !newReg.expires_at && !newReg.is_life ? { borderColor: 'var(--error)' } : undefined}
              title={expiryRequired
                ? `Required: a ${selectedAssociation?.code} membership has to be current on the day of the show`
                : undefined} />
          </div>
          {/* A life membership has no date and never lapses (migration 232). */}
          {selectedAssociation && !numberOptional && (
            <label className="flex items-center gap-1.5 text-sm pb-2" style={{ color: 'var(--foreground)' }}>
              <input type="checkbox" checked={newReg.is_life}
                onChange={(e) => setNewReg((p) => ({ ...p, is_life: e.target.checked }))} />
              Life
            </label>
          )}
          <button onClick={handleAddReg} disabled={saving}
            className="px-3 py-2 rounded text-sm font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}>
            {saving ? 'Saving…' : 'Add'}
          </button>
        </div>
      )}

      {availableAssociations.length === 0 && regs.length > 0 && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>All associations have a membership ID on file.</p>
      )}

      {error && <p className="text-red-600 text-sm">{error}</p>}
    </div>
  );
}
