'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AssociationOption } from '@/components/AssociationSelect';
import AutomateShowCard from '@/components/AutomateShowCard';
import VenueOptions from '@/components/VenueOptions';
import FoldingSection from '@/components/FoldingSection';
import OnlinePaymentsQuestion, { onlinePaymentsSummary, type OnlinePaymentsChoice } from '@/components/OnlinePaymentsQuestion';
import OrganizationSetting from '@/components/OrganizationSetting';
import RegistrationQuestions from '@/components/RegistrationQuestions';
import ShowAssociationsQuestion from '@/components/ShowAssociationsQuestion';
import { errorMessage } from '@/lib/api-error';
import { UNANSWERED, saidNow, useDefaultsCheck } from '@/lib/association-defaults';
import { formatDateRange } from '@/lib/my-shows';
import { addNewStaff, isBlank, newStaffProblem, NO_NEW_STAFF, type StaffAdded } from '@/lib/new-staff';
import { countDifferences, onlinePaymentsDifference, stepOneDifferences } from '@/lib/organization-settings';
import type { MyFeatures } from '@/lib/show-companies';
import { keepInAddress, startingAssociations, type ShowOrganization } from '@/lib/show-organizations';
import { prefillRegistration, type SelfEntryCloses } from '@/lib/registration-window';
import { pickedAssociations, pickedLine } from '@/lib/show-breed-association';
import SecretaryQuestion, { SecretaryResult, type ExistingSecretary, type ExtraSecretary } from './SecretaryQuestion';
import { OrganizationBlocked, OrganizationQuestion } from './ShowOrganization';

type Venue = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
};


const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  borderSoft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
  warn: 'var(--text-deep)',
  warnSoft: 'var(--warning-bg)',
} as const;

/**
 * Step 1 of a new show. Which organization it is for comes first, and the rest
 * waits for it: the show starts with that organization's settings, rules and
 * lists, and its breed associations and clubs, sign-up answers and venues fill in
 * this page.
 */
export default function Step1Client({
  callerRole,
  callerUserId,
  venues,
  associations,
  secretaries,
  organizations,
  initialCompanyId,
  mine,
}: {
  callerRole: string;
  callerUserId: string | null;
  venues: Venue[];
  /** The breed associations and clubs a show may be put on for. */
  associations: AssociationOption[];
  secretaries: ExistingSecretary[];
  /** Every organization the show could be for. Empty only for an admin on a
   *  GaitDesk with none, whose show is then for nobody. */
  organizations: ShowOrganization[];
  /** '' asks. */
  initialCompanyId: string;
  mine: MyFeatures;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Every section is saved by *Create show*, so they start open; each folds from its
  // title (`FoldingSection`), and a refusal opens the one at fault.
  const [folded, setFolded] = useState({ details: false, secretary: false, payments: false });
  const reopen = (key: 'details' | 'secretary') => setFolded((prev) => ({ ...prev, [key]: false }));
  const [companyId, setCompanyId] = useState(initialCompanyId);
  const organizationOf = (id: string) => organizations.find((o) => o.id === id);
  const organization = organizationOf(companyId);
  const [touched, setTouched] = useState({ associations: false, entry_deadline: false, self_entry: false });

  const [form, setForm] = useState(() =>
    prefillRegistration(
      {
        name: '',
        association_ids: startingAssociations(organization, associations),
        venue_id: '',
        start_date: '',
        end_date: '',
        entry_deadline: '',
        self_entry_closes: '' as SelfEntryCloses | '',
        self_entry_closes_on: '',
      },
      organization,
      { entry_deadline: false, self_entry: false },
    ),
  );
  const picked = pickedAssociations(associations, form.association_ids);
  // Whatever is answered and not by the office came from the organization.
  const prefilled =
    (!touched.entry_deadline && Boolean(form.entry_deadline)) || (!touched.self_entry && Boolean(form.self_entry_closes));

  const different = organization ? stepOneDifferences(organization, form, associations) : {};
  const defaultsCheck = useDefaultsCheck({
    defaults: organization?.association_ids,
    picked: form.association_ids,
    options: associations,
  });
  const said = saidNow(error, defaultsCheck);

  const [extra, setExtra] = useState<ExtraSecretary>({ mode: 'none', id: '', person: NO_NEW_STAFF });
  const [payments, setPayments] = useState<OnlinePaymentsChoice>('organization');
  // The show is made, and there is something to read about its new secretary.
  const [result, setResult] = useState<{ showId: string; added: StaffAdded | null; error: string | null } | null>(null);

  function handleField(key: Exclude<keyof typeof form, 'association_ids'>, value: string) {
    if (key === 'entry_deadline') setTouched((prev) => ({ ...prev, entry_deadline: true }));
    if (key === 'self_entry_closes_on') setTouched((prev) => ({ ...prev, self_entry: true }));
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      // New dates move whatever the organization's settings filled in.
      return key === 'start_date' || key === 'end_date' ? prefillRegistration(next, organization, touched) : next;
    });
  }

  function pickCompany(id: string) {
    const its = organizationOf(id);
    setCompanyId(id);
    setForm((prev) => ({
      ...prefillRegistration(prev, its, touched),
      association_ids: touched.associations ? prev.association_ids : startingAssociations(its, associations),
    }));
    keepInAddress(id);
  }

  function validateBasics(): string | null {
    if (!form.name.trim()) return 'Show name is required.';
    if (!form.start_date) return 'Start date is required.';
    if (!form.end_date) return 'End date is required.';
    if (form.end_date < form.start_date) return 'End date must be on or after start date.';
    // Asked of every show (migration 159). Required here, where every show
    // starts, and again to publish — for a show created some other way.
    if (!form.entry_deadline) return 'Choose the last day exhibitors can sign up online.';
    if (form.entry_deadline > form.end_date)
      return 'The last day to sign up online can be no later than the show’s last day.';
    if (!form.self_entry_closes) return 'Choose until when exhibitors can enter and scratch their own classes.';
    if (form.self_entry_closes === 'on_date') {
      if (!form.self_entry_closes_on)
        return 'Choose the last day exhibitors can enter and scratch their own classes online.';
      if (form.self_entry_closes_on > form.end_date)
        return 'The last day for exhibitors’ own class changes can be no later than the show’s last day.';
    }
    return defaultsCheck.unanswered && UNANSWERED;
  }

  function validateSecretary(): string | null {
    // Left blank is nobody, not a mistake.
    return extra.mode === 'create' && !isBlank(extra.person) ? newStaffProblem(extra.person) : null;
  }

  /** The one more secretary asked for, on the show just made. */
  async function addSecretary(showId: string): Promise<StaffAdded | { error: string } | null> {
    if (extra.mode === 'create' && !isBlank(extra.person)) {
      // An independent's own organization is themselves.
      const join = extra.person.join && Boolean(organization) && !organization?.personal;
      return addNewStaff(showId, 'SHOW_SECRETARY', { ...extra.person, join });
    }
    if (extra.mode !== 'pick' || !extra.id) return null;
    const res = await fetch(`/api/shows/${showId}/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: extra.id }),
    }).catch(() => null);
    if (res?.ok || res?.status === 409) return null;
    return { error: errorMessage(await res?.json().catch(() => null), 'Try again on Basics & Staff.') };
  }

  async function submit() {
    const basicsError = validateBasics();
    if (basicsError) {
      setError(basicsError);
      reopen('details');
      return;
    }
    const secError = validateSecretary();
    if (secError) {
      setError(secError);
      reopen('secretary');
      return;
    }

    setError(null);
    setBusy(true);
    try {
      const createRes = await fetch('/api/shows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          breed_associations: picked.breeds.map((a) => ({ association_id: a.id })),
          club_ids: picked.clubs.map((a) => a.id),
          venue_id: form.venue_id || null,
          start_date: form.start_date,
          end_date: form.end_date,
          entry_deadline: form.entry_deadline,
          self_entry_closes: form.self_entry_closes,
          self_entry_closes_on: form.self_entry_closes === 'on_date' ? form.self_entry_closes_on : null,
          status: 'DRAFT',
          online_payments: payments,
          ...(organization ? { company_id: organization.id } : {}),
        }),
      });
      const created = await createRes.json().catch(() => null);
      if (!createRes.ok) {
        // A Pydantic 422 carries a list, not a string (`lib/api-error.ts`).
        setError(errorMessage(created, 'Failed to create show.'));
        reopen('details');
        return;
      }
      const showId: string = created.id;

      const secretary = await addSecretary(showId);
      if (secretary && ('error' in secretary || (secretary.unconfirmed && !secretary.email_sent))) {
        setResult({
          showId,
          added: 'error' in secretary ? null : secretary,
          error: 'error' in secretary ? secretary.error : null,
        });
        return;
      }
      router.push(`/admin/shows/${showId}/setup/judges`);
    } finally {
      setBusy(false);
    }
  }

  // Folded, each section in one line.
  const detailsSummary =
    [
      form.name.trim() || 'No name yet',
      pickedLine(picked),
      form.start_date && form.end_date ? formatDateRange(form.start_date, form.end_date) : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const added =
    extra.mode === 'pick'
      ? secretaries.find((x) => x.id === extra.id)?.full_name
      : extra.mode === 'create'
        ? [extra.person.first_name, extra.person.last_name].join(' ').trim()
        : '';
  const secretarySummary =
    [...(organization?.secretaries ?? []).map((x) => x.full_name), added].filter(Boolean).join(', ') || 'None yet';
  const paymentsDifferent =
    organization?.online_payments_on === undefined || organization.online_payments_unavailable
      ? undefined
      : onlinePaymentsDifference(organization.online_payments_on, payments);

  const question = (
    <OrganizationQuestion
      organizations={organizations}
      value={companyId}
      onChange={pickCompany}
      hint="The show starts with that organization’s settings, rules, divisions, events and classes."
    />
  );
  // What is typed below stays in this component, and is there again once the
  // organization is one that can set up a show.
  if (organizations.length > 0 && (!organization || organization.blocked_by)) {
    return (
      <div className="space-y-6">
        {question}
        {organization && <OrganizationBlocked organization={organization} mine={mine} />}
      </div>
    );
  }

  if (result) {
    return (
      <SecretaryResult
        showName={form.name.trim()}
        added={result.added}
        error={result.error}
        onContinue={() => router.push(`/admin/shows/${result.showId}/setup/judges`)}
        onStaff={() => router.push(`/admin/shows/${result.showId}/edit`)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {question}

      {/* The other door: a show whose club has already laid out its bill can
          start from that instead of being keyed in step by step. A paid
          feature (migration 142): the card is the same for everybody, and
          only the button knows whether this organization is on the plan. */}
      <AutomateShowCard mine={mine} organization={organization} />

      {said && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
          role="alert"
        >
          {said}
        </div>
      )}

      <FoldingSection
        title="Show details"
        different={countDifferences(different)}
        summary={detailsSummary}
        open={!folded.details}
        onToggle={() => setFolded((prev) => ({ ...prev, details: !prev.details }))}
      >

        <Field label="Show name *">
          <input
            type="text"
            value={form.name}
            onChange={(e) => handleField('name', e.target.value)}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
            placeholder="e.g. Spring Classic 2026"
          />
        </Field>

        <Field label="Venue (optional)">
          <select
            value={form.venue_id}
            onChange={(e) => handleField('venue_id', e.target.value)}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
          >
            <option value="">No venue selected</option>
            <VenueOptions venues={venues} ownIds={organization?.venue_ids} />
          </select>
        </Field>

        <div className="flex flex-wrap gap-x-4 gap-y-3">
          <Field label="Start date *">
            <input
              type="date"
              value={form.start_date}
              onChange={(e) => handleField('start_date', e.target.value)}
              className="w-44 border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            />
          </Field>
          <Field label="End date *">
            <input
              type="date"
              value={form.end_date}
              onChange={(e) => handleField('end_date', e.target.value)}
              className="w-44 border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            />
          </Field>
        </div>

        <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <OrganizationSetting difference={different.association_ids} saysSo>
            <ShowAssociationsQuestion
              options={associations}
              picked={form.association_ids}
              onChange={(association_ids) => {
                setTouched((prev) => ({ ...prev, associations: true }));
                setForm((prev) => ({ ...prev, association_ids }));
              }}
              hint="This decides which of your organization’s divisions, events and classes the show starts with."
              check={defaultsCheck}
            >
              {/* Left out where an API from before 2026-12-29 did not say. */}
              {organization?.association_ids && (
                <OrganizationsAnswer
                  organization={organization}
                  answered={startingAssociations(organization, associations).length > 0}
                  changed={touched.associations}
                  canAnswer={callerRole !== 'ADMIN'}
                />
              )}
            </ShowAssociationsQuestion>
          </OrganizationSetting>
        </div>

        <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <RegistrationQuestions
            entryDeadline={form.entry_deadline}
            selfEntryCloses={form.self_entry_closes}
            selfEntryClosesOn={form.self_entry_closes_on}
            endDate={form.end_date}
            onSelfEntryClosesOn={(value) => handleField('self_entry_closes_on', value)}
            onEntryDeadline={(value) => handleField('entry_deadline', value)}
            onSelfEntryCloses={(value) => {
              setTouched((prev) => ({ ...prev, self_entry: true }));
              setForm((prev) => ({ ...prev, self_entry_closes: value }));
            }}
            unansweredNote={null}
            different={different}
          />
          {prefilled && (
            <p className="text-xs mt-2" style={{ color: COLORS.muted }}>
              Filled in from {!organization || organization.personal ? 'your' : `${organization.name}’s`} Show Settings
              on My Organizations — change anything for this show.
            </p>
          )}
        </div>
      </FoldingSection>

      <FoldingSection
        title="Show Secretary"
        hint="You can add more, and scribes and gate stewards, on Basics & Staff once the show is created."
        summary={secretarySummary}
        open={!folded.secretary}
        onToggle={() => setFolded((prev) => ({ ...prev, secretary: !prev.secretary }))}
      >
        <SecretaryQuestion
          organization={organization}
          secretaries={secretaries}
          callerUserId={callerUserId}
          value={extra}
          onChange={setExtra}
        />
      </FoldingSection>

      {/* Nobody's show takes no payments: they go to its organization's Stripe account. */}
      {organization && (
        <FoldingSection
          title="Online Payments"
          difference={paymentsDifferent}
          hint="Whether exhibitors can pay their balance by card or bank."
          summary={onlinePaymentsSummary(payments, organization.name)}
          open={!folded.payments}
          onToggle={() => setFolded((prev) => ({ ...prev, payments: !prev.payments }))}
        >
          <OnlinePaymentsQuestion
            organization={{
              id: organization.id,
              name: organization.name,
              canManage: callerRole !== 'ADMIN',
            }}
            value={payments}
            onChange={setPayments}
          />
        </FoldingSection>
      )}

      <div
        className="p-4 rounded-lg border flex items-center justify-end gap-3 flex-wrap"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.warnSoft }}
      >
        <button
          type="button"
          onClick={() => router.push('/admin/shows')}
          className="text-sm rounded px-3 py-2 border"
          style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: 'var(--surface)' }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={submit}
          className="text-sm rounded px-4 py-2 disabled:opacity-50"
          style={{ backgroundColor: COLORS.warn, color: 'var(--surface)' }}
        >
          {busy ? 'Creating…' : 'Create show & continue →'}
        </button>
      </div>
    </div>
  );
}

/** Under the checked breed associations and clubs: that they are the
 *  organization's own answers, or that it has not given any. */
function OrganizationsAnswer({
  organization,
  answered,
  changed,
  canAnswer,
}: {
  organization: ShowOrganization;
  answered: boolean;
  /** The office has checked or unchecked one for this show. */
  changed: boolean;
  /** My Organizations is its own managers' and secretaries' page. */
  canAnswer: boolean;
}) {
  const { personal, name, id } = organization;
  if (answered) {
    return changed ? null : (
      <p className="text-xs" style={{ color: COLORS.muted }}>
        Filled in from {personal ? 'your' : `${name}’s`} answer on My Organizations — change anything for this show.
      </p>
    );
  }
  return (
    <p className="text-xs" style={{ color: 'var(--text-deep)' }}>
      {personal ? 'You haven’t' : `${name} hasn’t`} said on My Organizations what shows {personal ? 'you put' : 'it puts'}{' '}
      on, so nothing is filled in here.
      {canAnswer && (
        <>
          {' '}
          <Link
            href={`/admin/my-company?tab=details&company=${id}`}
            target="_blank"
            className="underline"
            style={{ color: 'var(--accent)' }}
          >
            Answer it once
          </Link>
          , and each new show starts with it.
        </>
      )}
    </p>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
        {label}
      </span>
      {children}
    </label>
  );
}
