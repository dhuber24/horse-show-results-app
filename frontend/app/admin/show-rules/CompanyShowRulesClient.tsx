'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  HorseRiderRulesEditor,
  type HorseRiderPersist,
  type HorseRiderRules,
} from '@/app/admin/shows/[id]/setup/show-rules/HorseRiderRulesClient';
import EntryRequirementsEditor from '@/components/show-rules/EntryRequirementsEditor';
import JudgingEditor from '@/components/show-rules/JudgingEditor';
import RulesTabs from '@/components/show-rules/RulesTabs';
import { errorMessage } from '@/lib/api-error';
import { pairsOf, toldApartBy, withWhose } from '@/lib/company-lists';
import { divisionLabel } from '@/lib/division-label';
import {
  RULE_TABS,
  RULE_TAB_LABELS,
  type CompanyShowRules,
  type EntryRequirements,
  type RuleTab,
} from '@/lib/show-rules';
import { shortDate } from '../my-company/ui';

/** Saves one tab; resolves to the whole page as saved. */
async function put(companyId: string, part: string, body: unknown): Promise<CompanyShowRules> {
  let res: Response;
  try {
    res = await fetch(`/api/my-company/${companyId}/show-rules/${part}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Network error — please try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(json, 'Could not save these rules.'));
  return json as CompanyShowRules;
}

/** The page's lists as its rules name them: a name there more than once is said with
 *  whose it is, "Amateur (APHA)", as each has rules of its own. */
function listsToldApart(page: CompanyShowRules): Pick<CompanyShowRules, 'divisions' | 'disciplines'> {
  const [division, event] = [toldApartBy(page.divisions), toldApartBy(page.disciplines)];
  return {
    divisions: page.divisions.map((d) => {
      const whose = division(d);
      return whose
        ? { ...d, name: withWhose(d.name, whose), label: divisionLabel(d.name, d.age_min, d.age_max, whose) }
        : d;
    }),
    disciplines: page.disciplines.map((e) => ({ ...e, name: withWhose(e.name, event(e)) })),
  };
}

/** The Horses & Riders tab's rules in the show step's shape: the organization's
 *  lists, each division under every event a show has it with, and no classes. */
function horseRiderRulesOf(page: CompanyShowRules): HorseRiderRules {
  const hr = page.horses_riders;
  const { divisions, disciplines } = listsToldApart(page);
  return {
    answered: hr.answered,
    horses_per_rider: hr.horses_per_rider,
    riders_per_horse: hr.riders_per_horse,
    horses_per_rider_each: hr.horses_per_rider_each,
    horses_per_rider_count: hr.horses_per_rider_count,
    riders_per_horse_each: hr.riders_per_horse_each,
    riders_per_horse_count: hr.riders_per_horse_count,
    horse_more_than_once: hr.horse_more_than_once,
    classes_per_horse_day: hr.classes_per_horse_day ?? null,
    classes_per_horse_show: hr.classes_per_horse_show ?? null,
    conflicts: hr.conflicts ?? [],
    limits: hr.limits,
    divisions: divisions.map((d) => ({ id: d.id, name: d.name, label: d.label })),
    disciplines: disciplines.map((d) => ({ id: d.id, name: d.name })),
    pairs: pairsOf(page.divisions, page.disciplines),
    classes: [],
  };
}

function entryRequirementsOf(page: CompanyShowRules): EntryRequirements {
  return {
    ...page.entry_requirements,
    divisions: listsToldApart(page).divisions.map((d) => ({
      id: d.id,
      name: d.name,
      label: d.label,
      age_min: d.age_min,
      age_max: d.age_max,
      age_as_of: d.age_as_of,
      age_date_month: d.age_date_month,
      age_date_day: d.age_date_day,
      age_date_year_before: d.age_date_year_before,
      requires_relationship_to_owner: d.requires_relationship_to_owner,
      attestation_text: d.attestation_text,
    })),
  };
}

/**
 * An organization's Show Rules, in three tabs (`/admin/show-rules`). Each tab
 * saves on its own and answers with the whole page, which the other tabs open
 * on. The divisions and events its per-division and per-event rules point at
 * are the Divisions & Events page's.
 */
export default function CompanyShowRulesClient({
  companyId,
  initial,
  initialTab,
}: {
  companyId: string;
  initial: CompanyShowRules;
  initialTab: RuleTab;
}) {
  const [page, setPage] = useState(initial);
  const [tab, setTab] = useState<RuleTab>(initialTab);

  const saved = useCallback((next: CompanyShowRules) => setPage(next), []);

  const horseRiderPersist = useMemo<HorseRiderPersist>(
    () => ({
      saveRules: async (body, backNumber) => {
        // Which classes take a horse more than once is each show's own.
        const { horse_more_than_once_classes: _classes, ...rules } = body;
        void _classes;
        const next = await put(companyId, 'horses-riders', { ...rules, back_number_per: backNumber });
        saved(next);
        return horseRiderRulesOf(next);
      },
    }),
    [companyId, saved],
  );

  let panel: ReactNode;
  if (tab === 'horses') {
    panel = (
      <HorseRiderRulesEditor
        owner="organization"
        initial={horseRiderRulesOf(page)}
        backNumberPer={page.horses_riders.back_number_per}
        persist={horseRiderPersist}
      />
    );
  } else if (tab === 'entry') {
    panel = (
      <EntryRequirementsEditor
        owner="organization"
        initial={entryRequirementsOf(page)}
        onSave={async (body) => {
          const next = await put(companyId, 'entry-requirements', body);
          saved(next);
          return entryRequirementsOf(next);
        }}
      />
    );
  } else {
    panel = (
      <JudgingEditor
        owner="organization"
        initial={page.judging}
        onSave={async (body) => {
          const next = await put(companyId, 'judging', body);
          saved(next);
          return next.judging;
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      {page.updated_at && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Last changed {shortDate(page.updated_at)}
          {page.updated_by_name ? ` by ${page.updated_by_name}` : ''}.
        </p>
      )}
      <RulesTabs
        tabs={RULE_TABS}
        labels={RULE_TAB_LABELS}
        current={tab}
        onPick={setTab}
        idPrefix="company-rules"
        label="Show Rules"
      >
        {/* Each tab opens on the page as last saved. */}
        <div key={tab}>{panel}</div>
      </RulesTabs>
    </div>
  );
}
