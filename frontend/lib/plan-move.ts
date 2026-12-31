/** What moving an organization to another GaitDesk plan does to its shows, as
 *  `GET /{my-company,show-companies}/{id}/plan-move` answers (`backend/plan_moves.py`).
 *  A show made on Pro can't be kept on Basic: the move waits for one that is published or
 *  in progress, and deletes the drafts. */
export type MovedShow = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status?: string;
  /** Exhibitors signed up to it. */
  exhibitors: number;
};

export type PlanMove = { held_by: MovedShow[]; deletes: MovedShow[] };

/** The shows made on Pro that an organization can't go on with, where its Pro ends on its
 *  own: drafts, and published ones that start after it (`plan_moves.pro_shows`).
 *  `locked_after` is Pro's last day, and null once they are locked. */
export type ProShows = { shows: MovedShow[]; locked_after: string | null };

/** Null where it could not be read. `companyUrl` is the organization's own route, under
 *  My Organization or the admin's. */
export async function readPlanMove(companyUrl: string, plan: string): Promise<PlanMove | null> {
  const res = await fetch(`${companyUrl}/plan-move?plan=${plan}`, { cache: 'no-store' }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as PlanMove | null) : null;
}

/** The part of the request that says which drafts were named and confirmed. */
export const deleting = (move: PlanMove | null) =>
  move && move.deletes.length > 0 ? { delete_shows: move.deletes.map((show) => show.id) } : {};
