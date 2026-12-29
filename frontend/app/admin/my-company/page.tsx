import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import type { AssociationOption } from '@/components/AssociationSelect';
import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchAssociations } from '@/lib/api';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import type { GaitDeskInvoice, SettleUp } from '@/lib/payments';
import { fetchMyFeatures } from '@/lib/show-companies';
import type { OnlinePayments } from './CompanyBilling';
import MyCompanyTabs, { type CompanyExtras } from './MyCompanyTabs';
import { MY_COMPANY_TABS, type MyCompany, type MyCompanyTab, type ShowDefaults } from './types';

/**
 * My Organizations — the caller's show company, run by its own managers and
 * secretaries, in five tabs (migration 217): its details; its staff, crew and
 * invites (migration 169), each person opening to the company's card on them;
 * its show settings — what a new show starts with, and the self-cancel cut-off;
 * its payment settings — its own Stripe account for exhibitors' payments
 * (migration 172); and its subscription — the plan and GaitDesk's invoices.
 * Somebody may have several, each run on its own, and creates and deletes them
 * here. A GaitDesk admin manages every company, issues invoices and
 * records Pro+ years, from Show Companies.
 */
export default async function MyCompanyPage({
  searchParams,
}: {
  searchParams: Promise<{ stripe?: string; company?: string; invoice?: string; tab?: string; pro_plus?: string }>;
}) {
  // `?stripe=return|refresh&company=` is Stripe sending a manager back from
  // setting up that company's account; `?invoice=` is an invoice email's link;
  // `?pro_plus=` is Stripe back from a Pro+ payment.
  const { stripe, company: companyParam, invoice, tab: tabParam, pro_plus: proPlus } = await searchParams;
  const session = await auth();
  // An invoice email links here (`?invoice=`); signing in brings them back to it.
  if (!session?.user) {
    const here = invoice ? `/admin/my-company?invoice=${encodeURIComponent(invoice)}` : '/admin/my-company';
    redirect(`/login?next=${encodeURIComponent(here)}`);
  }
  const role = (session.user as { role?: string }).role;
  if (role === 'ADMIN') redirect('/admin/companies');
  if (role !== 'SHOW_MANAGER' && role !== 'SHOW_SECRETARY') redirect('/admin');

  const headers = await getAuthHeaders();
  let companies: MyCompany[] = [];
  let loadFailed = false;
  // The breed associations, then the clubs; null where either could not be read.
  const readAssociations = async (): Promise<AssociationOption[] | null> => {
    if (!headers) return null;
    const lists = await Promise.all([fetchAssociations(headers, 'breed'), fetchAssociations(headers, 'club')]).catch(
      () => null,
    );
    return (
      lists &&
      (lists.flat() as AssociationOption[]).map(({ id, code, name, association_type }) => ({
        id,
        code,
        name,
        association_type,
      }))
    );
  };
  // The plans and their prices ride on the caller's features -- the one place
  // the frontend reads them from.
  const [res, mine, associations] = await Promise.all([
    headers ? fetch(`${API_URL}/my-company`, { headers, cache: 'no-store' }).catch(() => null) : null,
    fetchMyFeatures(headers),
    readAssociations(),
  ]);
  if (headers) {
    if (res?.ok) companies = (await readJsonBody(res)) ?? [];
    else loadFailed = true;
  }

  // Each company's invoices, Stripe account, settle-up hold and show
  // defaults. A failure leaves that panel out rather than taking the page down.
  const loaded = await Promise.all(
    companies.map(async (company) => {
      const get = (path: string) =>
        fetch(`${API_URL}/my-company/${company.id}/${path}`, { headers: headers!, cache: 'no-store' }).catch(() => null);
      const [invoicesRes, onlineRes, settleRes, defaultsRes] = await Promise.all([
        get('invoices'),
        get('online-payments'),
        get('settle-up'),
        get('show-defaults'),
      ]);
      const read = async <T,>(r: Response | null): Promise<T | null> => (r?.ok ? ((await readJsonBody(r)) as T) : null);
      const extras: CompanyExtras = {
        invoices: (await read<GaitDeskInvoice[]>(invoicesRes)) ?? [],
        online: await read<OnlinePayments>(onlineRes),
        settleUp: await read<SettleUp>(settleRes),
        defaults: await read<ShowDefaults>(defaultsRes),
      };
      return [company.id, extras] as const;
    }),
  );
  const extras = Object.fromEntries(loaded);

  // Which company, then which tab. An explicit `?tab=` wins; a link from an
  // invoice or Pro+ payment opens Subscription, and one back from Stripe's
  // account setup opens Payment Settings, where that account is. Otherwise
  // Subscription when the company can't go on without it — on Free, frozen,
  // or held back by an unpaid show — and Details when all is well.
  const company =
    companies.find((c) => c.id === companyParam) ??
    companies.find((c) => extras[c.id]?.invoices.some((i) => i.id === invoice)) ??
    companies[0];
  const extra = company ? extras[company.id] : undefined;
  const needsSubscription =
    !!company &&
    ((company.plan?.plan === 'free' && !company.plan?.pro_plus && !company.plan?.grant_kind) ||
      Boolean(company.plan?.pro_plus_ended_on) ||
      Boolean(extra?.settleUp?.blocked));
  const initialTab: MyCompanyTab = MY_COMPANY_TABS.includes(tabParam as MyCompanyTab)
    ? (tabParam as MyCompanyTab)
    : invoice || proPlus
      ? 'subscription'
      : stripe
        ? 'payments'
        : needsSubscription
          ? 'subscription'
          : 'details';

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'My Organizations' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>My Organizations</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Your organization&apos;s details, the people who work your shows, the settings every new show starts with, how
          exhibitors pay you online, and your GaitDesk plan and invoices.
        </p>
      </div>
      {loadFailed ? (
        <p className="text-sm rounded border p-3" style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}>
          Your organization could not be loaded. Refresh in a moment.
        </p>
      ) : (
        <MyCompanyTabs
          // One made or deleted starts the tabs over, on what this page has just read.
          key={companies.map((c) => c.id).join()}
          initialCompanies={companies}
          extras={extras}
          associations={associations}
          plans={mine.plans}
          canBuyOnline={mine.can_pay_online === true}
          initialTab={initialTab}
          initialCompanyId={company?.id ?? null}
          stripeReturn={stripe ?? null}
          stripeCompanyId={stripe ? companyParam ?? null : null}
          openInvoiceId={invoice ?? null}
        />
      )}
    </main>
  );
}
