'use client';

import { useState, useEffect } from 'react';
import { TapOrClick } from '@/components/LayoutMode';
import {
  cardBody,
  groupCards,
  MAX_CARD_NAME_LENGTH,
  type AssociationCard,
} from '@/lib/membership-cards';

interface Association {
  id: string;
  code: string;
  name: string;
  association_type: 'breed' | 'club' | 'saddle_club';
  /** The cards it issues (migration 230); empty where its members type theirs. */
  cards?: AssociationCard[];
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
type MembershipStatus = 'expired' | 'soon' | 'valid' | 'unknown';

function membershipStatus(expiry: string | null): MembershipStatus {
  if (!expiry) return 'unknown';
  const graded = certStatus(expiry);
  return graded === 'undated' ? 'unknown' : graded;
}

const MEMBERSHIP_STATUS_STYLE: Record<MembershipStatus, { color: string; label: string }> = {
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
  const [newReg, setNewReg] = useState({
    association_id: '', member_number: '', expires_at: '', card_id: '', card_name: '',
  });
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
  const [savingExpiryFor, setSavingExpiryFor] = useState<string | null>(null);

  // Saying, or changing, which card a membership carries (migration 230). A row
  // filed before cards were asked for has none, and its exhibitor adds it here.
  const [cardEditFor, setCardEditFor] = useState<string | null>(null); // registration id
  const [cardDraft, setCardDraft] = useState({ card_id: '', card_name: '' });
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
   * The card (migration 230): picked from the association's own list where it
   * has one, and then required — the office needs to know an Amateur from an
   * Amateur Walk-Trot. Typed, and optional, for any other body but a saddle
   * club, whose membership is the club and nothing else.
   */
  const cardsFor = (associationId: string) =>
    associations.find((a) => a.id === associationId)?.cards ?? [];
  const isSaddleClub = (reg: Pick<Registration, 'association_id' | 'association_type'>) =>
    (reg.association_type ?? associations.find((a) => a.id === reg.association_id)?.association_type) === 'saddle_club';
  const selectedCards = selectedAssociation?.cards ?? [];
  const cardRequired = selectedCards.length > 0;
  const cardTyped = !!selectedAssociation && !cardRequired && !numberOptional;

  const handleAddReg = async () => {
    if (!newReg.association_id || (!numberOptional && !newReg.member_number.trim())) {
      setError(newReg.association_id ? 'Enter a membership ID.' : 'Select an association or club.');
      return;
    }
    if (expiryRequired && !newReg.expires_at) {
      setError(
        `An expiry date is required for a ${selectedAssociation?.code} membership — it has to be current on the day of the show.`,
      );
      return;
    }
    if (cardRequired && !newReg.card_id) {
      setError(`Pick the card you hold with ${selectedAssociation?.code}.`);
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
        expires_at: newReg.expires_at || null,
        ...cardBody(newReg.card_id, cardTyped ? newReg.card_name : ''),
      }),
    });
    setSaving(false);
    if (res.ok) {
      const created = await res.json();
      commitRegs([...regs, created]);
      setNewReg({ association_id: '', member_number: '', expires_at: '', card_id: '', card_name: '' });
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

  const handleSaveExpiry = async (reg: Registration) => {
    if (isBreed(reg) && !expiryDraft) {
      setError(`An expiry date is required for a ${reg.association_code} membership.`);
      return;
    }
    setSavingExpiryFor(reg.id);
    setError(null);
    const res = await fetch(`${regsUrl}/${reg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expires_at: expiryDraft || null }),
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
    });
    setCardEditFor(reg.id);
    setError(null);
  };

  const handleSaveCard = async (reg: Registration) => {
    const listed = cardsFor(reg.association_id).length > 0;
    if (listed && !cardDraft.card_id) {
      setError(`Pick the card you hold with ${reg.association_code}.`);
      return;
    }
    setSavingCardFor(reg.id);
    setError(null);
    const res = await fetch(`${regsUrl}/${reg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cardBody(cardDraft.card_id, listed ? '' : cardDraft.card_name)),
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
            const memberStatus = membershipStatus(reg.expires_at);
            const memberStyle = MEMBERSHIP_STATUS_STYLE[memberStatus];
            const expiryMissing = memberStatus === 'unknown' && isBreed(reg);
            const isEditingExpiry = expiryEditFor === reg.id;
            const rowCards = cardsFor(reg.association_id);
            const showCard = rowCards.length > 0 || !isSaddleClub(reg);
            const cardMissing = rowCards.length > 0 && !reg.card_id;
            const isEditingCard = cardEditFor === reg.id;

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
                        <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                          Expires{isBreed(reg) ? '' : ' (optional)'}
                        </label>
                        <input type="date" value={expiryDraft}
                          onChange={(e) => setExpiryDraft(e.target.value)}
                          className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }} />
                      </div>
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
                          : `${memberStyle.label} — expires ${formatDate(reg.expires_at)}`}
                      </span>
                      <button
                        onClick={() => { setExpiryDraft(reg.expires_at ?? ''); setExpiryEditFor(reg.id); }}
                        className="text-xs font-medium hover:underline"
                        style={{ color: expiryMissing ? 'var(--error)' : 'var(--accent)' }}
                        title={expiryMissing
                          ? `${reg.association_code} membership has to be current on the day of the show, so the office needs its expiry date`
                          : 'Change when this membership lapses'}
                      >
                        {reg.expires_at ? 'Change expiry' : 'Add expiry'}
                      </button>
                    </div>
                  )}
                </div>

                {/* The card (migration 230): which one they hold, so the office
                    knows an Amateur from an Amateur Walk-Trot. Its own line,
                    as the expiry is: a membership can be current with no card
                    said, which is what a row filed before cards were asked
                    for looks like. */}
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
                            onChange={(e) => setCardDraft({ card_id: e.target.value, card_name: '' })}
                            className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }}>
                            <option value="">Which card?</option>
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
                            onChange={(e) => setCardDraft({ card_id: '', card_name: e.target.value })}
                            className="w-full border rounded px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }} />
                        )}
                      </div>
                      <button onClick={() => handleSaveCard(reg)}
                        disabled={savingCardFor === reg.id || (rowCards.length > 0 && !cardDraft.card_id)}
                        title={rowCards.length > 0 && !cardDraft.card_id ? `Pick the card you hold with ${reg.association_code}` : undefined}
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
                      <span className="text-xs" style={{ color: cardMissing ? 'var(--error)' : 'var(--muted)' }}>
                        {reg.card_name ? (
                          <>Card: <span className="font-medium" style={{ color: 'var(--foreground)' }}>{reg.card_name}</span></>
                        ) : cardMissing ? 'Which card? Not given yet' : 'No card given'}
                      </span>
                      <button onClick={() => openCardEdit(reg)}
                        className="text-xs font-medium hover:underline"
                        style={{ color: cardMissing ? 'var(--error)' : 'var(--accent)' }}
                        title={cardMissing
                          ? `The show office needs to know which ${reg.association_code} card you hold`
                          : 'Change the card this membership carries'}>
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
              onChange={(e) => setNewReg((p) => ({ ...p, association_id: e.target.value, card_id: '', card_name: '' }))}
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
          {/* The card (migration 230), as soon as the body is known: picked
              from its list where it has one, typed where it has none. */}
          {cardRequired && (
            <div className="flex-1 min-w-[160px]">
              <label htmlFor="new-membership-card" className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
                Card *
              </label>
              <select id="new-membership-card" value={newReg.card_id} required
                onChange={(e) => setNewReg((p) => ({ ...p, card_id: e.target.value }))}
                className="w-full border rounded px-3 py-2 text-sm"
                style={!newReg.card_id ? { borderColor: 'var(--error)' } : undefined}
                title={`Required: the show office needs to know which ${selectedAssociation?.code} card you hold`}>
                <option value="">Which card?</option>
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
            <label className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
              Expires{expiryRequired ? ' *' : selectedAssociation ? ' (optional)' : ''}
            </label>
            <input type="date" value={newReg.expires_at}
              required={expiryRequired}
              onChange={(e) => setNewReg((p) => ({ ...p, expires_at: e.target.value }))}
              className="w-full border rounded px-3 py-2 text-sm"
              style={expiryRequired && !newReg.expires_at ? { borderColor: 'var(--error)' } : undefined}
              title={expiryRequired
                ? `Required: a ${selectedAssociation?.code} membership has to be current on the day of the show`
                : undefined} />
          </div>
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
