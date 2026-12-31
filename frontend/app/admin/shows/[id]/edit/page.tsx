import { fetchBreedsAndClubs, fetchShow, fetchVenues } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import type { OrganizationSettings } from '@/lib/organization-settings';
import type { ShowClub } from '@/lib/show-clubs';
import EditShowForm from '../EditShowForm';
import OnlinePaymentsCard, { type ShowOnlinePayments } from '../OnlinePaymentsCard';
import RingsSection, { type ShowRing, type VenueRing } from '../RingsSection';
import ShowCompanyStaff, { type PendingInvite, type ShowCompanyStaffPayload } from '../ShowCompanyStaff';
import FoldingSection from '@/components/FoldingSection';
import StepLayout from '../setup/_lib/StepLayout';
import { fetchStepCounts } from '../setup/_lib/fetchStepCounts';
import { auth } from '@/auth';

type StaffUser = { id: string; full_name: string; email: string; role: string };

async function fetchAuthed<T>(url: string, fallback: T): Promise<T> {
  const headers = await getAuthHeaders();
  if (!headers) return fallback;
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) return fallback;
  return res.json();
}

export default async function EditShowDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role ?? '';
  const isAdmin = role === 'ADMIN';

  const show = await fetchShow(id);
  const [
    venues,
    associations,
    clubs,
    companyStaff,
    availableManagers,
    availableSecretaries,
    scribes,
    gateStewards,
    pendingInvites,
    allUsers,
    stepsInput,
    companyCrew,
    officeNotes,
    rings,
    venueRings,
    organization,
    onlinePayments,
  ] = await Promise.all([
    fetchVenues(),
    // The breed associations and clubs a show may be put on for, and what each
    // club it has charges and approves. Null is "could not be read".
    getAuthHeaders().then(fetchBreedsAndClubs),
    fetchAuthed<ShowClub[] | null>(`${API_URL}/shows/${id}/classes/sanctioning`, null),
    fetchAuthed<ShowCompanyStaffPayload | null>(`${API_URL}/shows/${id}/company-staff`, null),
    fetchAuthed<StaffUser[]>(`${API_URL}/users/by-role?role=SHOW_MANAGER`, []),
    fetchAuthed<StaffUser[]>(`${API_URL}/users/by-role?role=SHOW_SECRETARY`, []),
    fetchAuthed<StaffUser[]>(`${API_URL}/shows/${id}/scribes`, []),
    fetchAuthed<StaffUser[]>(`${API_URL}/shows/${id}/gate-stewards`, []),
    fetchAuthed<PendingInvite[]>(`${API_URL}/user-invites/by-show/${id}`, []),
    isAdmin ? fetchAuthed<StaffUser[]>(`${API_URL}/users/`, []) : Promise.resolve([]),
    fetchStepCounts(id),
    // The company's crew (migration 169), who the office assigns from.
    isAdmin ? Promise.resolve([]) : fetchAuthed<StaffUser[]>(`${API_URL}/shows/${id}/company-crew`, []),
    // The office's own notes (migration 184), off the public show payload.
    // Null when the read fails, which the form treats as "do not touch".
    fetchAuthed<{ office_notes: string | null } | null>(`${API_URL}/shows/${id}/office-notes`, null),
    // The show's rings and its venue's (migration 204). Null rings is "could
    // not be read", which the section says rather than offering an empty list.
    fetchAuthed<ShowRing[] | null>(`${API_URL}/shows/${id}/rings/`, null),
    show.venue_id
      ? fetchAuthed<VenueRing[]>(`${API_URL}/shows/${id}/rings/venue`, [])
      : Promise.resolve([] as VenueRing[]),
    // What its organization has set, for the form to highlight what is different.
    fetchAuthed<OrganizationSettings | null>(`${API_URL}/shows/${id}/organization-settings`, null),
    // Whether exhibitors can pay online: its own route, because the show payload is public.
    fetchAuthed<ShowOnlinePayments | null>(`${API_URL}/shows/${id}/online-payments`, null),
  ]);
  // The company's own venues (migration 223), offered first. Somebody outside
  // the company can't read its list, and gets the plain one.
  const ownVenues =
    companyStaff?.company && !isAdmin
      ? await fetchAuthed<{ id: string }[]>(`${API_URL}/my-company/${companyStaff.company.id}/venues`, [])
      : [];

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="basic"
      title="Basics & Staff"
      subtitle="Name, dates, venue and its rings, the show’s breed associations and clubs, show notes, who runs the show, and whether exhibitors can pay online."
      stepsInput={stepsInput}
    >
      <div className="space-y-6">
        <EditShowForm
          show={show}
          venues={venues}
          ownVenueIds={ownVenues.map((v) => v.id)}
          associations={associations}
          clubs={clubs}
          officeNotes={officeNotes ? officeNotes.office_notes : undefined}
          organization={organization}
        />

        {/* Keyed on the saved venue: saving a different one above refreshes
            the page, and the section starts again at the new venue. */}
        <RingsSection
          key={show.venue_id ?? 'no-venue'}
          showId={id}
          venueName={show.venue_id ? (show.venue ?? 'this venue') : null}
          initialRings={rings}
          initialVenueRings={venueRings}
        />

        {/* Its own folding section (`FoldingSection`), with the title and the
            line it folds to; open when the staff could not be read, so the
            reason shows. */}
        {companyStaff ? (
          <ShowCompanyStaff
            showId={id}
            initial={companyStaff}
            availableManagers={availableManagers}
            availableSecretaries={availableSecretaries}
            scribes={scribes}
            gateStewards={gateStewards}
            pendingInvites={pendingInvites}
            allUsers={allUsers}
            companyCrew={companyCrew}
            isAdmin={isAdmin}
          />
        ) : (
          <FoldingSection title="Show Staff" framed={false} defaultOpen>
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              The show&apos;s staff could not be loaded. Reload the page to try again.
            </p>
          </FoldingSection>
        )}

        {/* Keyed on the organization: the show moved to another above is asked of that one. */}
        {onlinePayments && (
          <OnlinePaymentsCard key={onlinePayments.organization_id ?? 'none'} showId={id} initial={onlinePayments} />
        )}
      </div>
    </StepLayout>
  );
}
