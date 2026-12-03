import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { startTestEnv, REPO_ROOT } from '../helpers/server.mjs';

let env;
const createdUploadFiles = new Set();

function trackUploadedUrl(url) {
    if (typeof url === 'string' && url.startsWith('/uploads/')) {
        createdUploadFiles.add(path.join(REPO_ROOT, url.replace(/^\/+/, '')));
    }
}

async function createExifRotatedJpegBuffer() {
    // 60x30 JPEG tagged with EXIF Orientation 6 (90 deg CW); sharp().rotate() yields 30x60
    return sharp({
        create: {
            width: 60,
            height: 30,
            channels: 3,
            background: { r: 217, g: 119, b: 6 },
        },
    })
        .jpeg({ quality: 90 })
        .withMetadata({ orientation: 6 })
        .toBuffer();
}

async function createMinimalPngBuffer() {
    return sharp({
        create: {
            width: 32,
            height: 32,
            channels: 4,
            background: { r: 26, g: 95, b: 63, alpha: 0.75 },
        },
    })
        .png()
        .toBuffer();
}

async function createOversizedDimensionJpegBuffer() {
    // 2600x1300 image should be downscaled within 2048x2048 while preserving aspect ratio
    return sharp({
        create: {
            width: 2600,
            height: 1300,
            channels: 3,
            background: { r: 212, g: 175, b: 55 },
        },
    })
        .jpeg({ quality: 70 })
        .toBuffer();
}

before(async () => {
    env = await startTestEnv({ copyDb: true });
});

after(async () => {
    for (const filePath of createdUploadFiles) {
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
            // ignore cleanup errors
        }
    }
    if (env) await env.close();
});

test('POST /api/upload handles valid PNG, EXIF-rotated extensionless JPEG blobs, and downscales oversized dimensions', async (t) => {
    await t.test('preserves PNG transparency and serves /uploads/upload-*.png', async () => {
        const pngBuf = await createMinimalPngBuffer();
        const form = new FormData();
        form.append('image', new Blob([pngBuf], { type: 'image/png' }), 'avatar-cropped.png');

        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: form });
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.match(data.url, /^\/uploads\/upload-[a-f0-9-]+\.png$/i);
        trackUploadedUrl(data.url);

        const served = await fetch(`${env.apiUrl}${data.url}`);
        assert.equal(served.status, 200);
        const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
        assert.equal(meta.format, 'png');
        assert.equal(meta.width, 32);
        assert.equal(meta.height, 32);
        assert.equal(meta.hasAlpha, true);
    });

    await t.test('auto-rotates EXIF-tagged JPEG, strips EXIF, and assigns .jpg to extensionless blobs', async () => {
        const rotatedJpeg = await createExifRotatedJpegBuffer();
        const form = new FormData();
        // Extensionless filename simulating iOS/mobile Blob upload
        form.append('image', new Blob([rotatedJpeg], { type: 'image/jpeg' }), 'blob');

        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: form });
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.match(data.url, /^\/uploads\/upload-[a-f0-9-]+\.jpg$/i);
        trackUploadedUrl(data.url);

        const served = await fetch(`${env.apiUrl}${data.url}`);
        assert.equal(served.status, 200);
        const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
        assert.equal(meta.format, 'jpeg');
        assert.equal(meta.width, 30, 'EXIF orientation 6 should rotate 60x30 -> 30x60');
        assert.equal(meta.height, 60);
        assert.equal(meta.orientation, undefined, 'EXIF orientation metadata should be stripped');
    });

    await t.test('downscales images larger than 2048px while maintaining aspect ratio', async () => {
        const hugeJpeg = await createOversizedDimensionJpegBuffer();
        const form = new FormData();
        form.append('image', new Blob([hugeJpeg], { type: 'image/jpeg' }), 'IMG_48MP.JPG');

        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: form });
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.match(data.url, /^\/uploads\/upload-[a-f0-9-]+\.jpg$/i);
        trackUploadedUrl(data.url);

        const served = await fetch(`${env.apiUrl}${data.url}`);
        assert.equal(served.status, 200);
        const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
        assert.equal(meta.width, 2048);
        assert.equal(meta.height, 1024);
    });
});

test('POST /api/upload rejects missing, SVG, spoofed, HEIC-undecodable, and oversized payloads cleanly with 400 JSON', async (t) => {
    await t.test('returns 400 when no file is uploaded', async () => {
        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: new FormData() });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.equal(body.error, 'No file uploaded');
    });

    await t.test('rejects SVG payload to prevent XSS via /uploads/', async () => {
        const form = new FormData();
        form.append(
            'image',
            new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/svg+xml' }),
            'evil.svg'
        );
        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: form });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.error, /unsupported|invalid/i);
    });

    await t.test('rejects spoofed non-image file pretending to be JPEG', async () => {
        const form = new FormData();
        form.append('image', new Blob(['not an image payload'], { type: 'image/jpeg' }), 'fake.jpg');
        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: form });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.error, /invalid|corrupted/i);
    });

    await t.test('returns clear HEIC/HEIF error message when server cannot decode raw HEIC', async () => {
        const fakeHeic = Buffer.from([
            0x00, 0x00, 0x00, 0x18,
            0x66, 0x74, 0x79, 0x70, // ftyp
            0x68, 0x65, 0x69, 0x63, // heic
            0x00, 0x00, 0x00, 0x00,
            0x68, 0x65, 0x69, 0x63,
            0x6d, 0x69, 0x66, 0x31,
        ]);
        const form = new FormData();
        form.append('image', new Blob([fakeHeic], { type: 'image/heic' }), 'IMG_0001.HEIC');
        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: form });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.error, /HEIC\/HEIF/i);
    });

    await t.test('returns clean 400 JSON when file exceeds 15 MB Multer ceiling', async () => {
        const oversized = Buffer.alloc(15 * 1024 * 1024 + 1024, 0xaa);
        const form = new FormData();
        form.append('image', new Blob([oversized], { type: 'image/jpeg' }), 'huge.jpg');
        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: form });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.error, /15 MB/i);
    });
});

test('POST /api/upload enforces contentLimiter rate limiting by default', async () => {
    // 8 requests were already sent above; remaining quota (2) returns 400, then 11th returns 429
    let hitRateLimit = false;
    let rateLimitHeader = null;
    for (let i = 0; i < 4; i++) {
        const res = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: new FormData() });
        rateLimitHeader = res.headers.get('ratelimit-limit') || rateLimitHeader;
        if (res.status === 429) {
            hitRateLimit = true;
            const body = await res.json();
            assert.match(body.error, /too many content creation attempts/i);
            break;
        }
        assert.equal(res.status, 400);
    }
    assert.equal(rateLimitHeader, '10');
    assert.equal(hitRateLimit, true, 'Expected POST /api/upload to return 429 once contentLimiter ceiling is reached');
});

test('Vite dev server transforms ImageUpload, imageCropUtils, api.ts, and all callers cleanly', async () => {
    const modules = [
        '/src/app/components/user/imageCropUtils.ts',
        '/src/app/components/user/ImageUpload.tsx',
        '/src/app/components/user/EditProfileForm.tsx',
        '/src/app/components/user/CreateBulletinModal.tsx',
        '/src/app/components/user/CreateEventModal.tsx',
        '/src/app/components/admin/HallOfFameModal.tsx',
        '/src/app/views/api.ts',
    ];

    for (const modPath of modules) {
        const res = await fetch(`${env.baseUrl}${modPath}`);
        assert.equal(res.status, 200, `Expected Vite dev server to transform ${modPath} with HTTP 200`);
        const js = await res.text();
        assert.ok(js.length > 0, `Expected non-empty transformed JS for ${modPath}`);
    }
});
