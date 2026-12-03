/**
 * The line a folded section shows for a list (`components/FoldingSection`):
 * "2 stall periods: Main show, Early" or "No stall periods yet".
 *
 * A plain module rather than beside the component, so a server page can call
 * it too (a function exported from a `'use client'` module cannot be).
 */
export function listSummary(names: string[], noun: string, plural = `${noun}s`): string {
  const named = names.map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) return `No ${plural} yet`;
  const count = `${names.length} ${names.length === 1 ? noun : plural}`;
  return named.length > 0 ? `${count}: ${named.join(', ')}` : count;
}

/** A note in one line, cut at `max` characters, or `empty` when there is none. */
export function noteSummary(note: string, empty: string, max = 90): string {
  const line = note.replace(/\s+/g, ' ').trim();
  if (!line) return empty;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
