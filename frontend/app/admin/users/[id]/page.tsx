import Link from 'next/link';
import { auth } from '@/auth';
import { notFound, redirect } from 'next/navigation';
import { API_URL } from '@/lib/backend-fetch';
import ChangeRoleForm from './ChangeRoleForm';
import ResetPasswordForm from './ResetPasswordForm';
import SecurityQuestionPanel from './SecurityQuestionPanel';
import DeleteUserButton from './DeleteUserButton';
import Breadcrumbs from '@/components/Breadcrumbs';
import TestingOnlyToggle from '@/components/TestingOnlyToggle';
import ProfileTabs from '@/app/profile/ProfileTabs';
import type { ShowCompany } from '@/lib/show-companies';
import type { MyShow } from '@/lib/my-shows';

async function getUser(id: string, headers: Record<string, string>) {
  const res = await fetch(`${API_URL}/users/${id}`, { headers, cache: 'no-store' });
  if (!res.ok) return null;
  return res.json();
}

/** Whether the account sees testing-only shows (migration 221). */
async function getIsTester(id: string, headers: Record<string, string>): Promise<boolean> {
  const res = await fetch(`${API_URL}/users/${id}/tester`, { headers, cache: 'no-store' });
  if (!res.ok) return false;
  return Boolean((await res.json()).is_tester);
}

async function getExhibitorByUser(userId: string, headers: Record<string, string>) {
  const res = await fetch(`${API_URL}/exhibitors/by-user/${userId}`, { headers, cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) return null;
  return res.json();
}

/** A list the person's own /profile reads, or empty when it can't be read. */
async function getList(url: string, headers: Record<string, string>): Promise<any[]> {
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

/** Their Show History, as the My Shows payload gives it on their own profile. */
async function getShowHistory(userId: string, headers: Record<string, string>): Promise<MyShow[]> {
  const res = await fetch(`${API_URL}/my-shows/for-user/${userId}`, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return ((await res.json())?.shows ?? []) as MyShow[];
}

/** The trainer record their own profile form edits (`GET /trainers/me`). */
async function getTrainerProfile(trainerId: string, headers: Record<string, string>) {
  const res = await fetch(`${API_URL}/trainers/${trainerId}/profile`, { headers, cache: 'no-store' });
  if (!res.ok) return null;
  return res.json();
}

async function getTrainerDisciplines(): Promise<string[]> {
  const res = await fetch(`${API_URL}/trainers/registry/options`, { cache: 'no-store' });
  if (!res.ok) return [];
  return (await res.json())?.disciplines ?? [];
}

async function getTrainerByUser(userId: string, headers: Record<string, string>) {
  const res = await fetch(`${API_URL}/trainers/`, { headers, cache: 'no-store' });
  if (!res.ok) return null;
  const trainers = await res.json();
  return trainers.find((t: { user_id: string | null }) => t.user_id === userId) ?? null;
}

type Certification = { association_code: string; association_name: string; completed_on?: string | null };

/** The associations a show manager or secretary said they are carded with. */
async function getCertifications(userId: string, headers: Record<string, string>): Promise<Certification[]> {
  const res = await fetch(`${API_URL}/users/${userId}/certifications`, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

/** The show companies this account works for -- what its paid features come from. */
async function getCompanies(userId: string, headers: Record<string, string>): Promise<ShowCompany[]> {
  const res = await fetch(`${API_URL}/show-companies/?user_id=${userId}`, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

type Tab = 'account' | 'memberships' | 'horses' | 'affiliations' | 'history';
const TABS: Tab[] = ['account', 'memberships', 'horses', 'affiliations', 'history'];

/**
 * A user's record, as a GaitDesk admin sees it: the same My Account tabs and
 * forms that person sees on /profile (exhibitor, trainer, show office alike),
 * saving to their records rather than the admin's, with the admin's own
 * controls -- testing-only shows, role, organizations, delete -- around it.
 */
export default async function UserDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const session = await auth();
  if (!session?.user) redirect('/login');
  const sessionUser = session.user as any;
  if (sessionUser.role !== 'ADMIN') redirect('/admin');

  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': process.env.INTERNAL_API_KEY || '',
    'X-User-Id': sessionUser.id ?? '',
    'X-User-Role': sessionUser.role ?? '',
  };

  const [user, isTester] = await Promise.all([getUser(id, headers), getIsTester(id, headers)]);
  if (!user) notFound();

  const isShowOffice = user.role === 'SHOW_MANAGER' || user.role === 'SHOW_SECRETARY';
  const isTrainer = user.role === 'TRAINER';
  const [companies, certifications] = isShowOffice
    ? await Promise.all([getCompanies(user.id, headers), getCertifications(user.id, headers)])
    : [[], []];

  // The exhibitor tabs follow the exhibitor record, not the role, as on
  // /profile. Unlike /profile this never creates one: an EXHIBITOR account
  // with no row gets it the first time they open their own profile.
  const exhibitor: any = await getExhibitorByUser(user.id, headers);
  let horses: any[] = [];
  let exhibitorDocs: any[] = [];
  let exhibitorRegs: any[] = [];
  let showHistory: MyShow[] = [];
  if (exhibitor) {
    [horses, exhibitorDocs, exhibitorRegs, showHistory] = await Promise.all([
      getList(`${API_URL}/exhibitors/${exhibitor.id}/my-horses`, headers),
      getList(`${API_URL}/exhibitors/${exhibitor.id}/documents`, headers),
      getList(`${API_URL}/exhibitors/${exhibitor.id}/registrations`, headers),
      getShowHistory(user.id, headers),
    ]);
  }

  let trainerProfile: any = null;
  let trainerHorses: any[] = [];
  let trainerAffiliations: any[] = [];
  let trainerDisciplines: string[] = [];
  const trainer = isTrainer ? await getTrainerByUser(user.id, headers) : null;
  if (trainer) {
    [trainerProfile, trainerHorses, trainerAffiliations, trainerDisciplines] = await Promise.all([
      getTrainerProfile(trainer.id, headers),
      getList(`${API_URL}/trainers/${trainer.id}/horses`, headers),
      getList(`${API_URL}/trainers/${trainer.id}/registrations`, headers),
      getTrainerDisciplines(),
    ]);
  }

  const sectionStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--surface)' };

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Users', href: '/admin/users' },
          { label: user.full_name },
        ]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          {user.full_name}
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>{user.email}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs" style={{ color: 'var(--text-dimmed)' }}>
          <span>Joined {new Date(user.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
          <span>Last login: {user.last_login_at ? new Date(user.last_login_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Never'}</span>
          {isShowOffice && (
            <span>
              Certified with: {certifications.length > 0
                ? certifications
                    .map(
                      (c) =>
                        `${c.association_code || c.association_name}${
                          c.completed_on
                            ? ` (completed ${new Date(`${c.completed_on}T00:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })})`
                            : ''
                        }`,
                    )
                    .join(', ')
                : 'none recorded'}
            </span>
          )}
        </div>
      </div>

      {/* At the top: the switch an admin flips before a demo (migration 221). */}
      <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
        <TestingOnlyToggle
          endpoint={`/api/users/${user.id}/tester`}
          field="is_tester"
          initial={isTester}
          label="Sees testing-only shows"
          description="Shows marked testing-only appear on this account's show lists alongside every other show, and GaitDesk admins can log in as this account without its password, from Log In As. Only GaitDesk admins see this setting."
        />
      </section>

      {/* What this person sees on their own My Account page. */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>Their account, as they see it</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
            The My Account screens {user.first_name || user.full_name} sees. Changes here save to their records.
            Password and security question are the admin&apos;s versions; horse access requests and transfers are theirs
            to send.
          </p>
          {user.role === 'EXHIBITOR' && !exhibitor && (
            <p className="text-sm mt-2" style={{ color: 'var(--warning-strong)' }}>
              No exhibitor profile yet. It is made the first time they open their own profile.
            </p>
          )}
          {isTrainer && !trainer && (
            <p className="text-sm mt-2" style={{ color: 'var(--warning-strong)' }}>
              No trainer registry row is linked to this account.
            </p>
          )}
          {trainer && (
            <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
              Registry plan and Pro:{' '}
              <Link href={`/admin/trainers/${trainer.id}`} className="underline" style={{ color: 'var(--accent)' }}>
                trainer registry page →
              </Link>
            </p>
          )}
        </div>
        <ProfileTabs
          user={user}
          role={user.role}
          exhibitor={exhibitor}
          initialRegistrations={exhibitorRegs}
          initialDocuments={exhibitorDocs}
          initialHorses={horses}
          trainerProfile={trainerProfile}
          trainerDisciplines={trainerDisciplines}
          trainerHorses={trainerHorses}
          trainerAffiliations={trainerAffiliations}
          showHistory={showHistory}
          initialTab={TABS.includes(tab as Tab) ? (tab as Tab) : 'account'}
          subject={{ kind: 'admin', userId: user.id, trainerId: trainer?.id ?? null }}
          credentials={
            <>
              <div className="rounded-lg border p-5" style={sectionStyle}>
                <h2 className="text-lg font-semibold mb-4" style={{ color: 'var(--foreground)' }}>Reset Password</h2>
                <ResetPasswordForm userId={user.id} />
              </div>
              <div className="rounded-lg border p-5" style={sectionStyle}>
                <h2 className="text-lg font-semibold mb-1" style={{ color: 'var(--foreground)' }}>Security Question</h2>
                <SecurityQuestionPanel userId={user.id} />
              </div>
            </>
          }
        />
      </section>

      <h2 className="text-lg font-semibold pt-2 border-t" style={{ color: 'var(--foreground)', borderColor: 'var(--border)' }}>
        GaitDesk admin
      </h2>

      <section className="p-5 rounded-lg border" style={sectionStyle}>
        <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Role</h2>
        <ChangeRoleForm user={user} />
      </section>

      {isShowOffice && (
        <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
          <h2 className="text-base font-semibold mb-1" style={{ color: 'var(--foreground)' }}>Show Management Organizations</h2>
          <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>
            Paid features reach this account through the organizations it works for. Add or remove it on the
            organization&apos;s page.
          </p>
          {companies.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>
              Not in any show management organization, so no paid features.{' '}
              <Link href="/admin/companies" className="underline" style={{ color: 'var(--accent)' }}>
                Show management organizations →
              </Link>
            </p>
          ) : (
            <ul className="divide-y" style={{ borderColor: 'var(--bg-subtle)' }}>
              {companies.map((company) => {
                const on = company.features.filter((f) => f.enabled);
                return (
                  <li key={company.id} className="py-2 first:pt-0 last:pb-0">
                    <Link href={`/admin/companies/${company.id}`} className="text-sm font-medium hover:underline" style={{ color: 'var(--foreground)' }}>
                      {company.name}
                    </Link>
                    {company.owner_user_id === user.id && (
                      <span className="ml-2 text-xs" style={{ color: 'var(--muted)' }}>their own organization</span>
                    )}
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      {on.length === 0 ? 'No paid features on' : on.map((f) => f.label).join(', ')}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)' }}>
        <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--error-strong)' }}>Danger Zone</h2>
        <DeleteUserButton userId={user.id} userName={user.full_name} />
      </section>

      <p className="text-xs font-mono" style={{ color: 'var(--muted)' }}>ID: {user.id}</p>
    </main>
  );
}
