'use client';

import { useState, type ReactNode } from 'react';
import EditAccountForm from './EditAccountForm';
import ChangePasswordForm from './ChangePasswordForm';
import SecurityQuestionForm from './SecurityQuestionForm';
import MyHorsesPanel, { MyHorse } from './MyHorsesPanel';
import TrainerHorsesPanel from './TrainerHorsesPanel';
import TrainerProfileForm, { TrainerProfile } from './TrainerProfileForm';
import TrainerAffiliationsPanel from '@/components/TrainerAffiliationsPanel';
import ExhibitorMembershipPanel from '@/components/ExhibitorMembershipPanel';
import ShowHistoryPanel from './ShowHistoryPanel';
import type { MyShow } from '@/lib/my-shows';
import { ProfileSubjectProvider, type ProfileSubject } from './profile-subject';

interface User { first_name: string; last_name: string; full_name: string; email: string; role: string; created_at: string; }
interface Registration { id: string; association_id: string; association_code: string; association_name: string; association_type?: 'breed' | 'club' | 'saddle_club' | null; member_number: string | null; expires_at: string | null; }
interface Document {
  id: string; document_type: string; original_filename: string;
  issue_date: string | null; expiry_date: string | null; association_id: string | null;
}
interface TrainerHorse {
  id: string; name: string; sex: string | null; age: number | null; breed_name: string | null;
  color_name: string | null; pattern_name: string | null; owner_exhibitor_name: string | null;
}
interface Exhibitor {
  id: string;
  date_of_birth: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  parent_guardian_name: string | null;
  parent_guardian_phone: string | null;
}
interface TrainerAffiliation {
  id: string;
  association_id: string;
  association_code: string;
  association_name: string;
  member_number: string;
  status: 'professional' | 'non_pro' | 'general';
  expires_at: string | null;
}

type Tab = 'account' | 'memberships' | 'horses' | 'affiliations' | 'history';

interface Props {
  user: User;
  role: string;
  exhibitor: Exhibitor | null;
  initialRegistrations: Registration[];
  initialDocuments: Document[];
  initialHorses: MyHorse[];
  trainerProfile: TrainerProfile | null;
  /** The Trainer Registry's discipline list, from the backend. */
  trainerDisciplines: string[];
  trainerHorses: TrainerHorse[];
  trainerAffiliations: TrainerAffiliation[];
  showHistory: MyShow[];
  initialTab?: Tab;
  /** Whose account this is. The signed-in person's own unless a GaitDesk admin
   *  is viewing it from Admin → Users. */
  subject?: ProfileSubject;
  /** In place of the Change Password and Security Question cards, which take
   *  the person's own password: the admin's reset and security panels. */
  credentials?: ReactNode;
}

function TabButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors"
      style={{
        color: active ? 'var(--foreground)' : 'var(--muted)',
        borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent',
      }}
    >
      {label}
    </button>
  );
}

export default function ProfileTabs({
  user,
  role,
  exhibitor,
  initialRegistrations,
  initialDocuments,
  initialHorses,
  trainerProfile,
  trainerDisciplines,
  trainerHorses,
  trainerAffiliations,
  showHistory,
  initialTab,
  subject = { kind: 'self' },
  credentials,
}: Props) {
  // The record, not the role — a show manager who also competes has horses and
  // a show history to reach, and holds one account to reach them from.
  const isExhibitor = exhibitor !== null;
  const isTrainer = role === 'TRAINER';
  const allowedTabs: Tab[] = isExhibitor
    ? ['account', 'memberships', 'horses', 'history']
    : isTrainer
      ? ['account', 'affiliations', 'horses']
      : ['account'];
  const safeInitialTab: Tab = initialTab && allowedTabs.includes(initialTab) ? initialTab : 'account';
  const [activeTab, setActiveTab] = useState<Tab>(safeInitialTab);

  return (
    <ProfileSubjectProvider value={subject}>
    <div>
      {(isExhibitor || isTrainer) && (
        <div className="flex border-b mb-6" style={{ borderColor: 'var(--border)' }}>
          <TabButton label="Account" active={activeTab === 'account'} onClick={() => setActiveTab('account')} />
          {isExhibitor && (
            <TabButton label="Memberships" active={activeTab === 'memberships'} onClick={() => setActiveTab('memberships')} />
          )}
          {isTrainer && (
            <TabButton label="Affiliations" active={activeTab === 'affiliations'} onClick={() => setActiveTab('affiliations')} />
          )}
          {(isExhibitor || isTrainer) && (
            <TabButton
              label={isTrainer ? 'Horses' : 'My Horses'}
              active={activeTab === 'horses'}
              onClick={() => setActiveTab('horses')}
            />
          )}
          {isExhibitor && (
            <TabButton
              label="Show History"
              active={activeTab === 'history'}
              onClick={() => setActiveTab('history')}
            />
          )}
        </div>
      )}

      {activeTab === 'account' && (
        <div className="space-y-6">
          {!isTrainer && (
            <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
              <h2 className="text-lg font-semibold mb-5" style={{ color: 'var(--foreground)' }}>My Profile</h2>
              <EditAccountForm user={user} exhibitor={isExhibitor ? exhibitor : null} />
            </div>
          )}

          {isTrainer && <TrainerProfileForm trainer={trainerProfile} disciplines={trainerDisciplines} />}

          {credentials ?? (
            <>
              <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
                <h2 className="text-lg font-semibold mb-4" style={{ color: 'var(--foreground)' }}>Change Password</h2>
                <ChangePasswordForm />
              </div>

              <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
                <h2 className="text-lg font-semibold mb-1" style={{ color: 'var(--foreground)' }}>Security Question</h2>
                <SecurityQuestionForm />
              </div>
            </>
          )}
        </div>
      )}

      {isExhibitor && activeTab === 'memberships' && (
        <ExhibitorMembershipPanel
          exhibitorId={exhibitor!.id}
          initialRegistrations={initialRegistrations}
          initialDocuments={initialDocuments}
        />
      )}

      {isTrainer && activeTab === 'affiliations' && (
        <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
          <h2 className="text-lg font-semibold mb-1" style={{ color: 'var(--foreground)' }}>Professional Affiliations</h2>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            Associations you belong to and your status with each (Professional / Non Pro / Member). Status badges show on your public profile when it&rsquo;s turned on.
          </p>
          <TrainerAffiliationsPanel initialAffiliations={trainerAffiliations} />
        </div>
      )}

      {isExhibitor && activeTab === 'horses' && (
        <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
          <h2 className="text-lg font-semibold mb-3" style={{ color: 'var(--foreground)' }}>My Horses</h2>
          <MyHorsesPanel
            exhibitorId={exhibitor!.id}
            initialHorses={initialHorses}
          />
        </div>
      )}

      {isExhibitor && activeTab === 'history' && (
        <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
          <h2 className="text-lg font-semibold mb-1" style={{ color: 'var(--foreground)' }}>Show History</h2>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            Every show you&rsquo;ve competed in. Open any of them to see the schedule and results.
          </p>
          <ShowHistoryPanel shows={showHistory} />
        </div>
      )}

      {isTrainer && activeTab === 'horses' && (
        <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>Horses</h2>
            <span className="text-xs" style={{ color: 'var(--muted)' }}>
              {trainerHorses.length} linked
            </span>
          </div>
          <TrainerHorsesPanel horses={trainerHorses} />
        </div>
      )}
    </div>
    </ProfileSubjectProvider>
  );
}
