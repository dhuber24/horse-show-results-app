/**
 * The admin hub's tiles, per role — and the office half of the staff sidebar,
 * which lists the same thing on every page. One list, so a screen added to the
 * hub is in the sidebar too.
 */
export type AdminSection = {
  href: string;
  title: string;
  description: string;
  icon: string;
};

// First for a manager and a secretary, so right under Home in the sidebar (the
// owner's request, 2026-12-28).
export const MY_COMPANY_TILE: AdminSection = {
  href: '/admin/my-company',
  title: 'My Organizations',
  description: 'Your organization\'s details, your staff and crew, the settings every new show starts with, online payments, and your plan and invoices.',
  icon: 'S',
};

// Messages to GaitDesk itself, from the public Contact page (migration 164).
// ADMIN only; the admin home carries its unread count.
export const CONTACT_MESSAGES_TILE: AdminSection = {
  href: '/admin/contact-messages',
  title: 'Contact Messages',
  description: 'Messages sent to GaitDesk from the public Contact page.',
  icon: 'M',
};

// A show company keeps its own points systems (migration 148), so every
// manager and secretary -- all of them are in a company -- gets the tile.
const POINT_SYSTEMS_TILE: AdminSection = {
  href: '/admin/point-systems',
  title: 'Points Systems',
  description: "Your organization's own high-point templates — make one once and use it at any show you set up.",
  icon: 'P',
};

// An organization's own divisions and events, and the rules it applies at its
// shows (migration 225; pages of their own since 2026-12-15). Beneath Venues
// for a show manager; a secretary, who has no Venues, gets them in its place.
const DIVISIONS_EVENTS_TILE: AdminSection = {
  href: '/admin/divisions-events',
  title: 'Divisions & Events',
  description: 'The divisions, events and classes your shows run. Every new show starts with them.',
  icon: 'D',
};

const SHOW_RULES_TILE: AdminSection = {
  href: '/admin/show-rules',
  title: 'Show Rules',
  description: 'The rules GaitDesk applies at your shows. Every new show starts with a copy, and each show can change its own.',
  icon: 'R',
};

const adminTiles: AdminSection[] = [
  { href: '/admin/shows', title: 'Shows', description: 'Create, edit, and manage horse shows, classes, and entries.', icon: 'T' },
  { href: '/admin/venues', title: 'Venues', description: 'Add and update venues where shows are held.', icon: 'V' },
  { href: '/admin/horses', title: 'Horse Registry', description: 'Add and edit horses in the system.', icon: 'H' },
  { href: '/admin/trainers', title: 'Trainer Registry', description: 'Manage trainer registry records used on horse profiles.', icon: 'R' },
  { href: '/admin/judges', title: 'Judge Registry', description: 'One record per judge, shared by every show they work.', icon: 'J' },
  { href: '/admin/users', title: 'Users', description: 'Create users, assign roles, and manage Show Secretaries and Scribes.', icon: 'U' },
  { href: '/admin/companies', title: 'Show Management Organizations', description: 'The clubs and firms that run shows, and the staff who work for them.', icon: 'S' },
  { href: '/admin/subscriptions', title: 'Manage Subscriptions', description: "Every show management organization's plan and every trainer's Pro: what they owe, comps and free trials, and what GaitDesk charges.", icon: '$' },
  { href: '/admin/exhibitors', title: 'Exhibitor Records', description: 'Everyone who competes, including walk-ups the office typed in and who have no login.', icon: 'E' },
  { href: '/admin/standard-classes', title: 'Class Codes', description: "Correct an association's approved class list, or load their new file.", icon: 'C' },
  // Each association's memberships and rider cards, kept here instead of by a
  // migration (2026-12-22); breeds and clubs apart, the owner's call.
  { href: '/admin/breed-associations', title: 'Breed Associations', description: 'The breed registries a show runs under, the membership types each sells, and its exhibitor eligibility.', icon: 'B' },
  { href: '/admin/clubs', title: 'Clubs', description: 'The club bodies, such as NSBA and NRHA, the membership types each sells, and its exhibitor eligibility.', icon: 'L' },
  { href: '/admin/point-systems', title: 'Points Systems', description: "Every show management organization's high-point charts — how a posted placing becomes points.", icon: 'P' },
  { href: '/admin/circuits', title: 'Season Circuits', description: 'Several shows added together for a season high point.', icon: 'O' },
  CONTACT_MESSAGES_TILE,
];

const showSecretaryTiles: AdminSection[] = [
  MY_COMPANY_TILE,
  { href: '/admin/shows', title: 'My Shows', description: 'Create and manage the shows you own.', icon: 'T' },
  DIVISIONS_EVENTS_TILE,
  SHOW_RULES_TILE,
  { href: '/admin/circuits', title: 'Season Circuits', description: 'Add your shows together for a season high point.', icon: 'O' },
  POINT_SYSTEMS_TILE,
];

const showManagerTiles: AdminSection[] = [
  MY_COMPANY_TILE,
  { href: '/admin/shows', title: 'My Shows', description: 'Create and manage the shows you run.', icon: 'T' },
  { href: '/admin/venues', title: 'Venues', description: 'The places your organization holds shows: pick from the venues in GaitDesk, or create a new one.', icon: 'V' },
  DIVISIONS_EVENTS_TILE,
  SHOW_RULES_TILE,
  { href: '/admin/circuits', title: 'Season Circuits', description: 'Add your shows together for a season high point.', icon: 'O' },
  POINT_SYSTEMS_TILE,
];

export function adminSections(role: string | null | undefined): AdminSection[] {
  return role === 'SHOW_SECRETARY' ? showSecretaryTiles :
    role === 'SHOW_MANAGER' ? showManagerTiles :
    adminTiles;
}

export const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Admin',
  SHOW_SECRETARY: 'Show Secretary',
  SHOW_MANAGER: 'Show Manager',
};
