/**
 * What a breed certificate said, and what the add-a-horse wizard does with it:
 * which boxes it fills, what is still missing, and what to say beside a box.
 * The reading itself is `backend/extraction/certificates`; the plan is in
 * docs/design/accounts.md, "Certificate reader".
 *
 * Nothing is accepted one by one. Every value is filled in, and a doubt is a
 * note beside the box.
 */
import { associationsForBreeds, registrableAssociations } from './breed-associations';
import { shrinkPhoto } from './card-photos';
import { HorseOnFile, horseOnFile } from './horse-on-file';

/** `taken` is this screen's own: a number that is another horse's here. */
type FieldStatus = 'read' | 'check' | 'unreadable' | 'not_on_page' | 'taken';
type FieldRead = { value: string | null; status: FieldStatus; printed?: string };

/** `POST /exhibitors/{id}/certificates`. */
type CertificateReadOut = {
  id: string;
  association_id: string;
  status: string;
  fields: { document?: string; issued_by?: string | null; values?: Record<string, FieldRead> };
  error_message: string | null;
  filenames: string[];
};

/** An uploaded certificate, as the wizard holds it until Create Horse. */
export type Certificate = {
  id: string;
  association_id: string;
  association_code: string;
  /** Empty when it could not be read: it is still saved with the horse. */
  values: Record<string, FieldRead>;
  error: string | null;
  filenames: string[];
  /** The horse already filed under the number read, until they say whether it
   *  is this one. Nothing is filled in before that. */
  onFile: HorseOnFile | null;
};

type Named = { id: string; name: string };
export type Lists = { colors: Named[]; patterns: Named[] };

/** The horse's own boxes a certificate can fill, in the wizard's order. */
export const HORSE_FIELDS = [
  'name', 'sex', 'foaling_date', 'sire_name', 'dam_name', 'color_id', 'pattern_id',
] as const;
export type HorseField = (typeof HORSE_FIELDS)[number];
export type HorseForm = Record<HorseField, string>;

/** Mirrors MAX_PAGES in backend/certificate_reads.py. */
export const MAX_CERTIFICATE_PAGES = 4;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const READ_AS: Partial<Record<HorseField, string>> = { color_id: 'color', pattern_id: 'pattern' };
const SPELLED: Record<string, string> = { gray: 'grey', grulla: 'grullo' };

function sameName(a: string, b: string): boolean {
  const plain = (s: string) => s.trim().toLowerCase().split(/\s+/).map((w) => SPELLED[w] ?? w).join(' ');
  return plain(a) === plain(b);
}

/** One box as this certificate has it. Null when this association does not
 *  print it, so it is never "missing". A color or pattern is one of GaitDesk's
 *  own, or unreadable with what was printed. */
function fieldOn(cert: Certificate, field: HorseField, lists: Lists): FieldRead | null {
  const read = cert.values[READ_AS[field] ?? field];
  if (!read) return null;
  if (!READ_AS[field] || !read.value) return read;
  const list = field === 'color_id' ? lists.colors : lists.patterns;
  if (list.length === 0) return { value: null, status: 'read' }; // still loading
  const match = list.find((c) => sameName(c.name, read.value!));
  return match
    ? { value: match.id, status: read.status, printed: match.name }
    : { value: null, status: 'unreadable', printed: read.value };
}

const settled = (certs: Certificate[]) => certs.filter((c) => !c.onFile);

/** The form with its empty boxes filled in, the first certificate first. */
export function fillForm<F extends HorseForm>(form: F, certs: Certificate[], lists: Lists): F {
  const next = { ...form };
  for (const field of HORSE_FIELDS) {
    if (next[field].trim()) continue;
    const value = settled(certs).map((c) => fieldOn(c, field, lists)?.value).find(Boolean);
    if (value) (next as HorseForm)[field] = value;
  }
  return next;
}

/** The form without what a certificate filled in, for one that is taken back.
 *  A box somebody has since changed is left alone. */
export function unfillForm<F extends HorseForm>(form: F, removed: Certificate, rest: Certificate[], lists: Lists): F {
  const next = { ...form };
  for (const field of HORSE_FIELDS) {
    const value = fieldOn(removed, field, lists)?.value;
    if (value && next[field] === value) (next as HorseForm)[field] = '';
  }
  return fillForm(next, rest, lists);
}

const WHY: Record<string, string> = {
  not_on_page: 'Not on the page you uploaded.',
  unreadable: 'Couldn’t be read.',
  taken: 'The number read is another horse’s in GaitDesk, so type yours.',
};

export type Missing = { field: HorseField; why: string };

/** The boxes no certificate could fill, with why. Judged on the certificates
 *  and not on the form, so a box does not vanish as somebody types in it. */
export function missingFields(certs: Certificate[], lists: Lists): Missing[] {
  return HORSE_FIELDS.flatMap((field) => {
    const reads = settled(certs).map((c) => fieldOn(c, field, lists)).filter((r): r is FieldRead => r !== null);
    if (reads.length === 0 || reads.some((r) => r.value || r.status === 'read' || r.status === 'check')) return [];
    const read = reads.find((r) => r.status !== 'not_on_page') ?? reads[0];
    return [{
      field,
      why: read.printed ? `The certificate says “${read.printed}”.` : WHY[read.status],
    }];
  });
}

export type MissingNumber = {
  cert: Certificate;
  number: string | null;
  type: string | null;
  /** The number read is another horse's, so this horse's own cannot be left
   *  for later: without it, the same horse would be here twice. */
  required: boolean;
};

/** The certificates whose own number or registration type is missing. */
export function missingNumbers(certs: Certificate[]): MissingNumber[] {
  const why = (read?: FieldRead) => (read && !read.value ? WHY[read.status] ?? null : null);
  return settled(certs)
    .map((cert) => ({
      cert,
      number: why(cert.values.registration_number),
      type: why(cert.values.registration_type),
      required: cert.values.registration_number?.status === 'taken',
    }))
    .filter((m) => m.number || m.type);
}

/** Whether another photo of this one could give something still missing. */
export function isMissingSomething(cert: Certificate, lists: Lists, missing: Missing[]): boolean {
  if (cert.onFile) return false;
  return missingNumbers([cert]).length > 0 || missing.some((m) => fieldOn(cert, m.field, lists) !== null);
}

/** Whether another page can still go with this certificate. */
export function hasRoomForAPage(cert: Certificate): boolean {
  return cert.filenames.length < MAX_CERTIFICATE_PAGES;
}

/** 2019-04-12 as people write it, without a time zone moving the day. */
function asWritten(field: HorseField, value: string): string {
  const [year, month, day] = value.split('-');
  return field === 'foaling_date' && day ? `${Number(month)}/${Number(day)}/${year}` : value;
}

/** What to say beside a filled box: that a value is in doubt, or that a
 *  certificate was read differently. Null for nothing. */
export function fieldNote(field: HorseField, value: string, certs: Certificate[], lists: Lists): string | null {
  if (!value.trim()) return null;
  const notes = settled(certs).flatMap((cert) => {
    const read = fieldOn(cert, field, lists);
    if (!read?.value) return [];
    if (!sameName(read.value, value)) {
      return [`GaitDesk read ${read.printed ?? asWritten(field, read.value)} on the ${cert.association_code} certificate.`];
    }
    return read.status === 'check' ? ['Check this against the certificate.'] : [];
  });
  return [...new Set(notes)].join(' ') || null;
}

/** Whether the number queued is one its certificate left in doubt. */
export function numberInDoubt(certs: Certificate[], associationId: string, number: string): boolean {
  const read = certs.find((c) => c.association_id === associationId)?.values.registration_number;
  return read?.status === 'check' && read.value === number;
}

/** They say the horse on file under that number is not this one: the number
 *  must have been misread, so it is asked for and the rest is used. */
export function notThatHorse(cert: Certificate): Certificate {
  return { ...cert, onFile: null, values: { ...cert.values, registration_number: { value: null, status: 'taken' } } };
}

// ── The lines on the first step ─────────────────────────────────────────────

type NamedAssociation = {
  id: string;
  code: string;
  name: string;
  association_type: 'breed' | 'club';
  reads_certificates?: boolean;
};

export type CertificateLine<A> = { key: string; label: string; association: A | null };

/**
 * A line for each registry of the breeds ticked: one to upload to, or one to
 * enter by hand (`association` null). Nothing at all while GaitDesk reads no
 * association's certificates. A second registry for a breed (FQHR, for a
 * Quarter Horse) is listed only once it is read: most of them have no such
 * papers to enter.
 */
export function certificateLines<A extends NamedAssociation>(
  breeds: Named[],
  associations: A[],
  certs: Certificate[],
): CertificateLine<A>[] {
  if (!associations.some((a) => a.reads_certificates) && certs.length === 0) return [];
  const lines = new Map<string, CertificateLine<A>>();
  for (const breed of breeds) {
    const implied = associationsForBreeds([breed], associations);
    const offered = registrableAssociations([breed], associations).filter(
      (a) => a.association_type === 'breed' && (a.reads_certificates || implied.includes(a)),
    );
    for (const a of offered) {
      lines.set(a.id, { key: a.id, label: `${a.code} certificate`, association: a.reads_certificates ? a : null });
    }
    if (offered.length === 0) lines.set(breed.id, { key: breed.id, label: breed.name, association: null });
  }
  // One already uploaded keeps its line, so that it can be taken back.
  for (const cert of certs) {
    const a = associations.find((x) => x.id === cert.association_id);
    if (a) lines.set(a.id, { key: a.id, label: `${a.code} certificate`, association: a });
  }
  return [...lines.values()];
}

// ── Uploading ───────────────────────────────────────────────────────────────

const FAILED = 'Could not upload that. Check your connection and try again, or enter the details by hand.';

export function removeCertificate(exhibitorId: string, certificateId: string): void {
  // Not waited for: a page nobody makes a horse from is deleted anyway.
  fetch(`/api/exhibitors/${exhibitorId}/certificates/${certificateId}`, { method: 'DELETE' }).catch(() => {});
}

/**
 * Upload a certificate and have it read. `addTo` is one already uploaded that
 * these pages belong with; the answer then replaces it. Never throws: a file
 * refused, or the wrong paper, is an `error`, and nothing is kept.
 */
export async function readCertificate(
  exhibitorId: string,
  association: { id: string; code: string },
  files: File[],
  addTo?: Certificate,
): Promise<{ certificate?: Certificate; error?: string }> {
  if ((addTo?.filenames.length ?? 0) + files.length > MAX_CERTIFICATE_PAGES) {
    return { error: `A certificate can have ${MAX_CERTIFICATE_PAGES} files at most.` };
  }
  const body = new FormData();
  body.append('association_id', association.id);
  if (addTo) body.append('add_to', addTo.id);
  for (const file of files) {
    const sent = file.type.startsWith('image/') ? await shrinkPhoto(file) : file;
    if (sent.size > MAX_FILE_BYTES) return { error: `${file.name} is too large (max 10 MB).` };
    body.append('files', sent, sent === file ? file.name : `${file.name.replace(/\.\w+$/, '')}.jpg`);
  }

  const res = await fetch(`/api/exhibitors/${exhibitorId}/certificates`, { method: 'POST', body }).catch(() => null);
  const json = await res?.json().catch(() => null);
  if (!res?.ok || !json?.id) return { error: typeof json?.detail === 'string' ? json.detail : FAILED };

  const read = json as CertificateReadOut;
  const { document, issued_by, values = {} } = read.fields;
  if (document && document !== 'this_certificate') {
    removeCertificate(exhibitorId, read.id);
    return {
      error: document === 'other_certificate' && issued_by
        ? `That is a certificate from ${issued_by}, not ${association.code}. Nothing was filled in.`
        : `That doesn’t look like an ${association.code} registration certificate. Nothing was filled in.`,
    };
  }
  // Another photo that could not be read takes nothing away from the first:
  // it is kept with it, and only said.
  const kept = Object.keys(values).length > 0 ? values : addTo?.values ?? {};
  const number = kept.registration_number?.value;
  return {
    error: read.error_message ?? undefined,
    certificate: {
      id: read.id,
      association_id: association.id,
      association_code: association.code,
      values: kept,
      error: addTo ? addTo.error : read.error_message,
      filenames: read.filenames,
      // A check that never ran is left to Create Horse, which refuses a number
      // that is taken.
      onFile: number ? await horseOnFile(association.id, number).catch(() => null) : null,
    },
  };
}
