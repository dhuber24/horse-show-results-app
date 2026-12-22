'use client';

import { createContext, useContext, type ReactNode } from 'react';

/**
 * Whose account the /profile screens are showing.
 *
 * Usually the signed-in person's own. A GaitDesk admin opening somebody from
 * Admin → Users sees the same tabs and forms that person sees (`ProfileTabs`
 * and everything under it), so the screens read from here which endpoints to
 * save to and where their links go, instead of assuming `/me`.
 *
 * What stays the person's own and is not offered to an admin: confirming their
 * current password (an admin does not hold it, and resets it instead), and the
 * horse access requests -- approval to link an owned horse, transfers, and the
 * pending list. Those are sent from the signed-in person's exhibitor, so from
 * an admin they would go out under the admin's name.
 */
export type ProfileSubject =
  | { kind: 'self' }
  | { kind: 'admin'; userId: string; trainerId: string | null };

const SubjectContext = createContext<ProfileSubject>({ kind: 'self' });

/** A component of its own, so server pages (the admin horse pages) can wrap
 *  the profile's client screens in it. */
export function ProfileSubjectProvider({ value, children }: { value: ProfileSubject; children: ReactNode }) {
  return <SubjectContext.Provider value={value}>{children}</SubjectContext.Provider>;
}

export function useProfileSubject(): ProfileSubject {
  return useContext(SubjectContext);
}

export interface ProfilePaths {
  isAdmin: boolean;
  /** PATCH: name and login email. */
  account: string;
  /** PATCH: the trainer's own profile form. */
  trainerProfile: string;
  /** GET/POST, and `/{id}` PATCH/DELETE: the trainer's affiliations. */
  trainerRegistrations: string;
  /** DELETE: take a horse off the trainer's profile. */
  trainerHorse: (horseId: string) => string;
  /** The horse's page, as My Horses opens it. */
  horse: (horseId: string, section?: string) => string;
  /** The Add a Horse wizard. */
  newHorse: (query?: string) => string;
  /** Back to the My Horses tab. */
  horsesTab: string;
}

export function profilePaths(subject: ProfileSubject): ProfilePaths {
  const withSection = (path: string, section?: string) => (section ? `${path}?section=${section}` : path);
  const withQuery = (path: string, query?: string) => (query ? `${path}?${query}` : path);

  if (subject.kind === 'self') {
    return {
      isAdmin: false,
      account: '/api/profile',
      trainerProfile: '/api/trainers/me',
      trainerRegistrations: '/api/trainers/me/registrations',
      trainerHorse: (horseId) => `/api/trainers/me/horses/${horseId}`,
      horse: (horseId, section) => withSection(`/profile/horses/${horseId}`, section),
      newHorse: (query) => withQuery('/profile/horses/new', query),
      horsesTab: '/profile?tab=horses',
    };
  }

  const page = `/admin/users/${subject.userId}`;
  const trainer = `/api/trainers/${subject.trainerId}`;
  return {
    isAdmin: true,
    account: `/api/users/${subject.userId}`,
    trainerProfile: `${trainer}/profile`,
    trainerRegistrations: `${trainer}/registrations`,
    trainerHorse: (horseId) => `${trainer}/horses/${horseId}`,
    horse: (horseId, section) => withSection(`${page}/horses/${horseId}`, section),
    newHorse: (query) => withQuery(`${page}/horses/new`, query),
    horsesTab: `${page}?tab=horses`,
  };
}

/** The paths for whoever this screen is showing. */
export function useProfilePaths(): ProfilePaths {
  return profilePaths(useProfileSubject());
}
