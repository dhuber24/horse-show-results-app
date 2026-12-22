'use client';

import ApprovalLinkCallout from './ApprovalLinkCallout';

/**
 * A horse invite just sent (migration 235): whether the email went, and the
 * link to pass on by hand where it did not. Holding the link grants nothing:
 * only the GaitDesk account under the address can answer it, which is why the
 * owner may have it at all.
 */
export default function HorseInviteSentCallout({
  email,
  emailSent,
  url,
}: {
  email: string;
  emailSent: boolean | null;
  url: string;
}) {
  return (
    <ApprovalLinkCallout
      url={url}
      emailSent={emailSent}
      approverName={email}
      message={
        <>
          {emailSent
            ? `We emailed the invite to ${email}.`
            : `We couldn't email ${email}, so send them this link yourself.`}{' '}
          Only the GaitDesk account under that address can accept it. Somebody new to GaitDesk
          makes their account from the link first.
        </>
      }
    />
  );
}
