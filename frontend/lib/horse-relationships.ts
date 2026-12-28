/**
 * How exhibitors, their memberships and their horses are tied together
 * (migrations 246, 247, `backend/horse_relationships.py`): joint memberships, by the
 * primary member's number, and the people who own a horse together. Said on
 * the screen and nothing more: neither refuses an entry or gives any access.
 */

/** Somebody else on the same membership. */
export interface JointPerson {
  /** Null for somebody the reader neither shares a horse nor agreed with. */
  name: string | null;
  /** Whether the membership is their own, and not one they are joined to. */
  is_holder: boolean;
}

/** How an exhibitor stands to a horse they show. */
export interface HorseTie {
  role: 'owner' | 'co_owner' | 'rider';
  /** The people they own it with, or whose horse they ride. */
  other_owners: string[];
  /** The associations they share one membership with the owner in. */
  joint_codes: string[];
  relationship_to_owner?: string | null;
}

/** "Ann", "Ann and Bo", "Ann, Bo and Cy". */
export function listNames(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The people named, and the rest counted. */
function people(list: readonly JointPerson[]): string {
  const names = list.flatMap((p) => (p.name ? [p.name] : []));
  const unnamed = list.length - names.length;
  return listNames(unnamed ? [...names, `${unnamed} ${names.length ? 'other ' : ''}${unnamed === 1 ? 'person' : 'people'}`] : names);
}

/** The people a primary member would take off their membership by no longer
 *  being its primary member, or by removing it: the ones they accepted, whom
 *  they know by name. */
export function joinedNames(reg: { is_joint_primary?: boolean; joint_people?: JointPerson[] | null }): string[] {
  if (!reg.is_joint_primary) return [];
  return (reg.joint_people ?? []).flatMap((p) => (!p.is_holder && p.name ? [p.name] : []));
}

/** Said to a primary member of the people they took off whom no email reached:
 *  it is then theirs to tell them. Null where everybody was emailed. */
export function notEmailedText(code: string, names: readonly string[] | undefined): string | null {
  return names?.length
    ? `No email went out to ${listNames(names)}. Let them know the ${code} membership is off their account.`
    : null;
}

/** Who else is on a membership, on the exhibitor's own screens; null where
 *  there is nobody to say. */
export function jointText(reg: {
  association_code: string;
  is_joint?: boolean;
  is_joint_primary?: boolean;
  joint_people?: JointPerson[] | null;
}): string | null {
  const everybody = reg.joint_people ?? [];
  const holders = everybody.filter((p) => p.is_holder);
  const joined = everybody.filter((p) => !p.is_holder);
  if (!reg.is_joint) {
    if (joined.length) return `Joint members: ${people(joined)}.`;
    return reg.is_joint_primary ? 'Nobody has joined this membership on GaitDesk yet.' : null;
  }
  const also = joined.length ? ` Also on it: ${people(joined)}.` : '';
  if (holders.some((p) => p.name)) return `Primary member: ${people(holders)}.${also}`;
  if (holders.length) return `The primary member is on GaitDesk.${also}`;
  // On a show's own copy, which outlasts the membership it was taken from.
  return `The primary member isn’t sharing this ${reg.association_code} membership on GaitDesk now.${also}`;
}

/** The same at the desk, where everybody at the show is known by name. */
export function deskJointText(check: { is_joint?: boolean; joint_people?: JointPerson[] | null }): string | null {
  const everybody = check.joint_people ?? [];
  const holders = everybody.filter((p) => p.is_holder);
  const joined = everybody.filter((p) => !p.is_holder);
  if (!check.is_joint) return joined.length ? `Joint members here: ${people(joined)}.` : null;
  return holders.length
    ? `Joint membership. Primary member: ${people(holders)}.`
    : 'Joint membership. The number is the primary member’s, who isn’t at this show.';
}

/** "Co-owner, with Ann Rider"; "Rider, owned by Ann Rider · Relationship to
 *  owner: Spouse · On the same APHA membership as the owner". */
export function tieText(tie: HorseTie): string {
  const others = listNames(tie.other_owners);
  const role = {
    owner: others ? `Owner, with ${others}` : 'Owner',
    co_owner: others ? `Co-owner, with ${others}` : 'Co-owner',
    rider: others ? `Rider, owned by ${others}` : 'Rider',
  }[tie.role];
  return [
    role,
    tie.relationship_to_owner && `Relationship to owner: ${tie.relationship_to_owner}`,
    sharedText(tie.joint_codes),
  ].filter(Boolean).join(' · ');
}

export function sharedText(codes: readonly string[] | undefined): string | null {
  return codes?.length ? `On the same ${listNames(codes)} membership as the owner` : null;
}
