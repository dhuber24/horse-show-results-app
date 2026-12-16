'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { BackNumberPer } from '@/components/BackNumberQuestion';
import EntryRequirementsEditor from '@/components/show-rules/EntryRequirementsEditor';
import JudgingEditor from '@/components/show-rules/JudgingEditor';
import RulesTabs from '@/components/show-rules/RulesTabs';
import { errorMessage } from '@/lib/api-error';
import {
  RULE_TAB_LABELS,
  RULE_TABS,
  type EntryRequirements,
  type Judging,
  type RuleTab,
} from '@/lib/show-rules';
import {
  HorseRiderRulesEditor,
  showHorseRiderPersist,
  type HorseRiderPersist,
  type HorseRiderRules,
} from './HorseRiderRulesClient';

/** A save, or an Error with the reason. */
async function send(url: string, method: 'PUT' | 'PATCH', body: unknown, fallback: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Network error — please try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(json, fallback));
  return json;
}

/**
 * The Show Rules step's three tabs. Each saves on its own; the step keeps what
 * each last saved, so a tab opened again shows it. Leaving a tab, like leaving
 * the step, saves it (`RulesTabs`).
 */
export default function ShowRulesStepClient({
  showId,
  initialTab,
  rules: initialRules,
  backNumberPer,
  showStatus,
  entry: initialEntry,
  judging: initialJudging,
}: {
  showId: string;
  initialTab: RuleTab;
  rules: HorseRiderRules;
  backNumberPer: BackNumberPer;
  showStatus?: string;
  entry: EntryRequirements;
  judging: Judging;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<RuleTab>(initialTab);
  const [rules, setRules] = useState(initialRules);
  const [backNumber, setBackNumber] = useState(backNumberPer);
  const [entry, setEntry] = useState(initialEntry);
  const [judging, setJudging] = useState(initialJudging);

  const persist = useMemo<HorseRiderPersist>(() => {
    const base = showHorseRiderPersist(showId, () => router.refresh());
    return {
      saveBackNumber: async (value) => {
        if (base.saveBackNumber) await base.saveBackNumber(value);
        setBackNumber(value);
      },
      saveRules: async (body, value) => {
        const next = await base.saveRules(body, value);
        setRules(next);
        return next;
      },
      afterSave: base.afterSave,
    };
  }, [showId, router]);

  let panel: ReactNode;
  if (tab === 'horses') {
    panel = (
      <HorseRiderRulesEditor
        owner="show"
        initial={rules}
        backNumberPer={backNumber}
        showStatus={showStatus}
        persist={persist}
      />
    );
  } else if (tab === 'entry') {
    panel = (
      <EntryRequirementsEditor
        owner="show"
        initial={entry}
        onSave={async (body) => {
          const next = (await send(
            `/api/shows/${showId}/entry-requirements`,
            'PUT',
            body,
            'Could not save these requirements.',
          )) as EntryRequirements;
          setEntry(next);
          return next;
        }}
      />
    );
  } else {
    panel = (
      <JudgingEditor
        owner="show"
        initial={judging}
        onSave={async (body) => {
          const show = (await send(`/api/shows/${showId}`, 'PATCH', body, 'Could not save these rules.')) as Partial<Judging> | null;
          const next: Judging = {
            places_required: show?.places_required ?? null,
            ties_must_be_broken: Boolean(show?.ties_must_be_broken),
          };
          setJudging(next);
          // The setup checklist's line for this step says what is on.
          router.refresh();
          return next;
        }}
      />
    );
  }

  return (
    <RulesTabs
      tabs={RULE_TABS}
      labels={RULE_TAB_LABELS}
      current={tab}
      onPick={setTab}
      idPrefix="show-rules"
      label="Show Rules"
    >
      <div key={tab}>{panel}</div>
    </RulesTabs>
  );
}
