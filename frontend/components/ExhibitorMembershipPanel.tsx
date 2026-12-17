'use client';

import { useState } from 'react';
import ExhibitorRegistrations, { type Registration } from './ExhibitorRegistrations';

interface Certificate {
  id: string;
  document_type: string;
  original_filename: string;
  issue_date: string | null;
  expiry_date: string | null;
  association_id: string | null;
}

interface Props {
  exhibitorId: string;
  initialRegistrations: Registration[];
  initialDocuments: Certificate[];
}

export default function ExhibitorMembershipPanel({
  exhibitorId,
  initialRegistrations,
  initialDocuments,
}: Props) {
  const [certs, setCerts] = useState<Certificate[]>(initialDocuments);

  return (
    <div className="space-y-6">
      <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
        <h2 className="text-lg font-semibold mb-1" style={{ color: 'var(--foreground)' }}>Association Memberships</h2>
        <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
          Your membership IDs, the card you hold with each association, and its certificate.
        </p>
        <ExhibitorRegistrations
          exhibitorId={exhibitorId}
          initialRegistrations={initialRegistrations}
          certificates={certs}
          onCertificateUploaded={(cert) => setCerts((prev) => [...prev, cert])}
          onCertificateDeleted={(certId) => setCerts((prev) => prev.filter((c) => c.id !== certId))}
        />
      </div>
      {/* No Competition Cards box any more: the card is picked on the
          membership it belongs to (migration 230). */}
    </div>
  );
}
