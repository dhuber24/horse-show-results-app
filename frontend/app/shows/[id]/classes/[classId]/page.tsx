import Link from 'next/link';
import {
  fetchShow,
  fetchClasses,
  fetchEntries,
  fetchResults,
  fetchHorse,
  fetchExhibitor,
  fetchShowJudgesPublic,
  fetchCardPhotos,
} from '@/lib/api';
import { getAuthHeaders } from '@/lib/backend-fetch';
import { fetchShowPlan } from '@/lib/show-companies';
import { isShowOfficeRole, mayScore } from '@/lib/scoring-access';
import { auth } from '@/auth';
import { patternFileHref } from '@/lib/patterns';
import { cardPhotoHref, photoJudgeName } from '@/lib/card-photos';
import PlacingsTable, { type CardColumn, type PlacingRow } from './PlacingsTable';
import { horseLabel, riderLabel } from '@/lib/teams';
import { TapOrClick } from '@/components/LayoutMode';

const NO_JUDGE = '__none__';

export default async function ClassPage({ params }: { params: Promise<{ id: string; classId: string }> }) {
  const { id, classId } = await params;
  const session = await auth();
  const role = (session?.user as any)?.role;
  // Whoever scores the class: a scribe, an admin, or the show's own office
  // (`lib/scoring-access.ts`), which is known by the show's plan answering it.
  const headers = await getAuthHeaders();
  const plan = isShowOfficeRole(role) ? await fetchShowPlan(id, headers) : null;
  const canEnterPlacings = mayScore(role, plan);

  // Staff see a class's placings before it is posted; the public does not.
  // Passing headers is what distinguishes the two — see fetchResults.
  const staffHeaders = canEnterPlacings ? headers : null;
  // The judge's-card photos follow the same gate (migration 177): the card is
  // the placings, so nobody else sees one before the class is posted.
  const [show, classes, entries, results, judges, cardPhotos] = await Promise.all([
    fetchShow(id),
    fetchClasses(id),
    fetchEntries(id, classId),
    fetchResults(id, classId, staffHeaders ?? undefined),
    fetchShowJudgesPublic(id),
    fetchCardPhotos(id, classId, staffHeaders ?? undefined),
  ]);

  const cls = classes.find((c: any) => c.id === classId);
  const isPosted = Boolean(cls?.results_published_at);

  // back_number comes resolved off the entries endpoint. This page used to
  // overlay it from /back-numbers/, which is staff-only and was being called
  // with no auth headers — it 422'd on every request, the helper swallowed it,
  // and the column fell back to the always-NULL entries.back_number column.
  const apiHeaders = { 'X-API-Key': process.env.INTERNAL_API_KEY || '' };
  const enriched = await Promise.all(
    entries.map(async (entry: any) => {
      const [exhibitor, horse] = await Promise.all([
        fetchExhibitor(entry.exhibitor_id, apiHeaders),
        entry.horse_id ? fetchHorse(entry.horse_id, apiHeaders) : Promise.resolve(null),
      ]);
      return {
        ...entry,
        // A team as its riders and the horses they rode (migration 192).
        exhibitorName: riderLabel(exhibitor.full_name, entry.team_members),
        horseName: horseLabel(horse?.name, entry.team_members) ?? '—',
      };
    })
  );

  // placings[entryId][cardKey] — one placing per judge who has filed a card.
  const placingsByEntry: Record<string, PlacingRow['placings']> = {};
  for (const r of results) {
    const key = r.judge_id ?? NO_JUDGE;
    (placingsByEntry[r.entry_id] ??= {})[key] = {
      place: r.place ?? null,
      is_tie: Boolean(r.is_tie),
      outcome: r.outcome ?? 'placed',
      outcome_note: r.outcome_note ?? null,
    };
  }

  // A column per card that actually holds placings. Judges who have not filed
  // are left off rather than shown as a row of dashes; the unattributed card
  // (results entered before a panel was assigned) gets a plain "Placing".
  const filedKeys = new Set<string>(results.map((r: any) => r.judge_id ?? NO_JUDGE));
  const judgeColumns: CardColumn[] = judges
    .filter((j: any) => filedKeys.has(j.id))
    .map((j: any, i: number) => ({
      key: j.id,
      label: `${j.first_name} ${j.last_name}`,
      shortLabel: `J${i + 1}`,
    }));
  if (filedKeys.has(NO_JUDGE)) {
    judgeColumns.push({ key: NO_JUDGE, label: 'Placing', shortLabel: '' });
  }

  const rows: PlacingRow[] = enriched.map((e: any) => ({
    id: e.id,
    back_number: e.back_number ?? null,
    exhibitorName: e.exhibitorName,
    horseName: e.horseName,
    placings: placingsByEntry[e.id] ?? {},
  }));

  const multiJudge = judgeColumns.length > 1;

  // The public reach this page from Results, so that is where they go back
  // to. Scoring staff reach it from the show's class list — which is only
  // there while the show runs; before and after, they came from Results too.
  const back = canEnterPlacings && show.status === 'ACTIVE'
    ? { href: `/shows/${id}`, label: `Back to ${show.name}` }
    : { href: `/shows/${id}/results`, label: 'Back to Results' };

  return (
    <main className={`${multiJudge ? 'max-w-5xl' : 'max-w-2xl'} mx-auto p-4 md:p-6`}>
      <Link href={back.href} className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
        ← {back.label}
      </Link>
      <div className="flex items-start justify-between mt-4 mb-2">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--foreground)' }}>
            {cls ? `${cls.class_number} — ${cls.class_name}` : 'Class Results'}
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            📅 {cls?.class_date} &nbsp;·&nbsp;
            <span className="font-medium" style={{ color: 'var(--accent)' }}>{cls?.status}</span>
          </p>
          {cls?.pattern_id && (
            <a
              href={patternFileHref(id, cls.pattern_id)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block text-sm mt-1 hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              📐 Pattern: {cls.pattern_name ?? 'open'} ↗
            </a>
          )}
        </div>
        {canEnterPlacings && (
          <Link href={`/shows/${id}/classes/${classId}/scribe`}
            className="text-sm px-4 py-2 rounded font-medium whitespace-nowrap"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}>
            Enter Placings
          </Link>
        )}
      </div>

      {/* Staff-only: an unposted class looks identical to an unjudged one from
          the outside, so say which it is rather than leaving the office to
          guess whether the scribe has started. */}
      {canEnterPlacings && results.length > 0 && !isPosted && (
        <div
          className="mt-3 px-3 py-2 rounded text-sm"
          style={{ backgroundColor: 'var(--background)', border: '1px solid var(--border)', color: 'var(--muted)' }}
        >
          ○ <span className="font-medium" style={{ color: 'var(--foreground)' }}>Not posted</span> — these
          placings are visible to show staff only.{' '}
          <Link
            href={`/shows/${id}/classes/${classId}/scribe`}
            className="font-medium hover:underline"
            style={{ color: 'var(--accent)' }}
          >
            Post them
          </Link>
        </div>
      )}

      <div className="mt-6 rounded-lg border overflow-hidden" style={{ borderColor: 'var(--border)' }}>
        {enriched.length === 0 ? (
          <p className="p-4" style={{ color: 'var(--muted)' }}>No entries found.</p>
        ) : (
          <PlacingsTable rows={rows} judgeColumns={judgeColumns} />
        )}
      </div>

      {enriched.length > 0 && (
        <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>
          <TapOrClick word="Tap" /> a column heading to sort.
          {/* Each judge places independently, so the cards can and do disagree.
              The app does not judge and does not combine them into an overall —
              saying so is what stops the first row reading as a winner. */}
          {multiJudge && (
            <>
              {' '}Each judge places this class on their own card, and the default order is the
              average across the {judgeColumns.length} cards — a reading aid, not an official
              combined result.
            </>
          )}
        </p>
      )}

      {cardPhotos.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
            {new Set(cardPhotos.map((p) => p.judge_id)).size > 1 ? "The judges' cards" : "The judge's card"}
          </h2>
          <p className="text-xs mt-0.5 mb-3" style={{ color: 'var(--muted)' }}>
            Photographed by the scribe. <TapOrClick word="Tap" /> a card to open it full size.
          </p>
          <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {cardPhotos.map((p) => {
              const judge = photoJudgeName(p, judges);
              return (
                <li key={p.id}>
                  <a
                    href={cardPhotoHref(id, classId, p.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={cardPhotoHref(id, classId, p.id)}
                      alt={judge ? `${judge}'s card` : "The judge's card"}
                      className="w-full h-48 object-contain rounded"
                      style={{ border: '1px solid var(--border)', backgroundColor: 'var(--background)' }}
                      loading="lazy"
                    />
                    {judge && <span className="block text-sm mt-1">{judge}</span>}
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}
