## 2024-05-18 - Fix information leakage via stack traces
**Vulnerability:** Prisma ORM error objects/strings were returned directly to the user in Express API 500 error responses (`error: String(error)`).
**Learning:** Returning unhandled database exceptions leaks internal structure and stack traces, which provides potential avenues for targeted attacks.
**Prevention:** Avoid passing database or application internal errors directly to the client in HTTP responses. Always return generalized error messages for unexpected faults.

## 2024-05-24 - Fix information leakage via internal error messages
**Vulnerability:** Internal error messages (`error.message`) were exposed directly to the client in the global Express fallback error handler.
**Learning:** Returning unhandled generic error messages leaks internal system information (e.g., file paths or system errors) which provides potential avenues for targeted attacks.
**Prevention:** Avoid passing database or application internal error strings directly to the client in HTTP responses. Always return a hardcoded, generalized error message for unexpected faults.

## 2026-11-01 - Fix Denial of Service (DoS) via Unhandled Promise Rejections
**Vulnerability:** Several Express 4 async route handlers lacked `try/catch` blocks (e.g., `/api/summary`, `/api/movies`).
**Learning:** In Express 4, unhandled promise rejections inside async route handlers bypass the global error handler and crash the entire Node.js process, leading to Denial of Service (DoS).
**Prevention:** Always wrap async database operations or async route handlers in `try/catch` blocks and pass the error to `next(error)` so Express can handle it gracefully.

## 2024-06-25 - Fix Denial of Service (DoS) via Unhandled Promise Rejections (continued)
**Vulnerability:** More Express 4 async route handlers lacked `try/catch` blocks (`/api/search`, and its controller `searchMetadata`).
**Learning:** In Express 4, unhandled promise rejections inside async route handlers bypass the global error handler and crash the entire Node.js process, leading to Denial of Service (DoS). While previous fixes addressed some endpoints, others were missed.
**Prevention:** Consistently ensure *all* async route handlers use `try/catch` and `next(error)` in Express 4 applications.

## 2026-11-01 - Fix Denial of Service (DoS) via Unhandled Promise Rejections (continued)
**Vulnerability:** Several Express 4 async route handlers in `server/controllers/movieController.js` (`getSummary`, `getMovies`, `getEditions`, `exportCatalog`) lacked `try/catch` blocks.
**Learning:** In Express 4, unhandled promise rejections inside async route handlers bypass the global error handler and crash the entire Node.js process, leading to Denial of Service (DoS). While previous fixes addressed some endpoints, others were missed.
**Prevention:** Consistently ensure *all* async route handlers use `try/catch` and `next(error)` in Express 4 applications.
## 2026-11-01 - Fix Denial of Service (DoS) via Unhandled Promise Rejections (continued)
**Vulnerability:** Several Express 4 async route handlers in `server/controllers/movieController.js` (`ingestMovie`, `updateMovie`, `getBarcodeMetadata`) and `server/index.js` (`/api/upload-cover`, `/api/barcode/read`) lacked `try/catch` blocks.
**Learning:** In Express 4, unhandled promise rejections inside async route handlers bypass the global error handler and crash the entire Node.js process, leading to Denial of Service (DoS). While previous fixes addressed some endpoints, others were missed.
**Prevention:** Consistently ensure *all* async route handlers use `try/catch` and `next(error)` in Express 4 applications, and when replacing the catch block with `next(error)` ensure that any existing cleanup logic, like file deletion, is preserved.


## 2026-11-17 - Comprehensive Security Hardening (Sentinel Audit Remediation)
**Vulnerabilities Remediated:**
- Bound Vite dev/preview servers to `127.0.0.1` by default (configurable via `VITE_HOST`) so `/api` and `/uploads` proxies are not unintentionally exposed across the LAN on `0.0.0.0`.
- Replaced legacy root `server/*` duplicate modules with thin re-exports pointing to the hardened `@repo/api` (`apps/api/server/*`) modules and updated `benchmark_metadata.js` accordingly.
- Fixed broken Prisma `select` projection (`mediaType`/`editionType` -> `formatId`/`editionTypeId`) in `GET /api/movies?view=summary` resolving the HTTP 500 DoS on Collection load.
- Enforced `requireAuthIfConfigured` on `/uploads` as well as `/api`, checked Prisma reference counts in `cleanupReplacedCoverFiles` before unlinking cover files, and added `cleanupOrphanedUploads()` on server startup.
- Bounded OCR fallback queue depth (`MAX_OCR_QUEUE_DEPTH = 5`) in `apps/api/server/ocr.js` returning HTTP 429 on overload, improved rate-limiter eviction to prefer non-throttled keys, sanitized OMDb `"N/A"` poster values, aligned `movieController.js` pagination and `includeLive` gating, removed unused `axios`, and expanded `.gitignore` for SQLite WAL/SHM and `.env.*` files.

## 2026-11-17 - Follow-up Audit Hardening
**Vulnerabilities Remediated:**
- Restricted `imageFileFilter` in `apps/api/server/index.js` to an explicit raster MIME allowlist and verified Sharp metadata (`ALLOWED_SHARP_FORMATS`) in `/api/upload-cover` and `ocr.js` to block SVG/XML uploads.
- Hardened `isSafeHttpUrl` / added `isSafeHttpsUrl` in `apps/api/server/schemas/movie.js` to reject embedded credentials, loopback, link-local, and RFC1918 private network addresses; validated OMDb and UPCItemDB poster URLs with `isSafeHttpsUrl`.
- Bounded TMDb, OMDb, and UPCItemDB `fetch()` responses with `redirect: 'error'` and streamed size limits (`readBoundedJson`, 2 MB max).
- Centralized `prisma`, `seedGenres`, and cover verification/cleanup helpers in `apps/api/server/services/db.js`, aligned `movieController.js` and `routes/api.js` (including `getMovieById`, `verifyUploadedCoversExist`, and `cleanupReplacedCoverFiles`), and preserved/supported `durationMinutes`, `personalRating`, `rewatchFlag`, `purchaseDate`, and `spineImagePath` in `PUT /api/movies/:id`.
- Set `Cache-Control: private` on `/uploads` when `API_AUTH_TOKEN` is configured and updated `apps/web/public/sw.js` and `public/sw.js` to avoid caching `private`/`no-store` responses; replaced stale root `src/` duplicates with thin re-exports pointing to `apps/web/src/`.

## 2026-11-17 - Schema Contract, Symlink & Metadata Hardening
**Vulnerabilities Remediated:**
- Hardened `isPrivateOrLoopbackHost` in `apps/api/server/schemas/movie.js` to block `.local`/`.internal` hostnames, CGNAT (`100.64.0.0/10`), benchmarking (`198.18.0.0/15`), multicast/reserved IPv4 (`>= 224.0.0.0`), and IPv6 multicast (`ff*::`) while restricting IPv6 prefix checks to addresses containing `:`.
- Restored explicit API validation error messages across `ingestMovieSchema` (`optionalWholeNumber`, `optionalAmount`, `textIdentifier`, `optionalBoolean`, `genreIds`, and `title`) and rejected whitespace-only or boolean inputs in numeric preprocessing.
- Switched `verifyUploadedCoversExist` and `cleanupOrphanedUploads` in `apps/api/server/services/db.js` from `stat` to `lstat` so symbolic links in `uploadsDir` are rejected and never followed.
- Sanitized external TMDb/OMDb `poster_path`, `backdrop_path`, and `imdb_id` values in `apps/api/server/services/metadata.js` and `apps/web/src/pages/AddMovie.tsx` (blocking protocol-relative `//` poster paths and malformed IDs).
- Set `Cache-Control: private, max-age=300` on `/api/genres` when `API_AUTH_TOKEN` is configured, removed unused helpers in `apps/api/server/index.js`, and expanded `tests/controllers/movieController.test.js`.

## 2026-11-20 - IPv6 Hex Normalization Bypass in SSRF Host Validation
**Vulnerability:** `isPrivateOrLoopbackHost` in `apps/api/server/schemas/movie.js` only checked dotted-quad embedded IPv4 suffixes, missing hex-normalized IPv4-compatible IPv6 addresses (`::7f00:1`, `::a9fe:a9fe`, `::ff`), `fe80::/10` (`fe80`–`febf`), and NAT64 (`64:ff9b::/96`).
**Learning:** Node's WHATWG `new URL()` parser normalizes IPv4-compatible IPv6 hosts such as `[::127.0.0.1]` to `[::7f00:1]`, silently bypassing dotted-quad regex checks on `parsed.hostname`.
**Prevention:** Decode compressed two-hextet (`::xxxx:yyyy`) and single-hextet (`::xxxx`) IPv6 hosts back to IPv4 and cover the full `fe80::/10` and `64:ff9b:` ranges in SSRF host validators.

## 2026-11-21 - Unhandled Rejection Crash on Non-Multipart Multer Requests
**Vulnerability:** `POST /api/upload-cover` in `apps/api/server/index.js` read `req.body.slot` before entering its `try/catch` block.
**Learning:** `multer` skips non-`multipart/form-data` requests and `express.json()` skips non-JSON requests, leaving `req.body` as `undefined`; accessing `req.body.slot` outside `try/catch` in an Express 4 `async` handler triggers an unhandled rejection that crashes Node.js.
**Prevention:** Always use optional chaining (`req.body?.field`) and wrap the entire `async` Express 4 route handler body in `try/catch` with `next(error)`.

## 2026-11-22 - FQDN Trailing-Dot Bypass in SSRF Host Validation
**Vulnerability:** `isPrivateOrLoopbackHost` in `apps/api/server/schemas/movie.js` did not strip trailing DNS root dots (`.`) from `parsed.hostname`, allowing `https://localhost./`, `https://127.0.0.1./`, `https://printer.local./`, and `https://metadata.internal./` to bypass SSRF checks.
**Learning:** Node's WHATWG `new URL()` parser preserves trailing dots in `parsed.hostname`, which defeats exact hostname equality, `.local`/`.internal`/`.localhost` suffix checks, and IPv4 regex matching.
**Prevention:** Strip trailing dots (`.replace(/\.+$/, '')`) during host normalization in SSRF validators before matching hostnames or IP patterns.

## 2026-11-24 - IPv6 Transition Tunneling & Site-Local Bypass in SSRF Host Validation
**Vulnerability:** `isPrivateOrLoopbackHost` in `apps/api/server/schemas/movie.js` blocked link-local (`fe80::/10`), ULA (`fc00::/7`), and NAT64 (`64:ff9b::/96`), but permitted 6to4 (`2002::/16`, e.g., `2002:7f00:1::` and `2002:a9fe:a9fe::`), Teredo (`2001::/32`), deprecated site-local (`fec0::/10`), and documentation (`2001:db8::/32`) IPv6 addresses.
**Learning:** IPv6 transition prefixes such as 6to4 encode arbitrary IPv4 addresses (including `127.0.0.1` and `169.254.169.254`) inside non-`::ffff:` hextets, bypassing both dotted-quad and `::xxxx:yyyy` IPv4-compatible decoders.
**Prevention:** Explicitly block IPv6 transition (`2002::/16`, `2001::/32`), site-local (`fec0::/10`), and non-routable documentation (`2001:db8::/32`) ranges alongside `fe80::/10`, `fc00::/7`, and `64:ff9b::/96`.

## 2026-11-27 - Missing Host Header Validation Enabling DNS Rebinding
**Vulnerability:** `apps/api/server/index.js` checked `Origin` and `Sec-Fetch-Site` on mutating `/api` requests and CORS `Origin`, but did not validate the HTTP `Host` header on incoming requests.
**Learning:** When the API binds to loopback (`127.0.0.1:3000`) without `API_AUTH_TOKEN`, a DNS-rebinding domain resolving to `127.0.0.1` executes same-origin `GET` requests (omitting `Origin` with `Sec-Fetch-Site: same-origin`), bypassing CORS and mutating-method CSRF guards to read `/api/export`, `/api/movies`, and `/uploads/*`.
**Prevention:** Enforce a strict local `Host` header allowlist (`127.0.0.1`, `localhost`, `[::1]`, plus configured `CORS_ORIGINS`/`HOST`/`ALLOWED_HOSTS`, rejecting missing or duplicate `Host` headers) before CORS/route middleware whenever running unauthenticated or on loopback.


## 2026-11-28 - Frontend SSRF Validator Drift & Domain Prefix False Positive
**Vulnerability:** `apps/web/src/utils/helpers.ts` (`isPrivateOrLoopbackHost`) lacked the IPv6 hex-normalized (`::7f00:1`), 6to4/Teredo/documentation (`2002::/16`, `2001::/32`, `2001:db8::/32`), site-local (`fec0::/10`), NAT64 (`64:ff9b::/96`), and `198.18.0.0/15` checks present in `apps/api/server/schemas/movie.js`, and checked `host.startsWith('fc')`/`'fd'` without requiring `:`.
**Learning:** Duplicated SSRF validators across monorepo packages drift silently as new bypass classes are patched on the backend, and unguarded IPv6 prefix checks match legitimate public hostnames like `fc.example.com`.
**Prevention:** Keep `apps/web/src/utils/helpers.ts` `isPrivateOrLoopbackHost` in full parity with `apps/api/server/schemas/movie.js` and always gate IPv6 prefix checks on `host.includes(':')`.


## 2026-11-29 - Unbounded Multer Multipart Fields & Barcode Live-Lookup Fan-Out
**Vulnerability:** `multer` configs (`upload`, `barcodeUpload`) in `apps/api/server/index.js` capped `fileSize` (10 MB) without bounding `files`, `fields`, `fieldSize`, or `parts`, and `GET /api/metadata/barcode?includeLive=true` queried unbounded `Edition` rows and fanned out `Promise.all(catalogMovies.map(lookupMetadata))`.
**Learning:** `multer.single()` only restricts the file field while Busboy defaults to `fields: Infinity` (`1 MB` per text field), allowing multipart requests to bypass `express.json({ limit: '2mb' })`; similarly, un-capped `Promise.all` over DB matches amplifies one request into `2 * N` external API calls.
**Prevention:** Always specify `files`, `fields`, `fieldSize`, and `parts` in Multer `limits`, and bound both DB match queries (`take`) and external API fan-out (`slice`) per request.


## 2026-11-29 - Unvalidated Cover/Poster URLs in Collection Poster Cards
**Vulnerability:** `apps/web/src/pages/Collection.tsx` (`MoviePosterCard`) passed `edition.frontCoverPath` and `movie.posterPath` directly to `<CardMedia component="img" image={...} />`, bypassing `resolvePosterUrl()`.
**Learning:** Validating external/upload URLs only on intake (`AddMovie.tsx`) and backend schemas leaves catalog grid/carousel components exposed if legacy, imported, or directly edited DB records contain `http://`, protocol-relative `//`, or private/loopback URLs (especially in Vite dev mode without Express Helmet CSP).
**Prevention:** Always pass DB-stored `frontCoverPath` and `posterPath` values through `resolvePosterUrl()` in every frontend display component.


## 2026-11-29 - Windows Device-Name, NTFS ADS & Non-JPEG Bypass in Upload Path Regex
**Vulnerability:** `SAFE_UPLOAD_PATH_REGEX` (`schemas/movie.js`, `helpers.ts`) and `resolveUploadFilePath()` (`services/db.js`) allowed any non-slash segment, permitting Windows reserved device names (`CON.jpg`), NTFS ADS colons (`cover.jpg:ads`), query/hash suffixes, and non-`.jpg` extensions; `isAllowedHostHeader()` also accepted query/fragment suffixes (`localhost?x`).
**Learning:** Negated slash classes (`[^/\\]+`) do not prevent Windows device-name resolution, NTFS stream colons, or non-JPEG cover paths, and `new URL('http://' + host).pathname === '/'` stays true when `?` or `#` is present.
**Prevention:** Enforce a strict `.jpg` filename allowlist blocking Windows device stems across `SAFE_UPLOAD_PATH_REGEX` and `resolveUploadFilePath()`, and reject `parsed.search || parsed.hash` in `Host` validation.


## 2026-11-30 - Extreme Aspect-Ratio Image DoS Bypassing Sharp limitInputPixels
**Vulnerability:** `POST /api/upload-cover` (`apps/api/server/index.js`) and `ocr.js` (`preprocessBarcodeImage`, `detectBarcode`, `recognizeBarcode`) checked `limitInputPixels: 25_000_000` and `ALLOWED_SHARP_FORMATS`, without bounding individual `meta.width` / `meta.height` axes.
**Learning:** Total-pixel limits allow tiny crafted PNGs (e.g., `1 x 20,000+` pixels) to pass Sharp metadata checks and enter resize/OCR pipelines.
**Prevention:** Enforce `isSupportedSharpMetadata(meta)` (`1 <= width, height <= MAX_IMAGE_DIMENSION` of `16_384` and allowed raster formats) across all Sharp upload and barcode scan entrypoints.

## 2026-12-05 - Unauthenticated Catalog & Export Endpoints Missing Cache-Control: no-store
**Vulnerability:** `apps/api/server/index.js` only set `Cache-Control: private, no-store` inside `requireAuthIfConfigured` when `API_AUTH_TOKEN` was configured, leaving `/api/export` and catalog endpoints without `no-store` directives in default local mode.
**Learning:** Security headers tied solely to optional auth middleware silently disappear when authentication is disabled, allowing browsers or local proxies to persist sensitive catalog exports on disk.
**Prevention:** Apply `Cache-Control: private, no-store` unconditionally across `/api` routes (except `/api/health`, with static `/api/genres` explicitly setting `max-age=300`) and inside `exportCatalog`.

## 2026-12-07 - Cross-Site GET Abuse Bypassing Mutating-Only Sec-Fetch-Site Guard
**Vulnerability:** `apps/api/server/index.js` skipped `Sec-Fetch-Site` validation for non-mutating `/api` requests (`GET`/`HEAD`), while `cors()` allowed requests without an `Origin` header.
**Learning:** Browsers omit `Origin` on cross-site `<img>`, `<script>`, `<iframe>`, and navigation `GET` requests while sending `Sec-Fetch-Site: cross-site`, allowing third-party sites to trigger expensive `/api/search` and `/api/metadata/barcode` lookups (quota/rate-limit DoS) and `/api/export` in unauthenticated local mode.
**Prevention:** Enforce `SAFE_FETCH_SITES` (`same-origin`, `same-site`, `none`) via `Sec-Fetch-Site` across all `/api` routes except `/api/health`, regardless of HTTP method.

## 2026-12-08 - Cross-Site Sec-Fetch-Site Gap on Static /uploads Cover Route
**Vulnerability:** `apps/api/server/index.js` enforced `Sec-Fetch-Site` validation across `/api` routes, while `/uploads` (`verifySafeStaticUpload`) only checked `Origin` via `cors()`, allowing cross-site `GET`/`HEAD` requests without an `Origin` header to probe or fetch cover images.
**Learning:** Route-scoped fetch-metadata guards applied only to `/api` miss sibling static asset mounts (`/uploads`) that serve user-uploaded media.
**Prevention:** Enforce `SAFE_FETCH_SITES` via `Sec-Fetch-Site` inside `verifySafeStaticUpload` in parity with the `/api` middleware.

## 2026-12-13 - Unvalidated Sec-Fetch-Site: same-site Bypass Without Origin
**Vulnerability:** `apps/api/server/index.js` included `'same-site'` in `SAFE_FETCH_SITES` without requiring an allowlisted `Origin` header, and compared `sec-fetch-site` case-sensitively on `/api`.
**Learning:** Browsers send `Sec-Fetch-Site: same-site` without an `Origin` header for non-CORS `GET`/`HEAD` requests (`<img>`, `<script>`, `<iframe>`, `<a download>`) from sibling ports or subdomains, bypassing `cors()` and `allowedCorsOrigins` to reach `/api/movies`, `/api/export`, `/api/search`, and `/uploads/*`.
**Prevention:** Restrict `SAFE_FETCH_SITES` to `['same-origin', 'none']` when `Origin` is absent, normalize `Sec-Fetch-Site` with `.trim().toLowerCase()`, and allow `same-site` only when paired with a CORS-allowlisted `Origin`.

## 2026-12-14 - Unbounded Cover Upload Directory Growth & Startup-Only Orphan Cleanup
**Vulnerability:** `POST /api/upload-cover` (`apps/api/server/index.js`) wrote JPEGs to `uploadsDir` without checking directory capacity, and `cleanupOrphanedUploads()` only ran once at server startup.
**Learning:** Pre-ingest cover uploads allow abandoned uploads or repeated upload requests (up to rate limits) to accumulate unboundedly on long-running processes without periodic reclamation.
**Prevention:** Enforce `hasUploadDirectoryCapacity()` (`MAX_UPLOAD_FILES = 10_000`) in `POST /api/upload-cover` and schedule an hourly `.unref()` interval for `cleanupOrphanedUploads()` in `start()`.

## 2026-12-15 - Uploads Root Symlink Bypass in Cover Serving and Orphan Cleanup
**Vulnerability:** `hasUploadDirectoryCapacity()` checked `lstat(uploadsDir)` on upload, while `verifySafeStaticUpload()` (`apps/api/server/index.js`), `verifyUploadedCoversExist()`, `cleanupReplacedCoverFiles()`, and `cleanupOrphanedUploads()` (`apps/api/server/services/db.js`) operated on `uploadsDir` without verifying that `uploadsDir` itself was not a symlink/junction.
**Learning:** Checking `lstat()` only on leaf files (`uploadsDir/<file>`) still resolves through a symlinked or junctioned `uploadsDir` parent directory, allowing reads or `unlink()` calls against the symlink target.
**Prevention:** Enforce `isSafeUploadsDirectory()` (`lstat(uploadsDir)` is a real non-symlink directory) across all upload serving, verification, replacement cleanup, and orphan cleanup entrypoints.

## 2026-12-16 - Unsanitized Control/Bidi Chars and Non-String Payloads in External Metadata
**Vulnerability:** `toTmdbResult()` and `fetchOmdb()` (`apps/api/server/services/metadata.js`), plus `GET /api/metadata/barcode` (`apps/api/server/index.js` and `apps/api/server/controllers/movieController.js`), forwarded third-party title, date, and overview fields without verifying string types, stripping C0/C1 control or Unicode Bidi override/isolate characters, or capping lengths.
**Learning:** Sanitizing only external image URLs and IMDb IDs leaves upstream JSON text fields able to inject Bidi-spoofed titles/descriptions, trigger `TypeError`s in `.trim()` deduplication filters, or pass non-string objects to React if an external API returns unexpected JSON shapes.
**Prevention:** Enforce `sanitizeMetadataText()` (type check, C0/C1 + Bidi stripping, trim, and bounded slice) across `toTmdbResult()`, `fetchOmdb()`, and UPCItemDB product handling in both `index.js` and `movieController.js`.

## 2026-12-24 - Unsanitized & Unbounded ZXing CODE_128/CODE_39 Barcode Output
**Vulnerability:** `recognizeBarcode()` (`apps/api/server/ocr.js`) and `POST /api/barcode/read` (`apps/api/server/index.js`) returned raw `detectedBarcode.value` strings without stripping C0/C1 control or Unicode Bidi chars or enforcing the 64-char schema cap.
**Learning:** While the Tesseract OCR fallback (`extractBarcodeCandidates`) filters to 8–14 digit retail barcodes, ZXing enables `CODE_128` and `CODE_39`, which decode arbitrary ASCII payloads.
**Prevention:** Pass ZXing barcode output through `sanitizeBarcodeValue()` (`sanitizeMetadataText(..., { maxLength: 64 })`) in both `ocr.js` and `POST /api/barcode/read`.
