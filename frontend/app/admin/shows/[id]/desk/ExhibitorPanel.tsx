'use client';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useId, useState } from 'react';
import AddEntryForm from './AddEntryForm';
import BookingsSection from './BookingsSection';
import CheckoutSection from './CheckoutSection';
import ClassEligibilityRow from './ClassEligibilityRow';
import { tieText } from '@/lib/horse-relationships';
import CheckRow, { type VerificationKind } from './CheckRow';
import ContactForm, { type ContactValues } from './ContactForm';
import DeskStallGroup from './DeskStallGroup';
import DocumentViewer from './DocumentViewer';
import { UnenrolledFuturityRow, WithdrawFuturityButton } from './FuturityEnrollment';
import HealthCheckRow from './HealthCheckRow';
import HorseBackNumbers from './HorseBackNumbers';
import { rowFrame, ToDo } from './NeedsAction';
import StaffAddHorseForm, { type AssociationOption, type LookupOption } from './StaffAddHorseForm';
import WaiverRow from './WaiverRow';
import {
  alsoReleasedIfRemoved,
  COLORS,
  detailsHidden,
  futurityEnrollment,
  futurityForClass,
  healthAlerts,
  nextFreeBackNumber,
  numbersHorses,
  onlineSignup,
  paperworkToDo,
  unenrolledFuturityHorses,
} from './types';
import type { Desk, DeskEntry, DeskExhibitor, ExhibitorContact } from './types';
import TeamEditor, { type SeatClubChoices, type TeamCandidate, type TeamHorseOption } from '@/components/TeamEditor';
import RiderClubs from '@/components/RiderClubs';
import { errorMessage } from '@/lib/api-error';
import { formatMoney } from '@/lib/financials';
import { isTeamClass, riderLabel, teamShortLabel, teamSizeLabel, type TeamSeat } from '@/lib/teams';
import { classPrice } from '@/lib/fee-units';
import { classLinePrice, classPriceArithmetic, classPriceName, type BillClassLine } from '@/lib/my-shows';
import { stallCheckText } from '@/lib/stall-periods';
import { answerLine, type ShowLevelAnswer } from '@/lib/levels';
import { eligibilityName } from '@/lib/membership-cards';

/** The subject of a paperwork sign-off, as the backend wants it posted. */
type Subject = {
  kind: VerificationKind | 'class_eligibility';
  horse_id?: string;
  exhibitor_id?: string;
  association_id?: string | null;
  document_type?: string;
  /** The classes on screen, so one entered meanwhile is not signed off unseen.
   *  Not part of what identifies the check. */
  class_ids?: string[];
};

function subjectKey(s: Subject): string {
  return [
    s.kind,
    s.horse_id ?? '',
    s.exhibitor_id ?? '',
    s.association_id ?? '',
    s.document_type ?? '',
  ].join('|');
}

/** The DOM id of one check's row, so a warning at the top of the panel can
 *  scroll to the thing it is warning about. Derived from the subject rather
 *  than an index: the roster reloads after every save and a positional id
 *  would point at a different row afterwards. */
function anchorFor(s: Subject): string {
  return `desk-check-${subjectKey(s)}`;
}

/** The id of the Paperwork section, for a jump with no single row to land on. */
const PAPERWORK_SECTION_ID = 'desk-section-paperwork';
const CONTACT_SECTION_ID = 'desk-section-contact';
const EMERGENCY_CONTACT_ID = 'desk-check-emergency-contact';

function waiverAnchor(waiverId: string): string {
  return `desk-check-waiver-${waiverId}`;
}

/** Which uploaded document backs each kind of check, so "View" on a row opens
 *  the right paper. Age and registration both come off the same one. */
const REGISTRATION_PAPERS = 'REGISTRATION';

/** Which document a horse card currently has open, if any. */
type OpenDocument = { horseId: string; documentType: string; title: string };

function backendMessage(detail: unknown, fallback: string): string {
  if (typeof detail === 'string') return detail;
  return (detail as { message?: string } | null)?.message ?? fallback;
}

/** What makes up a class row's fee, for its tooltip — "$0.00 class fee + $5.00
 *  APHA Fee". Undefined when the class's own fee is the whole of it, so a plain
 *  row carries no tooltip restating the number beside it. */
function classFeeBreakdown(line: BillClassLine): string | undefined {
  // A class an All Day fee covered (migration 186) charges no entry fee of its
  // own; the tooltip says what it would have been and where it went.
  if (line.all_day_fee_id != null) {
    const parts = [
      `${classLinePrice(line)} class fee, covered by ${line.all_day_label ?? 'the All Day fee'}`,
    ];
    if (line.sanction_cents > 0) parts.push(`${formatMoney(line.sanction_cents)} club sanction`);
    for (const charge of line.charges ?? []) parts.push(`${formatMoney(charge.cents)} ${charge.label}`);
    return parts.join(' + ');
  }
  const parts = [`${classLinePrice(line)} class fee`];
  if (line.sanction_cents > 0) parts.push(`${formatMoney(line.sanction_cents)} club sanction`);
  for (const charge of line.charges ?? []) parts.push(`${formatMoney(charge.cents)} ${charge.label}`);
  return parts.length > 1 || line.priced_once || line.price_judge_count != null ? parts.join(' + ') : undefined;
}

/** Which panel sections staff have folded away. Remembered in this browser
 *  across exhibitors and visits: the desk is one screen worked all day, and
 *  somebody who only ever takes entries should not have to fold Paperwork away
 *  again for every person in the queue. */
const COLLAPSED_SECTIONS_KEY = 'gaitdesk.desk.collapsedSections';

function useCollapsedSections() {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(COLLAPSED_SECTIONS_KEY);
      if (raw) setCollapsed(new Set(JSON.parse(raw) as string[]));
    } catch {
      // Storage blocked or unreadable: every section starts open.
    }
  }, []);

  const write = (next: Set<string>) => {
    try {
      window.localStorage.setItem(COLLAPSED_SECTIONS_KEY, JSON.stringify(Array.from(next)));
    } catch {
      // Not remembered, but still folded for this visit.
    }
    return next;
  };

  const toggle = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return write(next);
    });
  }, []);

  // Open a section without knowing whether it was folded. Used by the jump
  // links at the top of the panel: sending somebody to a check inside a section
  // they folded away last Tuesday would scroll to nothing.
  const expand = useCallback((key: string) => {
    setCollapsed((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return write(next);
    });
  }, []);

  return { collapsed, toggle, expand };
}

/**
 * Scroll one row into view and ring it briefly.
 *
 * The desk panel is long enough that opening the Paperwork section is not the
 * same as showing somebody the check they clicked for — on a laptop at the
 * counter the row they want is often still below the fold. The ring is what
 * says "this one", since a scroll on its own leaves the eye hunting.
 *
 * Keyed on an object rather than the id so clicking the same warning twice
 * fires again; with a bare string the second press is a no-op dependency.
 */
function useRevealRow(target: { id: string; nonce: number } | null) {
  useEffect(() => {
    if (!target) return;
    const el = document.getElementById(target.id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Inline rather than a class: the colour is a token either way, and this
    // is a transient state no stylesheet needs to know about.
    el.style.outline = '2px solid var(--accent)';
    el.style.outlineOffset = '3px';
    el.style.borderRadius = '4px';
    const timer = setTimeout(() => {
      el.style.outline = '';
      el.style.outlineOffset = '';
      el.style.borderRadius = '';
    }, 2000);
    return () => clearTimeout(timer);
  }, [target]);
}

function Section({
  id,
  title,
  hint,
  badge,
  collapsed,
  onToggle,
  children,
}: {
  /** Scroll target for the jump links, when the section itself is the answer
   *  and no single row inside it is. */
  id?: string;
  title: string;
  hint?: string;
  badge?: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const bodyId = useId();
  return (
    <section id={id} className="rounded-lg border p-4" style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}>
      <div className={`flex items-baseline justify-between gap-3 ${collapsed ? '' : 'mb-2'}`}>
        <h3 className="text-sm font-bold uppercase tracking-wide" style={{ color: COLORS.accent }}>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            className="flex items-center gap-1.5 uppercase tracking-wide hover:underline"
          >
            <span
              aria-hidden
              className="inline-block text-xs transition-transform"
              style={{ transform: collapsed ? 'rotate(-90deg)' : undefined }}
            >
              ▾
            </span>
            {title}
          </button>
        </h3>
        {/* The badge stays up when folded — "3 to check" is the reason to open
            the section again. */}
        {badge}
      </div>
      {/* Hidden rather than unmounted, so a half-filled entry form survives
          being folded away and opened again. */}
      <div id={bodyId} hidden={collapsed}>
        {hint && <p className="text-xs mb-3" style={{ color: COLORS.muted }}>{hint}</p>}
        {children}
      </div>
    </section>
  );
}

/** The postal address as it would be written on an envelope. Joined here rather
 *  than on the backend for the same reason `coatDescription()` joins a colour
 *  and a pattern in the browser: the parts are the stored fact, and one line of
 *  them is a rendering. */
function addressLines(contact: ExhibitorContact): string[] {
  const lines: string[] = [];
  if (contact.address) lines.push(contact.address);
  const town = [contact.city, contact.state].filter(Boolean).join(', ');
  const lastLine = [town, contact.zip].filter(Boolean).join(' ').trim();
  if (lastLine) lines.push(lastLine);
  return lines;
}

/** One labelled line of the contact block. */
/** A date of birth, "Apr 3, 2012": a date alone, read in no time zone. */
function bornOn(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function ContactLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <span
        className="text-xs uppercase tracking-wide w-16 shrink-0"
        style={{ color: COLORS.muted }}
      >
        {label}
      </span>
      <span className="text-sm" style={{ color: COLORS.text }}>
        {children}
      </span>
    </div>
  );
}

/**
 * How to reach this exhibitor away from the counter.
 *
 * The read view. The office types the details in or corrects them with
 * `ContactForm`, which writes this show's copy the way the emergency contact
 * does — `PATCH /exhibitors/{id}` is ADMIN-or-self, so it has an endpoint of
 * its own.
 *
 * The addresses are `mailto:` and `tel:` links because the reason to open this
 * section is to send something or ring somebody, and retyping an address off a
 * screen is how it gets sent to the wrong person.
 */
function ContactDetails({
  contact,
  name,
}: {
  /** Undefined only against a desk payload cached from before this shipped —
   *  the service worker serves one often enough to be worth not crashing on. */
  contact: ExhibitorContact | undefined;
  name: string;
}) {
  // Not a way to reach them, so not in `has_any`, but where the office looks
  // for it: a division's rider ages are checked against it.
  const born = contact?.date_of_birth ? <ContactLine label="Born">{bornOn(contact.date_of_birth)}</ContactLine> : null;

  if (!contact?.has_any) {
    return (
      <div className="space-y-1.5">
        <p className="text-sm" style={{ color: COLORS.muted }}>
          No email, telephone number or address on file. None of it is required.
        </p>
        {born}
      </div>
    );
  }

  const lines = addressLines(contact);

  return (
    <div className="space-y-1.5">
      {contact.email && (
        <ContactLine label="Email">
          <a
            href={`mailto:${contact.email}`}
            className="hover:underline break-all"
            style={{ color: COLORS.accent }}
          >
            {contact.email}
          </a>
          {contact.email_source === 'office' && (
            <span
              className="text-xs ml-2"
              style={{ color: COLORS.muted }}
              title="This record has no account. The address is what the office wrote down, so nobody has confirmed it reaches them."
            >
              from their entry blank
            </span>
          )}
        </ContactLine>
      )}

      {/* Only ever a *second* address, and only when it differs from the
          account's — either the better one or a typo, and both are worth a
          glance before somebody sends a bill to the wrong inbox. */}
      {contact.office_email && (
        <ContactLine label="Also">
          <a
            href={`mailto:${contact.office_email}`}
            className="hover:underline break-all"
            style={{ color: COLORS.accent }}
          >
            {contact.office_email}
          </a>
          <span
            className="text-xs ml-2"
            style={{ color: COLORS.muted }}
            title="The office wrote this one down at a desk; the address above is the one they sign in with."
          >
            on the entry blank
          </span>
        </ContactLine>
      )}

      {contact.phone && (
        <ContactLine label="Phone">
          <a href={`tel:${contact.phone}`} className="hover:underline" style={{ color: COLORS.accent }}>
            {contact.phone}
          </a>
        </ContactLine>
      )}

      {lines.length > 0 && (
        <ContactLine label="Address">
          <span className="whitespace-pre-line">{lines.join('\n')}</span>
        </ContactLine>
      )}

      {(contact.guardian_name || contact.guardian_phone) && (
        <ContactLine label="Guardian">
          {contact.guardian_name}
          {contact.guardian_phone && (
            <>
              {contact.guardian_name ? ' · ' : ''}
              <a
                href={`tel:${contact.guardian_phone}`}
                className="hover:underline"
                style={{ color: COLORS.accent }}
              >
                {contact.guardian_phone}
              </a>
            </>
          )}
        </ContactLine>
      )}

      {born}

      <p className="text-xs pt-1" style={{ color: COLORS.muted }}>
        {name}&rsquo;s details as this show holds them. The emergency contact is in Paperwork
        above, where the desk chases it.
      </p>
    </div>
  );
}

export default function ExhibitorPanel({
  showId,
  desk,
  exhibitor,
  associations,
  breeds,
  colors,
  patterns,
  onChanged,
  onRemoved,
  openAddHorse = false,
}: {
  showId: string;
  desk: Desk;
  exhibitor: DeskExhibitor;
  associations: AssociationOption[];
  breeds: LookupOption[];
  colors: LookupOption[];
  patterns: LookupOption[];
  /** Open with the add-a-horse form already showing. Set when a walk-up was
   *  just typed in at the roster column and said they have a horse to enter —
   *  the form is rendered here rather than there because here it has the width
   *  for its two-column grid. */
  openAddHorse?: boolean;
  /** Re-reads the whole desk. Every mutation goes through the endpoint that
   *  already owned that job, so the authoritative state is always the reload. */
  onChanged: () => Promise<void>;
  onRemoved: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const [backNumber, setBackNumber] = useState(exhibitor.back_number?.toString() ?? '');
  const [addingHorse, setAddingHorse] = useState(openAddHorse);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  // The entry form owns the exhibitor's horse list. Adding a horse further down
  // this panel has to make it reappear in the picker above, and bumping this
  // remounts the form so it refetches — the horse is added precisely because
  // somebody is about to enter it.
  const [horseListVersion, setHorseListVersion] = useState(0);
  // One document open at a time, across the whole panel. The desk has a queue
  // behind it and a screen full of open scans is worse than none.
  const [openDocument, setOpenDocument] = useState<OpenDocument | null>(null);
  // Taking an emergency contact over the counter. Pre-filled from what this
  // show holds so editing an existing one is a deliberate change rather than a
  // retype — and so half a contact (a name with no number) is finished rather
  // than typed again.
  const [editingContact, setEditingContact] = useState(false);
  const [contactName, setContactName] = useState(exhibitor.emergency_contact?.name ?? '');
  const [contactPhone, setContactPhone] = useState(exhibitor.emergency_contact?.phone ?? '');
  // Typing in how to reach them (email, phone, address, guardian) — optional,
  // and closed until somebody asks for it, unlike the emergency contact above,
  // which the desk chases.
  const [editingDetails, setEditingDetails] = useState(false);
  const { collapsed, toggle, expand } = useCollapsedSections();

  // Which card and papers sign-offs this show's office does (Paperwork setup,
  // migration 160). The backend builds no rows for one that is off; these say
  // so, so an empty list is not read as "nothing on file".
  const checksMemberships = desk.requires_membership_card_check ?? true;
  const checksAge = desk.requires_horse_age_check ?? true;
  const checksPapers = desk.requires_registration_papers_check ?? true;

  // The Paperwork section folds itself away once this exhibitor is in good
  // standing, and opens again the moment something needs doing — it is the
  // longest section on the panel, and for most people in the queue there is
  // nothing in it to do. Not remembered per browser like the other sections:
  // what decides it is this person's paperwork, not the office's habit. A press
  // on its heading overrides that for this exhibitor until the answer changes.
  // An exhibitor with no horse entered stays open, because "+ Add a horse" lives
  // in it and that is what the class picker sends staff looking for.
  const hidden = detailsHidden(exhibitor);
  const toDo = paperworkToDo(exhibitor, desk.requires_physical_document_check);
  // Classes starts folded for every exhibitor, at the show office's request,
  // and is not remembered across them: the panel is rebuilt for each person
  // (keyed in DeskClient), and a desk reload after a save does not fold it
  // again under somebody mid-entry. Adding a horse opens it — the horse is
  // added to be entered.
  const [classesOpen, setClassesOpen] = useState(false);
  const paperworkDone = toDo === 0 && exhibitor.horses.length > 0;
  const [paperworkFolded, setPaperworkFolded] = useState<boolean | null>(null);
  useEffect(() => {
    setPaperworkFolded(null);
  }, [exhibitor.exhibitor_id, paperworkDone]);
  const paperworkCollapsed = !addingHorse && (paperworkFolded ?? paperworkDone);

  // Where a jump link is sending the eye. Set by the warnings at the top of the
  // panel; cleared by nothing, because the ring times itself out.
  const [revealing, setRevealing] = useState<{ id: string; nonce: number } | null>(null);
  useRevealRow(revealing);

  /** Open the section a check lives in, then scroll to the check itself.
   *  Both in one press: a warning that only unfolded the section would leave
   *  staff scanning a long panel for the row it was talking about. */
  const jumpTo = useCallback(
    (sectionKey: string, anchorId: string) => {
      if (sectionKey === 'paperwork') setPaperworkFolded(false);
      else expand(sectionKey);
      setRevealing({ id: anchorId, nonce: Date.now() });
    },
    [expand],
  );

  useEffect(() => {
    setBackNumber(exhibitor.back_number?.toString() ?? '');
    setConfirmRemove(false);
    setError(null);
    setOpenDocument(null);
  }, [exhibitor.exhibitor_id, exhibitor.back_number]);

  useEffect(() => {
    setEditingContact(false);
    setEditingDetails(false);
    setContactName(exhibitor.emergency_contact?.name ?? '');
    setContactPhone(exhibitor.emergency_contact?.phone ?? '');
    // Only on a change of person: re-seeding on every reload would wipe a
    // contact being typed in while another row on the panel saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exhibitor.exhibitor_id]);

  const toggleDocument = (next: OpenDocument) =>
    setOpenDocument((current) =>
      current && current.horseId === next.horseId && current.documentType === next.documentType
        ? null
        : next,
    );

  /** Runs one mutation, then re-reads the desk. Failures surface the backend's
   *  own message — association validation and the duplicate-entry rules say
   *  something useful and there is no point replacing that with "failed". */
  const run = async (key: string, fn: () => Promise<Response>, fallback: string): Promise<boolean> => {
    setBusy((prev) => new Set(prev).add(key));
    setError(null);
    try {
      const res = await fn();
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({}));
        setError(backendMessage(body?.detail ?? body?.error, fallback));
        return false;
      }
      await onChanged();
      return true;
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const saveBackNumber = (value: string = backNumber) =>
    run(
      'back-number',
      () =>
        fetch('/api/back-numbers', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            showId,
            assignments: [
              {
                exhibitor_id: exhibitor.exhibitor_id,
                back_number: value.trim() === '' ? null : parseInt(value, 10),
              },
            ],
          }),
        }),
      'Could not save that back number.',
    );

  const assignNextFree = () => {
    const next = String(nextFreeBackNumber(desk, exhibitor.exhibitor_id));
    setBackNumber(next);
    return saveBackNumber(next);
  };

  const removeEntry = (entryId: string, classId: string) =>
    run(
      `entry-${entryId}`,
      () => fetch(`/api/entries/${entryId}?showId=${showId}&classId=${classId}`, { method: 'DELETE' }),
      'Could not remove that entry.',
    );

  // ── Teams (migration 192) ─────────────────────────────────────────────────
  // Which of this exhibitor's team entries has its editor open, if any.
  const [editingTeam, setEditingTeam] = useState<string | null>(null);
  useEffect(() => setEditingTeam(null), [exhibitor.exhibitor_id]);

  /** Riders who could join a team, from the desk's own roster: anybody at the
   *  show and not cancelled, which is the backend's rule (`teams.at_show`). */
  const findTeammates = async (query: string): Promise<TeamCandidate[]> => {
    const needle = query.trim().toLowerCase();
    return desk.exhibitors
      .filter(
        (e) =>
          e.show_entry_id &&
          !e.cancelled_at &&
          e.exhibitor_id !== exhibitor.exhibitor_id &&
          e.exhibitor_name.toLowerCase().includes(needle),
      )
      .slice(0, 20)
      .map((e) => ({ exhibitor_id: e.exhibitor_id, full_name: e.exhibitor_name }));
  };

  /** A rider's declared clubs, for a team seat's "rides for" (migration 193). */
  const clubChoices = (exhibitorId: string): SeatClubChoices | null => {
    const clubs = desk.exhibitors.find((e) => e.exhibitor_id === exhibitorId)?.clubs;
    if (!clubs) return null;
    const names = new Map(clubs.held.map((c) => [c.id, c.name]));
    return {
      primaryId: clubs.primary_id,
      clubs: clubs.club_ids.map((id) => ({ id, name: names.get(id) ?? 'Club' })),
    };
  };

  const saveClubs = async (clubIds: string[], primaryId: string | null): Promise<string | null> => {
    const res = await fetch(`/api/shows/${showId}/desk/exhibitors/${exhibitor.exhibitor_id}/clubs`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ club_ids: clubIds, primary_id: primaryId }),
    });
    if (!res.ok) return errorMessage(await res.json().catch(() => null), 'Could not save the club.');
    await onChanged();
    return null;
  };

  const teammateHorses = async (exhibitorId: string): Promise<TeamHorseOption[]> =>
    (desk.exhibitors.find((e) => e.exhibitor_id === exhibitorId)?.horses ?? []).map((h) => ({
      id: h.horse_id,
      name: h.horse_name,
    }));

  const saveTeam = async (entry: DeskEntry, seats: TeamSeat[], entrantClubId: string | null): Promise<string | null> => {
    const res = await fetch(`/api/shows/${showId}/classes/${entry.class_id}/entries/${entry.entry_id}/team`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ members: seats, entrant_club_id: entrantClubId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      return errorMessage(body, 'Could not save the team.');
    }
    setEditingTeam(null);
    await onChanged();
    return null;
  };

  const verify = (subject: Subject) =>
    run(
      subjectKey(subject),
      () =>
        fetch(`/api/shows/${showId}/verifications`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(subject),
        }),
      'That sign-off did not save.',
    );

  const undoVerify = (subject: Subject, verificationId: string) =>
    run(
      subjectKey(subject),
      () => fetch(`/api/shows/${showId}/verifications/${verificationId}`, { method: 'DELETE' }),
      'Could not undo that sign-off.',
    );

  // Every waiver is one tick at the desk, sent with no name: the backend puts
  // the exhibitor's own name on the row.
  const markWaiverSigned = (waiverId: string) =>
    run(
      `waiver-${waiverId}`,
      () =>
        fetch(
          `/api/shows/${showId}/exhibitors/${exhibitor.exhibitor_id}/waivers/${waiverId}/signature`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          },
        ),
      'Could not record that signature.',
    );

  const undoWaiver = (waiverId: string) =>
    run(
      `waiver-${waiverId}`,
      () =>
        fetch(
          `/api/shows/${showId}/exhibitors/${exhibitor.exhibitor_id}/waivers/${waiverId}/signature`,
          { method: 'DELETE' },
        ),
      'Could not remove that signature.',
    );

  const saveEmergencyContact = async (name: string | null, phone: string | null) => {
    const ok = await run(
      'emergency-contact',
      () =>
        fetch(`/api/shows/${showId}/exhibitors/${exhibitor.exhibitor_id}/emergency-contact`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, phone }),
        }),
      'Could not save that emergency contact.',
    );
    if (ok) setEditingContact(false);
  };

  const saveContactDetails = async (changes: Partial<ContactValues>) => {
    const ok = await run(
      'contact-details',
      () =>
        fetch(`/api/shows/${showId}/exhibitors/${exhibitor.exhibitor_id}/contact`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(changes),
        }),
      'Could not save those contact details.',
    );
    if (ok) setEditingDetails(false);
  };

  const startEditingContact = () => {
    setContactName(exhibitor.emergency_contact?.name ?? '');
    setContactPhone(exhibitor.emergency_contact?.phone ?? '');
    setEditingContact(true);
  };
  // With no contact on file the form is simply open: the boxes are the answer
  // to "where do I add one?", which a link inside a sentence was not.
  const contactMissing = exhibitor.emergency_contact?.status !== 'on_file';

  const cancelRegistration = async () => {
    const ok = await run(
      'cancel-registration',
      () =>
        fetch(`/api/shows/${showId}/desk/exhibitors/${exhibitor.exhibitor_id}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: cancelReason.trim() || null }),
        }),
      'Could not cancel that registration.',
    );
    if (ok) {
      setConfirmCancel(false);
      setCancelReason('');
      onChanged();
    }
  };

  const removeFromRoster = async () => {
    const ok = await run(
      'remove-roster',
      () =>
        fetch(`/api/shows/${showId}/desk/exhibitors/${exhibitor.exhibitor_id}`, {
          method: 'DELETE',
        }),
      'Could not remove that registration.',
    );
    if (ok) onRemoved();
  };

  const alerts = healthAlerts(exhibitor);
  const potCount = exhibitor.side_pot_ids.length;

  const backNumberDirty = (exhibitor.back_number?.toString() ?? '') !== backNumber.trim();
  // Somebody else already wears the number being typed. Said before Save rather
  // than after a 409, and named, because "who has 42?" is the next question.
  const typedNumber = backNumber.trim() === '' ? null : Number(backNumber);
  const backNumberHolder =
    typedNumber === null
      ? undefined
      : desk.exhibitors.find(
          (e) => e.exhibitor_id !== exhibitor.exhibitor_id && e.back_number === typedNumber,
        );

  // Money quoted off the bill, never re-added here. A futurity class carries no
  // fee of its own, so summing `entry_fee_cents` read $0 for it.
  const bill = exhibitor.bill;
  // A per-class charge (the breed body's per-judge assessment) is on the class
  // lines too, so it counts as class money here and shows on each row. Without
  // it a $0 class carrying a $5 assessment read $0 while the header billed $5.
  // Charges that belong to no class — a per-horse office fee, a club's
  // per-horse sanction — stay out of this section: it is the classes, and the
  // header's billed figure already carries the rest.
  const classChargeCents = bill?.class_charge_total_cents ?? 0;
  // An All Day fee is class money too: it is charged in place of the class
  // entry fees it covered, which read $0 on their rows (migration 186).
  const allDayLines = bill?.all_day_lines ?? [];
  // And so is a class price charged once for several classes (migration 259).
  const classPriceLines = bill?.class_price_lines ?? [];
  const classFeesCents = bill
    ? bill.class_fee_total_cents +
      (bill.all_day_total_cents ?? 0) +
      (bill.class_price_total_cents ?? 0) +
      bill.class_sanction_total_cents +
      classChargeCents
    : 0;
  const futurityCents = bill?.futurity_total_cents ?? 0;
  const futurityLines = bill?.futurity_lines ?? [];
  // Side pot buy-ins, which the bill charges now that entering a bundled class
  // is what buys somebody in. Read off the bill like everything else here — the
  // pot's `entry_fee_cents` is on the desk payload and summing it in the
  // browser is exactly the disagreement billing.py exists to prevent.
  const sidePotCents = bill?.side_pot_total_cents ?? 0;
  const sidePotLines = bill?.side_pot_lines ?? [];
  const unenrolled = unenrolledFuturityHorses(desk, exhibitor);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border p-4" style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold" style={{ color: COLORS.text }}>
              {exhibitor.exhibitor_name}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: COLORS.muted }}>
              {exhibitor.cancelled_at
                ? 'Registration cancelled — kept here for their account.'
                : exhibitor.signed_up
                  ? 'Signed themselves up for this show.'
                  : 'Added at the desk — has not completed show sign-up.'}
            </p>
          </div>
          {/* A show that numbers horses or pairs (migrations 161, 178) has a
              box per horse here instead of one for the person. */}
          {numbersHorses(desk) ? (
            <HorseBackNumbers
              showId={showId}
              desk={desk}
              exhibitor={exhibitor}
              busy={busy}
              run={run}
            />
          ) : (
          <div className="flex items-end gap-2">
            <div>
              <label
                htmlFor="desk-back-number"
                className="text-xs font-semibold uppercase tracking-wide block mb-1"
                style={{ color: COLORS.accent }}
              >
                Back #
              </label>
              <input
                id="desk-back-number"
                type="number"
                min="1"
                value={backNumber}
                onChange={(e) => setBackNumber(e.target.value)}
                placeholder="--"
                className="w-24 border rounded px-2 py-1.5 text-lg font-mono text-center"
                style={{ borderColor: COLORS.border, backgroundColor: COLORS.surfaceSoft, color: COLORS.text }}
              />
              {/* Only when the two disagree. Repeating a granted request back
                  at staff would be noise on every row. */}
              {exhibitor.preferred_back_number != null
                && exhibitor.preferred_back_number !== exhibitor.back_number && (
                <p className="text-xs mt-1 text-center" style={{ color: 'var(--warning)' }}>
                  asked for {exhibitor.preferred_back_number}
                </p>
              )}
            </div>
            {exhibitor.back_number == null && backNumber.trim() === '' ? (
              <button
                type="button"
                onClick={assignNextFree}
                disabled={busy.has('back-number')}
                title="The lowest number nobody at this show holds or has asked for"
                className="px-3 py-2 rounded text-sm font-medium disabled:opacity-50"
                style={{ backgroundColor: COLORS.accent, color: 'var(--surface)' }}
              >
                {busy.has('back-number')
                  ? 'Saving…'
                  : `Assign #${nextFreeBackNumber(desk, exhibitor.exhibitor_id)}`}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => saveBackNumber()}
                disabled={!backNumberDirty || Boolean(backNumberHolder) || busy.has('back-number')}
                title={
                  backNumberHolder
                    ? `${backNumberHolder.exhibitor_name} already has this number`
                    : backNumberDirty
                      ? undefined
                      : 'The number on screen is the one on file'
                }
                className="px-3 py-2 rounded text-sm font-medium disabled:opacity-50"
                style={{ backgroundColor: COLORS.accent, color: 'var(--surface)' }}
              >
                {busy.has('back-number') ? 'Saving…' : 'Save'}
              </button>
            )}
          </div>
          )}
        </div>

        {!numbersHorses(desk) && backNumberHolder && backNumberDirty && (
          <p
            role="alert"
            className="mt-2 text-sm rounded px-3 py-2"
            style={{ backgroundColor: 'var(--warning-bg)', color: 'var(--warning)' }}
          >
            Back #{typedNumber} is already held by <strong>{backNumberHolder.exhibitor_name}</strong>.
            Pick a different number.
          </p>
        )}

        <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 pt-3 border-t text-sm" style={{ borderColor: COLORS.borderSoft }}>
          <span style={{ color: COLORS.muted }}>
            {exhibitor.entries.length} class{exhibitor.entries.length === 1 ? '' : 'es'}
          </span>
          {/* The last trace of the pots on this panel, and it is a statement
              rather than a control: buying in is what entering one of a pot's
              classes now does, so there is nothing here to decide. The two
              facts staff still need are which pots they are in and that the
              money is not in the billed figure beside it — the second one has
              nowhere else to live now the section is gone, so it rides on the
              title where it costs no screen. Adding or removing a buy-in is
              the pot's own Entries screen. */}
          {desk.side_pots.length > 0 && (
            <span
              style={{ color: COLORS.muted }}
              title={
                potCount === 0
                  ? 'Entering a class a side pot covers buys them in — nothing to do here'
                  : `In: ${desk.side_pots
                      .filter((pot) => exhibitor.side_pot_ids.includes(pot.id))
                      .map((pot) => `${pot.name} (${formatMoney(pot.entry_fee_cents)})`)
                      .join(', ')}. Buy-ins settle with the show bill and are not in the billed figure beside this — pot money is reported on Financials.`
              }
            >
              {potCount} side pot{potCount === 1 ? '' : 's'}
            </span>
          )}
          {/* Only the all-clear. What is still owed is already spelled out —
              the health warnings below, each a jump to its row, and the
              Paperwork section's own "N to sort out" badge — so a count here
              was the same news a third time. */}
          {toDo === 0 && !hidden && (
            <span style={{ color: 'var(--success)' }}>✓ Paperwork in good standing</span>
          )}
          {/* The panel's only money figures. Paid is here because billed and
              owing alone cannot answer "how much have they already given us?",
              which is the question being asked when somebody is standing at
              the counter with a chequebook. */}
          <span style={{ color: exhibitor.balance_cents > 0 ? 'var(--error)' : COLORS.muted }}>
            {formatMoney(exhibitor.billed_cents)} billed · {formatMoney(exhibitor.net_paid_cents)} paid
            {' · '}
            {formatMoney(exhibitor.balance_cents)} owing
          </span>
          {/* Straight to this exhibitor's own account, opened, rather than to a
              list of everyone's — somebody is standing at the counter with a
              chequebook and the office should not have to find them twice. The
              screen there links back here with the same id. */}
          <Link
            href={`/admin/shows/${showId}/financials/exhibitors?exhibitor=${exhibitor.exhibitor_id}`}
            className="hover:underline"
            style={{ color: COLORS.accent }}
            title={`Open ${exhibitor.exhibitor_name}’s bill on Financials — every line, and what they have paid`}
          >
            View exhibitor’s bill →
          </Link>
          {/* A panel for somebody in sixty-eight classes runs to several
              screens, so the contact block at the foot of it is only reachable
              by a long scroll — and the moment it is wanted is usually the
              moment the person is *not* at the counter. Same jump the
              paperwork count makes: open the section wherever it was folded to
              and scroll to it. */}
          {!hidden && (
            <button
              type="button"
              onClick={() => jumpTo('contact', CONTACT_SECTION_ID)}
              className="hover:underline text-left"
              style={{ color: COLORS.accent }}
              title={
                exhibitor.contact?.has_any
                  ? `Email, telephone and address for ${exhibitor.exhibitor_name}`
                  : `No contact details on ${exhibitor.exhibitor_name}’s profile`
              }
            >
              Contact →
            </button>
          )}
        </div>

        {hidden && (
          <div
            className="mt-3 rounded border px-3 py-2 text-sm space-y-1"
            style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--warning-strong)' }}
          >
            <p className="font-semibold">{exhibitor.exhibitor_name}&rsquo;s details are hidden</p>
            <p>
              They have a GaitDesk account and haven&rsquo;t registered for this show, so your office can&rsquo;t see
              their contact details, emergency contact, memberships or horse papers here, or enter them in another
              class.{' '}
              {onlineSignup(desk) === 'over'
                ? 'The show is over, so they can’t register for it now.'
                : 'All of it opens once they register online for this show.'}
              {onlineSignup(desk) === 'closed' && (
                <>
                  {' '}Online sign-up has closed:{' '}
                  <Link href={`/admin/shows/${showId}/edit`} className="underline">
                    move its last day
                  </Link>{' '}
                  to let them.
                </>
              )}
            </p>
            <p>Their back number, the classes they are already in and their bill stay here for you to manage.</p>
          </div>
        )}

        {/* What they asked for on the grounds, quoted verbatim. Read while the
            stall chart is being drawn, which is why it is a field of its own
            and not a sentence inside the general registration notes — the
            requests have to be findable together, and nothing here is a
            promise the app is making on the office's behalf. */}
        {(exhibitor.stall_request || exhibitor.arrival_date || exhibitor.departure_date) && (
          <div
            className="mt-3 rounded border px-3 py-2 text-sm"
            style={{ borderColor: COLORS.borderSoft, backgroundColor: COLORS.surfaceSoft }}
          >
            {exhibitor.stall_request && (
              <p style={{ color: COLORS.text }}>
                <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.muted }}>
                  Stabling request
                </span>
                <span className="block whitespace-pre-wrap">{exhibitor.stall_request}</span>
              </p>
            )}
            {(exhibitor.arrival_date || exhibitor.departure_date) && (
              <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
                {exhibitor.arrival_date ? `Arriving ${exhibitor.arrival_date}` : 'Arrival not stated'}
                {' · '}
                {exhibitor.departure_date ? `leaving ${exhibitor.departure_date}` : 'departure not stated'}
              </p>
            )}
          </div>
        )}

        <DeskStallGroup showId={showId} desk={desk} exhibitor={exhibitor} busy={busy} run={run} />

        {/* Their stalls against the horses they show (migration 194). A flag
            for the office, never a refusal: the stall may well be on a
            parent's, a trainer's or a group's booking, which only the desk
            can tell. */}
        {(exhibitor.stall_checks?.length ?? 0) > 0 && (
          <div
            className="mt-3 rounded border px-3 py-2 text-sm"
            style={{ backgroundColor: 'var(--warning-bg)', borderColor: 'var(--warning-border)', color: 'var(--warning)' }}
          >
            <span className="text-xs font-semibold uppercase tracking-wide">Stalls</span>
            {exhibitor.stall_checks!.map((check, i) => (
              <p key={i}>{stallCheckText(check, 'they')}</p>
            ))}
          </div>
        )}

        {/* Each line is its own jump link, to that horse's row rather than to
            the section: "No Coggins on file" over three horses is three
            different pieces of work, and the horse is named here because the
            row it lands on is the only place staff can act. */}
        {alerts.length > 0 && (
          <div className="mt-3 rounded px-3 py-2 text-sm" style={{ backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}>
            {alerts.map((alert, i) => (
              <p key={`${alert.horse_id}-${alert.check.code}-${i}`}>
                ⚠{' '}
                <button
                  type="button"
                  onClick={() =>
                    jumpTo(
                      'paperwork',
                      anchorFor({
                        kind: 'horse_health_document',
                        horse_id: alert.horse_id,
                        document_type: alert.check.code,
                      }),
                    )
                  }
                  className="underline decoration-dotted hover:decoration-solid text-left"
                  style={{ color: 'var(--error-strong)' }}
                  title={`Go to ${alert.horse_name}’s ${alert.check.label} — sign off there if you have the paper in hand`}
                >
                  {alert.horse_name}: {alert.check.message} →
                </button>
              </p>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p
          className="text-sm px-3 py-2 rounded border"
          style={{ backgroundColor: 'var(--error-bg)', borderColor: 'var(--error-border)', color: 'var(--error)' }}
        >
          {error}
        </p>
      )}

      {/* Saddle club(s) they ride for here (migration 193): offered from the
          club memberships on file, which the Paperwork section verifies. */}
      {desk.club_points?.enabled && exhibitor.clubs && (
        <Section
          title="Saddle club"
          collapsed={collapsed.has('clubs')}
          onToggle={() => toggle('clubs')}
        >
          <RiderClubs
            key={`${exhibitor.exhibitor_id}-${exhibitor.clubs.club_ids.join(',')}-${exhibitor.clubs.primary_id}`}
            clubs={exhibitor.clubs}
            clubsPerRider={desk.club_points.clubs_per_rider}
            onSave={saveClubs}
            noClubHint="Add their club to their memberships first."
          />
        </Section>
      )}

      <Section
        title="Classes"
        collapsed={!classesOpen}
        onToggle={() => setClassesOpen((open) => !open)}
        badge={
          <span
            className="text-xs text-right"
            style={{ color: COLORS.muted }}
            title="Class fees include any club sanction fee and show assessment charged per class. Futurity money is the category rate for each futurity class, plus the office fee and any late fee or membership. A side pot buy-in is charged once per pot, however many of its classes they entered."
          >
            {formatMoney(classFeesCents)} in class fees
            {(futurityCents > 0 || futurityLines.length > 0) && ` · ${formatMoney(futurityCents)} futurity`}
            {sidePotLines.length > 0 && ` · ${formatMoney(sidePotCents)} side pot`}
          </span>
        }
      >
        {/* Entering comes first and what they are already in follows it: the
            desk is usually here to add a class, and with the form at the foot
            of a long entry list it was a scroll away every time. */}
        {!hidden && (
          <div className="mb-4">
            <AddEntryForm
              showId={showId}
              desk={desk}
              exhibitor={exhibitor}
              onAdded={onChanged}
              key={`${exhibitor.exhibitor_id}-${horseListVersion}`}
            />
          </div>
        )}

        {exhibitor.entries.length === 0 ? (
          <p className="text-sm mb-3" style={{ color: COLORS.muted }}>
            {(exhibitor.team_rides ?? []).length > 0
              ? 'No entries of their own.'
              : 'Not entered in anything yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto mb-3">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="text-xs uppercase tracking-wide" style={{ color: COLORS.accent }}>
                  <th className="text-left font-semibold pb-1 pr-3 whitespace-nowrap">Class</th>
                  <th className="text-left font-semibold pb-1 pr-3">Horse</th>
                  <th className="text-left font-semibold pb-1 pr-3 whitespace-nowrap">Day</th>
                  <th className="text-right font-semibold pb-1 pr-3 whitespace-nowrap">Fee</th>
                  <th className="pb-1"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {exhibitor.entries.map((entry) => {
                  const cls = desk.classes.find((c) => c.id === entry.class_id);
                  const line = bill?.class_lines.find((l) => l.entry_id === entry.entry_id);
                  const futurity = futurityForClass(desk, entry.class_id);
                  const enrollment = futurity
                    ? futurityEnrollment(exhibitor, futurity.id, entry.horse_id)
                    : undefined;
                  const teamSize = cls?.team_size;
                  const team = entry.team_members ?? [];
                  const teamShort = entry.team_short ?? 0;
                  return (
                    <Fragment key={entry.entry_id}>
                    <tr className="border-t" style={{ borderColor: COLORS.borderSoft }}>
                      <td className="py-1.5 pr-3" style={{ color: COLORS.text }}>
                        <span className="font-mono" style={{ color: COLORS.accent }}>{entry.class_number}</span>{' '}
                        {entry.class_name}
                        {entry.is_disqualified && (
                          <span className="ml-1.5 text-xs font-semibold px-1.5 py-0.5 rounded bg-red-100 text-red-700">
                            DQ
                          </span>
                        )}
                        {/* A team class (migration 192): who is on the team,
                            who is still to be named, and the door to change it.
                            A short team is flagged, never refused. */}
                        {isTeamClass(teamSize) && (
                          <span className="block text-xs mt-0.5" style={{ color: COLORS.muted }}>
                            {teamSizeLabel(teamSize)}: {riderLabel(exhibitor.exhibitor_name, team)}
                            {teamShort > 0 && (
                              <span className="ml-1.5 font-medium" style={{ color: 'var(--warning-strong)' }}>
                                · {teamShortLabel(teamShort)}
                              </span>
                            )}{' '}
                            {editingTeam !== entry.entry_id && (
                              <button
                                type="button"
                                onClick={() => setEditingTeam(entry.entry_id)}
                                className="ml-1 hover:underline"
                                style={{ color: COLORS.accent }}
                              >
                                {team.length > 0 ? 'Edit team' : 'Name the team'}
                              </button>
                            )}
                            {/* A rider on two teams of one class — allowed where
                                teams run one at a time, and the office's to judge
                                (WSCA takes two 4-In-A-Line teams, not one horse
                                and rider twice). */}
                            {(entry.team_overlaps ?? []).map((overlap) => (
                              <span
                                key={`${overlap.exhibitor_id}-${overlap.entry_id}`}
                                className="block font-medium"
                                style={{ color: 'var(--warning-strong)' }}
                              >
                                ⚠ {overlap.exhibitor_name} also rides on{' '}
                                {overlap.own_entry ? 'a team they entered' : `${overlap.entrant_name}’s team`} in this
                                class
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3" style={{ color: COLORS.text }}>
                        {entry.horse_name ?? '(horse removed)'}
                      </td>
                      <td className="py-1.5 pr-3 whitespace-nowrap" style={{ color: COLORS.muted }}>
                        {entry.class_date
                          ? new Date(`${entry.class_date}T00:00:00`).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                            })
                          : '—'}
                      </td>
                      <td className="py-1.5 pr-3 text-right whitespace-nowrap" style={{ color: COLORS.muted }}>
                        {futurity ? (
                          enrollment ? (
                            <span title={`${futurity.name} — ${enrollment.fee_tier_name ?? 'enrolled'}`}>
                              {formatMoney(enrollment.tier_amount_cents)}
                              <span className="block text-xs">futurity</span>
                              {/* A futurity class is still the breed body's own
                                  class, so its per-class assessment lands here. */}
                              {(line?.charges ?? []).map((charge) => (
                                <span key={charge.show_fee_id} className="block text-xs">
                                  + {formatMoney(charge.cents)} {charge.label}
                                </span>
                              ))}
                            </span>
                          ) : (
                            <span
                              style={{ color: 'var(--warning)' }}
                              title={`Priced by ${futurity.name}, and this horse is not enrolled in it — see below`}
                            >
                              not enrolled
                            </span>
                          )
                        ) : line?.is_free || (!line && cls?.is_free) ? (
                          <span title="The show office made this class free — nothing on it is owed">Free</span>
                        ) : line ? (
                          <span title={classFeeBreakdown(line)}>
                            {formatMoney(line.fee_cents + line.sanction_cents + (line.charge_cents ?? 0))}
                            {line.all_day_fee_id != null && (
                              <span className="block text-xs">All Day</span>
                            )}
                            {line.priced_once && <span className="block text-xs">charged once</span>}
                          </span>
                        ) : cls ? (
                          classPrice(cls.entry_fee_cents, cls.entry_fee_unit)
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => removeEntry(entry.entry_id, entry.class_id)}
                          disabled={busy.has(`entry-${entry.entry_id}`)}
                          /* Scratching the last class somebody holds in a pot
                             gives the buy-in back, which is money changing on a
                             press labelled "Remove" — so the press says so
                             first. Worked out the same way the backend does,
                             over this exhibitor's other entries. */
                          title={alsoReleasedIfRemoved(desk, exhibitor, entry) || undefined}
                          className="text-xs hover:underline text-red-600 disabled:opacity-50"
                        >
                          {busy.has(`entry-${entry.entry_id}`) ? 'Removing…' : 'Remove'}
                        </button>
                      </td>
                    </tr>
                    {isTeamClass(teamSize) && editingTeam === entry.entry_id && (
                      <tr>
                        <td colSpan={5} className="pb-2">
                          <TeamEditor
                            teamSize={teamSize}
                            entrantName={exhibitor.exhibitor_name}
                            teamHorseName={entry.horse_name}
                            members={team}
                            findRiders={findTeammates}
                            loadHorses={teammateHorses}
                            onSave={(seats, entrantClubId) => saveTeam(entry, seats, entrantClubId)}
                            clubChoices={clubChoices}
                            entrantId={exhibitor.exhibitor_id}
                            entrantClubId={entry.entrant_club_id ?? null}
                            onCancel={() => setEditingTeam(null)}
                            notFoundHint="Add them to the roster first, then name them here."
                          />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Teams another rider entered with this exhibitor on them (migration
            192). The entry and its fee are on the other rider's row; this says
            they ride in the class too. */}
        {(exhibitor.team_rides ?? []).length > 0 && (
          <ul className="space-y-1 mb-3 text-xs" style={{ color: COLORS.muted }}>
            {(exhibitor.team_rides ?? []).map((ride) => (
              <li key={ride.entry_id}>
                Rides on {ride.entrant_name}&rsquo;s team in{' '}
                <span className="font-mono" style={{ color: COLORS.accent }}>{ride.class_number}</span>{' '}
                <span style={{ color: COLORS.text }}>{ride.class_name}</span>
                {ride.horse_name
                  ? ` on ${ride.horse_name}`
                  : ride.team_horse_name
                    ? ` on ${ride.team_horse_name}`
                    : ''}
                {' '}— entered and paid for on {ride.entrant_name}&rsquo;s account
              </li>
            ))}
          </ul>
        )}

        {/* Each All Day fee charged in place of class entry fees, with what
            those would have come to — the figure the office used to work out
            by hand to decide which to charge. */}
        {allDayLines.length > 0 && (
          <ul className="space-y-1 mb-3 text-xs" style={{ color: COLORS.muted }}>
            {allDayLines.map((l) => (
              <li key={`${l.show_fee_id}-${l.horse_id}-${l.class_date}`}>
                <span style={{ color: COLORS.text }}>{l.label}</span>
                {l.horse_name && ` — ${l.horse_name}`}
                {l.class_date &&
                  `, ${new Date(`${l.class_date}T00:00:00`).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                  })}`}
                : {formatMoney(l.line_total_cents)} instead of {l.class_count}{' '}
                {l.class_count === 1 ? 'class' : 'classes'} at {formatMoney(l.class_fee_cents)}
              </li>
            ))}
          </ul>
        )}

        {/* Each class price charged once, with what it was multiplied by. */}
        {classPriceLines.length > 0 && (
          <ul className="space-y-1 mb-3 text-xs" style={{ color: COLORS.muted }}>
            {classPriceLines.map((l, i) => (
              <li key={i}>
                <span style={{ color: COLORS.text }}>{classPriceName(l)}</span>: {formatMoney(l.line_total_cents)} (
                {classPriceArithmetic(l)})
              </li>
            ))}
          </ul>
        )}

        {/* Each enrollment's arithmetic, as the bill charges it. Listed even
            with no futurity class entered: the office fee is still owed, and a
            stray enrollment is exactly what staff need to be able to see. */}
        {futurityLines.length > 0 && (
          <ul className="space-y-1 mb-3 text-xs" style={{ color: COLORS.muted }}>
            {futurityLines.map((l) => {
              const parts = [
                `${l.fee_tier_name ?? 'Enrolled'} ${formatMoney(l.tier_amount_cents)} × ${l.class_count} class${
                  l.class_count === 1 ? '' : 'es'
                }`,
                `${formatMoney(l.office_fee_cents)} office fee`,
              ];
              if (l.late_fee_cents > 0) parts.push(`${formatMoney(l.late_fee_cents)} late fee`);
              if (l.membership_fee_cents > 0) {
                parts.push(`${formatMoney(l.membership_fee_cents)} ${l.membership_name ?? 'membership'}`);
              }
              return (
                <li key={l.futurity_entry_id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span>
                    <span style={{ color: COLORS.text }}>
                      {l.futurity_name} — {l.horse_name ?? 'horse removed'}
                    </span>
                    : {parts.join(' + ')}
                    {l.class_count === 0 && (
                      <span style={{ color: 'var(--warning)' }}> · not entered in any of its classes yet</span>
                    )}
                  </span>
                  <span className="flex flex-wrap items-baseline gap-2">
                    <span className="whitespace-nowrap">{formatMoney(l.line_total_cents)}</span>
                    <WithdrawFuturityButton
                      showId={showId}
                      futurityId={l.futurity_id}
                      futurityName={l.futurity_name}
                      entryId={l.futurity_entry_id}
                      horseName={l.horse_name}
                      onWithdrawn={onChanged}
                    />
                    <Link
                      href={`/admin/shows/${showId}/futurities/${l.futurity_id}/entries`}
                      className="hover:underline whitespace-nowrap"
                      style={{ color: COLORS.accent }}
                      title="Change the category or the membership on this futurity entry"
                    >
                      Edit →
                    </Link>
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {/* The buy-ins, which used to be shown by the panel's own Side Pots
            section. That section went when entering a bundled class became the
            buy-in, and this is where the money moved: onto the bill, next to the
            classes that caused it. Nothing to press — the way out is to scratch
            the classes, which releases it. */}
        {sidePotLines.length > 0 && (
          <ul className="space-y-1 mb-3 text-xs" style={{ color: COLORS.muted }}>
            {sidePotLines.map((l) => (
              <li key={l.side_pot_id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span>
                  <span style={{ color: COLORS.text }}>{l.name}</span>
                  {' '}buy-in · covers {l.class_count} class{l.class_count === 1 ? '' : 'es'}
                  {l.status !== 'open' && (
                    <span style={{ color: 'var(--warning)' }}> · {l.status}</span>
                  )}
                </span>
                <span className="whitespace-nowrap">
                  {formatMoney(l.line_total_cents)}{' '}
                  <Link
                    href={`/admin/shows/${showId}/side-pots/${l.side_pot_id}`}
                    className="hover:underline"
                    style={{ color: COLORS.accent }}
                    title="The pot's own screen — its roster, standings and payouts"
                  >
                    Pot →
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        )}

        {unenrolled.length > 0 && (
          <div className="space-y-2 mb-3">
            {unenrolled.map((row) => (
              <UnenrolledFuturityRow
                key={`${row.futurity.id}-${row.horseId}`}
                showId={showId}
                exhibitor={exhibitor}
                futurity={row.futurity}
                horseId={row.horseId}
                horseName={row.horseName}
                classCount={row.classCount}
                onEnrolled={onChanged}
              />
            ))}
          </div>
        )}

      </Section>

      {/* Hidden details leave only the releases to chase, and no section at a
          show that has none. */}
      {(!hidden || exhibitor.waivers?.length > 0) && (
      <Section
        id={PAPERWORK_SECTION_ID}
        title="Paperwork"
        collapsed={paperworkCollapsed}
        onToggle={() => setPaperworkFolded(!paperworkCollapsed)}
        hint={
          toDo > 0
            ? 'Everything outlined in red still needs doing — each one says what. Sign off only for documents you have physically inspected; if the exhibitor edits a value afterwards, the check comes back for another look.'
            : 'Sign off only for documents you have physically inspected. Each sign-off is recorded against the exact value on file at the time — if the exhibitor edits it afterwards, the check reappears as needing another look.'
        }
        badge={
          <span
            className="text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap"
            style={
              toDo === 0
                ? { backgroundColor: 'var(--success-border)', color: 'var(--success-strong)' }
                : { backgroundColor: 'var(--error)', color: 'var(--surface)' }
            }
          >
            {toDo === 0 ? '✓ All in good standing' : `${toDo} to sort out`}
          </span>
        }
      >
        {!hidden && (
        <>
        {/* Dropped entirely at a show whose office does not check cards
            (Paperwork setup, migration 160) — the backend builds no rows. */}
        {checksMemberships && (
        <>
        <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: COLORS.accent }}>
          Memberships
        </p>
        {exhibitor.memberships.length === 0 ? (
          // Not "this profile has none": the list is scoped to the bodies this
          // show runs under, so an Open show with no club sanctioning shows
          // nothing here however many cards the exhibitor holds. Saying the
          // profile is empty would send staff off to check a profile that is
          // fine.
          <p className="text-sm" style={{ color: COLORS.muted }}>
            No memberships for this show to check.
          </p>
        ) : (
          exhibitor.memberships.map((check) => {
            const subject: Subject = {
              kind: 'exhibitor_membership',
              exhibitor_id: exhibitor.exhibitor_id,
              association_id: check.association_id,
            };
            return (
              <div key={check.association_id ?? 'none'} id={anchorFor(subject)}>
                <CheckRow
                  label={check.association_code ?? 'Membership'}
                  check={check}
                  busy={busy.has(subjectKey(subject))}
                  onVerify={() => verify(subject)}
                  onUndo={() => check.verification_id && undoVerify(subject, check.verification_id)}
                />
              </div>
            );
          })
        )}
        </>
        )}

        {(exhibitor.levels ?? []).length > 0 && (
          <LevelsReported answers={exhibitor.levels!} spaced={checksMemberships} />
        )}

        {/* Adding a horse lives under the Horses heading, where somebody looks
            for it — it used to sit at the foot of the whole Paperwork section,
            below the releases, where nobody did. */}
        <div
          className={`flex flex-wrap items-baseline justify-between gap-2 mb-1 ${checksMemberships ? 'mt-4' : ''}`}
        >
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.accent }}>
            Horses
          </p>
          {!addingHorse && (
            <button
              type="button"
              onClick={() => setAddingHorse(true)}
              className="text-sm hover:underline"
              style={{ color: COLORS.accent }}
            >
              + Add a horse for {exhibitor.exhibitor_name}
            </button>
          )}
        </div>
        {addingHorse && (
          <div className="mb-3">
            <StaffAddHorseForm
              showId={showId}
              exhibitorId={exhibitor.exhibitor_id}
              exhibitorName={exhibitor.exhibitor_name}
              associations={associations}
              breeds={breeds}
              colors={colors}
              patterns={patterns}
              onCreated={async () => {
                setAddingHorse(false);
                setClassesOpen(true);
                // Straight into the class picker at the top of Classes: the
                // reason someone adds a horse at the desk is that they are
                // about to enter it.
                setHorseListVersion((v) => v + 1);
                await onChanged();
              }}
              onCancel={() => setAddingHorse(false)}
            />
          </div>
        )}
        {/* A health row that is listed but not outlined needs saying so, or it
            reads as a sign-off the desk has forgotten. This show takes the
            uploaded document as sufficient (the Paperwork setup step); staff may still
            record a paper they are handed, and that clears the flag. */}
        {!desk.requires_physical_document_check && (
          <p className="text-xs mb-2" style={{ color: COLORS.muted }}>
            This show does not ask to see health papers at the counter, so inspecting a current
            one is optional. One the file does not cover is still outlined — inspecting the paper
            clears it for this show.
          </p>
        )}
        {!checksAge && !checksPapers && (
          <p className="text-xs mb-2" style={{ color: COLORS.muted }}>
            This show does not check registration papers or foaling dates at the counter.
          </p>
        )}
        {exhibitor.horses.length === 0 ? (
          <p className="text-sm" style={{ color: COLORS.muted }}>
            Not entered on any horse yet — papers are checked once a horse is in a class.
          </p>
        ) : (
          <div className="space-y-3">
            {exhibitor.horses.map((horse) => (
              <div
                key={horse.horse_id}
                className="rounded border p-3"
                style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
              >
                <p className="text-sm font-medium mb-1" style={{ color: COLORS.text }}>
                  {horse.horse_name}
                  {horse.barn_name && (
                    <span className="ml-2 font-normal text-xs" style={{ color: COLORS.muted }}>
                      &ldquo;{horse.barn_name}&rdquo;
                    </span>
                  )}
                </p>
                {horse.tie && (
                  <p className="text-xs mb-1" style={{ color: COLORS.muted }}>{tieText(horse.tie)}</p>
                )}

                {(() => {
                  const showingHere =
                    openDocument !== null && openDocument.horseId === horse.horse_id;
                  const checks = (
                    <>
                      {(horse.health ?? []).map((check) => {
                        const subject: Subject = {
                          kind: 'horse_health_document',
                          horse_id: horse.horse_id,
                          document_type: check.code,
                        };
                        return (
                          <div key={check.code} id={anchorFor(subject)}>
                          <HealthCheckRow
                            check={check}
                            busy={busy.has(subjectKey(subject))}
                            viewing={
                              showingHere && openDocument?.documentType === check.code
                            }
                            physicalCheck={desk.requires_physical_document_check}
                            onView={() =>
                              toggleDocument({
                                horseId: horse.horse_id,
                                documentType: check.code,
                                title: check.label,
                              })
                            }
                            onInspect={() => verify(subject)}
                            onUndo={() =>
                              check.inspection?.verification_id &&
                              undoVerify(subject, check.inspection.verification_id)
                            }
                          />
                          </div>
                        );
                      })}

                      {/* The papers header and its viewer only where the show
                          checks something off them (migration 160). */}
                      {(checksAge || checksPapers) && (
                      <div
                        className="flex items-center justify-between gap-2 pt-2 border-t"
                        style={{ borderColor: 'var(--bg-subtle)' }}
                      >
                        <span className="text-xs uppercase tracking-wide" style={{ color: COLORS.accent }}>
                          Registration papers
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleDocument({
                              horseId: horse.horse_id,
                              documentType: REGISTRATION_PAPERS,
                              title: 'Registration papers',
                            })
                          }
                          aria-pressed={showingHere && openDocument?.documentType === REGISTRATION_PAPERS}
                          title="Show the uploaded papers beside the age and registration checks"
                          className="text-xs px-2 py-1 rounded border"
                          style={{
                            borderColor: COLORS.border,
                            backgroundColor:
                              showingHere && openDocument?.documentType === REGISTRATION_PAPERS
                                ? COLORS.dark
                                : COLORS.surface,
                            color:
                              showingHere && openDocument?.documentType === REGISTRATION_PAPERS
                                ? COLORS.onDark
                                : COLORS.accent,
                          }}
                        >
                          {showingHere && openDocument?.documentType === REGISTRATION_PAPERS
                            ? 'Hide'
                            : 'View'}
                        </button>
                      </div>
                      )}

                      {horse.age_check && (() => {
                        const ageCheck = horse.age_check;
                        const subject: Subject = { kind: 'horse_age', horse_id: horse.horse_id };
                        return (
                          <div id={anchorFor(subject)}>
                            <CheckRow
                              label="Age (foaling date)"
                              check={ageCheck}
                              busy={busy.has(subjectKey(subject))}
                              onVerify={() => verify(subject)}
                              onUndo={() =>
                                ageCheck.verification_id &&
                                undoVerify(subject, ageCheck.verification_id)
                              }
                            />
                          </div>
                        );
                      })()}

                      {!checksPapers ? null : horse.registrations.length === 0 ? (
                        // Scoped to the show's own associations, like the
                        // memberships above — a horse papered with four bodies
                        // shows none of them at a show that runs under none.
                        <p className="text-sm pt-2 border-t" style={{ borderColor: COLORS.borderSoft, color: COLORS.muted }}>
                          No registration papers for this show to check.
                        </p>
                      ) : (
                        horse.registrations.map((check) => {
                          const subject: Subject = {
                            kind: 'horse_registration',
                            horse_id: horse.horse_id,
                            association_id: check.association_id,
                          };
                          return (
                            <div key={check.association_id ?? 'none'} id={anchorFor(subject)}>
                              <CheckRow
                                label={`${check.association_code ?? 'Registration'} registration`}
                                check={check}
                                busy={busy.has(subjectKey(subject))}
                                onVerify={() => verify(subject)}
                                onUndo={() => check.verification_id && undoVerify(subject, check.verification_id)}
                              />
                            </div>
                          );
                        })
                      )}

                      {horse.class_eligibility && (() => {
                        const eligibility = horse.class_eligibility;
                        const subject: Subject = {
                          kind: 'class_eligibility',
                          exhibitor_id: exhibitor.exhibitor_id,
                          horse_id: horse.horse_id,
                          class_ids: eligibility.classes.map((c) => c.class_id),
                        };
                        return (
                          <div id={anchorFor(subject)}>
                            <ClassEligibilityRow
                              check={eligibility}
                              exhibitorName={exhibitor.exhibitor_name}
                              horseName={horse.horse_name}
                              busy={busy.has(subjectKey(subject))}
                              onVerify={() => verify(subject)}
                              onUndo={() =>
                                eligibility.verification_id &&
                                undoVerify(subject, eligibility.verification_id)
                              }
                            />
                          </div>
                        );
                      })()}
                    </>
                  );

                  // Side by side once something is open, stacked otherwise. The
                  // checkbox and the scan have to be on screen together or the
                  // viewer is just a slower download.
                  if (!showingHere || !openDocument) return checks;
                  return (
                    <div className="grid gap-3 lg:grid-cols-2">
                      <div className="min-w-0">{checks}</div>
                      <div className="min-w-0">
                        <DocumentViewer
                          horseId={horse.horse_id}
                          horseName={horse.horse_name}
                          documentType={openDocument.documentType}
                          title={openDocument.title}
                          onClose={() => setOpenDocument(null)}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            ))}
          </div>
        )}

        <p className="text-xs font-semibold uppercase tracking-wide mt-4 mb-1" style={{ color: COLORS.accent }}>
          Emergency contact
        </p>
        <div id={EMERGENCY_CONTACT_ID}>
          {contactMissing || editingContact ? (
            // A form, so Enter in the phone box saves it — the person is
            // standing there reading the number out.
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (contactName.trim() && contactPhone.trim()) {
                  saveEmergencyContact(contactName.trim(), contactPhone.trim());
                }
              }}
              className={contactMissing ? `${rowFrame(true).className} space-y-2` : 'rounded border p-2 space-y-2'}
              style={
                contactMissing
                  ? rowFrame(true).style
                  : { borderColor: COLORS.borderSoft, backgroundColor: 'var(--surface)' }
              }
            >
              {contactMissing && (
                <ToDo>
                  No emergency contact for this show. Ask who to call if something happens to{' '}
                  {exhibitor.exhibitor_name}, and type it in here.
                </ToDo>
              )}
              <div className="flex flex-wrap gap-2">
                <input
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  aria-label="Emergency contact name"
                  placeholder="Contact's name"
                  className="flex-1 min-w-[160px] border rounded px-2 py-1.5 text-sm"
                  style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)', color: COLORS.text }}
                />
                <input
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  aria-label="Emergency contact phone"
                  placeholder="Phone number"
                  inputMode="tel"
                  className="flex-1 min-w-[140px] border rounded px-2 py-1.5 text-sm"
                  style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)', color: COLORS.text }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={busy.has('emergency-contact') || !contactName.trim() || !contactPhone.trim()}
                  title={
                    !contactName.trim() || !contactPhone.trim()
                      ? 'A contact needs both a name and a number — one without the other still reads as missing'
                      : undefined
                  }
                  className="text-xs font-medium px-2.5 py-1 rounded text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {busy.has('emergency-contact') ? 'Saving…' : 'Save contact'}
                </button>
                {!contactMissing && (
                  <button
                    type="button"
                    onClick={() => setEditingContact(false)}
                    className="text-xs hover:underline"
                    style={{ color: COLORS.muted }}
                  >
                    Cancel
                  </button>
                )}
                <span className="text-xs" style={{ color: COLORS.muted }}>
                  Saved for this show only — their profile is not changed.
                </span>
                {!contactMissing && (
                  <button
                    type="button"
                    onClick={() => saveEmergencyContact(null, null)}
                    disabled={busy.has('emergency-contact')}
                    title="Remove the emergency contact from this show"
                    className="text-xs hover:underline ml-auto disabled:opacity-50"
                    style={{ color: 'var(--error)' }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </form>
          ) : (
            <p className="text-sm flex flex-wrap items-baseline gap-2" style={{ color: COLORS.text }}>
              {exhibitor.emergency_contact.name}
              <span className="font-mono text-xs" style={{ color: COLORS.muted }}>
                {exhibitor.emergency_contact.phone}
              </span>
              <button
                type="button"
                onClick={startEditingContact}
                className="text-xs hover:underline"
                style={{ color: COLORS.accent }}
              >
                Change
              </button>
            </p>
          )}
        </div>

        </>
        )}

        {exhibitor.waivers && exhibitor.waivers.length > 0 && (
          <>
            <p className={`text-xs font-semibold uppercase tracking-wide mb-1 ${hidden ? '' : 'mt-4'}`} style={{ color: COLORS.accent }}>
              Entry blank &amp; releases
            </p>
            {exhibitor.waivers.map((waiver) => (
              <div key={waiver.waiver_id} id={waiverAnchor(waiver.waiver_id)}>
                <WaiverRow
                  waiver={waiver}
                  busy={busy.has(`waiver-${waiver.waiver_id}`)}
                  onMarkSigned={() => markWaiverSigned(waiver.waiver_id)}
                  onUndo={() => undoWaiver(waiver.waiver_id)}
                />
              </div>
            ))}
          </>
        )}
      </Section>
      )}

      {/* What they booked (migration 197), as the office sets it to match its
          stall chart. No section at all at a show that sells none of it.
          Keyed on the saved booking so its boxes start again from what was
          saved after every change. Not their bill: the desk registers people,
          and the itemised bill is on Financials. */}
      <BookingsSection
        key={`${exhibitor.exhibitor_id}:${(exhibitor.bill?.reservation_lines ?? [])
          .map((line) => `${line.show_fee_id}=${line.quantity}`)
          .join(',')}`}
        showId={showId}
        exhibitorId={exhibitor.exhibitor_id}
        bill={exhibitor.bill}
        busy={busy}
        run={run}
        frame={(body) => (
          <Section
            title="Stalls, shavings & camping"
            collapsed={collapsed.has('bookings')}
            onToggle={() => toggle('bookings')}
          >
            {body}
          </Section>
        )}
      />

      {/* Checking them out (migration 200). The badge says they are out while
          the section is folded. */}
      <Section
        title="Checkout"
        collapsed={collapsed.has('checkout')}
        onToggle={() => toggle('checkout')}
        badge={
          exhibitor.checked_out_at ? (
            <span className="text-xs" style={{ color: 'var(--success)' }}>
              checked out
            </span>
          ) : undefined
        }
      >
        <CheckoutSection showId={showId} desk={desk} exhibitor={exhibitor} busy={busy} run={run} />
      </Section>

      {/* Below the work rather than above it: entries, money and paperwork are
          what somebody standing at the counter is doing, and this is what they
          open when the person is *not* there — a lapsed Coggins to chase, a
          balance to ask about. Foldable like the rest, and remembered, so an
          office that never needs it folds it once. */}
      {!hidden && (
      <Section
        id={CONTACT_SECTION_ID}
        title="Contact"
        collapsed={collapsed.has('contact')}
        onToggle={() => toggle('contact')}
        badge={
          !exhibitor.contact?.has_any ? (
            <span className="text-xs" style={{ color: COLORS.muted }}>
              nothing on file
            </span>
          ) : undefined
        }
      >
        {editingDetails ? (
          <ContactForm
            contact={exhibitor.contact}
            busy={busy.has('contact-details')}
            onSave={saveContactDetails}
            onCancel={() => setEditingDetails(false)}
          />
        ) : (
          <>
            <ContactDetails contact={exhibitor.contact} name={exhibitor.exhibitor_name} />
            <button
              type="button"
              onClick={() => setEditingDetails(true)}
              className="text-sm hover:underline mt-2"
              style={{ color: COLORS.accent }}
            >
              {exhibitor.contact?.has_any ? 'Edit contact details' : '+ Add contact details'}
            </button>
          </>
        )}
      </Section>
      )}

      {/* The office's half of the rule: an exhibitor may cancel their own
          registration while registration is open, and once the show is running
          this is the only door. Distinct from "Remove from this show"
          below, which deletes the registration outright — this one is for a
          registration that was real, and it keeps the row so the payments on
          it survive. */}
      {exhibitor.signed_up && !exhibitor.cancelled_at && exhibitor.show_entry_id && (
        <div className="text-sm">
          {confirmCancel ? (
            <div
              className="rounded-lg border p-3 space-y-2"
              style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)' }}
            >
              <p style={{ color: 'var(--error-strong)' }}>
                Cancel {exhibitor.exhibitor_name}&rsquo;s registration? This drops their{' '}
                {exhibitor.entries.length} class
                {exhibitor.entries.length === 1 ? '' : 'es'}, their stalls, shavings and camping,
                and any side pot or futurity entries. Payments already recorded stay on their
                account — refund those with a negative payment on Financials.
              </p>
              <input
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                maxLength={500}
                placeholder="Reason (optional)"
                aria-label="Cancellation reason"
                className="w-full border rounded px-2 py-1.5 text-sm"
                style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)', color: COLORS.text }}
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={cancelRegistration}
                  disabled={busy.has('cancel-registration')}
                  className="text-sm font-medium px-3 py-1.5 rounded disabled:opacity-50"
                  style={{ backgroundColor: 'var(--error)', color: 'var(--surface)' }}
                >
                  {busy.has('cancel-registration') ? 'Cancelling…' : 'Yes, cancel registration'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCancel(false)}
                  className="text-sm hover:underline"
                  style={{ color: COLORS.muted }}
                >
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="text-xs hover:underline"
              style={{ color: COLORS.muted }}
              title="They are not coming. Drops their classes, stalls and pots; their payments stay for you to refund."
            >
              Cancel this registration
            </button>
          )}
        </div>
      )}

      {/* Removing takes the registration off the show entirely, however it got
          there — a self-registration included. Refused while payments are on
          the account, because the row carries them and a refund is a negative
          payment, never a deletion; the cancel above is the answer then. The
          backend enforces the same rule, and refuses on a placing or a settled
          pot as well. */}
      {exhibitor.show_entry_id && (
        <div className="text-sm">
          {confirmRemove ? (
            <div
              className="rounded-lg border p-3 space-y-2"
              style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)' }}
            >
              <p style={{ color: 'var(--error-strong)' }}>
                Remove {exhibitor.exhibitor_name} from this show?{' '}
                {exhibitor.cancelled_at
                  ? 'Their cancelled registration is deleted and they drop off the desk.'
                  : exhibitor.entries.length > 0 || potCount > 0
                    ? `This deletes their registration, their ${exhibitor.entries.length} class ${
                        exhibitor.entries.length === 1 ? 'entry' : 'entries'
                      }, stalls, shavings and camping, and any side pot or futurity entries.`
                    : 'This deletes their registration, along with any stalls, shavings or camping they booked.'}{' '}
                It cannot be undone
                {exhibitor.signed_up
                  ? ' — they would have to sign up again'
                  : !hidden && exhibitor.contact?.email_source !== 'account'
                    ? ' — you would have to type them in again'
                    : ''}
                .
              </p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={removeFromRoster}
                  disabled={busy.has('remove-roster')}
                  className="text-sm font-medium px-3 py-1.5 rounded disabled:opacity-50"
                  style={{ backgroundColor: 'var(--error)', color: 'var(--surface)' }}
                >
                  {busy.has('remove-roster') ? 'Removing…' : 'Yes, remove from show'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemove(false)}
                  className="text-sm hover:underline"
                  style={{ color: COLORS.muted }}
                >
                  Keep them
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmRemove(true)}
              disabled={exhibitor.payment_count > 0}
              className="text-xs hover:underline disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
              style={{ color: COLORS.muted }}
              title={
                exhibitor.payment_count > 0
                  ? 'They have payments recorded, and removing the registration would delete them. Cancel the registration instead — it keeps the payments on their account to refund.'
                  : 'Delete this registration and everything it booked, as if they had never signed up.'
              }
            >
              Remove from this show
            </button>
          )}
        </div>
      )}
    </div>
  );
}


/**
 * What the exhibitor and their horses said about Levels at this show
 * (migration 240). Reference only: GaitDesk checks none of it and the office
 * decides what to do with it, so it is listed, never counted as a check.
 */
function LevelsReported({ answers, spaced }: { answers: ShowLevelAnswer[]; spaced: boolean }) {
  const groups = new Map<string, { title: string; answers: ShowLevelAnswer[] }>();
  for (const a of answers) {
    // Under the association's own name for them: AQHA Skill Level (245).
    const called = a.association_code ? `${a.association_code} ${eligibilityName(a)}` : 'Levels';
    const key = `${called}|${a.subject}|${a.horse_id ?? ''}`;
    const title = a.subject === 'horse' ? `${called} — ${a.horse_name ?? 'Horse'}` : `${called} — rider`;
    const group = groups.get(key) ?? { title, answers: [] };
    group.answers.push(a);
    groups.set(key, group);
  }
  return (
    <div className={spaced ? 'mt-4' : ''}>
      <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: COLORS.accent }}>
        Levels
      </p>
      <p className="text-xs mb-1" style={{ color: COLORS.muted }}>
        As they reported them. GaitDesk does not check levels.
      </p>
      {Array.from(groups.entries()).map(([key, group]) => (
        <div key={key} className="text-sm mb-1">
          <span className="font-medium" style={{ color: COLORS.text }}>
            {group.title}
          </span>
          <ul className="pl-4 list-disc">
            {group.answers.map((a) => (
              <li key={`${a.division ?? ''}|${a.class_key}|${a.level}`} style={{ color: COLORS.text }}>
                {answerLine(a)}
                {a.source === 'registration' && (
                  <span className="text-xs" style={{ color: COLORS.muted }}>
                    {' '}
                    · said at registration{a.reported_by_name ? ` by ${a.reported_by_name}` : ''}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
