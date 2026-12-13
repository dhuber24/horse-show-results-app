import Link from 'next/link';
import { auth } from '@/auth';
import { notFound, redirect } from 'next/navigation';
import { API_URL } from '@/lib/backend-fetch';
import EditUserForm from './EditUserForm';
import ChangeRoleForm from './ChangeRoleForm';
import ResetPasswordForm from './ResetPasswordForm';
import SecurityQuestionPanel from './SecurityQuestionPanel';
import DeleteUserButton from './DeleteUserButton';
import Breadcrumbs from '@/components/Breadcrumbs';
import TestingOnlyToggle from '@/components/TestingOnlyToggle';
import AdminTrainerDetail from '@/app/admin/trainers/[id]/AdminTrainerDetail';
import { coatDescription } from '@/lib/horse-coat';
import type { ShowCompany } from '@/lib/show-companies';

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

async function getExhibitorHorses(exhibitorId: string, headers: Record<string, string>): Promise<any[]> {
  const res = await fetch(`${API_URL}/exhibitors/${exhibitorId}/owned-horses`, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

async function getTrainerByUser(userId: string, headers: Record<string, string>) {
  const res = await fetch(`${API_URL}/trainers/`, { headers, cache: 'no-store' });
  if (!res.ok) return null;
  const trainers = await res.json();
  return trainers.find((t: { user_id: string | null }) => t.user_id === userId) ?? null;
}

async function getTrainerAffiliations(trainerId: string, headers: Record<string, string>): Promise<any[]> {
  const res = await fetch(`${API_URL}/trainers/${trainerId}/registrations`, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

type Certification = { association_code: string; association_name: string };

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

async function getTrainerHorses(trainerId: string, headers: Record<string, string>): Promise<any[]> {
  const res = await fetch(`${API_URL}/trainers/${trainerId}/horses`, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

export default async function UserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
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

  let exhibitor: any = null;
  let exhibitorHorses: any[] = [];
  let trainer: any = null;
  let trainerAffiliations: any[] = [];
  let trainerHorses: any[] = [];
  const isShowOffice = user.role === 'SHOW_MANAGER' || user.role === 'SHOW_SECRETARY';
  const [companies, certifications] = isShowOffice
    ? await Promise.all([getCompanies(user.id, headers), getCertifications(user.id, headers)])
    : [[], []];
  // The AQHA show-management workshop date is kept for an AQHA-certified show
  // secretary and nobody else -- `staff_certifications.records_aqha_workshop`,
  // which `PATCH /users/{id}` enforces.
  const recordsAqhaWorkshop =
    user.role === 'SHOW_SECRETARY' && certifications.some((c) => c.association_code?.toUpperCase() === 'AQHA');

  if (user.role === 'EXHIBITOR') {
    exhibitor = await getExhibitorByUser(user.id, headers);
    if (exhibitor) {
      exhibitorHorses = await getExhibitorHorses(exhibitor.id, headers);
    }
  }

  if (user.role === 'TRAINER') {
    trainer = await getTrainerByUser(user.id, headers);
    if (trainer) {
      [trainerAffiliations, trainerHorses] = await Promise.all([
        getTrainerAffiliations(trainer.id, headers),
        getTrainerHorses(trainer.id, headers),
      ]);
    }
  }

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
                ? certifications.map((c) => c.association_code || c.association_name).join(', ')
                : 'none recorded'}
            </span>
          )}
          {recordsAqhaWorkshop && (
            <span>
              AQHA workshop: {user.aqha_management_workshop_completed_at
                ? new Date(user.aqha_management_workshop_completed_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
                : 'Not recorded'}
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
          description="Shows marked testing-only appear on this account's show lists alongside every other show. Only GaitDesk admins see this setting."
        />
      </section>

      {user.role === 'TRAINER' ? (
        <section className="p-5 rounded-lg border space-y-1" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
          <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Trainer Profile</h2>
          {trainer ? (
            <AdminTrainerDetail
              trainer={trainer}
              initialAffiliations={trainerAffiliations}
              initialHorses={trainerHorses}
            />
          ) : (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>
              No trainer registry row is linked to this account.
            </p>
          )}
        </section>
      ) : (
        <section className="p-5 rounded-lg border space-y-1" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
          <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Profile</h2>
          <EditUserForm user={user} showAqhaWorkshop={recordsAqhaWorkshop} />
        </section>
      )}

      <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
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

      {user.role === 'EXHIBITOR' && (
        <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
          <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Horses</h2>
          {!exhibitor ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No exhibitor profile linked to this account.</p>
          ) : exhibitorHorses.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No horses registered to this exhibitor.</p>
          ) : (
            <ul className="divide-y" style={{ borderColor: 'var(--bg-subtle)' }}>
              {exhibitorHorses.map((horse: any) => (
                <li key={horse.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                  <div>
                    <div className="font-medium text-sm" style={{ color: 'var(--foreground)' }}>
                      {horse.name}
                      {horse.sex && (
                        <span className="ml-2 text-xs px-1.5 py-0.5 rounded" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent)' }}>
                          {horse.sex}
                        </span>
                      )}
                    </div>
                    <div className="text-xs mt-0.5 flex gap-x-2" style={{ color: 'var(--muted)' }}>
                      {horse.breed_name && <span>{horse.breed_name}</span>}
                      {coatDescription(horse.color_name, horse.pattern_name) && (
                                              <span>{coatDescription(horse.color_name, horse.pattern_name)}</span>
                                            )}
                      {horse.age !== null && horse.age !== undefined && <span>Age: {horse.age}</span>}
                    </div>
                  </div>
                  <Link
                    href={`/admin/horses/${horse.id}`}
                    className="text-sm ml-4 shrink-0 hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Edit →
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
        <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Reset Password</h2>
        <ResetPasswordForm userId={user.id} />
      </section>

      <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
        <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Security Question</h2>
        <SecurityQuestionPanel userId={user.id} />
      </section>

      <section className="p-5 rounded-lg border" style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)' }}>
        <h2 className="text-base font-semibold mb-3" style={{ color: 'var(--error-strong)' }}>Danger Zone</h2>
        <DeleteUserButton userId={user.id} userName={user.full_name} />
      </section>

      <p className="text-xs font-mono" style={{ color: 'var(--muted)' }}>ID: {user.id}</p>
    </main>
  );
}
