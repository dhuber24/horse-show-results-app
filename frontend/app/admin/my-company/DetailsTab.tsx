'use client';

import { useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import DeleteOrganization from './DeleteOrganization';
import type { CompanyDetails, MyCompany } from './types';
import { Badge, Field, Message, TextBox, panelClass, panelStyle, primaryButton, shortDate } from './ui';

const EMPTY: CompanyDetails = {
  contact_name: null,
  contact_title: null,
  contact_email: null,
  contact_phone: null,
  phone: null,
  email: null,
  website: null,
  mailing_address: null,
  mailing_city: null,
  mailing_state: null,
  mailing_zip: null,
  billing_same_as_mailing: true,
  billing_name: null,
  billing_address: null,
  billing_city: null,
  billing_state: null,
  billing_zip: null,
  billing_email: null,
};

type TextKey = Exclude<keyof CompanyDetails, 'billing_same_as_mailing' | 'updated_at'> | 'name';
type Form = Record<TextKey, string> & { billing_same_as_mailing: boolean };

/** The form: the company's name, then its details. */
function toForm(company: MyCompany): Form {
  const d = { ...EMPTY, ...(company.details ?? {}) };
  const form = { name: company.name, billing_same_as_mailing: d.billing_same_as_mailing } as Form;
  for (const key of Object.keys(EMPTY) as (keyof CompanyDetails)[]) {
    if (key === 'billing_same_as_mailing' || key === 'updated_at') continue;
    form[key] = (d[key] as string | null) ?? '';
  }
  return form;
}

function AddressFields({
  form,
  prefix,
  set,
}: {
  form: Form;
  prefix: 'mailing' | 'billing';
  set: (key: TextKey, value: string) => void;
}) {
  return (
    <>
      <Field label="Street address or PO box">
        <TextBox
          value={form[`${prefix}_address`]}
          onChange={(v) => set(`${prefix}_address`, v)}
          autoComplete={`section-${prefix} street-address`}
          maxLength={300}
        />
      </Field>
      <div className="grid grid-cols-[1fr_5rem_7rem] gap-2">
        <Field label="City">
          <TextBox value={form[`${prefix}_city`]} onChange={(v) => set(`${prefix}_city`, v)} autoComplete={`section-${prefix} address-level2`} maxLength={100} />
        </Field>
        <Field label="State">
          <TextBox value={form[`${prefix}_state`]} onChange={(v) => set(`${prefix}_state`, v)} autoComplete={`section-${prefix} address-level1`} maxLength={50} />
        </Field>
        <Field label="ZIP">
          <TextBox value={form[`${prefix}_zip`]} onChange={(v) => set(`${prefix}_zip`, v)} autoComplete={`section-${prefix} postal-code`} maxLength={20} />
        </Field>
      </div>
    </>
  );
}

/**
 * The company's own details (migration 217): its name, who to ask for, how to
 * reach the office, and where post and bills go. All of it is the company's
 * to keep and none of it is checked. The name may not be one another
 * organization goes by, and GaitDesk's admins are told when it changes; a
 * person's own company renamed here stops following their profile. The
 * organization is deleted from the foot of it.
 */
export default function DetailsTab({
  company,
  onChange,
  onDeleted,
}: {
  company: MyCompany;
  onChange: (next: MyCompany) => void;
  onDeleted: (next: MyCompany[]) => void;
}) {
  const [form, setForm] = useState<Form>(() => toForm(company));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const saved = toForm(company);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  const set = (key: TextKey, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setMessage(null);
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/my-company/${company.id}/details`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setSaving(false);
    if (!res?.ok) {
      setMessage({ ok: false, text: errorMessage(body, 'Your details could not be saved. Try again.') });
      return;
    }
    const next = body as MyCompany;
    onChange(next);
    setForm(toForm(next));
    setMessage({ ok: true, text: 'Saved.' });
  };

  return (
    <div className="space-y-4">
      <form
        className={panelClass}
        style={panelStyle}
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty) void save();
        }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <h2 className="text-lg font-semibold flex items-center gap-2 flex-wrap" style={{ color: 'var(--foreground)' }}>
            {company.name}
            {company.personal && <Badge>Your own organization</Badge>}
          </h2>
          {company.details?.updated_at && (
            <span className="text-xs" style={{ color: 'var(--muted)' }}>
              Updated {shortDate(company.details.updated_at)}
            </span>
          )}
        </div>
        <Field
          label="Organization name"
          hint={
            company.personal
              ? 'Your own organization follows the name on your profile until you change it here. After that it keeps the name you give it.'
              : 'What exhibitors see on your shows, and what people type to ask to join your staff.'
          }
        >
          <TextBox value={form.name} onChange={(v) => set('name', v)} autoComplete="organization" maxLength={200} required />
        </Field>

        <fieldset className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <legend className="text-sm font-semibold mb-1 pt-4" style={{ color: 'var(--foreground)' }}>
            Owner or main contact
          </legend>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Who to ask for about {company.name} — the owner, club president or office manager. They don&apos;t need a
            GaitDesk account.
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Name">
              <TextBox value={form.contact_name} onChange={(v) => set('contact_name', v)} autoComplete="name" maxLength={200} />
            </Field>
            <Field label="Title">
              <TextBox value={form.contact_title} onChange={(v) => set('contact_title', v)} placeholder="President, Owner…" maxLength={100} />
            </Field>
            <Field label="Email">
              <TextBox type="email" value={form.contact_email} onChange={(v) => set('contact_email', v)} autoComplete="email" maxLength={320} />
            </Field>
            <Field label="Phone">
              <TextBox type="tel" value={form.contact_phone} onChange={(v) => set('contact_phone', v)} autoComplete="tel" maxLength={40} />
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <legend className="text-sm font-semibold mb-1 pt-4" style={{ color: 'var(--foreground)' }}>
            The show office
          </legend>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Office phone">
              <TextBox type="tel" value={form.phone} onChange={(v) => set('phone', v)} maxLength={40} />
            </Field>
            <Field label="Office email">
              <TextBox type="email" value={form.email} onChange={(v) => set('email', v)} maxLength={320} />
            </Field>
            <Field label="Website" className="sm:col-span-2">
              <TextBox type="url" value={form.website} onChange={(v) => set('website', v)} placeholder="https://" maxLength={300} />
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <legend className="text-sm font-semibold mb-1 pt-4" style={{ color: 'var(--foreground)' }}>
            Mailing address
          </legend>
          <AddressFields form={form} prefix="mailing" set={set} />
        </fieldset>

        <fieldset className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <legend className="text-sm font-semibold mb-1 pt-4" style={{ color: 'var(--foreground)' }}>
            Billing
          </legend>
          <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
            <input
              type="checkbox"
              checked={form.billing_same_as_mailing}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, billing_same_as_mailing: e.target.checked }));
                setMessage(null);
              }}
            />
            Same as mailing address
          </label>
          {!form.billing_same_as_mailing && (
            <>
              <Field label="Name or attention line" hint="The treasurer, or the accounts office.">
                <TextBox value={form.billing_name} onChange={(v) => set('billing_name', v)} maxLength={200} />
              </Field>
              <AddressFields form={form} prefix="billing" set={set} />
            </>
          )}
          <Field
            label="Billing email"
            hint={
              form.contact_email.trim()
                ? `GaitDesk's invoices go here as well as to your show managers — useful for a treasurer without an account. Leave it blank and they go to your main contact, ${form.contact_email.trim()}.`
                : "GaitDesk's invoices go here as well as to your show managers — useful for a treasurer without an account. Leave it blank and they go to your main contact's email."
            }
          >
            <TextBox
              type="email"
              value={form.billing_email}
              onChange={(v) => set('billing_email', v)}
              placeholder={form.contact_email.trim() || undefined}
              maxLength={320}
            />
          </Field>
        </fieldset>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={saving || !dirty}
            title={saving ? 'Saving…' : !dirty ? 'Nothing has changed' : undefined}
            className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
            style={primaryButton}
          >
            {saving ? 'Saving…' : 'Save details'}
          </button>
          {dirty && (
            <button
              type="button"
              onClick={() => {
                setForm(saved);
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

      <DeleteOrganization company={company} onDeleted={onDeleted} />
    </div>
  );
}
