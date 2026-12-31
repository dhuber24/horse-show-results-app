import { useState } from 'react';
import { SHOW_QUESTION, inWords } from '@/lib/company-associations';

/**
 * What a show is put on for, beside its organization's defaults, the breed associations
 * and clubs it answered for all its shows with (the owner, 2026-12-30).
 *
 * **One that is checked and is no default asks**: "The AQHA is not selected as your
 * organization's default.", with *Confirm and proceed* and *Cancel*, which unchecks it
 * again. Until it is answered the page saves nothing, and says why.
 *
 * **One the show has already, or that its bill names, does not**: it says the same, so
 * that it is seen, and asks nobody. A default that is not checked is said too.
 *
 * An organization that has not said what shows it puts on has no defaults to be asked
 * about.
 */

export type DefaultsNote = {
  /** The breed association or club, by id. */
  id: string;
  code: string;
  /** What is said of it. */
  line: string;
  /** It waits for *Confirm and proceed* or *Cancel*. */
  asks: boolean;
};

/** Kept by a page that refused to save because one of these waits. `saidNow` is what it
 *  shows, so that the message goes once the question is answered. */
export const UNANSWERED = 'association-defaults-unanswered';

export function saidNow(error: string | null, check: Pick<DefaultsCheck, 'unanswered'>): string | null {
  return error === UNANSWERED ? check.unanswered : error;
}

export type DefaultsCheck = {
  notes: DefaultsNote[];
  confirm: (id: string) => void;
  /** To be told what is checked now: one unchecked and checked again is asked about again. */
  changed: (picked: string[]) => void;
  /** Why nothing can be saved yet, or null. */
  unanswered: string | null;
};

export function defaultsNotes({
  defaults,
  picked,
  options,
  onBill = [],
  settled = [],
}: {
  /** The organization's own, by id. */
  defaults: string[];
  /** The ones checked, by id. */
  picked: string[];
  /** The ones there are to check, in the order to say them. */
  options: { id: string; code: string }[];
  /** The ones the show's bill names. */
  onBill?: string[];
  /** The ones confirmed already, or saved on the show. */
  settled?: string[];
}): DefaultsNote[] {
  if (!options.some(({ id }) => defaults.includes(id))) return [];
  return options.flatMap(({ id, code }) => {
    if (defaults.includes(id) === picked.includes(id)) return [];
    if (defaults.includes(id)) {
      const line = `The ${code} is your organization’s default, and is not selected for this show.`;
      return [{ id, code, line, asks: false }];
    }
    const line = `The ${code} is not selected as your organization’s default.`;
    return onBill.includes(id)
      ? [{ id, code, line: `From the show bill. ${line}`, asks: false }]
      : [{ id, code, line, asks: !settled.includes(id) }];
  });
}

/** The same, with what has been confirmed on this page. */
export function useDefaultsCheck({
  defaults = [],
  settled = [],
  ...now
}: Omit<Parameters<typeof defaultsNotes>[0], 'defaults'> & { defaults?: string[] }): DefaultsCheck {
  const [confirmed, setConfirmed] = useState<{ id: string; besides: string }[]>([]);
  // One organization's defaults: confirmed for it, not for another picked instead.
  const besides = [...defaults].sort().join();
  const here = confirmed.filter((c) => c.besides === besides).map((c) => c.id);
  const notes = defaultsNotes({ ...now, defaults, settled: [...settled, ...here] });
  const asking = notes.filter((note) => note.asks).map((note) => note.code);
  return {
    notes,
    confirm: (id) => setConfirmed((prev) => [...prev, { id, besides }]),
    changed: (picked) => setConfirmed((prev) => prev.filter((c) => picked.includes(c.id))),
    unanswered:
      asking.length > 0
        ? `Under “${SHOW_QUESTION}”, confirm ${inWords(asking)} or cancel ${asking.length > 1 ? 'them' : 'it'}.`
        : null,
  };
}
