import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { once } from 'node:events';
import { updateMovie } from '../../apps/api/server/controllers/movieController.js';
import { ingestMovieSchema, isSafeHttpUrl, isSafeHttpsUrl, MAX_DB_INT32, updateMovieSchema } from '../../apps/api/server/schemas/movie.js';
import { readBoundedJson, sanitizeMetadataText, toTmdbResult } from '../../apps/api/server/services/metadata.js';
import { sanitizeBarcodeValue } from '../../apps/api/server/ocr.js';

test('updateMovie validation', async (t) => {
  await t.test('should return 400 if movie ID is not a number', async () => {
    const req = { params: { id: 'invalid' }, body: {} };
    let statusCode;
    let jsonResponse;
    const res = {
      status: (code) => {
        statusCode = code;
        return res;
      },
      json: (data) => {
        jsonResponse = data;
        return res;
      }
    };

    await updateMovie(req, res);

    assert.equal(statusCode, 400);
    assert.deepEqual(jsonResponse, { message: 'A valid movie ID is required.' });
  });

  await t.test('should return 400 if movie ID is less than 1', async () => {
    const req = { params: { id: '0' }, body: {} };
    let statusCode;
    let jsonResponse;
    const res = {
      status: (code) => {
        statusCode = code;
        return res;
      },
      json: (data) => {
        jsonResponse = data;
        return res;
      }
    };

    await updateMovie(req, res);

    assert.equal(statusCode, 400);
    assert.deepEqual(jsonResponse, { message: 'A valid movie ID is required.' });
  });
});

test('URL validation blocks loopback, private ranges, credentials, and non-HTTPS where required', () => {
  assert.equal(isSafeHttpUrl('https://image.tmdb.org/t/p/w500/poster.jpg'), true);
  assert.equal(isSafeHttpUrl('http://example.com/poster.jpg'), true);
  assert.equal(isSafeHttpsUrl('http://example.com/poster.jpg'), false);
  assert.equal(isSafeHttpsUrl('https://m.media-amazon.com/images/M/poster.jpg'), true);

  for (const unsafeUrl of [
    'http://localhost:3000/secret',
    'https://127.0.0.1/admin',
    'http://10.0.0.1/metadata',
    'https://192.168.1.10/cover.jpg',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.1/internal',
    'http://100.64.0.1/cgnat',
    'http://198.18.0.1/bench',
    'http://224.0.0.1/multicast',
    'https://metadata.internal/token',
    'https://metadata.internal./token',
    'http://printer.local/status',
    'http://printer.local./status',
    'https://localhost./admin',
    'https://sub.localhost./admin',
    'https://127.0.0.1./cover.jpg',
    'http://[::1]:8080/',
    'http://[::ffff:127.0.0.1]/',
    'https://[::127.0.0.1]/',
    'https://[::169.254.169.254]/',
    'https://[::7f00:1]/',
    'https://[::0.0.0.255]/',
    'https://[fe90::1]/',
    'https://[fec0::1]/',
    'https://[2002:7f00:1::]/',
    'https://[2002:a9fe:a9fe::]/',
    'https://[2001::]/',
    'https://[2001:0:4136:e378::1]/',
    'https://[2001:2::1]/',
    'https://[2001:10::1]/',
    'https://[2001:20::1]/',
    'https://[2001:db8::1]/',
    'https://[3ffe::1]/',
    'https://[5f00::1]/',
    'https://[64:ff9b::127.0.0.1]/',
    'http://[ff02::1]/',
    'https://user:pass@example.com/poster.jpg',
    'javascript:alert(1)',
  ]) {
    assert.equal(isSafeHttpUrl(unsafeUrl), false, `Expected isSafeHttpUrl to reject ${unsafeUrl}`);
    assert.equal(isSafeHttpsUrl(unsafeUrl), false, `Expected isSafeHttpsUrl to reject ${unsafeUrl}`);
  }

  // Ensure normal domains starting with fc/fd/ff and public IPv6 addresses are not falsely blocked
  assert.equal(isSafeHttpsUrl('https://ff.example.com/poster.jpg'), true);
  assert.equal(isSafeHttpsUrl('https://[2606:4700:4700::1111]/poster.jpg'), true);
  assert.equal(isSafeHttpsUrl('https://[2001:2:1::1]/poster.jpg'), true);
  assert.equal(isSafeHttpsUrl('https://[2001:100::1]/poster.jpg'), true);

  const parsed = ingestMovieSchema.safeParse({
    title: 'Test Movie',
    posterPath: 'http://169.254.169.254/latest/meta-data/',
  });
  assert.equal(parsed.success, false);
});

test('ingestMovieSchema returns expected validation messages', () => {
  const badDiscCount = ingestMovieSchema.safeParse({ title: 'Test', discCount: 'not-a-number' });
  assert.equal(badDiscCount.success, false);
  assert.equal(badDiscCount.error.errors[0].message, 'Disc count must be a non-negative whole number.');

  const badFormatId = ingestMovieSchema.safeParse({ title: 'Test', formatId: 1 });
  assert.equal(badFormatId.success, false);
  assert.equal(badFormatId.error.errors[0].message, 'formatId must be a text identifier.');

  const badPrice = ingestMovieSchema.safeParse({ title: 'Test', purchasePrice: -5 });
  assert.equal(badPrice.success, false);
  assert.equal(badPrice.error.errors[0].message, 'Purchase price must be a non-negative amount.');

  const badGenres = ingestMovieSchema.safeParse({ title: 'Test', genreIds: 'GEN01' });
  assert.equal(badGenres.success, false);
  assert.equal(badGenres.error.errors[0].message, 'genreIds must be an array of genre identifiers.');
});

test('toTmdbResult sanitizes external poster_path, backdrop_path, and imdb_id', () => {
  const safe = toTmdbResult({
    id: 644,
    title: 'A.I.',
    poster_path: '/abc123.jpg',
    backdrop_path: 'https://image.tmdb.org/t/p/original/xyz.png',
    imdb_id: 'tt0212720',
  });
  assert.equal(safe.poster_path, '/abc123.jpg');
  assert.equal(safe.backdrop_path, 'https://image.tmdb.org/t/p/original/xyz.png');
  assert.equal(safe.imdb_id, 'tt0212720');

  const malicious = toTmdbResult({
    id: 644,
    title: 'A.I.',
    poster_path: '//evil.example.com/steal.png',
    backdrop_path: 'http://127.0.0.1/ssrf.jpg',
    imdb_id: '../admin',
  });
  assert.equal(malicious.poster_path, null);
  assert.equal(malicious.backdrop_path, null);
  assert.equal(malicious.imdb_id, null);
});

test('readBoundedJson rejects oversized Content-Length and streamed responses', async () => {
  const headerRejected = new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Content-Length': '9999999' },
  });
  await assert.rejects(() => readBoundedJson(headerRejected, 1024), /exceeded maximum allowed size/i);

  const oversizedStream = new Response('{"data":"' + 'a'.repeat(2048) + '"}', {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(() => readBoundedJson(oversizedStream, 1024), /exceeded maximum allowed size/i);

  const validResponse = new Response(JSON.stringify({ results: [1, 2, 3] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  assert.deepEqual(await readBoundedJson(validResponse, 1024), { results: [1, 2, 3] });
});

test('POST /api/upload-cover returns 400 instead of crashing when req.body is undefined', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/upload-cover`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'not-multipart',
    });
    assert.equal(response.status, 400);
    const payload = await response.json();
    assert.equal(payload.success, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('GET /uploads returns 404 JSON instead of SPA HTML when cover file is missing', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/uploads/nonexistent-cover.jpg`);
    assert.equal(response.status, 404);
    const payload = await response.json();
    assert.equal(payload.success, false);

    const svgResponse = await fetch(`http://127.0.0.1:${address.port}/uploads/malicious.svg`);
    assert.equal(svgResponse.status, 404);
    const svgPayload = await svgResponse.json();
    assert.equal(svgPayload.success, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('frontend URL helpers reject HTTP, credentials, private hosts, and upload traversal', async () => {
  const { isSafeUploadPath, coverReference, resolvePosterUrl, resolveSafeExternalUrl } = await import('../../apps/web/src/utils/helpers.ts');
  assert.equal(isSafeUploadPath('/uploads/cover-123.jpg'), true);
  assert.equal(isSafeUploadPath('//evil.example/cover.jpg'), false);
  assert.equal(isSafeUploadPath('/uploads/../api/export'), false);
  assert.equal(isSafeUploadPath('/uploads/CON.jpg'), false);
  assert.equal(isSafeUploadPath('/uploads/cover.jpg:ads'), false);
  assert.equal(isSafeUploadPath('/uploads/cover.jpg?x=1'), false);
  assert.deepEqual(coverReference('/uploads/cover-123.jpg'), { filename: 'cover-123.jpg', path: '/uploads/cover-123.jpg' });
  assert.equal(coverReference('//evil.example/cover.jpg'), undefined);
  assert.equal(coverReference('/uploads/CON.jpg'), undefined);
  assert.equal(resolvePosterUrl('/uploads/cover-123.jpg'), '/uploads/cover-123.jpg');
  assert.equal(resolvePosterUrl('/abc123.jpg', 'w185'), 'https://image.tmdb.org/t/p/w185/abc123.jpg');
  assert.equal(resolvePosterUrl('https://m.media-amazon.com/images/M/poster.jpg'), 'https://m.media-amazon.com/images/M/poster.jpg');
  assert.equal(resolvePosterUrl('http://example.com/poster.jpg'), '');
  assert.equal(resolvePosterUrl('https://user:pass@example.com/poster.jpg'), '');
  assert.equal(resolvePosterUrl('https://127.0.0.1/poster.jpg'), '');
  assert.equal(resolvePosterUrl('/uploads/../api/export'), '');
  assert.equal(resolvePosterUrl('/uploads/CON.jpg'), '');
  assert.equal(resolvePosterUrl('/uploads/cover.jpg:ads'), '');
  assert.equal(resolvePosterUrl('/uploads/cover.svg'), '');
  assert.equal(resolvePosterUrl('//evil.example/poster.jpg'), '');

  assert.equal(resolveSafeExternalUrl('https://www.imdb.com/title/tt0133093/'), 'https://www.imdb.com/title/tt0133093/');
  assert.equal(resolveSafeExternalUrl('https://fc.example.com/title/tt0133093/'), 'https://fc.example.com/title/tt0133093/');
  assert.equal(resolveSafeExternalUrl('http://www.imdb.com/title/tt0133093/'), null);
  assert.equal(resolveSafeExternalUrl('https://localhost:3000/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[::7f00:1]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[2002:7f00:1::]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[fec0::1]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[2001:2::1]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[2001:10::1]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[3ffe::1]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[5f00::1]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://[2001:100::1]/poster.jpg'), 'https://[2001:100::1]/poster.jpg');
  assert.equal(resolveSafeExternalUrl('https://[64:ff9b::127.0.0.1]/admin'), null);
  assert.equal(resolveSafeExternalUrl('https://198.18.0.1/admin'), null);
  assert.equal(resolvePosterUrl('https://[2002:a9fe:a9fe::]/poster.jpg'), '');
});

test('authenticated API responses set Cache-Control: private, no-store', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const script = `
    import { once } from 'node:events';
    const { app, prisma } = await import('./apps/api/server/index.js');
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    try {
      const res = await fetch('http://127.0.0.1:' + addr.port + '/api/movies/invalid-id', {
        headers: { Authorization: 'Bearer sentinel-cache-test' },
      });
      console.log(JSON.stringify({ status: res.status, cacheControl: res.headers.get('cache-control') }));
    } finally {
      await new Promise((r) => server.close(r));
      await prisma.$disconnect().catch(() => {});
    }
  `;
  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, API_AUTH_TOKEN: 'sentinel-cache-test' },
  });
  const result = JSON.parse(stdout.trim());
  assert.equal(result.status, 400);
  assert.equal(result.cacheControl, 'private, no-store');
});

test('Host header allowlist blocks DNS rebinding hosts and allows loopback hosts', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const http = await import('node:http');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const requestWithHost = (hostHeader) => new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: address.port,
        path: '/api/health',
        method: 'GET',
        headers: { Host: hostHeader },
      }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });

    assert.equal(await requestWithHost(`127.0.0.1:${address.port}`), 200);
    assert.equal(await requestWithHost(`localhost:${address.port}`), 200);
    assert.equal(await requestWithHost(`[::1]:${address.port}`), 200);
    assert.equal(await requestWithHost(`rebind.attacker.example:${address.port}`), 403);
    assert.equal(await requestWithHost(`localhost.attacker.example:${address.port}`), 403);
    assert.equal(await requestWithHost(`evil@127.0.0.1:${address.port}`), 403);
    assert.equal(await requestWithHost(`localhost:${address.port}?rebind=1`), 403);
    assert.equal(await requestWithHost(`localhost:${address.port}#frag`), 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('GET /api/movies and /api/editions ignore non-integer or Infinity offset values and clamp safe offsets', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const origMovieFindMany = prisma.movie.findMany;
  const origEditionFindMany = prisma.edition.findMany;
  const movieArgs = [];
  const editionArgs = [];
  prisma.movie.findMany = async (args) => {
    movieArgs.push(args);
    return [];
  };
  prisma.edition.findMany = async (args) => {
    editionArgs.push(args);
    return [];
  };

  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    for (const badOffset of ['Infinity', '-Infinity', '1.5', '-10', '99999999999999999999']) {
      const moviesRes = await fetch(`http://127.0.0.1:${address.port}/api/movies?offset=${encodeURIComponent(badOffset)}`);
      assert.equal(moviesRes.status, 200);
      assert.equal('skip' in movieArgs.at(-1), false, `Expected skip omitted for offset=${badOffset}`);

      const editionsRes = await fetch(`http://127.0.0.1:${address.port}/api/editions?offset=${encodeURIComponent(badOffset)}`);
      assert.equal(editionsRes.status, 200);
      assert.equal('skip' in editionArgs.at(-1), false, `Expected skip omitted for offset=${badOffset}`);
    }

    const clampedRes = await fetch(`http://127.0.0.1:${address.port}/api/movies?offset=500000`);
    assert.equal(clampedRes.status, 200);
    assert.equal(movieArgs.at(-1).skip, 100000);
  } finally {
    prisma.movie.findMany = origMovieFindMany;
    prisma.edition.findMany = origEditionFindMany;
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('POST /api/upload-cover rejects excessive multipart form fields with HTTP 400', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const form = new FormData();
    for (let i = 0; i < 15; i += 1) {
      form.append(`field_${i}`, 'value');
    }
    const response = await fetch(`http://127.0.0.1:${address.port}/api/upload-cover`, {
      method: 'POST',
      body: form,
    });
    assert.equal(response.status, 400);
    const payload = await response.json();
    assert.equal(payload.success, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('POST /api/upload-cover and /api/barcode/read reject extreme-dimension images with HTTP 415', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const { isSupportedSharpMetadata, MAX_IMAGE_DIMENSION } = await import('../../apps/api/server/ocr.js');
  const { default: sharp } = await import('../../apps/api/node_modules/sharp/lib/index.js');

  assert.equal(isSupportedSharpMetadata({ format: 'png', width: 100, height: 100 }), true);
  assert.equal(isSupportedSharpMetadata({ format: 'png', width: 1, height: MAX_IMAGE_DIMENSION + 1 }), false);
  assert.equal(isSupportedSharpMetadata({ format: 'svg', width: 100, height: 100 }), false);

  const extremePng = await sharp({
    create: { width: 1, height: MAX_IMAGE_DIMENSION + 100, channels: 3, background: { r: 255, g: 255, b: 255 } },
  }).png().toBuffer();

  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const coverForm = new FormData();
    coverForm.append('slot', 'front');
    coverForm.append('image', new Blob([extremePng], { type: 'image/png' }), 'tall.png');
    const coverRes = await fetch(`http://127.0.0.1:${address.port}/api/upload-cover`, {
      method: 'POST',
      body: coverForm,
    });
    assert.equal(coverRes.status, 415);

    const barcodeForm = new FormData();
    barcodeForm.append('image', new Blob([extremePng], { type: 'image/png' }), 'tall.png');
    const barcodeRes = await fetch(`http://127.0.0.1:${address.port}/api/barcode/read`, {
      method: 'POST',
      body: barcodeForm,
    });
    assert.equal(barcodeRes.status, 415);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('unauthenticated catalog and export API responses set Cache-Control: private, no-store', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const origMovieFindMany = prisma.movie.findMany;
  prisma.movie.findMany = async () => [];
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const exportRes = await fetch(`http://127.0.0.1:${address.port}/api/export`);
    assert.equal(exportRes.status, 200);
    assert.equal(exportRes.headers.get('cache-control'), 'private, no-store');

    const moviesRes = await fetch(`http://127.0.0.1:${address.port}/api/movies`);
    assert.equal(moviesRes.status, 200);
    assert.equal(moviesRes.headers.get('cache-control'), 'private, no-store');
  } finally {
    prisma.movie.findMany = origMovieFindMany;
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('GET /api rejects Sec-Fetch-Site: cross-site while allowing same-origin and /api/health', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const origMovieFindMany = prisma.movie.findMany;
  prisma.movie.findMany = async () => [];
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const blockedMovies = await fetch(`http://127.0.0.1:${address.port}/api/movies`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(blockedMovies.status, 403);

    const blockedSameSiteNoOrigin = await fetch(`http://127.0.0.1:${address.port}/api/movies`, {
      headers: { 'Sec-Fetch-Site': 'Same-Site' },
    });
    assert.equal(blockedSameSiteNoOrigin.status, 403);

    const allowedSameSiteWithCorsOrigin = await fetch(`http://127.0.0.1:${address.port}/api/movies`, {
      headers: {
        Origin: 'http://localhost:5173',
        'Sec-Fetch-Site': 'same-site',
      },
    });
    assert.equal(allowedSameSiteWithCorsOrigin.status, 200);

    const blockedMixedCaseCrossSite = await fetch(`http://127.0.0.1:${address.port}/api/movies`, {
      headers: {
        Origin: 'http://localhost:5173',
        'Sec-Fetch-Site': 'Cross-Site',
      },
    });
    assert.equal(blockedMixedCaseCrossSite.status, 403);

    const allowedMovies = await fetch(`http://127.0.0.1:${address.port}/api/movies`, {
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    assert.equal(allowedMovies.status, 200);

    const healthRes = await fetch(`http://127.0.0.1:${address.port}/api/health`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(healthRes.status, 200);

    const blockedUpload = await fetch(`http://127.0.0.1:${address.port}/uploads/nonexistent-cover.jpg`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(blockedUpload.status, 403);

    const blockedSameSiteUpload = await fetch(`http://127.0.0.1:${address.port}/uploads/nonexistent-cover.jpg`, {
      headers: { 'Sec-Fetch-Site': 'same-site' },
    });
    assert.equal(blockedSameSiteUpload.status, 403);

    const allowedUpload = await fetch(`http://127.0.0.1:${address.port}/uploads/nonexistent-cover.jpg`, {
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    assert.equal(allowedUpload.status, 404);
  } finally {
    prisma.movie.findMany = origMovieFindMany;
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('hasUploadDirectoryCapacity enforces max file count and rejects non-directories', async () => {
  const { hasUploadDirectoryCapacity, isSafeUploadsDirectory } = await import('../../apps/api/server/services/db.js');
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'film-upload-cap-'));
  try {
    const fileOne = path.join(tmpDir, 'one.jpg');
    const fileTwo = path.join(tmpDir, 'two.jpg');
    await fs.promises.writeFile(fileOne, 'a');
    assert.equal(await isSafeUploadsDirectory(tmpDir), true);
    assert.equal(await isSafeUploadsDirectory(fileOne), false);
    assert.equal(await isSafeUploadsDirectory(path.join(tmpDir, 'missing')), false);
    assert.equal(await hasUploadDirectoryCapacity(2, tmpDir), true);

    await fs.promises.writeFile(fileTwo, 'b');
    assert.equal(await hasUploadDirectoryCapacity(2, tmpDir), false);
    assert.equal(await hasUploadDirectoryCapacity(2, fileOne), false);
    assert.equal(await hasUploadDirectoryCapacity(2, path.join(tmpDir, 'missing')), false);

    const linkDir = path.join(tmpDir, 'linked-uploads');
    const realSubDir = path.join(tmpDir, 'real-uploads');
    await fs.promises.mkdir(realSubDir);
    await fs.promises.symlink(realSubDir, linkDir, 'junction');
    assert.equal(await isSafeUploadsDirectory(linkDir), false);
    assert.equal(await hasUploadDirectoryCapacity(2, linkDir), false);
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});

test('32-bit integer ID bounds reject overflowing movieId and editionId values with 400', async () => {
  const { app, prisma } = await import('../../apps/api/server/index.js');
  const overflowId = String(MAX_DB_INT32 + 1);

  assert.equal(updateMovieSchema.safeParse({ title: 'Test', editionId: MAX_DB_INT32 + 1 }).success, false);
  assert.equal(updateMovieSchema.safeParse({ title: 'Test', editionId: true }).success, false);
  assert.equal(updateMovieSchema.safeParse({ title: 'Test', editionId: '' }).success, false);
  assert.equal(updateMovieSchema.safeParse({ title: 'Test', editionId: MAX_DB_INT32 }).success, true);

  let statusCode;
  const res = {
    status: (code) => {
      statusCode = code;
      return res;
    },
    json: () => res,
  };
  await updateMovie({ params: { id: overflowId }, body: {} }, res);
  assert.equal(statusCode, 400);

  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const getRes = await fetch(`http://127.0.0.1:${address.port}/api/movies/${overflowId}`);
    assert.equal(getRes.status, 400);
    const putRes = await fetch(`http://127.0.0.1:${address.port}/api/movies/${overflowId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test', editionId: 1 }),
    });
    assert.equal(putRes.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('external metadata sanitization strips control/Bidi chars and guards non-string barcode product titles', async () => {
  assert.equal(sanitizeMetadataText('Matrix\u202E\x07\nReloaded'), 'MatrixReloaded');
  assert.equal(sanitizeMetadataText({ bad: true }), '');

  const sanitizedTmdb = toTmdbResult({
    id: 603,
    title: '  The Matrix\u202E\x00  ',
    overview: 'Line 1\nLine 2\u2066\x07',
    release_date: '1999-03-31\u202E',
  });
  assert.equal(sanitizedTmdb.title, 'The Matrix');
  assert.equal(sanitizedTmdb.overview, 'Line 1\nLine 2');
  assert.equal(sanitizedTmdb.release_date, '1999-03-31');

  const { app, prisma } = await import('../../apps/api/server/index.js');
  const origFindMany = prisma.edition.findMany;
  const origFetch = globalThis.fetch;
  prisma.edition.findMany = async () => [];
  globalThis.fetch = async (input) => {
    const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'api.upcitemdb.com') {
      return new Response(JSON.stringify({ items: [{ title: { nested: 'evil' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return origFetch(input);
  };

  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const res = await origFetch(`http://127.0.0.1:${address.port}/api/metadata/barcode?barcode=012345678905`);
    assert.equal(res.status, 200);
    const payload = await res.json();
    assert.deepEqual(payload.results, []);
  } finally {
    globalThis.fetch = origFetch;
    prisma.edition.findMany = origFindMany;
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect().catch(() => {});
  }
});

test('sanitizeBarcodeValue strips control/Bidi chars and caps length at 64 chars', () => {
  assert.equal(sanitizeBarcodeValue('  0123\u202E456\x07\n78905  '), '012345678905');
  assert.equal(sanitizeBarcodeValue('A'.repeat(120)).length, 64);
  assert.equal(sanitizeBarcodeValue('\x00\u202E\u2066'), '');
});

test('ingestMovieSchema and updateMovieSchema strip control/Bidi chars while preserving multiline notes', () => {
  const onlyUnsafeTitle = ingestMovieSchema.safeParse({ title: '\x00\u202E\u2066' });
  assert.equal(onlyUnsafeTitle.success, false);
  assert.equal(onlyUnsafeTitle.error.errors[0].message, 'A movie title is required.');

  const parsed = updateMovieSchema.safeParse({
    editionId: 1,
    title: '  Heat\u202E\x07\n ',
    barcode: '0123\u202E456\x00',
    synopsis: 'Line 1\nLine 2\u2066\x07',
    editionNotes: 'Keep\nnewlines\u202E\x00',
  });
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.title, 'Heat');
  assert.equal(parsed.data.barcode, '0123456');
  assert.equal(parsed.data.synopsis, 'Line 1\nLine 2');
  assert.equal(parsed.data.editionNotes, 'Keep\nnewlines');
});
