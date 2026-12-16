import { isSafeHttpsUrl } from '../schemas/movie.js';

export const MAX_METADATA_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_SIZE = 200;
const CACHE_TTL_MS = 15 * 60 * 1000;
const SAFE_TMDB_IMAGE_PATH = /^\/[A-Za-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i;
const SAFE_IMDB_ID = /^tt\d{1,12}$/i;
// 🛡️ Sentinel: Strip C0/C1 control chars and Unicode Bidi override/isolate chars from untrusted external API strings
const UNSAFE_INLINE_CONTROL_REGEX = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const UNSAFE_MULTILINE_CONTROL_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export const sanitizeMetadataText = (value, { maxLength = 300, multiline = false } = {}) => {
  if (typeof value !== 'string') return '';
  const pattern = multiline ? UNSAFE_MULTILINE_CONTROL_REGEX : UNSAFE_INLINE_CONTROL_REGEX;
  return value.replace(pattern, '').trim().slice(0, maxLength);
};
const metadataCache = new Map();
const inFlightLookups = new Map();

export const readBoundedJson = async (response, maxBytes = MAX_METADATA_RESPONSE_BYTES) => {
  const contentLength = response.headers?.get?.('content-length');
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    throw new Error('External API response exceeded maximum allowed size.');
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error('External API response exceeded maximum allowed size.');
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    const buffer = Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)),
    );
    return JSON.parse(buffer.toString('utf8'));
  }

  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error('External API response exceeded maximum allowed size.');
  }
  return JSON.parse(text);
};

export const clearMetadataCache = () => {
  metadataCache.clear();
  inFlightLookups.clear();
};

const setCachedMetadata = (key, value) => {
  if (metadataCache.has(key)) {
    metadataCache.delete(key);
  } else if (metadataCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = metadataCache.keys().next().value;
    if (oldestKey !== undefined) metadataCache.delete(oldestKey);
  }
  metadataCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
};

const sanitizeTmdbImagePath = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (SAFE_TMDB_IMAGE_PATH.test(trimmed) || isSafeHttpsUrl(trimmed)) {
    return trimmed;
  }
  return null;
};

const sanitizeImdbId = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SAFE_IMDB_ID.test(trimmed) ? trimmed : null;
};

export const toTmdbResult = (item) => {
  const safeItem = item && typeof item === 'object' ? item : {};
  const title = sanitizeMetadataText(safeItem.title, { maxLength: 300 })
    || sanitizeMetadataText(safeItem.name, { maxLength: 300 })
    || 'Untitled';
  const originalTitle = sanitizeMetadataText(safeItem.original_title, { maxLength: 300 })
    || sanitizeMetadataText(safeItem.originalTitle, { maxLength: 300 })
    || null;
  const releaseDate = sanitizeMetadataText(safeItem.release_date, { maxLength: 64 })
    || sanitizeMetadataText(safeItem.first_air_date, { maxLength: 64 })
    || null;
  const overview = sanitizeMetadataText(safeItem.overview, { maxLength: 4000, multiline: true })
    || sanitizeMetadataText(safeItem.synopsis, { maxLength: 4000, multiline: true });

  return {
    id: safeItem.id,
    title,
    original_title: originalTitle,
    originalTitle,
    release_date: releaseDate,
    releaseDate,
    overview,
    poster_path: sanitizeTmdbImagePath(safeItem.poster_path),
    backdrop_path: sanitizeTmdbImagePath(safeItem.backdrop_path),
    imdb_id: sanitizeImdbId(safeItem.imdb_id),
    source: 'tmdb',
  };
};

export const lookupMetadata = async (rawQuery) => {
  const query = String(rawQuery || '').trim().slice(0, 200);
  const cacheKey = query.toLowerCase();
  const cachedEntry = metadataCache.get(cacheKey);
  if (cachedEntry) {
    if (Date.now() < cachedEntry.expiresAt) {
      // Refresh LRU order
      metadataCache.delete(cacheKey);
      metadataCache.set(cacheKey, cachedEntry);
      return cachedEntry.value;
    }
    metadataCache.delete(cacheKey);
  }

  const existingPromise = inFlightLookups.get(cacheKey);
  if (existingPromise) {
    return existingPromise;
  }

  const lookupPromise = (async () => {
    const tmdbReadAccessToken = process.env.TMDB_READ_ACCESS_TOKEN || '';
  const tmdbApiKey = process.env.TMDB_API_KEY || '';
  const omdbApiKey = process.env.OMDB_API_KEY || process.env.IMDB_API_KEY || '';

  // ⚡ Bolt: Fetch TMDb and OMDb metadata in parallel instead of sequentially
  const fetchTmdb = async () => {
    if (!tmdbReadAccessToken && !tmdbApiKey) return { results: [], failed: false };
    try {
      const tmdbUrl = new URL('https://api.themoviedb.org/3/search/movie');
      tmdbUrl.searchParams.set('query', query);

      const headers = { accept: 'application/json' };
      if (tmdbReadAccessToken) {
        headers.authorization = `Bearer ${tmdbReadAccessToken}`;
      } else {
        tmdbUrl.searchParams.set('api_key', tmdbApiKey);
      }

      const response = await fetch(tmdbUrl, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        throw new Error(`TMDb returned HTTP ${response.status}.`);
      }

      const data = await readBoundedJson(response);
      const items = [];
      if (Array.isArray(data.results)) {
        for (const item of data.results) {
          items.push(toTmdbResult(item));
        }
      }
      return { results: items, failed: false };
    } catch (error) {
      console.error('TMDb search failed', error instanceof Error ? error.name : 'Unknown error');
      return { results: [], failed: true };
    }
  };

  const fetchOmdb = async () => {
    if (!omdbApiKey) return { results: [], failed: false };
    try {
      const omdbUrl = new URL('https://www.omdbapi.com/');
      omdbUrl.searchParams.set('apikey', omdbApiKey);
      omdbUrl.searchParams.set('s', query);
      const response = await fetch(omdbUrl, {
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        throw new Error(`OMDb returned HTTP ${response.status}.`);
      }

      const data = await readBoundedJson(response);
      const items = [];
      if (Array.isArray(data.Search)) {
        for (const item of data.Search) {
          if (!item || typeof item !== 'object') continue;
          const title = sanitizeMetadataText(item.Title, { maxLength: 300 });
          if (!title) continue;
          const year = sanitizeMetadataText(item.Year, { maxLength: 64 }) || null;
          const overview = sanitizeMetadataText(item.Plot, { maxLength: 4000, multiline: true })
            || sanitizeMetadataText(item.Type, { maxLength: 64 });
          items.push({
            title,
            originalTitle: title,
            release_date: year,
            releaseDate: year,
            overview,
            poster_path: item.Poster && item.Poster !== 'N/A' && isSafeHttpsUrl(item.Poster) ? item.Poster : null,
            imdb_id: sanitizeImdbId(item.imdbID),
            source: 'imdb',
          });
        }
      }
      return { results: items, failed: false };
    } catch (error) {
      console.error('OMDb search failed', error instanceof Error ? error.name : 'Unknown error');
      return { results: [], failed: true };
    }
  };

  const [tmdbOutcome, omdbOutcome] = await Promise.all([fetchTmdb(), fetchOmdb()]);
  const results = [...tmdbOutcome.results, ...omdbOutcome.results];
  const failedProviders = [];
  if (tmdbOutcome.failed) failedProviders.push('tmdb');
  if (omdbOutcome.failed) failedProviders.push('imdb');

  if (!results.length) {
    if (failedProviders.length) {
      // Do not cache transient 502 provider errors
      return {
        status: 502,
        payload: {
          message: 'Metadata provider search failed. Check the configured API credentials and try again.',
          providers: failedProviders,
          results: [],
        },
      };
    }

    if (!tmdbReadAccessToken && !tmdbApiKey && !omdbApiKey) {
      return {
        status: 503,
        payload: {
          message: 'No metadata provider is configured. Set TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY in .env.',
          results: [],
        },
      };
    }

    const response = { status: 200, payload: { provider: 'none', results: [] } };
    setCachedMetadata(cacheKey, response);
    return response;
  }

  const response = {
    status: 200,
    payload: {
      provider: results.some((item) => item.source === 'tmdb') ? 'tmdb+imdb' : 'imdb',
      results,
    },
  };
    setCachedMetadata(cacheKey, response);
    return response;
  })();

  inFlightLookups.set(cacheKey, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    inFlightLookups.delete(cacheKey);
  }
};
