import Link from 'next/link';
import { SHOWBILL_IMPORT, planFor, upgradeText, type MyFeatures } from '@/lib/show-companies';
import { showBillLock, type ShowOrganization } from '@/lib/show-organizations';
import UpgradeToProLink from './UpgradeToProLink';

/**
 * The show bill import, sold.
 *
 * Shown on New Show to everybody who can create a show, because a feature nobody can see
 * is one nobody asks to buy. The pitch is identical either way, so the locked
 * strip tells somebody exactly what they are missing; only the action differs.
 * A show for a company that has it (migration 142) gets the upload button. One
 * for a company that does not gets a lock line naming it, and the way out of it:
 * an Upgrade link to the plan chooser on My Organizations, since the company picks
 * Pro itself (migration 170) and is billed after each show.
 *
 * A strip, not a panel: it sits above Step 1's form on New Show, the one place
 * a show starts, so it is one row on a desk screen and the pitch is one sentence.
 *
 * The button is an offer, never the enforcement: the upload and Create check
 * the show's company for themselves.
 *
 * `organization` is the one the show is for. Its own plan decides, whatever the
 * person's others are on; the upload page opens on it, and a lock line names it
 * alone. There is none only for an admin on a GaitDesk with no organizations.
 */
export default function AutomateShowCard({
  mine,
  organization,
}: {
  mine: MyFeatures;
  organization?: ShowOrganization;
}) {
  const plan = planFor(mine, SHOWBILL_IMPORT);
  const lock = showBillLock(organization, mine);
  const locked = lock && upgradeText(lock, SHOWBILL_IMPORT);

  return (
    <section
      className="rounded-lg border px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3"
      style={{ borderColor: 'var(--accent-border)', backgroundColor: 'var(--accent-bg)' }}
      aria-labelledby="automate-show-heading"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className="inline-block text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
          >
            {plan}
          </span>
          <h2 id="automate-show-heading" className="text-base font-semibold" style={{ color: 'var(--foreground)' }}>
            Automate your show setup
          </h2>
        </div>
        <p className="text-sm" style={{ color: 'var(--text-deep)' }}>
          Upload your show bill&apos;s PDF and GaitDesk reads every class, fee and judge into a draft show for
          you to check.
        </p>
        {locked && (
          // The pill and the Upgrade link already say "upgrade to GaitDesk
          // Pro", so this line shows only whose company is missing it;
          // the headline stays for a screen reader and on hover.
          <p
            title={locked.headline}
            className="flex items-start gap-1.5 text-xs"
            style={{ color: 'var(--muted)' }}
          >
            <LockIcon />
            <span>
              <span className="sr-only">{locked.headline} </span>
              {locked.detail}
            </span>
          </p>
        )}
      </div>

      <div className="sm:shrink-0">
        {lock ? (
          <UpgradeToProLink mine={lock} feature={SHOWBILL_IMPORT} compact />
        ) : (
          <Link
            href={`/admin/shows/new/from-showbill${organization ? `?company=${organization.id}` : ''}`}
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-4 py-2 rounded-lg text-sm font-semibold"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
          >
            <UploadIcon />
            Upload show bill
          </Link>
        )}
      </div>
    </section>
  );
}

function UploadIcon() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="w-4 h-4 shrink-0">
      <path fill="currentColor" d="M10 3 5.5 7.5l1.1 1.1 2.6-2.6V13h1.6V6l2.6 2.6 1.1-1.1zM4 15h12v1.6H4z" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="w-3.5 h-3.5 mt-px shrink-0">
      <path
        fill="currentColor"
        d="M10 2.5a3.8 3.8 0 0 0-3.8 3.8V8H5a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-1.2V6.3A3.8 3.8 0 0 0 10 2.5Zm-2.2 3.8a2.2 2.2 0 0 1 4.4 0V8H7.8Z"
      />
    </svg>
  );
}
