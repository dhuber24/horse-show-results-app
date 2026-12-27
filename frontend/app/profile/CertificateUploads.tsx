'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  Certificate,
  CertificateLine,
  readCertificate,
} from '@/lib/certificate-read';
import HorseOnFilePrompt from './HorseOnFilePrompt';

const PRIMARY_BUTTON = { backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' };
const LINK_BUTTON = 'text-xs font-medium hover:underline disabled:opacity-50';

type Registry = { id: string; code: string };

/** Choose a certificate's file or photos: they are uploaded and read at once.
 *  `addTo` adds them to one already uploaded. */
export function CertificateUploadButton({ exhibitorId, association, addTo, label, busy, onBusy, onRead }: {
  exhibitorId: string;
  association: Registry;
  addTo?: Certificate;
  label: string;
  /** A certificate is being read, here or on another line. */
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onRead: (certificate: Certificate, replaced?: Certificate) => void;
}) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    setReading(true);
    onBusy(true);
    const result = await readCertificate(exhibitorId, association, files, addTo);
    setReading(false);
    onBusy(false);
    if (result.error) setError(result.error);
    if (result.certificate) onRead(result.certificate, addTo);
  };

  return (
    <div className="space-y-1">
      <label
        className={`inline-block px-3 py-2 rounded text-sm font-medium ${busy ? 'opacity-50' : 'cursor-pointer'}`}
        style={addTo ? { border: '1px solid var(--border)', color: 'var(--foreground)' } : PRIMARY_BUTTON}
      >
        <input
          type="file"
          accept=".pdf,image/*"
          multiple
          disabled={busy}
          onChange={(e) => {
            upload(Array.from(e.target.files ?? []));
            // Cleared so the next choice fires a change, even for the same file.
            e.target.value = '';
          }}
          className="sr-only"
        />
        {reading ? 'Reading the certificate…' : label}
      </label>
      {error && <p role="alert" className="text-red-600 text-xs">{error}</p>}
    </div>
  );
}

/**
 * The first step's certificates: a line for each registry of the breeds ticked
 * (`certificateLines`), to upload to or to enter by hand.
 */
export default function CertificateUploads({
  exhibitorId, lines, certificates, profileHorseIds, busy, onBusy, onRead, onRemove, onUseHorse, onNotThatHorse, linking, approval, asking,
}: {
  exhibitorId: string;
  lines: CertificateLine<Registry>[];
  certificates: Certificate[];
  profileHorseIds: Set<string>;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onRead: (certificate: Certificate, replaced?: Certificate) => void;
  onRemove: (certificate: Certificate) => void;
  /** Add the horse already on file instead of making another. */
  onUseHorse: (horseId: string) => void;
  onNotThatHorse: (certificate: Certificate) => void;
  linking: boolean;
  /** What happened when they asked for a horse somebody else owns. */
  approval: ReactNode;
  /** It is showing the button to ask that owner. */
  asking: boolean;
}) {
  if (lines.length === 0) return null;
  const canUpload = lines.some((l) => l.association);

  return (
    <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
      <p className="text-sm" style={{ color: 'var(--muted)' }}>Registration certificate</p>
      {canUpload && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Upload a PDF, or photos of the front and the back. AI reads it and fills in the horse for
          you to check, and the certificate is saved with the horse. Or go on to the next step and
          enter the details by hand.
        </p>
      )}
      <ul className="space-y-2">
        {lines.map((line) => {
          const cert = line.association && certificates.find((c) => c.association_id === line.association!.id);
          return (
            <li key={line.key} className="rounded border p-3 space-y-2" style={{ borderColor: 'var(--border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>{line.label}</span>
                {!line.association && (
                  <span className="text-xs" style={{ color: 'var(--muted)' }}>You&rsquo;ll enter this one by hand.</span>
                )}
                {cert && (
                  <button type="button" onClick={() => onRemove(cert)} disabled={busy} className={`${LINK_BUTTON} text-red-600`}>
                    Remove
                  </button>
                )}
              </div>

              {line.association && !cert && (
                <CertificateUploadButton
                  exhibitorId={exhibitorId}
                  association={line.association}
                  label="Upload the certificate"
                  busy={busy}
                  onBusy={onBusy}
                  onRead={onRead}
                />
              )}

              {cert && (
                <p className="text-xs break-words" style={{ color: 'var(--muted)' }}>{cert.filenames.join(', ')}</p>
              )}
              {cert && !cert.onFile && (cert.error ? (
                <p role="status" className="text-xs" style={{ color: 'var(--warning)' }}>{cert.error}</p>
              ) : (
                <p role="status" className="text-xs" style={{ color: 'var(--foreground)' }}>
                  Read. The details are filled in on the next steps.
                </p>
              ))}

              {cert?.onFile && (
                <HorseOnFilePrompt
                  number={`${cert.association_code} ${cert.values.registration_number?.value}`}
                  horse={cert.onFile}
                  isTheirs={profileHorseIds.has(cert.onFile.horse_id)}
                  onUse={onUseHorse}
                  onDifferent={() => onNotThatHorse(cert)}
                  linking={linking}
                  approval={approval}
                  asking={asking}
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
