import { z } from 'zod';

const normalizeOptionalNumericInput = (val) => {
  if (val === '' || val === undefined || val === null) return undefined;
  if (typeof val === 'boolean') return NaN;
  if (typeof val === 'string' && val.trim() === '') return undefined;
  return Number(val);
};

const optionalWholeNumber = (label, max) => z.preprocess(
  normalizeOptionalNumericInput,
  z.number({
    invalid_type_error: `${label} must be a non-negative whole number.`,
  })
    .int({ message: `${label} must be a non-negative whole number.` })
    .min(0, { message: `${label} must be a non-negative whole number.` })
    .max(max, { message: `${label} must be at most ${max}.` })
    .optional()
    .nullable(),
);

const optionalAmount = (label, max) => z.preprocess(
  normalizeOptionalNumericInput,
  z.number({
    invalid_type_error: `${label} must be a non-negative amount.`,
  })
    .finite({ message: `${label} must be a non-negative amount.` })
    .min(0, { message: `${label} must be a non-negative amount.` })
    .max(max, { message: `${label} must be at most ${max}.` })
    .optional()
    .nullable(),
);

// 🛡️ Sentinel: Strip C0/C1 control chars and Unicode Bidi override/isolate chars from ingested movie/edition strings
const UNSAFE_INLINE_TEXT_REGEX = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const UNSAFE_MULTILINE_TEXT_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const stripUnsafeText = (val, multiline = false) => (
  typeof val === 'string'
    ? val.replace(multiline ? UNSAFE_MULTILINE_TEXT_REGEX : UNSAFE_INLINE_TEXT_REGEX, '').trim()
    : val
);

const optionalText = (max, { multiline = false } = {}) => z.preprocess(
  (val) => stripUnsafeText(val, multiline),
  z.string().max(max).optional().nullable(),
);

const textIdentifier = (field) => z.preprocess(
  (val) => stripUnsafeText(val),
  z.string({ invalid_type_error: `${field} must be a text identifier.` })
    .max(64)
    .optional()
    .nullable(),
);

const optionalBoolean = (field) => z
  .boolean({ invalid_type_error: `${field} must be a boolean value.` })
  .optional();

// 🛡️ Sentinel: Restrict local upload paths strictly to safe .jpg filenames, blocking Windows device names, NTFS ADS colons, and query/fragment suffixes
const SAFE_UPLOAD_PATH_REGEX = /^\/uploads\/(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.jpg$/i;

const coverPathSchema = z
  .string()
  .trim()
  .max(255)
  .refine((val) => val === '' || SAFE_UPLOAD_PATH_REGEX.test(val), {
    message: 'Cover path must reference an uploaded cover image.',
  })
  .optional()
  .nullable();

const isPrivateOrLoopbackHost = (rawHostname) => {
  // 🛡️ Sentinel: Strip trailing DNS root dots so FQDN forms like "localhost." or "metadata.internal." cannot bypass host checks
  const host = String(rawHostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    !host
    || host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host === '::1'
    || host === '::'
    || /^(?:0+:){7}0*[01]$/.test(host)
  ) {
    return true;
  }
  if (host.includes(':')) {
    // 🛡️ Sentinel: Block IPv6 site-local (fec0::/10), 6to4 (2002::/16), Teredo (2001::/32), benchmarking (2001:2::/48), ORCHID (2001:10::/28, 2001:20::/28), 6bone (3ffe::/16), SRv6 (5f00::/16), and doc (2001:db8::/32) ranges alongside link-local/ULA/NAT64
    if (
      host.startsWith('::ffff:')
      || /^fe[89ab][0-9a-f]:/.test(host)
      || /^fe[c-f][0-9a-f]:/.test(host)
      || host.startsWith('fc')
      || host.startsWith('fd')
      || host.startsWith('ff')
      || host.startsWith('64:ff9b:')
      || host.startsWith('100::')
      || host.startsWith('2002:')
      || host.startsWith('2001::')
      || host.startsWith('2001:0:')
      || host.startsWith('2001:2::')
      || host.startsWith('2001:2:0:')
      || /^2001:[12][0-9a-f]:/.test(host)
      || host.startsWith('2001:db8:')
      || host.startsWith('3ffe:')
      || host.startsWith('5f00:')
    ) {
      return true;
    }
    // 🛡️ Sentinel: Node's URL parser normalizes ::127.0.0.1 -> ::7f00:1 and ::0.0.0.255 -> ::ff
    const ipv4CompatMatch = host.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (ipv4CompatMatch) {
      const hi = parseInt(ipv4CompatMatch[1], 16);
      const lo = parseInt(ipv4CompatMatch[2], 16);
      return isPrivateOrLoopbackHost(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
    }
    if (/^::[0-9a-f]{1,4}$/.test(host)) {
      return true;
    }
    // IPv4-compatible IPv6 (e.g. ::127.0.0.1) or mapped suffix
    const embeddedIpv4 = host.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (embeddedIpv4) {
      return isPrivateOrLoopbackHost(embeddedIpv4[1]);
    }
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (
      a === 0
      || a === 10
      || (a === 100 && b >= 64 && b <= 127)
      || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || a >= 224
    ) {
      return true;
    }
  }
  return false;
};

export const isSafeHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    return !isPrivateOrLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
};

export const isSafeHttpsUrl = (value) => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return false;
    }
    return !isPrivateOrLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
};

const safeUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((val) => val === '' || isSafeHttpsUrl(val), {
    message: 'URL must use https.',
  })
  .optional()
  .nullable();

const safePosterSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((val) => val === '' || isSafeHttpsUrl(val) || SAFE_UPLOAD_PATH_REGEX.test(val), {
    message: 'posterPath must be an HTTPS URL or uploaded image.',
  })
  .optional()
  .nullable();

export const ingestMovieSchema = z.object({
  title: z.preprocess(
    (val) => stripUnsafeText(val),
    z.string({
      required_error: 'A movie title is required.',
      invalid_type_error: 'title must be a text value.',
    }).min(1, 'A movie title is required.').max(300),
  ),
  originalTitle: optionalText(300),
  alternativeTitle: optionalText(300),
  releaseYear: optionalWholeNumber('Release year', 9999),
  releaseDate: optionalText(64),
  countryId: textIdentifier('countryId'),
  durationMinutes: optionalWholeNumber('Duration', 10000),
  synopsis: optionalText(10000, { multiline: true }),
  originalLanguageId: textIdentifier('originalLanguageId'),
  ageRating: optionalText(64),
  personalRating: optionalWholeNumber('Personal rating', 10),
  favorite: optionalBoolean('favorite'),
  watchedStatus: optionalText(64).default('unwatched'),
  watchedDate: optionalText(64),
  rewatchFlag: optionalBoolean('rewatchFlag'),
  notes: optionalText(10000, { multiline: true }),
  posterPath: safePosterSchema,
  imdbId: optionalText(64),
  tmdbId: optionalText(64),
  imdbUrl: safeUrlSchema,
  tmdbUrl: safeUrlSchema,
  genreIds: z.array(
    z.preprocess(
      (val) => stripUnsafeText(val),
      z.string({ invalid_type_error: 'genreIds must be an array of genre identifiers.' }).max(64),
    ),
    { invalid_type_error: 'genreIds must be an array of genre identifiers.' },
  ).max(50).optional().default([]),

  formatId: textIdentifier('formatId'),
  editionTypeId: textIdentifier('editionTypeId'),
  movieVersionId: textIdentifier('movieVersionId'),
  distributorId: textIdentifier('distributorId'),
  countryEditionId: textIdentifier('countryEditionId'),
  editionYear: optionalWholeNumber('Edition year', 9999),
  region: optionalText(64),
  barcode: optionalText(64),
  catalogNumber: optionalText(128),
  steelbook: optionalBoolean('steelbook'),
  slipcover: optionalBoolean('slipcover'),
  digibook: optionalBoolean('digibook'),
  booklet: optionalBoolean('booklet'),
  posterIncluded: optionalBoolean('posterIncluded'),
  discCount: optionalWholeNumber('Disc count', 1000),
  condition: optionalText(64),
  purchaseDate: optionalText(64),
  purchasePrice: optionalAmount('Purchase price', 1000000),
  estimatedValue: optionalAmount('Estimated value', 1000000),
  locationId: textIdentifier('locationId'),
  collectionId: textIdentifier('collectionId'),
  frontCoverPath: coverPathSchema,
  backCoverPath: coverPathSchema,
  spineImagePath: coverPathSchema,
  editionNotes: optionalText(10000, { multiline: true }),
});

// 🛡️ Sentinel: Bound database integer IDs to signed 32-bit INT max so oversized IDs fail validation instead of crashing Prisma with 500 errors
export const MAX_DB_INT32 = 2_147_483_647;

export const isValidRecordId = (value) => (
  Number.isSafeInteger(value) && value >= 1 && value <= MAX_DB_INT32
);

export const updateMovieSchema = ingestMovieSchema.extend({
  editionId: z.preprocess(
    normalizeOptionalNumericInput,
    z.number({
      required_error: 'A valid edition is required.',
      invalid_type_error: 'A valid edition is required.',
    })
      .int('A valid edition is required.')
      .min(1, 'A valid edition is required.')
      .max(MAX_DB_INT32, 'A valid edition is required.'),
  ),
});
