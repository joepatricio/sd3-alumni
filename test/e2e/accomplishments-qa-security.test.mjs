import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { startTestEnv, REPO_ROOT } from '../helpers/server.mjs';
import { getFirstAdmin, mintAdminToken } from '../helpers/auth.mjs';

let env;
let adminToken;
let adminRecord;

const createdUploadDirs = new Set();
const createdPublicUploads = new Set();

function normalizeDbPath(targetPath) {
    let resolved = path.resolve(targetPath);
    if (fs.existsSync(resolved)) {
        try {
            resolved = fs.realpathSync.native(resolved);
        } catch {
            // fallback
        }
    }
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function assertNotRepoDb(dbPath) {
    const resolved = path.resolve(dbPath);
    const normalizedInput = normalizeDbPath(resolved);
    const repoDb = normalizeDbPath(path.join(REPO_ROOT, 'dev.db'));
    const prismaDb = normalizeDbPath(path.join(REPO_ROOT, 'prisma', 'dev.db'));
    const bakDb = normalizeDbPath(path.join(REPO_ROOT, 'dev.db.bak'));
    if (normalizedInput === repoDb || normalizedInput === prismaDb || normalizedInput === bakDb) {
        throw new Error(`Refusing to mutate repository database: ${resolved}`);
    }
}

function mintUserToken({ id, email }) {
    return jwt.sign({ id, email, role: 'user' }, env.jwtSecret, { expiresIn: '24h' });
}

// Valid minimal file signatures (magic bytes)
const VALID_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');
const VALID_PNG_BUFFER = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
);
const VALID_JPEG_BUFFER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

function listFilesInUserUploadDir(userId) {
    const dir = path.join(REPO_ROOT, 'uploads', 'accomplishments', userId);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir);
}

/**
 * Seed synthetic users in the temporary SQLite DB copy for every status we need to test.
 */
function seedTempUsers(dbPath) {
    assertNotRepoDb(dbPath);
    const db = new Database(dbPath);
    try {
        const statuses = Object.fromEntries(
            db.prepare('SELECT statusName, id FROM UserStatus').all().map((r) => [r.statusName, r.id])
        );
        const profileStatusId = db.prepare('SELECT id FROM ProfileStatus LIMIT 1').get().id;
        const degreeId = db.prepare('SELECT id FROM Degree LIMIT 1').get().id;
        const categories = Object.fromEntries(
            db.prepare('SELECT categoryName, id FROM AccomplishmentCategory').all().map((r) => [r.categoryName, r.id])
        );
        const accStatuses = Object.fromEntries(
            db.prepare('SELECT statusName, id FROM AccomplishmentStatus').all().map((r) => [r.statusName, r.id])
        );
        const contentStatuses = Object.fromEntries(
            db.prepare('SELECT statusName, id FROM ContentStatus').all().map((r) => [r.statusName, r.id])
        );

        const specs = [
            { key: 'regularA', id: 'm5qa-user-reg-a', status: 'Regular', name: 'M5 Regular Alpha', phone: '+63 917 000 1111' },
            { key: 'regularB', id: 'm5qa-user-reg-b', status: 'Regular', name: 'M5 Regular Beta', phone: '+63 917 000 2222' },
            { key: 'official', id: 'm5qa-user-official', status: 'Official', name: 'M5 Official Gamma', phone: '+63 917 000 3333' },
            { key: 'zeroFile', id: 'm5qa-user-zerofile', status: 'Regular', name: 'M5 ZeroFile Delta', phone: '+63 917 000 4444' },
            { key: 'suspended', id: 'm5qa-user-suspended', status: 'Suspended', name: 'M5 Suspended User', phone: '+63 917 000 5555' },
            { key: 'banned', id: 'm5qa-user-banned', status: 'Banned', name: 'M5 Banned User', phone: '+63 917 000 6666' },
            { key: 'pending', id: 'm5qa-user-pending', status: 'Pending', name: 'M5 Pending User', phone: '+63 917 000 7777' },
            { key: 'deactivated', id: 'm5qa-user-deactivated', status: 'Deactivated', name: 'M5 Deactivated User', phone: '+63 917 000 8888' },
        ];

        const users = {};
        const nowIso = new Date().toISOString();

        for (const spec of specs) {
            const email = `${spec.id}@example.test`;
            db.prepare(
                'INSERT OR IGNORE INTO User (id, userStatusId, profileStatusId) VALUES (?, ?, ?)'
            ).run(spec.id, statuses[spec.status], profileStatusId);
            db.prepare(
                'INSERT OR IGNORE INTO UserAuth (userId, email, passwordHash, lastLogin) VALUES (?, ?, ?, ?)'
            ).run(spec.id, email, '$2a$10$LpZbWQR6c5vtzloEBHOboeCqR5U9vuHYdXpf3q1c5.PSgBUFlUNH2', nowIso);
            db.prepare(
                'INSERT OR IGNORE INTO Profile (userId, userName, email, phone, degreeId, batch) VALUES (?, ?, ?, ?, ?, ?)'
            ).run(spec.id, spec.name, email, spec.phone, degreeId, 2022);
            db.prepare(
                'INSERT OR IGNORE INTO UserStatistic (userId, achievements, dateRegistered) VALUES (?, 0, ?)'
            ).run(spec.id, nowIso);

            createdUploadDirs.add(path.join(REPO_ROOT, 'uploads', 'accomplishments', spec.id));
            users[spec.key] = {
                ...spec,
                email,
                token: mintUserToken({ id: spec.id, email }),
            };
        }

        return { users, categories, accStatuses, contentStatuses, degreeId };
    } finally {
        db.close();
    }
}

let fixtures;

before(async () => {
    env = await startTestEnv({ copyDb: true });
    adminRecord = getFirstAdmin(env.tempDbPath);
    adminToken = mintAdminToken({
        id: adminRecord.id,
        username: adminRecord.username,
        jwtSecret: env.jwtSecret,
    });
    fixtures = seedTempUsers(env.tempDbPath);
});

after(async () => {
    if (env) {
        await env.close();
    }
    for (const dir of createdUploadDirs) {
        if (fs.existsSync(dir)) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
    for (const filePath of createdPublicUploads) {
        if (fs.existsSync(filePath)) {
            fs.rmSync(filePath, { force: true });
        }
    }
});

test('Milestone 5 QA Matrix — Section A: Security & Access Control Audit', async (t) => {
    await t.test('A1. Generic CRUD isolation on /api/accomplishments and unauth writes to /api/hallOfFame', async () => {
        // Unauthenticated generic table probes on /api/accomplishments
        for (const method of ['GET', 'PATCH', 'PUT']) {
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, { method });
            assert.ok(
                [401, 403, 404, 405].includes(res.status),
                `${method} /api/accomplishments should be blocked, got ${res.status}`
            );
        }
        const unauthPost = await fetch(`${env.apiUrl}/api/accomplishments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ entries: [] }),
        });
        assert.equal(unauthPost.status, 401);

        const unauthDel = await fetch(`${env.apiUrl}/api/accomplishments/some-id`, { method: 'DELETE' });
        assert.equal(unauthDel.status, 401);

        const unauthMe = await fetch(`${env.apiUrl}/api/accomplishments/me`);
        assert.equal(unauthMe.status, 401);

        // Unauthenticated writes to /api/hallOfFame must return 405 with Allow: GET, HEAD
        for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
            const res = await fetch(`${env.apiUrl}/api/hallOfFame`, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title: 'Injected' }),
            });
            assert.equal(res.status, 405, `${method} /api/hallOfFame should return 405`);
            assert.equal(res.headers.get('allow'), 'GET, HEAD');
        }
    });

    await t.test('A2. Static upload isolation (Express 403 + nginx/alumni.conf verification)', async () => {
        // Submit a valid accomplishment with PDF attachment so a real file exists on disk
        const form = new FormData();
        form.append('contactPhone', '+63 917 000 1111');
        form.append('updateProfilePhone', 'false');
        form.append('educationStatus', '1');
        form.append('publicationConsent', 'internal_only');
        form.append(
            'entries',
            JSON.stringify([
                {
                    accomplishmentCategoryId: fixtures.categories['Award / Honor'],
                    title: 'M5 Security Attachment Entry',
                    details: 'Testing static isolation and cross-user ACL.',
                },
            ])
        );
        form.append('attachment_0', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), 'proof.pdf');

        const createRes = await fetch(`${env.apiUrl}/api/accomplishments`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${fixtures.users.regularA.token}` },
            body: form,
        });
        assert.equal(createRes.status, 201);
        const created = await createRes.json();
        const entry = created.accomplishments[0];
        assert.ok(entry.attachmentPath, 'Attachment path should be stored');
        const filename = path.basename(entry.attachmentPath);
        const userId = fixtures.users.regularA.id;

        // Direct static access probes through Express must ALL return 403
        const staticProbes = [
            `/uploads/accomplishments/${userId}/${filename}`,
            `/uploads/Accomplishments/${userId}/${filename}`,
            `/uploads/accomplishments%2F${userId}%2F${filename}`,
            `/uploads/%61ccomplishments/${userId}/${filename}`,
            `/uploads/..%2Fuploads%2Faccomplishments%2F${userId}%2F${filename}`,
            `/uploads/ACCOMP~1/${userId}/${filename}`,
        ];
        for (const probe of staticProbes) {
            const res = await fetch(`${env.apiUrl}${probe}`);
            assert.equal(res.status, 403, `Expected 403 for static probe ${probe}, got ${res.status}`);
        }

        // Static Nginx config verification
        const nginxConf = fs.readFileSync(path.join(REPO_ROOT, 'nginx', 'alumni.conf'), 'utf8');
        assert.match(nginxConf, /client_max_body_size\s+55m\s*;/);
        const blockIdx = nginxConf.indexOf('location ^~ /uploads/accomplishments/');
        const generalIdx = nginxConf.indexOf('location ^~ /uploads/ {');
        assert.ok(blockIdx !== -1, 'nginx/alumni.conf must guard /uploads/accomplishments/');
        assert.ok(generalIdx !== -1, 'nginx/alumni.conf must contain /uploads/ block');
        assert.ok(blockIdx < generalIdx, '/uploads/accomplishments/ 403 block must precede /uploads/');
        assert.match(nginxConf.slice(blockIdx, generalIdx), /return\s+403\s*;/);

        // A3. Cross-user attachment access + auth precedence + security headers
        const guestRes = await fetch(`${env.apiUrl}/api/accomplishments/${entry.id}/attachment`);
        assert.equal(guestRes.status, 401);

        // User B (non-owner) must receive 403
        const otherUserRes = await fetch(`${env.apiUrl}/api/accomplishments/${entry.id}/attachment`, {
            headers: { Authorization: `Bearer ${fixtures.users.regularB.token}` },
        });
        assert.equal(otherUserRes.status, 403);

        // Auth precedence: malformed Authorization header + valid adminToken cookie must NOT elevate to Admin (401)
        for (const badAuth of ['Basic dXNlcjpwYXNz', 'Bearer ', 'Bearer null', 'Bearer undefined']) {
            const precRes = await fetch(`${env.apiUrl}/api/accomplishments/${entry.id}/attachment`, {
                headers: {
                    Authorization: badAuth,
                    Cookie: `adminToken=${adminToken}`,
                },
            });
            assert.equal(
                precRes.status,
                401,
                `Malformed Authorization "${badAuth}" with adminToken cookie must return 401, got ${precRes.status}`
            );
        }

        // User B Bearer + valid adminToken cookie must evaluate Bearer (403, not Admin 200)
        const userBearerAdminCookieRes = await fetch(`${env.apiUrl}/api/accomplishments/${entry.id}/attachment`, {
            headers: {
                Authorization: `Bearer ${fixtures.users.regularB.token}`,
                Cookie: `adminToken=${adminToken}`,
            },
        });
        assert.equal(userBearerAdminCookieRes.status, 403);

        // Owner (User A) gets 200 with strict headers & exact bytes
        const ownerRes = await fetch(`${env.apiUrl}/api/accomplishments/${entry.id}/attachment`, {
            headers: { Authorization: `Bearer ${fixtures.users.regularA.token}` },
        });
        assert.equal(ownerRes.status, 200);
        assert.equal(ownerRes.headers.get('cache-control'), 'private, no-store');
        assert.equal(ownerRes.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(ownerRes.headers.get('content-type'), 'application/pdf');
        const ownerBytes = Buffer.from(await ownerRes.arrayBuffer());
        assert.deepEqual(ownerBytes, VALID_PDF_BUFFER);

        // Admin gets 200 with strict headers
        const adminRes = await fetch(`${env.apiUrl}/api/accomplishments/${entry.id}/attachment`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(adminRes.status, 200);
        assert.equal(adminRes.headers.get('cache-control'), 'private, no-store');
        assert.equal(adminRes.headers.get('x-content-type-options'), 'nosniff');

        // A5. Consent enforcement: linking this internal_only entry via POST or PATCH returns 400
        const postBadConsent = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
                title: 'Unauthorized Internal Link Test',
                content: 'Should be rejected due to internal_only consent.',
                status: 'Pending',
                accomplishmentId: entry.id,
            }),
        });
        assert.equal(postBadConsent.status, 400);

        // Create unlinked HoF entry then attempt PATCH to link internal_only entry -> 400
        const postOk = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
                title: 'M5 Unlinked HoF Entry',
                content: 'Base entry for PATCH consent check.',
                status: 'Pending',
            }),
        });
        assert.equal(postOk.status, 201);
        const hofEntry = await postOk.json();

        const patchBadConsent = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${hofEntry.id}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ accomplishmentId: entry.id }),
        });
        assert.equal(patchBadConsent.status, 400);
    });

    await t.test('A4. Path traversal, disallowed extensions, spoofed MIME/magic-bytes, >10MB, >5 files/entries with ZERO orphan files', async () => {
        const uid = fixtures.users.regularB.id;
        const token = fixtures.users.regularB.token;
        const baseFiles = () => new Set(listFilesInUserUploadDir(uid));

        const makeBaseForm = (entries) => {
            const f = new FormData();
            f.append('contactPhone', '+63 917 000 2222');
            f.append('updateProfilePhone', 'false');
            f.append('educationStatus', '1');
            f.append('publicationConsent', 'full_name');
            f.append('entries', JSON.stringify(entries));
            return f;
        };

        const validEntry = (n = 1) => ({
            accomplishmentCategoryId: fixtures.categories['Other'],
            title: `Upload Probe Entry ${n}`,
        });

        // 1. Disallowed extensions (.svg, .html, .exe) -> 400, zero orphans
        for (const [fname, mime, content] of [
            ['evil.svg', 'image/svg+xml', '<svg onload="alert(1)"/>'],
            ['evil.html', 'text/html', '<html><script>alert(1)</script></html>'],
            ['evil.exe', 'application/octet-stream', 'MZ\x90\x00'],
            ['mismatch.exe', 'image/png', 'MZ\x90\x00'],
        ]) {
            const beforeFiles = baseFiles();
            const f = makeBaseForm([validEntry()]);
            f.append('attachment_0', new Blob([content], { type: mime }), fname);
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: f,
            });
            assert.equal(res.status, 400, `Expected 400 for ${fname} (${mime}), got ${res.status}`);
            assert.deepEqual(baseFiles(), beforeFiles, `Zero orphan files allowed after rejecting ${fname}`);
        }

        // 2. Spoofed MIME / magic bytes: SVG/HTML/EXE payload disguised as .png or .pdf -> 400, zero orphans
        for (const [fname, mime, payload] of [
            ['spoof.png', 'image/png', Buffer.from('<svg onload=alert(1)>')],
            ['spoof.jpg', 'image/jpeg', Buffer.from('<html>not a jpeg</html>')],
            ['spoof.pdf', 'application/pdf', VALID_PNG_BUFFER],
            ['spoof.webp', 'image/webp', Buffer.from('RIFF\x00\x00\x00\x00XXXXnotwebp')],
        ]) {
            const beforeFiles = baseFiles();
            const f = makeBaseForm([validEntry()]);
            f.append('attachment_0', new Blob([payload], { type: mime }), fname);
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: f,
            });
            assert.equal(res.status, 400, `Expected 400 for spoofed magic bytes ${fname}, got ${res.status}`);
            assert.deepEqual(baseFiles(), beforeFiles, `Zero orphan files allowed after rejecting spoofed ${fname}`);
        }

        // 3. >10 MB single file -> 400, zero orphans
        {
            const beforeFiles = baseFiles();
            const bigBuf = Buffer.alloc(10 * 1024 * 1024 + 1024, 0x20);
            VALID_PDF_BUFFER.copy(bigBuf, 0);
            const f = makeBaseForm([validEntry()]);
            f.append('attachment_0', new Blob([bigBuf], { type: 'application/pdf' }), 'oversized.pdf');
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: f,
            });
            assert.equal(res.status, 400, `Expected 400 for >10MB file, got ${res.status}`);
            assert.deepEqual(baseFiles(), beforeFiles, 'Zero orphan files allowed after >10MB rejection');
        }

        // 4. >5 entries (6 entries) -> 400, zero orphans (even if attachment_0 was attached)
        {
            const beforeFiles = baseFiles();
            const f = makeBaseForm([1, 2, 3, 4, 5, 6].map((n) => validEntry(n)));
            f.append('attachment_0', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), 'ok.pdf');
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: f,
            });
            assert.equal(res.status, 400, `Expected 400 for 6 entries, got ${res.status}`);
            assert.deepEqual(baseFiles(), beforeFiles, 'Zero orphan files allowed after >5 entries rejection');
        }

        // 5. >5 files (attachment_5 unexpected slot) -> 400, zero orphans
        {
            const beforeFiles = baseFiles();
            const f = makeBaseForm([1, 2, 3, 4, 5].map((n) => validEntry(n)));
            for (let i = 0; i < 6; i++) {
                f.append(`attachment_${i}`, new Blob([VALID_PNG_BUFFER], { type: 'image/png' }), `f${i}.png`);
            }
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: f,
            });
            assert.equal(res.status, 400, `Expected 400 for 6 files, got ${res.status}`);
            assert.deepEqual(baseFiles(), beforeFiles, 'Zero orphan files allowed after >5 files rejection');
        }

        // 6. Path traversal filename (../../traversal.pdf) with valid PDF bytes -> stored safely under userId with UUID
        {
            const f = makeBaseForm([validEntry(99)]);
            f.append('attachment_0', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), '../../traversal.pdf');
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: f,
            });
            assert.equal(res.status, 201);
            const data = await res.json();
            const storedPath = data.accomplishments[0].attachmentPath;
            assert.ok(storedPath.startsWith(`uploads/accomplishments/${uid}/`), `Stored path must stay inside userDir: ${storedPath}`);
            assert.ok(!storedPath.includes('..'), `Stored path must never contain '..': ${storedPath}`);
            assert.ok(!fs.existsSync(path.join(REPO_ROOT, 'uploads', 'traversal.pdf')));
        }
    });
});

test('Milestone 5 QA Matrix — Section B: Account Status Gating (Suspended, Banned, Pending, Deactivated)', async () => {
    for (const key of ['suspended', 'banned', 'pending', 'deactivated']) {
        const user = fixtures.users[key];
        const f = new FormData();
        f.append('contactPhone', user.phone);
        f.append('updateProfilePhone', 'false');
        f.append('educationStatus', '1');
        f.append('publicationConsent', 'full_name');
        f.append(
            'entries',
            JSON.stringify([
                {
                    accomplishmentCategoryId: fixtures.categories['Other'],
                    title: `Blocked submission by ${user.status}`,
                },
            ])
        );

        const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user.token}` },
            body: f,
        });
        assert.equal(res.status, 403, `${user.status} user must receive 403 on POST /api/accomplishments, got ${res.status}`);
    }
});

test('Milestone 5 QA Matrix — Section C: Data Integrity, Transactions, Concurrency, FTS5 & Regressions', async (t) => {
    await t.test('C1. First submission with ZERO attachments still creates uploads/accomplishments/<userId>/', async () => {
        const user = fixtures.users.zeroFile;
        const userDir = path.join(REPO_ROOT, 'uploads', 'accomplishments', user.id);
        if (fs.existsSync(userDir)) {
            fs.rmSync(userDir, { recursive: true, force: true });
        }
        assert.equal(fs.existsSync(userDir), false);

        const f = new FormData();
        f.append('contactPhone', user.phone);
        f.append('updateProfilePhone', 'false');
        f.append('educationStatus', '2');
        f.append('publicationConsent', 'general_terms');
        f.append(
            'entries',
            JSON.stringify([
                {
                    accomplishmentCategoryId: fixtures.categories['Postgraduate Studies'],
                    title: 'Zero-Attachment First Submission',
                    details: 'Must still initialize dedicated user directory.',
                },
            ])
        );

        const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user.token}` },
            body: f,
        });
        assert.equal(res.status, 201);
        assert.equal(fs.existsSync(userDir), true, 'Dedicated uploads/accomplishments/<userId>/ directory must exist');
        assert.equal(listFilesInUserUploadDir(user.id).length, 0);
    });

    await t.test('C2. 1-to-1 file mapping with gaps (Entry 0 PDF, Entry 1 none, Entry 2 PNG)', async () => {
        const user = fixtures.users.official;
        const f = new FormData();
        f.append('contactPhone', user.phone);
        f.append('updateProfilePhone', 'false');
        f.append('educationStatus', '1');
        f.append('publicationConsent', 'full_name');
        f.append(
            'entries',
            JSON.stringify([
                {
                    accomplishmentCategoryId: fixtures.categories['Board / Licensure Exam'],
                    title: 'Gap Test Entry 1 — Board Top 3',
                    examName: 'Civil Engineer Licensure Examination',
                    examYear: 2025,
                    boardRank: 3,
                    boardRating: 92.4,
                },
                {
                    accomplishmentCategoryId: fixtures.categories['Research Grant'],
                    title: 'Gap Test Entry 2 — No File',
                },
                {
                    accomplishmentCategoryId: fixtures.categories['Award / Honor'],
                    title: 'Gap Test Entry 3 — PNG',
                },
            ])
        );
        f.append('attachment_0', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), 'entry1.pdf');
        // Intentionally omit attachment_1
        f.append('attachment_2', new Blob([VALID_PNG_BUFFER], { type: 'image/png' }), 'entry3.png');

        const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user.token}` },
            body: f,
        });
        assert.equal(res.status, 201);
        const body = await res.json();
        assert.equal(body.accomplishments.length, 3);
        const [e0, e1, e2] = body.accomplishments;
        assert.equal(e0.submissionBatchId, e1.submissionBatchId);
        assert.equal(e1.submissionBatchId, e2.submissionBatchId);

        assert.equal(e0.attachmentMimeType, 'application/pdf');
        assert.equal(e0.attachmentOriginalName, 'entry1.pdf');
        assert.equal(e1.attachmentPath, null);
        assert.equal(e1.attachmentMimeType, null);
        assert.equal(e2.attachmentMimeType, 'image/png');
        assert.equal(e2.attachmentOriginalName, 'entry3.png');

        // Verify streamed bytes match exact entries
        const dl0 = await fetch(`${env.apiUrl}/api/accomplishments/${e0.id}/attachment`, {
            headers: { Authorization: `Bearer ${user.token}` },
        });
        assert.deepEqual(Buffer.from(await dl0.arrayBuffer()), VALID_PDF_BUFFER);

        const dl1 = await fetch(`${env.apiUrl}/api/accomplishments/${e1.id}/attachment`, {
            headers: { Authorization: `Bearer ${user.token}` },
        });
        assert.equal(dl1.status, 404);

        const dl2 = await fetch(`${env.apiUrl}/api/accomplishments/${e2.id}/attachment`, {
            headers: { Authorization: `Bearer ${user.token}` },
        });
        assert.deepEqual(Buffer.from(await dl2.arrayBuffer()), VALID_PNG_BUFFER);
    });

    await t.test('C3. Batch validation & mid-transaction DB-layer rollback clean up uploaded files (0 DB rows, 0 orphan files)', async () => {
        const user = fixtures.users.zeroFile;
        const beforeFiles = new Set(listFilesInUserUploadDir(user.id));
        const beforeMe = await (
            await fetch(`${env.apiUrl}/api/accomplishments/me`, {
                headers: { Authorization: `Bearer ${user.token}` },
            })
        ).json();

        // Part A: Pre-transaction validation failure on Entry 3 after attachment_0 & attachment_1 uploaded
        {
            const f = new FormData();
            f.append('contactPhone', user.phone);
            f.append('updateProfilePhone', 'false');
            f.append('educationStatus', '1');
            f.append('publicationConsent', 'full_name');
            f.append(
                'entries',
                JSON.stringify([
                    { accomplishmentCategoryId: fixtures.categories['Award / Honor'], title: 'Rollback Entry 1' },
                    { accomplishmentCategoryId: fixtures.categories['Research Grant'], title: 'Rollback Entry 2' },
                    {
                        accomplishmentCategoryId: fixtures.categories['Board / Licensure Exam'],
                        title: 'Rollback Entry 3 — Missing examName triggers 400',
                        // examName intentionally omitted to fail validation on Entry 3
                    },
                ])
            );
            f.append('attachment_0', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), 'rb1.pdf');
            f.append('attachment_1', new Blob([VALID_PNG_BUFFER], { type: 'image/png' }), 'rb2.png');

            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${user.token}` },
                body: f,
            });
            assert.equal(res.status, 400);

            const afterMe = await (
                await fetch(`${env.apiUrl}/api/accomplishments/me`, {
                    headers: { Authorization: `Bearer ${user.token}` },
                })
            ).json();
            assert.equal(afterMe.length, beforeMe.length, '0 DB rows should be created on failed batch validation');
            assert.deepEqual(
                new Set(listFilesInUserUploadDir(user.id)),
                beforeFiles,
                'Uploaded files for Entries 1-2 must be unlinked on validation failure'
            );
        }

        // Part B: Mid-transaction DB-layer rollback on Entry 3 inside prisma.$transaction after rows 1-2 & attachment_0/1 are written
        {
            assertNotRepoDb(env.tempDbPath);
            const triggerDb = new Database(env.tempDbPath);
            try {
                triggerDb.pragma('busy_timeout = 10000');
                triggerDb.exec(`
                    DROP TRIGGER IF EXISTS m5_force_tx_rollback;
                    CREATE TRIGGER m5_force_tx_rollback
                    BEFORE INSERT ON Accomplishment
                    WHEN NEW.title = '__FORCE_TX_ROLLBACK__'
                    BEGIN
                        SELECT RAISE(ABORT, 'Simulated mid-transaction DB failure on entry 3');
                    END;
                `);
            } finally {
                triggerDb.close();
            }

            try {
                const f = new FormData();
                f.append('contactPhone', '+63 999 000 9999');
                f.append('updateProfilePhone', 'true');
                f.append('educationStatus', '1');
                f.append('publicationConsent', 'full_name');
                f.append(
                    'entries',
                    JSON.stringify([
                        { accomplishmentCategoryId: fixtures.categories['Award / Honor'], title: 'Tx Rollback Entry 1' },
                        { accomplishmentCategoryId: fixtures.categories['Research Grant'], title: 'Tx Rollback Entry 2' },
                        { accomplishmentCategoryId: fixtures.categories['Other'], title: '__FORCE_TX_ROLLBACK__' },
                    ])
                );
                f.append('attachment_0', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), 'txrb1.pdf');
                f.append('attachment_1', new Blob([VALID_PNG_BUFFER], { type: 'image/png' }), 'txrb2.png');

                const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${user.token}` },
                    body: f,
                });
                assert.equal(res.status, 500, `Expected 500 on mid-transaction DB abort, got ${res.status}`);

                const afterTxMe = await (
                    await fetch(`${env.apiUrl}/api/accomplishments/me`, {
                        headers: { Authorization: `Bearer ${user.token}` },
                    })
                ).json();
                assert.equal(
                    afterTxMe.length,
                    beforeMe.length,
                    '0 DB rows should persist after mid-transaction rollback on Entry 3'
                );
                assert.deepEqual(
                    new Set(listFilesInUserUploadDir(user.id)),
                    beforeFiles,
                    'attachment_0 and attachment_1 written to disk must be unlinked on mid-transaction DB rollback'
                );

                // Profile.phone update inside the same transaction must also be rolled back
                const meProfileRes = await fetch(`${env.apiUrl}/api/auth/me`, {
                    headers: { Authorization: `Bearer ${user.token}` },
                });
                assert.equal(meProfileRes.status, 200);
                const meProfile = await meProfileRes.json();
                assert.equal(
                    meProfile.profile?.phone,
                    user.phone,
                    'Profile.phone must not mutate when enclosing transaction rolls back'
                );
            } finally {
                assertNotRepoDb(env.tempDbPath);
                const cleanupDb = new Database(env.tempDbPath);
                try {
                    cleanupDb.pragma('busy_timeout = 10000');
                    cleanupDb.exec('DROP TRIGGER IF EXISTS m5_force_tx_rollback;');
                } finally {
                    cleanupDb.close();
                }
            }
        }
    });

    await t.test('C4. Withdrawal boundary: DELETE allowed in Review & Dubious (unlinks file), blocked in Verified/Archived', async () => {
        const user = fixtures.users.regularA;
        const f = new FormData();
        f.append('contactPhone', user.phone);
        f.append('updateProfilePhone', 'false');
        f.append('educationStatus', '1');
        f.append('publicationConsent', 'full_name');
        f.append(
            'entries',
            JSON.stringify([
                { accomplishmentCategoryId: fixtures.categories['Other'], title: 'Withdraw In Review' },
                { accomplishmentCategoryId: fixtures.categories['Other'], title: 'Withdraw Blocked Verified' },
                { accomplishmentCategoryId: fixtures.categories['Other'], title: 'Withdraw In Dubious' },
                { accomplishmentCategoryId: fixtures.categories['Other'], title: 'Withdraw Blocked Archived' },
            ])
        );
        f.append('attachment_0', new Blob([VALID_JPEG_BUFFER], { type: 'image/jpeg' }), 'withdraw.jpg');
        f.append('attachment_1', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), 'keep.pdf');
        f.append('attachment_2', new Blob([VALID_PNG_BUFFER], { type: 'image/png' }), 'dubious.png');

        const createRes = await fetch(`${env.apiUrl}/api/accomplishments`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user.token}` },
            body: f,
        });
        assert.equal(createRes.status, 201);
        const [reviewEntry, verifiedEntry, dubiousEntry, archivedEntry] = (await createRes.json()).accomplishments;

        const reviewDiskPath = path.join(REPO_ROOT, reviewEntry.attachmentPath);
        const verifiedDiskPath = path.join(REPO_ROOT, verifiedEntry.attachmentPath);
        const dubiousDiskPath = path.join(REPO_ROOT, dubiousEntry.attachmentPath);
        assert.equal(fs.existsSync(reviewDiskPath), true);
        assert.equal(fs.existsSync(dubiousDiskPath), true);

        // Owner CAN fetch single accomplishment via GET /api/accomplishments/:id; non-owner gets 403
        const ownerGet = await fetch(`${env.apiUrl}/api/accomplishments/${dubiousEntry.id}`, {
            headers: { Authorization: `Bearer ${user.token}` },
        });
        assert.equal(ownerGet.status, 200);
        const otherGet = await fetch(`${env.apiUrl}/api/accomplishments/${dubiousEntry.id}`, {
            headers: { Authorization: `Bearer ${fixtures.users.regularB.token}` },
        });
        assert.equal(otherGet.status, 403);

        // Owner CAN edit via multipart PATCH (replace attachment -> unlinks old file, then remove attachment)
        const patchForm = new FormData();
        patchForm.append('title', 'Withdraw In Dubious Updated');
        patchForm.append('accomplishmentCategoryId', fixtures.categories['Other']);
        patchForm.append('publicationConsent', 'general_terms');
        patchForm.append('contactPhone', user.phone);
        patchForm.append('educationStatus', '1');
        patchForm.append('attachment', new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }), 'replaced.pdf');

        const patchRes = await fetch(`${env.apiUrl}/api/accomplishments/${dubiousEntry.id}`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${user.token}` },
            body: patchForm,
        });
        assert.equal(patchRes.status, 200);
        const patchedEntry = await patchRes.json();
        assert.equal(patchedEntry.title, 'Withdraw In Dubious Updated');
        assert.equal(patchedEntry.attachmentOriginalName, 'replaced.pdf');
        const replacedDiskPath = path.join(REPO_ROOT, patchedEntry.attachmentPath);
        assert.equal(fs.existsSync(replacedDiskPath), true);
        assert.equal(fs.existsSync(dubiousDiskPath), false, 'Replaced attachment must be unlinked from disk');

        // Non-owner cannot withdraw
        const otherDel = await fetch(`${env.apiUrl}/api/accomplishments/${reviewEntry.id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${fixtures.users.regularB.token}` },
        });
        assert.equal(otherDel.status, 403);

        // Owner CAN withdraw while in Review -> 200 and file unlinked from disk
        const ownerDel = await fetch(`${env.apiUrl}/api/accomplishments/${reviewEntry.id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${user.token}` },
        });
        assert.equal(ownerDel.status, 200);
        assert.equal(fs.existsSync(reviewDiskPath), false, 'Withdrawn Review attachment must be deleted from disk');

        // Owner CANNOT self-verify via PATCH status
        const selfVerifyRes = await fetch(`${env.apiUrl}/api/accomplishments/${dubiousEntry.id}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${user.token}`,
            },
            body: JSON.stringify({ status: 'Verified' }),
        });
        assert.equal(selfVerifyRes.status, 400, 'Owner PATCH status=Verified must return 400');

        // Admin transitions dubiousEntry to Dubious -> owner CAN archive via PATCH { status: 'Archived' }
        const dubiousStRes = await fetch(`${env.apiUrl}/api/admin/accomplishments/${dubiousEntry.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ status: 'Dubious', adminNotes: 'Marked Dubious' }),
        });
        assert.equal(dubiousStRes.status, 200);

        const dubiousArchiveRes = await fetch(`${env.apiUrl}/api/accomplishments/${dubiousEntry.id}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${user.token}`,
            },
            body: JSON.stringify({ status: 'Archived' }),
        });
        assert.equal(dubiousArchiveRes.status, 200, `Owner PATCH status=Archived on Dubious must return 200, got ${dubiousArchiveRes.status}`);
        const archivedBody = await dubiousArchiveRes.json();
        assert.equal(archivedBody.status?.statusName, 'Archived');
        assert.equal(fs.existsSync(replacedDiskPath), true, 'Archiving via PATCH must preserve attachment on disk');

        // Archived entry must no longer appear in GET /api/accomplishments/me
        const meAfterArchive = await fetch(`${env.apiUrl}/api/accomplishments/me`, {
            headers: { Authorization: `Bearer ${user.token}` },
        });
        assert.equal(meAfterArchive.status, 200);
        const meItems = await meAfterArchive.json();
        assert.equal(meItems.some((item) => item.id === dubiousEntry.id), false, 'Archived entry must be hidden from /api/accomplishments/me');

        // Admin transitions remaining 2 entries to Verified, Archived -> owner DELETE must return 400
        for (const [entry, statusName] of [
            [verifiedEntry, 'Verified'],
            [archivedEntry, 'Archived'],
        ]) {
            const stRes = await fetch(`${env.apiUrl}/api/admin/accomplishments/${entry.id}/status`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({ status: statusName, adminNotes: `Marked ${statusName}` }),
            });
            assert.equal(stRes.status, 200);

            const delBlocked = await fetch(`${env.apiUrl}/api/accomplishments/${entry.id}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${user.token}` },
            });
            assert.equal(
                delBlocked.status,
                400,
                `Owner DELETE on ${statusName} accomplishment must return 400, got ${delBlocked.status}`
            );
        }
        assert.equal(fs.existsSync(verifiedDiskPath), true, 'Blocked DELETE must leave Verified attachment intact');
    });

    await t.test('C5. Contact phone sync updates Profile.phone ONLY when updateProfilePhone is checked', async () => {
        const user = fixtures.users.regularA;
        const getProfilePhone = async () => {
            const res = await fetch(`${env.apiUrl}/api/auth/me`, {
                headers: { Authorization: `Bearer ${user.token}` },
            });
            const me = await res.json();
            return me.profile?.phone;
        };

        const originalPhone = await getProfilePhone();
        assert.equal(originalPhone, '+63 917 000 1111');

        // Opt-OUT (false) -> Profile.phone unchanged
        {
            const f = new FormData();
            f.append('contactPhone', '+63 999 111 2222');
            f.append('updateProfilePhone', 'false');
            f.append('educationStatus', '1');
            f.append('publicationConsent', 'internal_only');
            f.append('entries', JSON.stringify([{ accomplishmentCategoryId: fixtures.categories['Other'], title: 'Phone Opt Out' }]));
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${user.token}` },
                body: f,
            });
            assert.equal(res.status, 201);
            assert.equal(await getProfilePhone(), originalPhone, 'Profile.phone must NOT change when updateProfilePhone=false');
        }

        // Opt-IN (true) -> Profile.phone updates
        {
            const newPhone = '+63 999 888 7777';
            const f = new FormData();
            f.append('contactPhone', newPhone);
            f.append('updateProfilePhone', 'true');
            f.append('educationStatus', '1');
            f.append('publicationConsent', 'internal_only');
            f.append('entries', JSON.stringify([{ accomplishmentCategoryId: fixtures.categories['Other'], title: 'Phone Opt In' }]));
            const res = await fetch(`${env.apiUrl}/api/accomplishments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${user.token}` },
                body: f,
            });
            assert.equal(res.status, 201);
            assert.equal(await getProfilePhone(), newPhone, 'Profile.phone MUST update when updateProfilePhone=true');
        }
    });

    await t.test('C6. Admin Users Board Profiling (/api/admin/users) strictly filters Verified accomplishments only', async () => {
        // Official user already has a Review Board Exam entry ("Civil Engineer Licensure Examination", rank 3) from C2
        const resBeforeVerify = await fetch(
            `${env.apiUrl}/api/admin/users?boardFilter=topnotchers&examKeyword=Civil+Engineer`,
            { headers: { Authorization: `Bearer ${adminToken}` } }
        );
        assert.equal(resBeforeVerify.status, 200);
        const beforeList = await resBeforeVerify.json();
        assert.equal(
            beforeList.some((u) => u.id === fixtures.users.official.id),
            false,
            'Unverified (Review) board topnotcher must NOT appear in /api/admin/users?boardFilter=topnotchers'
        );

        // Now verify the Official user's board exam entry
        const myAccs = await (
            await fetch(`${env.apiUrl}/api/accomplishments/me`, {
                headers: { Authorization: `Bearer ${fixtures.users.official.token}` },
            })
        ).json();
        const boardAcc = myAccs.find((a) => a.isBoardExam);
        assert.ok(boardAcc);

        const verifyRes = await fetch(`${env.apiUrl}/api/admin/accomplishments/${boardAcc.id}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ status: 'Verified' }),
        });
        assert.equal(verifyRes.status, 200);

        const resAfterVerify = await fetch(
            `${env.apiUrl}/api/admin/users?boardFilter=topnotchers&examKeyword=Civil+Engineer`,
            { headers: { Authorization: `Bearer ${adminToken}` } }
        );
        assert.equal(resAfterVerify.status, 200);
        const afterList = await resAfterVerify.json();
        assert.equal(
            afterList.some((u) => u.id === fixtures.users.official.id),
            true,
            'Verified board topnotcher MUST appear in /api/admin/users?boardFilter=topnotchers&examKeyword=Civil+Engineer'
        );
    });

    await t.test('C7. Hall of Fame Achievement idempotency across Approved -> Pending -> Approved cycling & re-saves', async () => {
        const officialUser = fixtures.users.official;
        const myAccs = await (
            await fetch(`${env.apiUrl}/api/accomplishments/me`, {
                headers: { Authorization: `Bearer ${officialUser.token}` },
            })
        ).json();
        const consentedAcc = myAccs.find((a) => a.publicationConsent === 'full_name');
        assert.ok(consentedAcc);

        const getUserStatAndAwards = async () => {
            const [stats, awards] = await Promise.all([
                fetch(`${env.apiUrl}/api/userStatistics/${officialUser.id}`).then((r) => r.json()),
                fetch(
                    `${env.apiUrl}/api/userAchievements?_where=${encodeURIComponent(
                        JSON.stringify({ userId: officialUser.id })
                    )}`
                ).then((r) => r.json()),
            ]);
            const hofAwards = awards.filter(
                (a) => a.achievement?.achievementCategory === 10002 && a.achievement?.achievementTier === 1
            );
            return { statCount: stats.achievements, hofAwardCount: hofAwards.length };
        };

        const before = await getUserStatAndAwards();
        assert.equal(before.hofAwardCount, 0);

        // 1. Create directly as Approved
        const createRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({
                title: 'M5 Idempotency Cycling Entry',
                content: 'UniqueTokenQuantumBridge for BM25 edge-case testing.',
                status: 'Approved',
                accomplishmentId: consentedAcc.id,
            }),
        });
        assert.equal(createRes.status, 201);
        const hof = await createRes.json();

        const afterFirst = await getUserStatAndAwards();
        assert.equal(afterFirst.hofAwardCount, 1);
        assert.equal(afterFirst.statCount, before.statCount + 1);

        // 2. Re-save Approved via PATCH
        const resave = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${hof.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({
                title: 'M5 Idempotency Cycling Entry Updated',
                content: 'UniqueTokenQuantumBridge updated content text for BM25.',
                status: 'Approved',
            }),
        });
        assert.equal(resave.status, 200);

        // 3. Cycle Approved -> Pending -> Approved
        const toPending = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${hof.id}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ status: 'Pending' }),
        });
        assert.equal(toPending.status, 200);

        const backToApproved = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${hof.id}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ status: 'Approved' }),
        });
        assert.equal(backToApproved.status, 200);

        const afterCycle = await getUserStatAndAwards();
        assert.equal(afterCycle.hofAwardCount, 1, 'Must never create duplicate Hall of Fame UserAchievement');
        assert.equal(afterCycle.statCount, before.statCount + 1, 'Must never double-increment UserStatistic.achievements');
    });

    await t.test('C8. FTS5 BM25 edge cases (empty, whitespace, 1-char, punctuation, operator injection, >200 chars, live create/edit/delete sync)', async () => {
        const edgeQueries = [
            '',
            '    ',
            'a',
            '*** "" ()',
            'OR NOT NEAR/5 ^title:foo',
            'x'.repeat(240),
        ];
        const unwrap = (body) => (Array.isArray(body) ? body : body?.data);

        for (const q of edgeQueries) {
            const res = await fetch(
                `${env.apiUrl}/api/admin/hall-of-fame?searchContent=${encodeURIComponent(q)}&_page=1&_per_page=20`,
                { headers: { Authorization: `Bearer ${adminToken}` } }
            );
            assert.equal(res.status, 200, `FTS5 query "${q.slice(0, 30)}" must return 200, got ${res.status}`);
            const body = await res.json();
            assert.ok(Array.isArray(unwrap(body)), 'Response should contain data array');
        }

        // Live create -> BM25 hit -> edit -> new token hit, old token miss -> delete -> removed from BM25 via halloffame_fts_ad
        const createRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({
                title: 'M5 Live FTS5 Sync Entry',
                content: 'AlphaZirconiumTurbine initial specification.',
                status: 'Approved',
            }),
        });
        assert.equal(createRes.status, 201);
        const created = await createRes.json();

        const hit1 = unwrap(
            await (
                await fetch(`${env.apiUrl}/api/admin/hall-of-fame?searchContent=AlphaZirconiumTurbine&_page=1&_per_page=20`, {
                    headers: { Authorization: `Bearer ${adminToken}` },
                })
            ).json()
        );
        assert.equal(hit1.some((x) => x.id === created.id), true, 'Newly created entry must immediately match BM25');

        const patchRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${created.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ content: 'BetaTitaniumCompressor revised specification.' }),
        });
        assert.equal(patchRes.status, 200);

        const hitNew = unwrap(
            await (
                await fetch(`${env.apiUrl}/api/admin/hall-of-fame?searchContent=BetaTitaniumCompressor&_page=1&_per_page=20`, {
                    headers: { Authorization: `Bearer ${adminToken}` },
                })
            ).json()
        );
        assert.equal(hitNew.some((x) => x.id === created.id), true, 'Edited entry must immediately match new BM25 token');

        const missOld = unwrap(
            await (
                await fetch(`${env.apiUrl}/api/admin/hall-of-fame?searchContent=AlphaZirconiumTurbine&_page=1&_per_page=20`, {
                    headers: { Authorization: `Bearer ${adminToken}` },
                })
            ).json()
        );
        assert.equal(missOld.some((x) => x.id === created.id), false, 'Edited entry must no longer match removed BM25 token');

        // Delete Hall of Fame row in isolated temp DB to exercise halloffame_fts_ad trigger, then verify BM25 removal over HTTP + FTS5 integrity
        assertNotRepoDb(env.tempDbPath);
        const deleteDb = new Database(env.tempDbPath);
        try {
            deleteDb.pragma('busy_timeout = 10000');
            const delInfo = deleteDb.prepare('DELETE FROM HallOfFame WHERE id = ?').run(created.id);
            assert.equal(delInfo.changes, 1, 'Expected 1 HallOfFame row deleted in temp DB');
            const ftsAfterDelete = deleteDb
                .prepare("SELECT id FROM HallOfFameFts WHERE HallOfFameFts MATCH 'BetaTitaniumCompressor'")
                .all();
            assert.equal(
                ftsAfterDelete.some((row) => row.id === created.id),
                false,
                'halloffame_fts_ad trigger must remove deleted HallOfFame entry from HallOfFameFts'
            );
            // Verify external-content FTS5 index consistency with backing HallOfFame table
            deleteDb.exec("INSERT INTO HallOfFameFts(HallOfFameFts) VALUES('integrity-check');");
        } finally {
            deleteDb.close();
        }

        const afterDeleteRes = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?searchContent=BetaTitaniumCompressor&_page=1&_per_page=20`,
            { headers: { Authorization: `Bearer ${adminToken}` } }
        );
        assert.equal(afterDeleteRes.status, 200);
        const afterDeleteBody = await afterDeleteRes.json();
        const afterDeleteItems = unwrap(afterDeleteBody);
        assert.equal(
            afterDeleteItems.some((x) => x.id === created.id),
            false,
            'Deleted Hall of Fame entry must no longer appear in BM25 HTTP search results'
        );
        assert.equal(afterDeleteItems.length, 0, 'Deleted unique token should return zero BM25 data items');
        assert.equal(afterDeleteBody.items, 0, 'BM25 items total count must reflect deleted entry removal');
    });

    await t.test('C9. Regression check: Achievement/UserAchievement, Bulletins, Admin Bulletins/Events, /api/upload & PRAGMA journal_mode = DELETE', async () => {
        const [achRes, userAchRes, bulRes, adminBulRes, adminEvtRes] = await Promise.all([
            fetch(`${env.apiUrl}/api/achievements`),
            fetch(`${env.apiUrl}/api/userAchievements?_per_page=5`),
            fetch(`${env.apiUrl}/api/bulletins?_per_page=5`),
            fetch(`${env.apiUrl}/api/admin/bulletins?_page=1&_per_page=5`, {
                headers: { Authorization: `Bearer ${adminToken}` },
            }),
            fetch(`${env.apiUrl}/api/admin/events?_page=1&_per_page=5`, {
                headers: { Authorization: `Bearer ${adminToken}` },
            }),
        ]);
        assert.equal(achRes.status, 200);
        assert.equal(userAchRes.status, 200);
        assert.equal(bulRes.status, 200);
        assert.equal(adminBulRes.status, 200);
        assert.equal(adminEvtRes.status, 200);

        // Existing /api/upload continues working
        const upForm = new FormData();
        upForm.append('image', new Blob([VALID_PNG_BUFFER], { type: 'image/png' }), 'regression-test.png');
        const upRes = await fetch(`${env.apiUrl}/api/upload`, { method: 'POST', body: upForm });
        assert.equal(upRes.status, 200);
        const upData = await upRes.json();
        assert.ok(upData.url && upData.url.startsWith('/uploads/upload-'));
        createdPublicUploads.add(path.join(REPO_ROOT, upData.url.replace(/^\/+/, '')));

        // PRAGMA journal_mode = DELETE remains untouched
        const db = new Database(env.tempDbPath, { readonly: true });
        try {
            const mode = db.pragma('journal_mode', { simple: true });
            assert.equal(String(mode).toLowerCase(), 'delete');
        } finally {
            db.close();
        }
    });
});
