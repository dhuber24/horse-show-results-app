import type { DirectoryVenue } from '@/lib/showbill-import';

/**
 * The options of a show's venue box: the organization's own venues first
 * (migration 223), then every other one in GaitDesk, so a show can still be
 * held somewhere new. With no list to go by it is one plain list.
 */
export default function VenueOptions({
  venues,
  ownIds = [],
}: {
  venues: Pick<DirectoryVenue, 'id' | 'name' | 'city' | 'state'>[];
  ownIds?: string[];
}) {
  const own = new Set(ownIds);
  const option = (v: (typeof venues)[number]) => (
    <option key={v.id} value={v.id}>
      {[v.name, v.city, v.state].filter(Boolean).join(', ')}
    </option>
  );
  const mine = venues.filter((v) => own.has(v.id));
  if (mine.length === 0) return <>{venues.map(option)}</>;
  const others = venues.filter((v) => !own.has(v.id));
  return (
    <>
      <optgroup label="Your organization's venues">{mine.map(option)}</optgroup>
      {others.length > 0 && <optgroup label="Other venues in GaitDesk">{others.map(option)}</optgroup>}
    </>
  );
}
