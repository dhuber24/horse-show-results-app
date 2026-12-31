import Link from 'next/link';
import UpgradeToProLink from '@/components/UpgradeToProLink';
import { SHOWBILL_IMPORT, upgradeText, type MyFeatures } from '@/lib/show-companies';

/**
 * What the show-bill screens show for a show company that is not on the plan
 * (migration 142) -- the same words and the same Upgrade link as the locked
 * card on `AutomateShowCard`, and always the way the show can still be set up,
 * so the screen is never a dead end.
 *
 * `mine` is narrowed to the organization the show is for (`showBillLock`), or
 * is everybody's the person works for when none of them is on the plan.
 */
export default function PaidFeatureNotice({ mine }: { mine: MyFeatures }) {
  const { headline, detail } = upgradeText(mine, SHOWBILL_IMPORT);
  const [only, ...others] = mine.companies;
  return (
    <div
      className="rounded-lg border p-4 text-sm space-y-3"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--foreground)' }}
    >
      <p>
        <span className="font-semibold">{headline}</span>{' '}
        <span style={{ color: 'var(--muted)' }}>{detail}</span>
      </p>
      <UpgradeToProLink mine={mine} feature={SHOWBILL_IMPORT} />
      <p>
        <Link
          href={`/admin/shows/new${only && others.length === 0 ? `?company=${only.id}` : ''}`}
          className="underline"
          style={{ color: 'var(--primary)' }}
        >
          Set the show up step by step instead →
        </Link>
      </p>
    </div>
  );
}
