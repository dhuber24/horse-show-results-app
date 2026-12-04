'use client';

import { useId, useState, type ReactNode } from 'react';
import { backNumberLabel } from '@/components/BackNumberQuestion';
import SelfCancelPolicy from '@/components/SelfCancelPolicy';
import { errorMessage } from '@/lib/api-error';
import { OnlinePaymentsPanel, type OnlinePayments } from './CompanyBilling';
import type { MyCompany, SelfEntryDefault, ShowDefaults } from './types';
import { Field, Message, inputClass, inputStyle, panelClass, panelStyle, primaryButton, shortDate } from './ui';

const BACK_NUMBERS: ShowDefaults['back_number_per'][] = ['exhibitor', 'horse', 'pair'];

const SELF_ENTRY: { value: SelfEntryDefault | null; label: string }[] = [
  { value: null, label: 'Ask each time' },
  { value: 'class_start', label: 'Until each class starts' },
  { value: 'office_only', label: 'Never — the show office does it' },
  { value: 'on_date', label: 'Until a number of days before the show' },
];

/** The form keeps numbers as strings, so a box can be cleared mid-edit. */
type Form = Omit<
  ShowDefaults,
  | 'self_entry_days_before'
  | 'entry_deadline_days_before'
  | 'health_certificate_valid_days'
  | 'vaccination_valid_days'
  | 'stall_inspection_fee_cents'
  | 'vaccination_notes'
  | 'public_notes'
  | 'saved'
  | 'updated_at'
  | 'updated_by_name'
> & {
  self_entry_days_before: string;
  entry_deadline_ask: boolean;
  entry_deadline_days_before: string;
  health_certificate_valid_days: string;
  vaccination_valid_days: string;
  stall_inspection_fee: string;
  vaccination_notes: string;
  public_notes: string;
};

function toForm(d: ShowDefaults): Form {
  return {
    back_number_per: d.back_number_per,
    self_entry_closes: d.self_entry_closes,
    self_entry_days_before: d.self_entry_days_before == null ? '7' : String(d.self_entry_days_before),
    entry_deadline_ask: d.entry_deadline_days_before == null,
    entry_deadline_days_before: d.entry_deadline_days_before == null ? '14' : String(d.entry_deadline_days_before),
    requires_coggins: d.requires_coggins,
    requires_health_certificate: d.requires_health_certificate,
    health_certificate_valid_days: String(d.health_certificate_valid_days),
    requires_vaccination: d.requires_vaccination,
    vaccination_valid_days: String(d.vaccination_valid_days),
    vaccination_notes: d.vaccination_notes ?? '',
    requires_physical_document_check: d.requires_physical_document_check,
    requires_membership_card_check: d.requires_membership_card_check,
    requires_horse_age_check: d.requires_horse_age_check,
    requires_registration_papers_check: d.requires_registration_papers_check,
    shavings_ban_outside: d.shavings_ban_outside,
    stall_per_horse_required: d.stall_per_horse_required,
    stall_inspection_required: d.stall_inspection_required,
    stall_inspection_fee: d.stall_inspection_fee_cents == null ? '' : (d.stall_inspection_fee_cents / 100).toFixed(2),
    stall_groups_enabled: d.stall_groups_enabled,
    public_notes: d.public_notes ?? '',
  };
}

function wholeNumber(value: string, min: number, max: number): number | null {
  const n = Number(value);
  return value.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** What the form would send, or the first thing wrong with it. */
function toBody(form: Form): { body: Omit<ShowDefaults, 'saved' | 'updated_at' | 'updated_by_name'> } | { problem: string } {
  const selfDays = form.self_entry_closes === 'on_date' ? wholeNumber(form.self_entry_days_before, 0, 365) : null;
  if (form.self_entry_closes === 'on_date' && selfDays === null)
    return { problem: 'Class changes: give a number of days from 0 to 365.' };
  const deadline = form.entry_deadline_ask ? null : wholeNumber(form.entry_deadline_days_before, 0, 365);
  if (!form.entry_deadline_ask && deadline === null)
    return { problem: 'Sign-up deadline: give a number of days from 0 to 365.' };
  const cvi = wholeNumber(form.health_certificate_valid_days, 1, 3650);
  if (cvi === null) return { problem: 'Health certificate: give a number of days from 1 to 3650.' };
  const vaccination = wholeNumber(form.vaccination_valid_days, 1, 3650);
  if (vaccination === null) return { problem: 'Vaccinations: give a number of days from 1 to 3650.' };
  let fee: number | null = null;
  if (form.stall_inspection_required && form.stall_inspection_fee.trim() !== '') {
    const dollars = Number(form.stall_inspection_fee);
    if (!Number.isFinite(dollars) || dollars <= 0) return { problem: 'Stall inspection fee: give an amount, or leave it blank for none.' };
    fee = Math.round(dollars * 100);
  }
  return {
    body: {
      back_number_per: form.back_number_per,
      self_entry_closes: form.self_entry_closes,
      self_entry_days_before: selfDays,
      entry_deadline_days_before: deadline,
      requires_coggins: form.requires_coggins,
      requires_health_certificate: form.requires_health_certificate,
      health_certificate_valid_days: cvi,
      requires_vaccination: form.requires_vaccination,
      vaccination_valid_days: vaccination,
      vaccination_notes: form.vaccination_notes.trim() || null,
      requires_physical_document_check: form.requires_physical_document_check,
      requires_membership_card_check: form.requires_membership_card_check,
      requires_horse_age_check: form.requires_horse_age_check,
      requires_registration_papers_check: form.requires_registration_papers_check,
      shavings_ban_outside: form.shavings_ban_outside,
      stall_per_horse_required: form.stall_per_horse_required,
      stall_inspection_required: form.stall_inspection_required,
      stall_inspection_fee_cents: fee,
      stall_groups_enabled: form.stall_groups_enabled,
      public_notes: form.public_notes.trim() || null,
    },
  };
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
      <legend className="sr-only">{title}</legend>
      <div>
        <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
          {title}
        </h3>
        {hint && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            {hint}
          </p>
        )}
      </div>
      {children}
    </fieldset>
  );
}

function Switch({
  label,
  detail,
  checked,
  onChange,
  children,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div>
      <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
        <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>
          <span className="font-medium" style={{ color: 'var(--foreground)' }}>
            {label}
          </span>
          {detail && (
            <span className="block text-xs" style={{ color: 'var(--muted)' }}>
              {detail}
            </span>
          )}
        </span>
      </label>
      {checked && children && <div className="ml-6 mt-2 space-y-2">{children}</div>}
    </div>
  );
}

function DaysBox({
  value,
  onChange,
  label,
  min,
  max,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  min: number;
  max: number;
}) {
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      className="w-20 border rounded px-2 py-1 text-sm"
      style={inputStyle}
    />
  );
}

/**
 * What every new show of the company's starts with (migration 217). Copied
 * onto a show when it is created and never read again, so a show's setup can
 * change anything here for itself and a change here touches no show that
 * already exists. A show read off its bill keeps what the bill says.
 */
function ShowDefaultsForm({ company, initial }: { company: MyCompany; initial: ShowDefaults }) {
  const group = useId();
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState<Form>(() => toForm(initial));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(saved));
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setMessage(null);
  };
  const anyHealthDocument = form.requires_coggins || form.requires_health_certificate || form.requires_vaccination;

  const save = async () => {
    const result = toBody(form);
    if ('problem' in result) {
      setMessage({ ok: false, text: result.problem });
      return;
    }
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/my-company/${company.id}/show-defaults`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result.body),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setSaving(false);
    if (!res?.ok) {
      setMessage({ ok: false, text: errorMessage(body, 'Your settings could not be saved. Try again.') });
      return;
    }
    setSaved(body as ShowDefaults);
    setForm(toForm(body as ShowDefaults));
    setMessage({ ok: true, text: 'Saved. Your next new show starts with these.' });
  };

  return (
    <form
      className={panelClass}
      style={panelStyle}
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) void save();
      }}
    >
      <div>
        <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
          Show Setup Defaults
        </h2>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Use these settings to preset rules and requirements for ALL shows you run. Anything set here can be changed
          in each show&apos;s setup.
        </p>
        {saved.saved && saved.updated_at && (
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
            Last changed {shortDate(saved.updated_at)}
            {saved.updated_by_name ? ` by ${saved.updated_by_name}` : ''}.
          </p>
        )}
      </div>

      <Group title="Sign-up and class entries" hint="Step 1 of a new show fills these in for you to check.">
        <div className="space-y-2">
          <p className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
            Last day to sign up online
          </p>
          <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
            <input type="radio" name={`${group}-deadline`} checked={form.entry_deadline_ask} onChange={() => set('entry_deadline_ask', true)} />
            Ask each time
          </label>
          <label className="flex items-center gap-2 text-sm flex-wrap" style={{ color: 'var(--text-deep)' }}>
            <input type="radio" name={`${group}-deadline`} checked={!form.entry_deadline_ask} onChange={() => set('entry_deadline_ask', false)} />
            <DaysBox
              value={form.entry_deadline_days_before}
              onChange={(v) => {
                set('entry_deadline_days_before', v);
                set('entry_deadline_ask', false);
              }}
              label="Days before the show that online sign-up closes"
              min={0}
              max={365}
            />
            days before the show&apos;s first day
          </label>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
            Exhibitors enter and scratch their own classes
          </p>
          {SELF_ENTRY.map((option) => (
            <label key={option.value ?? 'ask'} className="flex items-center gap-2 text-sm flex-wrap" style={{ color: 'var(--text-deep)' }}>
              <input
                type="radio"
                name={`${group}-self-entry`}
                checked={form.self_entry_closes === option.value}
                onChange={() => set('self_entry_closes', option.value)}
              />
              {option.value === 'on_date' ? (
                <>
                  Until
                  <DaysBox
                    value={form.self_entry_days_before}
                    onChange={(v) => {
                      set('self_entry_days_before', v);
                      set('self_entry_closes', 'on_date');
                    }}
                    label="Days before the show that exhibitors' own class changes close"
                    min={0}
                    max={365}
                  />
                  days before the show&apos;s first day
                </>
              ) : (
                option.label
              )}
            </label>
          ))}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
            Back numbers
          </p>
          {BACK_NUMBERS.map((value) => (
            <label key={value} className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
              <input type="radio" name={`${group}-back-numbers`} checked={form.back_number_per === value} onChange={() => set('back_number_per', value)} />
              {backNumberLabel(value)}
            </label>
          ))}
        </div>
      </Group>

      <Group title="Health papers" hint="What exhibitors upload for each horse.">
        <Switch
          label="Negative Coggins (EIA)"
          detail="Require exhibitors to upload a current Coggins document."
          checked={form.requires_coggins}
          onChange={(v) => set('requires_coggins', v)}
        />
        <Switch
          label="Health certificate (CVI)"
          detail="Usually only for out-of-state arrivals, or a venue that insists."
          checked={form.requires_health_certificate}
          onChange={(v) => set('requires_health_certificate', v)}
        >
          <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
            Good for
            <DaysBox value={form.health_certificate_valid_days} onChange={(v) => set('health_certificate_valid_days', v)} label="Days a health certificate is good for" min={1} max={3650} />
            days from issue
          </label>
        </Switch>
        <Switch
          label="Vaccination records"
          detail="Which shots a horse needs is the venue's rule — describe them for exhibitors."
          checked={form.requires_vaccination}
          onChange={(v) => set('requires_vaccination', v)}
        >
          <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
            Good for
            <DaysBox value={form.vaccination_valid_days} onChange={(v) => set('vaccination_valid_days', v)} label="Days vaccination records are good for" min={1} max={3650} />
            days from issue
          </label>
          <textarea
            rows={2}
            value={form.vaccination_notes}
            onChange={(e) => set('vaccination_notes', e.target.value)}
            placeholder="e.g. Flu/rhino within 6 months; rabies current."
            maxLength={2000}
            aria-label="Which vaccinations"
            className={`${inputClass} w-full`}
            style={inputStyle}
          />
        </Switch>
      </Group>

      <Group title="Checked at the registration desk" hint="What your office looks over in person before an entry. The desk flags what's missing; it never turns anybody away.">
        <Switch
          label="Membership cards"
          detail="The exhibitor's card for each association or club the show runs under."
          checked={form.requires_membership_card_check}
          onChange={(v) => set('requires_membership_card_check', v)}
        />
        <Switch
          label="Horse registration papers"
          detail="Each horse's registration certificate."
          checked={form.requires_registration_papers_check}
          onChange={(v) => set('requires_registration_papers_check', v)}
        />
        <Switch
          label="Horse's age"
          detail="The foaling date on each horse's papers, for age-restricted classes."
          checked={form.requires_horse_age_check}
          onChange={(v) => set('requires_horse_age_check', v)}
        />
        <Switch
          label="Health documents, in person"
          detail={
            anyHealthDocument
              ? 'Exhibitors show the original of each health paper. Untick if the upload is enough.'
              : 'No health paper is required above, so there is nothing to show in person.'
          }
          checked={form.requires_physical_document_check}
          onChange={(v) => set('requires_physical_document_check', v)}
        />
      </Group>

      <Group title="Stalling">
        <Switch
          label="Ban outside shavings"
          detail="Exhibitors buy shavings from the show."
          checked={form.shavings_ban_outside}
          onChange={(v) => set('shavings_ban_outside', v)}
        />
        <Switch
          label="Every horse entered needs its own stall"
          detail="The desk flags an exhibitor with more horses than stalls."
          checked={form.stall_per_horse_required}
          onChange={(v) => set('stall_per_horse_required', v)}
        />
        <Switch
          label="Require stall inspections before checkout"
          detail="The desk is reminded to look each exhibitor's stalls over when they check out."
          checked={form.stall_inspection_required}
          onChange={(v) => set('stall_inspection_required', v)}
        >
          <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
            Inspection fee $
            <input
              type="number"
              min={0.01}
              step={0.01}
              value={form.stall_inspection_fee}
              onChange={(e) => set('stall_inspection_fee', e.target.value)}
              placeholder="none"
              aria-label="Stall inspection fee"
              className="w-24 border rounded px-2 py-1 text-sm"
              style={inputStyle}
            />
            <span className="text-xs" style={{ color: 'var(--muted)' }}>
              {form.stall_inspection_fee.trim() ? '' : 'Leave blank to charge nothing.'}
            </span>
          </label>
        </Switch>
        <Switch
          label="Exhibitors can form stalling groups"
          detail="Friends and barns stall together, and a group counts as one booking."
          checked={form.stall_groups_enabled}
          onChange={(v) => set('stall_groups_enabled', v)}
        />
      </Group>

      <Group title="Notes for exhibitors" hint="Printed on each new show's page — your standing rules, like dogs on leashes or golf carts. A show can add to them.">
        <Field label="Show notes">
          <textarea
            rows={4}
            value={form.public_notes}
            onChange={(e) => set('public_notes', e.target.value)}
            maxLength={5000}
            className={`${inputClass} w-full`}
            style={inputStyle}
          />
        </Field>
      </Group>

      <div className="flex items-center gap-3 flex-wrap pt-2">
        <button
          type="submit"
          disabled={saving || !dirty}
          title={saving ? 'Saving…' : !dirty ? 'Nothing has changed' : undefined}
          className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
          style={primaryButton}
        >
          {saving ? 'Saving…' : 'Save show settings'}
        </button>
        {dirty && (
          <button
            type="button"
            onClick={() => {
              setForm(toForm(saved));
              setMessage(null);
            }}
            className="text-sm hover:underline"
            style={{ color: 'var(--muted)' }}
          >
            Undo changes
          </button>
        )}
        <Message message={message} />
      </div>
    </form>
  );
}

/**
 * Show Settings: what every new show starts with, and the two policies that
 * hold at every show the company runs, read live -- how late exhibitors may
 * cancel themselves (migration 157) and online payments from exhibitors,
 * with who pays the card fee (migration 172).
 */
export default function ShowSettingsTab({
  company,
  defaults,
  online,
  stripeReturn,
  onChange,
}: {
  company: MyCompany;
  defaults: ShowDefaults | null;
  online: OnlinePayments | null;
  stripeReturn: string | null;
  onChange: (next: MyCompany) => void;
}) {
  // The company's own policy, written outright.
  const savePolicy = async (daysBefore: number): Promise<string | null> => {
    const res = await fetch(`/api/my-company/${company.id}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ self_cancel_days_before: daysBefore }),
    }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) return errorMessage(body, 'The cancellation policy could not be saved.');
    onChange(body as MyCompany);
    return null;
  };

  return (
    <div className="space-y-4">
      {defaults ? (
        <ShowDefaultsForm company={company} initial={defaults} />
      ) : (
        <p className="text-sm rounded border p-3" style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}>
          Your show settings could not be loaded. Refresh in a moment.
        </p>
      )}

      <section className={panelClass} style={panelStyle}>
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
            At every show you run
          </h2>
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            These are {company.name}&apos;s policies rather than a show&apos;s, so a change reaches every show at once —
            those already set up included.
          </p>
        </div>
        <SelfCancelPolicy value={company.self_cancel_days_before ?? 0} onSave={savePolicy} />
      </section>

      {online && <OnlinePaymentsPanel companyId={company.id} initial={online} stripeReturn={stripeReturn} />}
    </div>
  );
}
