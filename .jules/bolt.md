## 2026-10-26 - Loop Invariants in React useMemo Filters
**Learning:** Extracting string manipulation loop invariants (like `.trim().toLowerCase()`) out of `Array.prototype.filter` inside a `useMemo` significantly reduces unnecessary work on large lists. Additionally, checking cheap boolean conditions before creating arrays and doing string searches leverages short-circuiting to skip expensive operations.
**Action:** Always move static calculations outside of iterator callbacks and order filter conditions from cheapest (booleans) to most expensive (string operations/array allocations) using short-circuit evaluation.

## 2026-10-26 - Intl.Collator for Sorting
**Learning:** Calling `String.prototype.localeCompare` inside `.sort()` callbacks across multiple arrays (like collection/dashboard movie lists) creates severe performance bottlenecks because it instantiates a new `Intl.Collator` for every comparison. Replacing it with a single, shared `Intl.Collator` instance reduces sorting time by up to 98% (from ~22s down to ~400ms for 500 iterations of 1000 items).
**Action:** Always instantiate a shared `new Intl.Collator(...)` (e.g., `baseCollator` in `src/utils/helpers.ts`) and use its `.compare()` method when alphabetizing strings in render-critical paths or large data transformations, instead of using `.localeCompare` directly on strings.

## 2026-10-26 - Deferred Values for Expensive List Operations
**Learning:** Updating a search input synchronously that drives heavy filtering and sorting logic (like a large array `.flatMap` and `.sort` in `useMemo`) causes typing lag and blocks the main thread.
**Action:** Use `useDeferredValue` on the `searchTerm` and pass this deferred value into the dependency array of the expensive `useMemo` operations. This allows the search input to remain responsive while deferring the heavy computations until the main thread has free time.

## 2024-05-19 - Avoid Array Allocations in High-Frequency Loops
**Learning:** Using array-allocating methods like `.flatMap()` or spreading into new arrays `[...]` inside the `.filter()` callback of a `useMemo` hook causes significant performance degradation due to constant garbage collection, especially on large lists.
**Action:** Replace array creation and `.some()` checks with direct sequential logical OR (`||`) evaluations and standard `for` loops where necessary to eliminate allocation overhead and fully utilize short-circuiting.

## 2026-10-26 - O(N²) to O(N) Hash Map Lookup in React useMemo
**Learning:** Reconstructing grouped lists via nested loops inside `useMemo` (e.g., iterating over movies inside a loop over genres, O(Genres * Movies)) creates severe performance degradation for large datasets.
**Action:** Replace nested search loops with a single pass building a `Map` (Hash Map) and grouping items. This changes the time complexity from O(N²) to O(N), measurably reducing execution time and main thread blocking.
## 2026-11-05 - Array Allocations in Render
**Learning:** Calling `[...array].sort()` directly inside the render body of a component creates a severe performance penalty because it allocates a new array and performs an O(N log N) sort operation on every single re-render, even if the array hasn't changed. This is especially problematic for search results arrays that can be large and trigger frequent re-renders during typing.
**Action:** Always extract inline array allocations and sort operations () out of the component's render body and wrap them in a  hook, ensuring the expensive sort and allocation only happens when the underlying data actually changes.

## 2026-10-26 - Array Allocations in Render
**Learning:** Calling `[...array].sort()` directly inside the render body of a component creates a severe performance penalty because it allocates a new array and performs an O(N log N) sort operation on every single re-render, even if the array hasn't changed. This is especially problematic for search results arrays that can be large and trigger frequent re-renders during typing.
**Action:** Always extract inline array allocations and sort operations (`[...array].sort()`) out of the component's render body and wrap them in a `useMemo` hook, ensuring the expensive sort and allocation only happens when the underlying data actually changes.
## 2026-11-08 - Bounded Array Insertion for Top N Items
**Learning:** When displaying only a small subset of top items (e.g., using `.slice(0, 4)`) from a large array, performing an entire O(N log N) array sort causes unnecessary performance overhead, especially in rendering contexts where it triggers frequently.
**Action:** Avoid full array sorts when only a few items are needed. Instead, optimize performance by using an O(N) single-pass linear scan that maintains a small bounded array of the top K elements.

## 2026-11-11 - Avoid Array Allocations for Simple String Operations
**Learning:** For simple string parsing or checksum calculations (like validating barcodes), using chained, array-allocating methods (e.g., `.split('')`, `.map()`, `.reverse()`, `.reduce()`) adds unnecessary overhead due to array allocations and garbage collection.
**Action:** Replace array-allocating methods with string-based `for` loops and `value.charCodeAt()` (offsetting by 48 for digits) to optimize performance and eliminate unnecessary allocations, especially in frequently called functions.

## 2026-11-17 - Pre-sorted Fetch Payloads, Memoized Form Controls & Batched Cleanup
**Learning:** Re-sorting movies and editions inside `useMemo` on every filter/search change and keeping un-memoized `Autocomplete` fields inside a large form page causes unnecessary work on every keystroke. On the backend, sequential `stat` / DB reference checks during upload cleanup add serial I/O latency, and testing 90°/270° strided transposes before 180° linear reversal wastes cache lines during upside-down barcode scans.
**Action:** Pre-sort fetched movies/editions and pre-normalize `_searchText` once on fetch in `Collection.tsx`; memoize `FormFields.tsx` components with stabilized callbacks and O(1) lookup maps; batch DB/filesystem cleanup operations in `index.js`; test `[0, 180, 90, 270]` in `ocr.js`; and sync `upcCache` / `Set` lookups in `movieController.js`.

## 2026-11-20 - Avoid Mounting Dual Responsive Views Hidden via CSS
**Learning:** Rendering both `CollectionTable` and `CollectionMobileCards` simultaneously and hiding one via MUI `sx={{ display: { xs: ..., md: ... } }}` doubles React elements, Emotion CSS-in-JS work, and DOM nodes for every visible catalog row.
**Action:** Use `useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })` to mount only the active viewport representation (desktop table or mobile cards).

## 2026-11-21 - MultiFormatOneDReader Hints & Lazy 90° LuminanceSource in ZXing
**Learning:** Running separate `OneDReader` instances in a loop executes `GlobalHistogramBinarizer.getBlackRow()` redundantly per format (4× per row), while `OneDReader.doDecode()` already reverses every scanned `BitArray` row in-place (making explicit `180°`/`270°` buffer rotations redundant) and samples only 25 rows. When switching to `MultiFormatOneDReader`, passing `BARCODE_HINTS` (omitting `UPC_A`) to `.decode(bitmap, BARCODE_HINTS)` as well as the constructor is essential; otherwise `MultiFormatUPCEANReader` converts leading-zero `EAN_13` codes into 12-digit `UPC_A`.
**Action:** Use a single `MultiFormatOneDReader` with `BARCODE_HINTS` passed to both constructor and `.decode()`, scan `[0, 90]`, and wrap the 90° pass in a lazy `LuminanceSource` subclass that reads only sampled rows on demand.

## 2026-12-08 - Replace Sharp `.grayscale().normalize()` with JS Rec.601 Luminance + Histogram LUT
**Learning:** Profiling `apps/api/server/ocr.js` showed Sharp's `.grayscale().normalize()` pipeline spent ~220 ms of a ~287 ms 4000×3000 JPEG barcode scan inside libvips's perceptual `b-w` colorspace conversion and histogram remapping, while `rotate().resize().raw()` took only ~64 ms. Additionally, unconditional `.flatten({ background: '#ffffff' })` runs unnecessarily on opaque JPEGs.
**Action:** In `prepareBarcodeGrayscale()`, flatten alpha only when `meta.hasAlpha` is true, decode standard 8-bit RGB/grayscale images via `.raw()`, and compute integer Rec.601 luminance `(77*R + 150*G + 29*B) >> 8` plus a 256-bucket 1%–99% histogram contrast LUT in JS (keeping Sharp `.grayscale().normalize()` only as a fallback for exotic bit-depths/colorspaces). This cuts `detectBarcode` runtime by ~48% at 2000×1600 (118 ms → 61 ms) and ~66% at 4000×3000 (339 ms → 117 ms).

## 2026-12-15 - Reading `scrollWidth` on Mount Defeats `content-visibility: auto` in Off-Screen Carousels
**Learning:** `MovieCarouselRow` applies `contentVisibility: 'auto'` and `containIntrinsicSize: '0 340px'` to skip layout/paint for off-screen genre shelves, yet calling `scheduleScrollBounds(false)` on mount and window resize reads `el.scrollWidth` and `el.clientWidth` for every mounted shelf—forcing synchronous browser layout through `content-visibility: auto` and eagerly mounting up to 18 × 14 `MoviePosterCard` + MUI `Tooltip` trees.
**Action:** Gate `MoviePosterCard` mounting, `subscribeCarouselResize`, and `scheduleScrollBounds(false)` behind an `IntersectionObserver` (`rootMargin: '400px 0px'`, defaulting active if unsupported) while preserving placeholder `minHeight` on the shelf track so off-screen shelves keep their layout height.

## 2026-12-16 - Standard libjpeg-turbo with Conditional Alpha Flatten in `/api/upload-cover`
**Learning:** `POST /api/upload-cover` in `apps/api/server/index.js` passed unconditional `.flatten({ background: '#ffffff' })` and `.jpeg({ quality: 88, mozjpeg: true })` to Sharp, spending ~1,670 ms per 4000×3000 JPEG on trellis quantization and RGBA compositing despite already reading `meta` before encoding.
**Action:** Only call `.flatten({ background: '#ffffff' })` when `meta.hasAlpha` is true and encode covers with `{ quality: 85, mozjpeg: false, optimizeCoding: true }`, reducing 4000×3000 cover processing from ~1,670 ms to ~439 ms (~3.8× faster).
