// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { deskJointText, jointText, listNames, tieText, type JointPerson } from './horse-relationships';

const holder = (name: string | null): JointPerson => ({ name, is_holder: true });
const member = (name: string | null): JointPerson => ({ name, is_holder: false });
const text = (is_joint: boolean, ...joint_people: JointPerson[]) =>
  jointText({ association_code: 'APHA', is_joint, joint_people });

describe('how people and horses are tied together', () => {
  it('lists names as they are said', () => {
    expect([[], ['Ann'], ['Ann', 'Bo'], ['Ann', 'Bo', 'Cy']].map(listNames)).toEqual([
      '', 'Ann', 'Ann and Bo', 'Ann, Bo and Cy',
    ]);
  });

  it('names a joint member’s primary member, or says why it cannot', () => {
    expect(text(true, holder('Ann'), member('Cy'))).toBe('Primary member: Ann. Also on it: Cy.');
    expect(text(true, holder(null))).toBe('The primary member is on GaitDesk.');
    // They accepted, and have since switched it off.
    expect(text(true)).toBe('The primary member isn’t sharing this APHA membership on GaitDesk now.');
  });

  it('tells a primary member who is joined to them, counting the ones it cannot name', () => {
    expect(text(false, member('Bo'))).toBe('Joint members: Bo.');
    expect(text(false, member('Bo'), member(null))).toBe('Joint members: Bo and 1 other person.');
    expect(text(false, member(null), member(null))).toBe('Joint members: 2 people.');
    expect(text(false)).toBeNull();
    expect(jointText({ association_code: 'APHA', is_joint_primary: true })).toBe(
      'Nobody has joined this membership on GaitDesk yet.',
    );
  });

  it('says nothing at the desk of an ordinary membership', () => {
    expect(deskJointText({})).toBeNull();
  });

  it.each([
    [{ role: 'owner' as const, other_owners: [], joint_codes: [] }, 'Owner'],
    [{ role: 'owner' as const, other_owners: ['Bo'], joint_codes: [] }, 'Owner, with Bo'],
    [{ role: 'co_owner' as const, other_owners: ['Ann'], joint_codes: [] }, 'Co-owner, with Ann'],
    [{ role: 'rider' as const, other_owners: ['Ann', 'Bo'], joint_codes: [] }, 'Rider, owned by Ann and Bo'],
    [{ role: 'rider' as const, other_owners: ['Ann'], joint_codes: ['APHA'], relationship_to_owner: 'Spouse' },
      'Rider, owned by Ann · Relationship to owner: Spouse · On the same APHA membership as the owner'],
  ])('says how a rider stands to a horse: %#', (tie, said) => {
    expect(tieText(tie)).toBe(said);
  });
});
