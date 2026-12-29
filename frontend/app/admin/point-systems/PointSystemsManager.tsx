'use client';

import { useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import {
  awardsFromChart,
  blankChart,
  chartDraftFrom,
  type ChartDraft,
  type PointSystem,
  type PointSystemOwner,
} from '@/lib/high-point';
import { ChartGridEditor, ChartPreview } from '@/components/PointChart';
import { useRegisterUnsavedChanges } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';

const inputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;
const labelStyle = { color: 'var(--text-deep)' } as const;
const primaryButton = { backgroundColor: 'var(--accent)', color: 'var(--surface)' } as const;

export type AssociationOption = { id: string; code: string; name: string };

type Draft = {
  id: string | null;
  name: string;
  /** '' only while an admin has yet to choose one: every system is an
   *  organization's (migration 224). */
  companyId: string;
  associationId: string;
  notes: string;
  chart: ChartDraft;
};

function draftFrom(system: PointSystem): Draft {
  return {
    id: system.id,
    name: system.name,
    companyId: system.company_id ?? '',
    associationId: system.association_id ?? '',
    notes: system.notes ?? '',
    chart: chartDraftFrom(system.awards),
  };
}

/**
 * Points systems (migrations 147, 148): the charts that turn a posted placing
 * into high-point points, each kept by a show company for its own shows. A
 * manager or secretary is shown one company's alone, called **templates**, and
 * starts with none: GaitDesk ships no charts of its own (migration 224).
 * Somebody in several picks the company above the page, never in the form (the
 * owner's request, 2026-12-28). A GaitDesk admin sees every company's, and
 * keeps a new one under the company they choose. Each association scores its
 * own way, usually scaled by class size, so a chart is a grid — a row per class
 * size the rules name, a column per place. A flat scale is one row starting at
 * 1. The largest row at or below a class's size applies, which is how a printed
 * chart's "11 or more horses" row reads.
 *
 * The grid itself is `ChartGridEditor`, shared with a show's own chart on its
 * High Point page (migration 153), so the two cannot disagree about what a row
 * means.
 */
export default function PointSystemsManager({
  initialSystems,
  associations,
  owners,
  isAdmin,
}: {
  initialSystems: PointSystem[];
  /** For an admin's association tag; empty for anybody else, who has none. */
  associations: AssociationOption[];
  /** The companies a system made here may be kept under: the one a manager's or
   *  secretary's page is for, or every one for an admin, organizations first. */
  owners: PointSystemOwner[];
  isAdmin: boolean;
}) {
  // An admin with several companies to pick from starts with none chosen, so
  // a chart is never filed under whichever happened to sort first.
  const defaultOwner = isAdmin && owners.length > 1 ? '' : (owners[0]?.id ?? '');
  // Every new template is kept by a company, so an account in none has nowhere
  // to save one. Said before the chart is typed in, not after.
  const canCreate = owners.length > 0;
  const noun = isAdmin ? 'points system' : 'template';
  const [systems, setSystems] = useState<PointSystem[]>(initialSystems);
  const ordered = [...systems].sort((a, b) => a.name.localeCompare(b.name));
  const [draft, setDraft] = useState<Draft | null>(null);
  // The draft as its form opened: a chart typed in is asked about before a link
  // off the page loses it, another organization's among them.
  const [opened, setOpened] = useState('');
  useRegisterUnsavedChanges(() => draft !== null && JSON.stringify(draft) !== opened);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);

  const edit = (next: Draft | null) => {
    setDraft(next);
    setOpened(JSON.stringify(next));
    setError(null);
  };
  const startNew = () =>
    edit({ id: null, name: '', companyId: defaultOwner, associationId: '', notes: '', chart: blankChart() });
  const update = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      setError(`Give the ${noun} a name.`);
      return;
    }
    if (!draft.companyId) {
      setError('Choose the show management organization that keeps it.');
      return;
    }
    const chart = awardsFromChart(draft.chart);
    if ('error' in chart) {
      setError(chart.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(draft.id ? `/api/point-systems/${draft.id}` : '/api/point-systems', {
        method: draft.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: draft.name.trim(),
          company_id: draft.companyId || null,
          association_id: draft.associationId || null,
          notes: draft.notes.trim() || null,
          awards: chart.awards,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(errorMessage(body, `The ${noun} could not be saved.`));
        return;
      }
      const saved = body as PointSystem;
      setSystems((list) =>
        [...list.filter((s) => s.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)),
      );
      edit(null);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (system: PointSystem) => {
    setBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/point-systems/${system.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setDeleteError({ id: system.id, message: errorMessage(body, `The ${noun} could not be deleted.`) });
        return;
      }
      setSystems((list) => list.filter((s) => s.id !== system.id));
      setConfirmDelete(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* With no templates yet, the button is in the empty state below. */}
      {!draft && canCreate && (isAdmin || systems.length > 0) && (
        <button type="button" onClick={startNew} className="px-4 py-2 rounded text-sm font-medium" style={primaryButton}>
          {isAdmin ? '+ Add a points system' : '+ Create a template'}
        </button>
      )}

      {draft && (
        <section className="border rounded-lg p-4 space-y-4" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
          <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>
            {draft.id ? `Edit ${draft.name || noun}` : `New ${noun}`}
          </h2>

          <div className={isAdmin ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3'}>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide" style={labelStyle}>Name</span>
              <input
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
                placeholder="e.g. APHA open show points"
                className="border rounded px-3 py-2 text-sm"
                style={inputStyle}
                maxLength={200}
              />
            </label>
            {/* A tag on the card and nothing more: it scores nothing. Only an
                admin's list, with every association's chart in it, needs one;
                asking a company whose rules it follows read as picking them. */}
            {isAdmin && (
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium uppercase tracking-wide" style={labelStyle}>Association tag</span>
                <select
                  value={draft.associationId}
                  onChange={(e) => update({ associationId: e.target.value })}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                >
                  <option value="">None — a show or club&apos;s own scale</option>
                  {associations.map((a) => (
                    <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {isAdmin && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide" style={labelStyle}>Show management organization</span>
              <select
                value={draft.companyId}
                onChange={(e) => update({ companyId: e.target.value })}
                className="border rounded px-3 py-2 text-sm"
                style={inputStyle}
              >
                {!draft.companyId && <option value="">Choose an organization…</option>}
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}{o.personal ? ' (independent)' : ''}</option>
                ))}
              </select>
              <span className="text-xs" style={{ color: 'var(--muted)' }}>
                Only people in this organization see the {noun} and can choose it for a show or circuit.
              </span>
            </label>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide" style={labelStyle}>Notes</span>
            <textarea
              value={draft.notes}
              onChange={(e) => update({ notes: e.target.value })}
              rows={2}
              maxLength={2000}
              placeholder="Where the chart comes from — printed under every leaderboard that uses it."
              className="border rounded px-3 py-2 text-sm"
              style={inputStyle}
            />
          </label>

          <ChartGridEditor chart={draft.chart} onChange={(chart) => update({ chart })} />

          {error && <p className="text-sm" style={{ color: 'var(--error)' }}>{error}</p>}
          <div className="flex items-center gap-3">
            <button type="button" onClick={save} disabled={busy} className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50" style={primaryButton}>
              {busy ? 'Saving…' : `Save ${noun}`}
            </button>
            <button type="button" onClick={() => edit(null)} disabled={busy} className="text-sm hover:underline" style={{ color: 'var(--muted)' }}>
              Cancel
            </button>
          </div>
        </section>
      )}

      {systems.length === 0 ? (
        isAdmin ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            No show management organization has a points system yet.
          </p>
        ) : !draft && (
          <section className="border border-dashed rounded-lg px-4 py-10 text-center space-y-3" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
            <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>No templates yet</h2>
            <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--muted)' }}>
              {canCreate
                ? 'Create a template with the points each place earns. It is then listed under “Your organization” on the Scoring step of every show you set up.'
                : 'Your account isn’t in a show management organization yet, so there is nowhere to keep a template. Ask GaitDesk to set your show management organization up.'}
            </p>
            {canCreate && (
              <button type="button" onClick={startNew} className="px-4 py-2 rounded text-sm font-medium" style={primaryButton}>
                Create a template
              </button>
            )}
          </section>
        )
      ) : (
        <ul className="space-y-3">
          {ordered.map((system) => {
            return (
            <li key={system.id} className="border rounded-lg p-4 space-y-3" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="font-semibold" style={{ color: 'var(--foreground)' }}>
                    {system.name}
                    {isAdmin && system.company_name && (
                      <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--accent-bg)', color: 'var(--accent-hover)' }}>
                        {system.company_name}
                      </span>
                    )}
                    {isAdmin && system.association_code && (
                      <span className="ml-2 text-xs font-mono font-semibold px-2 py-0.5 rounded" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent)' }}>
                        {system.association_code}
                      </span>
                    )}
                  </div>
                  {/* Counts only what scores by this very system. A show that
                      used the template took a copy (migration 153), so "Used
                      by 0 shows" would be wrong under a template in regular
                      use: a company is told only when there is something. */}
                  {(isAdmin || system.show_count + system.circuit_count > 0) && (
                    <div className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                      Used by {system.show_count} {system.show_count === 1 ? 'show' : 'shows'} and{' '}
                      {system.circuit_count} {system.circuit_count === 1 ? 'circuit' : 'circuits'}
                    </div>
                  )}
                  {system.notes && <p className="text-sm mt-1" style={labelStyle}>{system.notes}</p>}
                </div>
                <div className="flex items-center gap-3 text-sm">
                  {/* The chart opened as a new system. A company's copy sits
                      beside the original under the same owner, where names are
                      unique, so it takes a name of its own. A show takes its
                      copy on its Scoring step or High Point page instead. */}
                  <button
                    type="button"
                    onClick={() =>
                      edit(
                        isAdmin
                          ? { ...draftFrom(system), id: null, companyId: defaultOwner }
                          : { ...draftFrom(system), id: null, name: `${system.name.slice(0, 193)} (copy)` },
                      )
                    }
                    disabled={busy || Boolean(draft)}
                    title={isAdmin ? 'Start a points system from this chart' : 'Start another template from this one'}
                    className="hover:underline disabled:opacity-40"
                    style={{ color: 'var(--accent)' }}
                  >
                    {isAdmin ? 'Use this template' : 'Make a copy'}
                  </button>
                  <button type="button" onClick={() => edit(draftFrom(system))} disabled={busy || Boolean(draft)} className="hover:underline disabled:opacity-40" style={{ color: 'var(--accent)' }}>
                    Edit
                  </button>
                  {confirmDelete === system.id ? (
                    <>
                      <button type="button" onClick={() => remove(system)} disabled={busy} className="font-medium hover:underline" style={{ color: 'var(--error)' }}>
                        Confirm delete
                      </button>
                      <button type="button" onClick={() => { setConfirmDelete(null); setDeleteError(null); }} className="hover:underline" style={{ color: 'var(--muted)' }}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setConfirmDelete(system.id)} disabled={busy} className="hover:underline disabled:opacity-40" style={{ color: 'var(--error)' }}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
              {deleteError?.id === system.id && (
                <p className="text-sm" style={{ color: 'var(--error)' }}>{deleteError.message}</p>
              )}
              <ChartPreview awards={system.awards} />
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
