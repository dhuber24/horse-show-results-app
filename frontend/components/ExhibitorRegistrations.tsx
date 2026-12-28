'use client';

import { useState, useEffect, useRef } from 'react';
import { TapOrClick, useTapOrClick } from '@/components/LayoutMode';
import ConfirmDialog from '@/components/ConfirmDialog';
import JointRequestAction from '@/components/JointRequestAction';
import JointRequests from '@/components/JointRequests';
import MembershipFields, { type MembershipDraft } from '@/components/MembershipFields';
import RiderCard from '@/components/RiderCard';
import RiderCardFields from '@/components/RiderCardFields';
import { useProfileSubject } from '@/app/profile/profile-subject';
import { joinedNames, jointText, listNames, notEmailedText, type JointPerson } from '@/lib/horse-relationships';
import { sendJointRequest } from '@/lib/joint-requests';
import {
  BLANK_CARD,
  cardBody,
  eligibilityName,
  formatDay,
  isDateAlone,
  standing,
  startingExpiry,
  startsLife,
  type AssociationCard,
  type CardDraft,
  type HeldCard,
  type MembershipTerm,
  type RiderCardBody,
  type Standing,
} from '@/lib/membership-cards';

interface Association {
  id: string;
  code: string;
  name: string;
  association_type: 'breed' | 'club' | 'saddle_club';
  /** The types of base membership it sells, and the rider cards it issues
   *  (migrations 230, 233); empty where its members type their cards. */
  membership_types?: AssociationCard[];
  cards?: AssociationCard[];
  /** How its base memberships run (migration 232): every one ending December
   *  31, which the add form starts the date at, or from the day bought. */
  membership_term?: MembershipTerm | null;
  /** False for one that gives its members no number (WSCA, MNSPHC and every
   *  saddle club), whose membership ID may stay blank (migration 233). */
  issues_member_numbers?: boolean;
  /** Its own name for a rider card (migration 245): AQHA's Skill Level. */
  eligibility_name?: string | null;
  /** The levels its classes ask, class by class (240): AQHA's Rookie, Level 1
   *  and Level 2. Empty for one with none. */
  class_levels?: string[];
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
  /** Null where the association gives its members none (migrations 193, 233). */
  member_number: string | null;
  /** When the base membership lapses. null means unknown, not current
   *  (migration 117). The rider card has a date of its own. */
  expires_at: string | null;
  /** Its type, from the association's own list; null for not given. */
  membership_type_id?: string | null;
  membership_type?: string | null;
  /** The rider card on it (migration 233): one at a time, or none. */
  rider_card?: HeldCard | null;
  /** The association's own name for that card (migration 245). */
  eligibility_name?: string | null;
  /** A life membership (migration 232): no date, and never lapses. */
  is_life?: boolean;
  /** On somebody else's membership (migration 246), whose number this is, and
   *  the other people on it that GaitDesk knows of. */
  is_joint?: boolean;
  /** Theirs, with others on it (migration 247). */
  is_joint_primary?: boolean;
  joint_people?: JointPerson[];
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

/** The add form: the base membership, and the rider card being added with it. */
interface NewMembership extends MembershipDraft {
  association_id: string;
  card: CardDraft;
}

const BLANK_NEW: NewMembership = {
  association_id: '', member_number: '', membership_type_id: '', expires_at: '', is_life: false,
  is_joint: false, is_joint_primary: false, card: BLANK_CARD,
};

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
 * How a membership's standing today reads (`standing`), and the color a rider
 * card's does.
 *
 * Deliberately not `certStatus` above, which grades the scanned card someone
 * uploaded. This grades the membership itself, and it has a fourth answer the
 * certificate does not: `unknown`. A NULL expiry has meant *unknown*, never
 * *current*, since migration 117 — which is exactly why a breed membership may
 * no longer be filed without one.
 *
 * Today is the right clock here and nowhere else: the profile has no show in
 * hand, the same exception the profile horse card already makes for health
 * paperwork. A show office judges the same date against the show's end date.
 */
const STANDING_COLOR: Record<Standing, string> = {
  life: 'var(--success-strong)',
  expired: 'var(--error)',
  soon: 'var(--warning)',
  valid: 'var(--success-strong)',
  unknown: 'var(--muted)',
};

function membershipText(reg: Pick<Registration, 'expires_at'>, state: Standing, needed: boolean): string {
  const day = reg.expires_at ? formatDay(reg.expires_at) : '';
  return {
    life: 'For life',
    expired: `Lapsed ${day}`,
    soon: `Expires soon — ${day}`,
    valid: `Current — expires ${day}`,
    unknown: needed ? 'Expiry date needed' : 'No expiry on file',
  }[state];
}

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
  const subject = useProfileSubject();
  const [requestsKey, setRequestsKey] = useState(0);
  const [regs, setRegs] = useState<Registration[]>(initialRegistrations ?? []);
  const [associations, setAssociations] = useState<Association[]>([]);
  const [newReg, setNewReg] = useState<NewMembership>(BLANK_NEW);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteRegId, setConfirmDeleteRegId] = useState<string | null>(null);
  const [deletingRegId, setDeletingRegId] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  // The association list has arrived: until then there is nothing to add from.
  const [loaded, setLoaded] = useState(false);
  // The add form opens only when *Add Membership* is pressed (the owner's call,
  // 2026-12-22), and each membership on file is folded to one line until its
  // title is pressed. Keyed on the association, which a show's copy of a row
  // shares with the profile's.
  const [adding, setAdding] = useState(false);
  const [openFor, setOpenFor] = useState<ReadonlySet<string>>(new Set());
  const pickRef = useRef<HTMLSelectElement>(null);
  const tapOrClick = useTapOrClick();

  // Per-registration certificate upload state
  const [uploadOpenFor, setUploadOpenFor] = useState<string | null>(null); // association_id
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadDates, setUploadDates] = useState({ issue_date: '', expiry_date: '' });
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmDeleteCertId, setConfirmDeleteCertId] = useState<string | null>(null);
  const [deletingCertId, setDeletingCertId] = useState<string | null>(null);

  // Changing the base membership itself: its type, its number, its date or
  // Life. Needed by the breed rule below as much as by a renewal, because the
  // rule is newer than the rows: without it the only way to satisfy it on an
  // old membership would be to delete it and retype the number.
  const [termsEditFor, setTermsEditFor] = useState<string | null>(null); // registration id
  const [termsDraft, setTermsDraft] = useState<MembershipDraft>(BLANK_NEW);
  const [savingTermsFor, setSavingTermsFor] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  // Switching off Primary Member, or Joint Membership, with people on it: what
  // the form would hold next, kept until they have read the warning.
  const [leaving, setLeaving] = useState<{ reg: Registration; next: MembershipDraft } | null>(null);
  const [removingMembers, setRemovingMembers] = useState(false);
  // Who was taken off without an email, for the primary member to tell.
  const [notEmailed, setNotEmailed] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/associations')
      .then((r) => r.json())
      .then((rows) => {
        setAssociations(rows);
        setLoaded(true);
      })
      .catch(() => {});
  }, []);

  // The form opens on its association box, so a keyboard is already there.
  useEffect(() => {
    if (adding) pickRef.current?.focus();
  }, [adding]);

  const openAdd = () => {
    setNewReg(BLANK_NEW);
    setAddError(null);
    setAdding(true);
  };
  const closeAdd = () => {
    setAdding(false);
    setNewReg(BLANK_NEW);
    setAddError(null);
  };

  /** Open or fold a membership. Folding drops whatever was half-changed in it:
   *  out of sight, it would be saved by nobody. */
  const toggleOpen = (reg: Registration) => {
    const opening = !openFor.has(reg.association_id);
    setOpenFor((prev) => {
      const next = new Set(prev);
      if (opening) next.add(reg.association_id);
      else next.delete(reg.association_id);
      return next;
    });
    if (opening) return;
    if (termsEditFor === reg.id) {
      setTermsEditFor(null);
      setTermsError(null);
    }
    if (uploadOpenFor === reg.association_id) setUploadOpenFor(null);
    if (confirmDeleteRegId === reg.id) setConfirmDeleteRegId(null);
  };

  /**
   * Every write goes through here so the sections below never miss one. Each
   * changes the list as it stands when its answer arrives: a membership and its
   * card are saved apart, and the slower of two saves must not put the other's
   * old row back.
   */
  const latestRegs = useRef(regs);
  const commitRegs = (change: (held: Registration[]) => Registration[]) => {
    latestRegs.current = change(latestRegs.current);
    setRegs(latestRegs.current);
    onRegistrationsChanged?.(latestRegs.current);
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

  const bodyOf = (associationId: string) => associations.find((a) => a.id === associationId) ?? null;
  /** Whether a body gives its members a number, which their membership then
   *  needs. WSCA lists its riders by name, zip and birth year, and MNSPHC's
   *  application has no number either (migration 233). */
  const givesNumbers = (body: Association | null) => body?.issues_member_numbers !== false;

  const selectedAssociation = bodyOf(newReg.association_id);
  const expiryRequired = selectedAssociation?.association_type === 'breed';

  /**
   * The rider card (migrations 230, 233), **always optional** (the owner's
   * call, 2026-12-18): plenty of shows ask for none — an open show, grade
   * horses. Picked from the association's own list where it has one, so a card
   * that is given is the exact one; typed for any other body but a saddle club,
   * whose membership is the club and nothing else.
   */
  const isSaddleClub = (reg: Pick<Registration, 'association_id' | 'association_type'>) =>
    (reg.association_type ?? bodyOf(reg.association_id)?.association_type) === 'saddle_club';
  const clubOnly = selectedAssociation?.association_type === 'saddle_club';
  /** Whether a membership asks for a card at all. Not where the association's
   *  classes ask its levels and it lists nothing to pick on the membership
   *  (migration 245) — a typed one would say nothing — unless one is on file. */
  const asksCard = (body: Association | null, held?: HeldCard | null) =>
    !!held || !body?.class_levels?.length || !!body.cards?.length;
  const selectedCards = selectedAssociation?.cards ?? [];
  const selectedTypes = selectedAssociation?.membership_types ?? [];

  const today = new Date();

  const handleAddReg = async () => {
    if (!selectedAssociation) {
      setAddError('Select an association or club.');
      return;
    }
    if (givesNumbers(selectedAssociation) && !newReg.member_number.trim()) {
      setAddError(`Enter your ${selectedAssociation.code} membership ID.`);
      return;
    }
    if ((expiryRequired || newReg.is_joint_primary) && !newReg.expires_at && !newReg.is_life && !newReg.is_joint) {
      setAddError(
        newReg.is_joint_primary
          ? `Give your ${selectedAssociation.code} membership’s expiration date. As the primary member, yours covers everybody on it. If it is for life, tick Life.`
          : `Give your ${selectedAssociation.code} membership’s expiry date. It has to be current on the day of the show. If it is for life, tick Life.`,
      );
      return;
    }
    if (isDateAlone(newReg.card)) {
      setAddError(`Say which ${eligibilityName(selectedAssociation)} that date is for.`);
      return;
    }
    const picked = selectedCards.find((card) => card.id === newReg.card.card_id);
    setSaving(true);
    setAddError(null);
    const res = await fetch(regsUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        association_id: newReg.association_id,
        member_number: newReg.member_number.trim() || null,
        expires_at: newReg.is_life ? null : newReg.expires_at || null,
        is_life: newReg.is_life,
        is_joint: newReg.is_joint,
        is_joint_primary: newReg.is_joint_primary,
        membership_type_id: newReg.membership_type_id || null,
        rider_card: cardBody(newReg.card, picked, newReg.is_life),
      }),
    });
    setSaving(false);
    if (res.ok) {
      const created = await res.json();
      // On file, it folds to its line like the others.
      commitRegs((held) => [...held, created]);
      closeAdd();
    } else {
      const err = await res.json().catch(() => ({}));
      setAddError(typeof err.detail === 'string' ? err.detail : 'Failed to save the membership.');
    }
  };

  /** Ask the primary member, in place of a save (migration 247). The rider card
   *  goes with the request, and on the membership once they accept. */
  const handleRequestNew = async () => {
    if (!selectedAssociation) return;
    if (isDateAlone(newReg.card)) {
      setAddError(`Say which ${eligibilityName(selectedAssociation)} that date is for.`);
      return;
    }
    const picked = selectedCards.find((card) => card.id === newReg.card.card_id);
    setSaving(true);
    setAddError(null);
    const problem = await sendJointRequest(exhibitorId, {
      association_id: newReg.association_id,
      member_number: newReg.member_number.trim(),
      rider_card: cardBody(newReg.card, picked, false),
    });
    setSaving(false);
    if (problem) {
      setAddError(problem);
      return;
    }
    closeAdd();
    setRequestsKey((n) => n + 1);
  };

  const handleRequestChange = async (reg: Registration) => {
    setSavingTermsFor(reg.id);
    setTermsError(null);
    const problem = await sendJointRequest(exhibitorId, {
      association_id: reg.association_id,
      member_number: termsDraft.member_number.trim(),
      rider_card: null,
    });
    setSavingTermsFor(null);
    if (problem) {
      setTermsError(problem);
      return;
    }
    // The membership stands as it is until they accept.
    setTermsEditFor(null);
    setRequestsKey((n) => n + 1);
  };

  /** Left standing by a later save that took nobody off: it is still to do. */
  const noteNotEmailed = (code: string, names?: string[]) => {
    const note = notEmailedText(code, names);
    if (note) setNotEmailed(note);
  };

  const handleDeleteReg = async (reg: Registration) => {
    setDeletingRegId(reg.id);
    const res = await fetch(`${regsUrl}/${reg.id}`, { method: 'DELETE' });
    // A show's list answers with nothing: it takes nobody else's off.
    const answer = await res.json().catch(() => null);
    setDeletingRegId(null);
    if (res.ok || res.status === 204) {
      commitRegs((held) => held.filter((r) => r.id !== reg.id));
      noteNotEmailed(reg.association_code, answer?.not_emailed);
    }
    setConfirmDeleteRegId(null);
  };

  /**
   * Write part of a membership, and put the row that comes back in its place.
   * Matched on the association, which is unique on either list: a show's
   * registration answers with its own row, whose id is not the profile row the
   * screen was prefilled with. Answers what went wrong, or null.
   */
  const patchReg = async (reg: Registration, body: object, failed: string): Promise<string | null> => {
    const res = await fetch(`${regsUrl}/${reg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return typeof err.detail === 'string' ? err.detail : failed;
    }
    const { not_emailed, ...updated }: Registration & { not_emailed?: string[] } = await res.json();
    commitRegs((held) => held.map((r) => (r.association_id === updated.association_id ? updated : r)));
    noteNotEmailed(updated.association_code, not_emailed);
    return null;
  };

  const openTermsEdit = (reg: Registration) => {
    setTermsDraft({
      membership_type_id: reg.membership_type_id ?? '',
      member_number: reg.member_number ?? '',
      expires_at: reg.expires_at ?? '',
      is_life: !!reg.is_life,
      is_joint: !!reg.is_joint,
      is_joint_primary: !!reg.is_joint_primary,
    });
    setTermsEditFor(reg.id);
    setTermsError(null);
  };

  const handleSaveTerms = async (reg: Registration) => {
    if (givesNumbers(bodyOf(reg.association_id)) && !termsDraft.member_number.trim()) {
      setTermsError(`Enter the ${reg.association_code} membership ID.`);
      return;
    }
    if ((isBreed(reg) || termsDraft.is_joint_primary) && !termsDraft.expires_at && !termsDraft.is_life && !termsDraft.is_joint) {
      setTermsError(`Give the ${reg.association_code} membership’s expiry date.`);
      return;
    }
    setSavingTermsFor(reg.id);
    setTermsError(null);
    const problem = await patchReg(
      reg,
      {
        membership_type_id: termsDraft.membership_type_id || null,
        member_number: termsDraft.member_number.trim() || null,
        is_joint: termsDraft.is_joint,
        is_joint_primary: termsDraft.is_joint_primary,
        // Life clears the date; a date ends a life membership (migration 232).
        is_life: termsDraft.is_life,
        expires_at: termsDraft.is_life ? null : termsDraft.expires_at || null,
      },
      'Failed to save the membership.',
    );
    setSavingTermsFor(null);
    if (problem) setTermsError(problem);
    else setTermsEditFor(null);
  };

  /** The switches and boxes of a membership on file. Not on a show's copy,
   *  which changes nobody's profile. */
  const changeTerms = (reg: Registration, next: MembershipDraft) => {
    const stopsBeingPrimary = termsDraft.is_joint_primary && !next.is_joint_primary;
    if (stopsBeingPrimary && !registrationsUrl && joinedNames(reg).length > 0) setLeaving({ reg, next });
    else setTermsDraft(next);
  };

  /** OK on the warning takes them off there and then, not at the next Save: the
   *  form may go on to ask another primary member, which saves nothing. */
  const removeJointMembers = async () => {
    if (!leaving) return;
    setRemovingMembers(true);
    setTermsError(null);
    const problem = await patchReg(
      leaving.reg,
      { is_joint: false, is_joint_primary: false, remove_joint_members: true },
      'Failed to remove the joint members.',
    ).catch(() => 'Failed to remove the joint members.');
    setRemovingMembers(false);
    setLeaving(null);
    if (problem) setTermsError(problem);
    else setTermsDraft(leaving.next);
  };

  const saveCard = (reg: Registration, card: RiderCardBody | null) =>
    patchReg(reg, { rider_card: card }, `Failed to save the ${eligibilityName(reg)}.`);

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

  const cancelAdd = (
    <button type="button" onClick={closeAdd}
      className="px-3 py-2 rounded text-sm border"
      style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
      Cancel
    </button>
  );
  const cancelTerms = (
    <button type="button" onClick={() => { setTermsEditFor(null); setTermsError(null); }}
      className="px-3 py-1.5 rounded text-xs border"
      style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
      Cancel
    </button>
  );

  const leavingNames = leaving ? joinedNames(leaving.reg) : [];

  return (
    <div className="space-y-3">
      {leaving && (
        <ConfirmDialog
          title={`Remove the joint member${leavingNames.length === 1 ? '' : 's'}?`}
          message={
            `${listNames(leavingNames)} ${leavingNames.length === 1 ? 'is' : 'are'} on this ${leaving.reg.association_code} `
            + `membership. If you press OK, it is removed from their GaitDesk ${leavingNames.length === 1 ? 'account' : 'accounts'} `
            + `right away, with any ${eligibilityName(leaving.reg)} on it, and they get an email. To be on it again, `
            + 'they would have to send a new request.'
          }
          confirmLabel="OK"
          destructive
          confirming={removingMembers}
          onConfirm={removeJointMembers}
          onCancel={() => setLeaving(null)}
        />
      )}
      {notEmailed && (
        <p role="status" className="text-sm" style={{ color: 'var(--warning)' }}>{notEmailed}</p>
      )}
      <JointRequests
        exhibitorId={exhibitorId}
        refreshKey={requestsKey}
        showReceived={!registrationsUrl}
        canAnswer={subject.kind === 'self'}
        onAccepted={(accepted) => {
          const updated = accepted as Registration;
          commitRegs((held) => held.map((r) => (r.association_id === updated.association_id ? updated : r)));
        }}
      />
      {/* What is on file, and the one way to add another: a button, whose form
          opens here at the top, so however long the list it is in sight. */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          {regs.length === 0
            ? 'No memberships on file.'
            : `${regs.length} membership${regs.length === 1 ? '' : 's'} on file`}
        </p>
        {loaded && !adding && (
          availableAssociations.length > 0 ? (
            <button
              type="button"
              onClick={openAdd}
              className="px-3 py-1.5 rounded text-sm font-medium"
              style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
            >
              Add Membership
            </button>
          ) : regs.length > 0 && (
            <span className="text-xs" style={{ color: 'var(--muted)' }}>
              Every association has a membership on file.
            </span>
          )
        )}
      </div>

      {adding && (
        <div className="rounded-lg border p-3 space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <select ref={pickRef} value={newReg.association_id}
              aria-label="Association or club"
              onChange={(e) => {
                // Another body is another membership, so nothing carries over.
                // One whose memberships all end December 31 starts the date
                // there (migration 232), and one whose memberships are all for
                // life starts with Life ticked (238), except a saddle club,
                // which is offered no Life; any date typed is the one kept.
                const body = bodyOf(e.target.value);
                setNewReg({
                  ...BLANK_NEW,
                  association_id: e.target.value,
                  expires_at: startingExpiry(body?.membership_term, today),
                  is_life: body?.association_type !== 'saddle_club' && startsLife(body?.membership_term),
                });
                setAddError(null);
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
          {/* The rest once the body is known, which is what decides it: the
              types it sells, whether it needs a number and a date, and its
              rider cards. */}
          {selectedAssociation && (
            <>
              <MembershipFields
                key={selectedAssociation.id}
                id="new-membership"
                code={selectedAssociation.code}
                types={selectedTypes}
                term={selectedAssociation.membership_term}
                numbered={givesNumbers(selectedAssociation)}
                required={expiryRequired}
                offerLife={!clubOnly}
                draft={newReg}
                onChange={(terms) => setNewReg((p) => ({ ...p, ...terms }))}
              />

              {/* Its boxes are open from the start, so nobody has to go looking
                  for where a card is given; left alone, it is no card. */}
              {!clubOnly && asksCard(selectedAssociation) && (
                <div className="border-t pt-3" style={{ borderColor: 'var(--bg-subtle)' }}>
                  <RiderCardFields
                    id="new-card"
                    called={eligibilityName(selectedAssociation)}
                    classLevels={selectedAssociation.class_levels}
                    listed={selectedCards}
                    membership={{ expires_at: newReg.expires_at || null, is_life: newReg.is_life }}
                    draft={newReg.card}
                    today={today}
                    onChange={(card) => setNewReg((p) => ({ ...p, card }))}
                  />
                </div>
              )}
            </>
          )}
          {addError && <p className="text-red-600 text-sm">{addError}</p>}
          {selectedAssociation && newReg.is_joint && (
            <JointRequestAction
              exhibitorId={exhibitorId}
              associationId={selectedAssociation.id}
              code={selectedAssociation.code}
              number={newReg.member_number}
              saving={saving}
              onRequest={handleRequestNew}
              onSave={handleAddReg}
              cancel={cancelAdd}
            />
          )}
          {!(selectedAssociation && newReg.is_joint) && (
            <div className="flex flex-wrap gap-2">
              {selectedAssociation && (
                <button onClick={handleAddReg} disabled={saving}
                  className="px-3 py-2 rounded text-sm font-medium disabled:opacity-50"
                  style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}>
                  {saving ? 'Saving…' : 'Save membership'}
                </button>
              )}
              {cancelAdd}
            </div>
          )}
        </div>
      )}

      {regs.length > 0 && (
        <ul className="space-y-3">
          {regs.map((reg) => {
            const cert = certificates.find(
              (d) => d.association_id === reg.association_id && d.document_type === 'MEMBERSHIP_CARD'
            ) ?? null;
            const status = cert ? certStatus(cert.expiry_date) : null;
            const isUploadOpen = uploadOpenFor === reg.association_id;
            const state = standing(reg.expires_at, !!reg.is_life, today);
            // A joint member's date is the primary member's to know.
            const expiryMissing = state === 'unknown' && !reg.is_joint && (isBreed(reg) || !!reg.is_joint_primary);
            const jointKind = reg.is_joint ? 'Joint membership' : reg.is_joint_primary ? 'Joint membership, primary member' : null;
            const kind = jointKind ?? reg.membership_type;
            const linked = jointText(reg);
            // Who loses it too when it is removed; nobody, off a show's list.
            const goneToo = registrationsUrl ? [] : joinedNames(reg);
            const body = bodyOf(reg.association_id);
            const isOpen = openFor.has(reg.association_id);
            // Folded, a card is named, and said to need renewing when it does.
            const heldCard = isSaddleClub(reg) ? null : reg.rider_card ?? null;
            const cardState = heldCard ? standing(heldCard.ends_on, heldCard.is_life, today) : null;
            const cardNote = cardState === 'expired' ? ', expired' : cardState === 'soon' ? ', expires soon' : '';

            return (
              <li key={reg.id} className="rounded-lg border p-3 space-y-2" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--background)' }}>
                {/* Its title opens and folds it, as a folding section's does. */}
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleOpen(reg)}
                  className="w-full flex items-start justify-between gap-3 text-left"
                >
                  {/* Spaces, not margins alone, between the parts: the button's
                      name is read from its text, and margins read as nothing. */}
                  <span>
                    <span className="font-mono text-sm font-semibold mr-1" style={{ color: 'var(--accent)' }}>
                      {reg.association_code}
                    </span>{' '}
                    <span className="text-sm" style={{ color: 'var(--foreground)' }}>{reg.member_number || 'Member'}</span>{' '}
                    <span className="text-xs ml-1" style={{ color: 'var(--muted)' }}>({reg.association_name})</span>
                  </span>
                  <span aria-hidden="true" className="text-xs shrink-0 pt-0.5" style={{ color: 'var(--accent)' }}>
                    {`${tapOrClick('tap')} to ${isOpen ? 'hide' : 'show'}`}
                  </span>
                </button>

                {!isOpen && (
                  <p className="text-xs">
                    {kind && (
                      <span style={{ color: 'var(--foreground)' }}>{kind}{' · '}</span>
                    )}
                    <span style={{ color: expiryMissing ? 'var(--error)' : STANDING_COLOR[state] }}>
                      {membershipText(reg, state, expiryMissing)}
                    </span>
                    {heldCard && cardState && (
                      <span style={{ color: cardNote ? STANDING_COLOR[cardState] : 'var(--foreground)' }}>
                        {' · '}{eligibilityName(reg)}: {heldCard.name}{cardNote}
                      </span>
                    )}
                  </p>
                )}
                {/* Who else is on it (migration 246), folded too: nobody
                    should have to open it to see whose membership it is. */}
                {!isOpen && linked && (
                  <p className="text-xs" style={{ color: 'var(--foreground)' }}>{linked}</p>
                )}

                {isOpen && (
                  <>
                    {/* The base membership: its type, and when it lapses. Kept
                        apart from the rider card below, which runs out on a day of
                        its own, and from the certificate line, which is whether a
                        scan of the card is on file: a current membership with no
                        scan is a perfectly ordinary situation. */}
                    <div className="border-t pt-2" style={{ borderColor: 'var(--bg-subtle)' }}>
                      {termsEditFor === reg.id ? (
                        <>
                          <MembershipFields
                            id={`membership-${reg.id}`}
                            code={reg.association_code}
                            types={body?.membership_types ?? []}
                            term={body?.membership_term}
                            numbered={givesNumbers(body)}
                            required={isBreed(reg)}
                            offerLife={!isSaddleClub(reg) || termsDraft.is_life}
                            draft={termsDraft}
                            onChange={(next) => changeTerms(reg, next)}
                            small
                            actions={!termsDraft.is_joint && (
                              <>
                                <button onClick={() => handleSaveTerms(reg)} disabled={savingTermsFor === reg.id}
                                  className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
                                  style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}>
                                  {savingTermsFor === reg.id ? 'Saving…' : 'Save'}
                                </button>
                                {cancelTerms}
                              </>
                            )}
                          />
                          {termsDraft.is_joint && (
                            <JointRequestAction
                              exhibitorId={exhibitorId}
                              associationId={reg.association_id}
                              code={reg.association_code}
                              number={termsDraft.member_number}
                              saving={savingTermsFor === reg.id}
                              onRequest={() => handleRequestChange(reg)}
                              onSave={() => handleSaveTerms(reg)}
                              cancel={cancelTerms}
                              small
                            />
                          )}
                          {termsError && <p className="text-red-600 text-xs mt-1">{termsError}</p>}
                        </>
                      ) : (
                        <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                          <span>
                            <span className="font-medium" style={{ color: 'var(--foreground)' }}>
                              {jointKind
                                ? [jointKind, reg.membership_type].filter(Boolean).join(' · ')
                                : reg.membership_type ? `${reg.membership_type} membership` : 'Membership'}
                            </span>
                            <span style={{ color: expiryMissing ? 'var(--error)' : STANDING_COLOR[state] }}>
                              {' · '}{membershipText(reg, state, expiryMissing)}
                            </span>
                          </span>
                          <button
                            onClick={() => openTermsEdit(reg)}
                            className="font-medium hover:underline"
                            style={{ color: expiryMissing ? 'var(--error)' : 'var(--accent)' }}
                            aria-label={expiryMissing
                              ? `Add expiry to the ${reg.association_code} membership`
                              : `Change the ${reg.association_code} membership`}
                            title={expiryMissing
                              ? `The ${reg.association_code} membership has to be current on the day of the show, so the office needs its expiry date`
                              : 'Change its ID, its type, or when it lapses'}
                          >
                            {expiryMissing ? 'Add expiry' : 'Change'}
                          </button>
                        </div>
                      )}
                      {linked && termsEditFor !== reg.id && (
                        <p className="text-xs mt-1" style={{ color: 'var(--foreground)' }}>{linked}</p>
                      )}
                    </div>

                    {!isSaddleClub(reg) && asksCard(body, reg.rider_card) && (
                      <div className="border-t pt-2" style={{ borderColor: 'var(--bg-subtle)' }}>
                        <RiderCard
                          id={`card-${reg.id}`}
                          code={reg.association_code}
                          called={eligibilityName(reg)}
                          classLevels={body?.class_levels}
                          held={reg.rider_card ?? null}
                          listed={body?.cards ?? []}
                          membership={{ expires_at: reg.expires_at, is_life: !!reg.is_life }}
                          today={today}
                          colors={STANDING_COLOR}
                          onSave={(card) => saveCard(reg, card)}
                        />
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

                      <div className="border-t pt-2 flex justify-end" style={{ borderColor: 'var(--bg-subtle)' }}>
                        {confirmDeleteRegId === reg.id ? (
                          <span className="flex items-center gap-2">
                            <span className="text-xs" style={{ color: 'var(--text-deep)' }}>
                              Remove this membership?
                              {goneToo.length > 0 && (
                                ` ${listNames(goneToo)} ${goneToo.length === 1 ? 'is on it, so it comes off their account' : 'are on it, so it comes off their accounts'} too, and they get an email.`
                              )}
                            </span>
                            <button onClick={() => handleDeleteReg(reg)} disabled={deletingRegId === reg.id}
                              className="text-xs text-red-600 hover:text-red-800 disabled:opacity-50">
                              {deletingRegId === reg.id ? 'Removing…' : 'Yes'}
                            </button>
                            <button onClick={() => setConfirmDeleteRegId(null)}
                              className="text-xs hover:underline" style={{ color: 'var(--muted)' }}>Cancel</button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmDeleteRegId(reg.id)}
                            aria-label={`Remove the ${reg.association_code} membership`}
                            className="text-xs text-red-600 hover:text-red-800">Remove</button>
                        )}
                      </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
