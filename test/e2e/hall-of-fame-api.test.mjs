import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { REPO_ROOT, startTestEnv } from '../helpers/server.mjs';
import { getFirstAdmin, mintAdminToken } from '../helpers/auth.mjs';

function normalizeDbPath(targetPath) {
    let resolved = path.resolve(targetPath);
    if (fs.existsSync(resolved)) {
        try {
            resolved = fs.realpathSync.native(resolved);
        } catch {
            // fallback to path.resolve
        }
    }
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function assertNotRepoDb(dbPath) {
    const resolved = path.resolve(dbPath);
    const normalizedInput = normalizeDbPath(resolved);
    const normalizedRepoRootDb = normalizeDbPath(path.join(REPO_ROOT, 'dev.db'));
    const normalizedPrismaDevDb = normalizeDbPath(path.join(REPO_ROOT, 'prisma', 'dev.db'));
    if (normalizedInput === normalizedRepoRootDb || normalizedInput === normalizedPrismaDevDb) {
        throw new Error(`Refusing to mutate repository database: ${resolved}`);
    }
}

function getFirstActiveRegularUser(dbPath) {
    const db = new Database(dbPath, { readonly: true });
    try {
        const row = db.prepare(`
            SELECT u.id, ua.email
            FROM User u
            JOIN UserAuth ua ON ua.userId = u.id
            JOIN UserStatus us ON us.id = u.userStatusId
            WHERE us.statusName IN ('Regular', 'Official')
            ORDER BY u.id ASC
            LIMIT 1
        `).get();
        if (!row) {
            throw new Error(`No Regular/Official user found in ${dbPath}`);
        }
        return { id: String(row.id), email: String(row.email) };
    } finally {
        db.close();
    }
}

function seedTempHallOfFameFixtures(dbPath, { adminId, userId }) {
    assertNotRepoDb(dbPath);
    const db = new Database(dbPath);
    try {
        const statuses = db.prepare('SELECT id, statusName FROM ContentStatus').all();
        const statusByName = new Map(statuses.map(s => [s.statusName, s.id]));
        for (const reqStatus of ['Approved', 'Pending', 'Flagged', 'Rejected', 'Archived']) {
            assert.ok(statusByName.has(reqStatus), `Missing ContentStatus "${reqStatus}" in temp DB`);
        }

        const degrees = db.prepare('SELECT id, degreeAbbr FROM Degree').all();
        const degreeByAbbr = new Map(degrees.map(d => [d.degreeAbbr, d.id]));
        const bscpeId = degreeByAbbr.get('BSCpE');
        const bsceId = degreeByAbbr.get('BSCE');
        assert.ok(bscpeId && bsceId, 'Expected BSCpE and BSCE in Degree table');

        const accStatus = db.prepare("SELECT id FROM AccomplishmentStatus WHERE statusName = 'Verified' LIMIT 1").get()
            || db.prepare('SELECT id FROM AccomplishmentStatus LIMIT 1').get();
        const accCategory = db.prepare('SELECT id FROM AccomplishmentCategory LIMIT 1').get();
        assert.ok(accStatus && accCategory, 'Expected AccomplishmentStatus and AccomplishmentCategory rows');

        const accId = 'test-hof-acc-1';
        db.prepare(`
            INSERT INTO Accomplishment (
                id, userId, accomplishmentStatusId, accomplishmentCategoryId, submissionBatchId,
                title, details, submittedAt, reviewDate, adminId, adminNotes,
                contactPhone, educationStatus, publicationConsent, isBoardExam, examName, examYear, boardRank, boardRating,
                attachmentPath, attachmentOriginalName, attachmentMimeType, attachmentSize
            ) VALUES (
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?
            )
        `).run(
            accId, userId, accStatus.id, accCategory.id, 'test-hof-batch-1',
            'Private Accomplishment Title', 'Private details', '2026-05-01T08:00:00.000Z', '2026-05-02T08:00:00.000Z',
            adminId, 'SECRET_ACC_NOTE',
            '+639179998888', 'Graduated', 'full_name', 1, 'CE Board Exam', 2026, 1, 94.5,
            '/uploads/accomplishments/secret-cert.pdf', 'secret-cert.pdf', 'application/pdf', 12345
        );

        const rows = [
            {
                id: 'hof-approved-bscpe',
                adminId,
                adminNotes: 'HOF_ADMIN_NOTE_1',
                accomplishmentId: accId,
                contentStatusId: statusByName.get('Approved'),
                degreeId: bscpeId,
                createdAt: '2026-06-15T10:00:00.000Z',
                reviewDate: '2026-06-16T10:00:00.000Z',
                title: 'BSCpE Topnotcher Honor',
                readTimeMinutes: 4,
                content: 'Paragraph one.\n\nParagraph two.',
                bannerImage: '/uploads/hof-bscpe.jpg'
            },
            {
                id: 'hof-approved-bsce',
                adminId,
                adminNotes: 'HOF_ADMIN_NOTE_2',
                accomplishmentId: null,
                contentStatusId: statusByName.get('Approved'),
                degreeId: bsceId,
                createdAt: '2026-05-10T10:00:00.000Z',
                reviewDate: '2026-05-11T10:00:00.000Z',
                title: 'BSCE National Award',
                readTimeMinutes: 3,
                content: 'BSCE award narrative.',
                bannerImage: null
            },
            {
                id: 'hof-approved-sea',
                adminId,
                adminNotes: 'HOF_ADMIN_NOTE_SEA',
                accomplishmentId: null,
                contentStatusId: statusByName.get('Approved'),
                degreeId: null,
                createdAt: '2026-07-01T10:00:00.000Z',
                reviewDate: '2026-07-01T12:00:00.000Z',
                title: 'SEA Community Milestone',
                readTimeMinutes: 5,
                content: 'SEA-wide milestone narrative.',
                bannerImage: null
            },
            {
                id: 'hof-pending-bscpe',
                adminId,
                adminNotes: 'HOF_PENDING_NOTE',
                accomplishmentId: accId,
                contentStatusId: statusByName.get('Pending'),
                degreeId: bscpeId,
                createdAt: '2026-07-02T10:00:00.000Z',
                reviewDate: null,
                title: 'Pending BSCpE Feature',
                readTimeMinutes: 3,
                content: 'Pending content.',
                bannerImage: null
            },
            {
                id: 'hof-flagged-bsce',
                adminId,
                adminNotes: 'HOF_FLAGGED_NOTE',
                accomplishmentId: null,
                contentStatusId: statusByName.get('Flagged'),
                degreeId: bsceId,
                createdAt: '2026-07-03T10:00:00.000Z',
                reviewDate: null,
                title: 'Flagged BSCE Feature',
                readTimeMinutes: 3,
                content: 'Flagged content.',
                bannerImage: null
            },
            {
                id: 'hof-rejected-sea',
                adminId,
                adminNotes: 'HOF_REJECTED_NOTE',
                accomplishmentId: null,
                contentStatusId: statusByName.get('Rejected'),
                degreeId: null,
                createdAt: '2026-07-04T10:00:00.000Z',
                reviewDate: null,
                title: 'Rejected SEA Feature',
                readTimeMinutes: 3,
                content: 'Rejected content.',
                bannerImage: null
            },
            {
                id: 'hof-archived-sea',
                adminId,
                adminNotes: 'HOF_ARCHIVED_NOTE',
                accomplishmentId: accId,
                contentStatusId: statusByName.get('Archived'),
                degreeId: null,
                createdAt: '2026-07-05T10:00:00.000Z',
                reviewDate: null,
                title: 'Archived SEA Feature',
                readTimeMinutes: 3,
                content: 'Archived content.',
                bannerImage: null
            }
        ];

        const insertStmt = db.prepare(`
            INSERT INTO HallOfFame (
                id, adminId, adminNotes, accomplishmentId, contentStatusId, degreeId,
                createdAt, reviewDate, title, readTimeMinutes, content, bannerImage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const r of rows) {
            insertStmt.run(
                r.id, r.adminId, r.adminNotes, r.accomplishmentId, r.contentStatusId, r.degreeId,
                r.createdAt, r.reviewDate, r.title, r.readTimeMinutes, r.content, r.bannerImage
            );
        }

        return { bscpeId, bsceId, accId };
    } finally {
        db.close();
    }
}

function assertNoPrivateFields(item, { allowAdminNotes = false } = {}) {
    assert.equal('accomplishment' in item, false, 'accomplishment relation must never be exposed');
    assert.equal('accomplishmentId' in item, false, 'accomplishmentId must never be exposed');
    assert.equal('admin' in item, false, 'admin relation must never be exposed');
    assert.equal('adminId' in item, false, 'adminId must never be exposed');
    assert.equal('status' in item, false, 'status must be mapped to contentStatus');
    if (!allowAdminNotes) {
        assert.equal('adminNotes' in item, false, 'adminNotes must not be exposed outside admin preview');
    }
    const serialized = JSON.stringify(item);
    assert.equal(serialized.includes('+639179998888'), false, 'contactPhone PII leaked');
    assert.equal(serialized.includes('secret-cert.pdf'), false, 'attachmentPath/attachmentOriginalName PII leaked');
    assert.equal(serialized.includes('SECRET_ACC_NOTE'), false, 'Accomplishment adminNotes leaked');
    if (!allowAdminNotes) {
        assert.equal(serialized.includes('HOF_ADMIN_NOTE_1'), false, 'HallOfFame adminNotes leaked to public');
    }
}

let env;
let adminToken;
let userToken;
let fixtures;

before(async () => {
    env = await startTestEnv({ copyDb: true });
    const admin = getFirstAdmin(env.tempDbPath);
    adminToken = mintAdminToken({
        id: admin.id,
        username: admin.username,
        jwtSecret: env.jwtSecret,
    });
    const regularUser = getFirstActiveRegularUser(env.tempDbPath);
    userToken = jwt.sign(
        { id: regularUser.id, email: regularUser.email },
        env.jwtSecret,
        { expiresIn: '24h' }
    );
    fixtures = seedTempHallOfFameFixtures(env.tempDbPath, {
        adminId: admin.id,
        userId: regularUser.id,
    });
});

after(async () => {
    if (env) {
        await env.close();
    }
});

test('Hall of Fame Read-Only & Admin-Preview API', async (t) => {
    await t.test('rejects all write methods (POST, PATCH, PUT, DELETE) with 405 regardless of auth', async () => {
        const writeRequests = [
            { method: 'POST', path: '/api/hallOfFame', headers: {} },
            { method: 'POST', path: '/api/hallOfFame', headers: { Authorization: `Bearer ${userToken}` } },
            { method: 'POST', path: '/api/hallOfFame', headers: { Authorization: `Bearer ${adminToken}` } },
            { method: 'PATCH', path: '/api/hallOfFame/hof-approved-bscpe', headers: {} },
            { method: 'PATCH', path: '/api/hallOfFame/hof-approved-bscpe', headers: { Authorization: `Bearer ${adminToken}` } },
            { method: 'PUT', path: '/api/hallOfFame/hof-approved-bscpe', headers: {} },
            { method: 'DELETE', path: '/api/hallOfFame/hof-approved-bscpe', headers: {} },
            { method: 'DELETE', path: '/api/hallOfFame/hof-approved-bscpe', headers: { Authorization: `Bearer ${adminToken}` } },
        ];

        for (const reqSpec of writeRequests) {
            const res = await fetch(`${env.apiUrl}${reqSpec.path}`, {
                method: reqSpec.method,
                headers: {
                    'Content-Type': 'application/json',
                    ...reqSpec.headers,
                },
                body: reqSpec.method === 'DELETE' ? undefined : JSON.stringify({ title: 'Mutated' }),
            });
            assert.equal(res.status, 405, `Expected 405 for ${reqSpec.method} ${reqSpec.path}, got ${res.status}`);
            assert.equal(res.headers.get('allow'), 'GET, HEAD');
        }
    });

    await t.test('enforces Approved-only visibility and zero PII for guests and regular users', async () => {
        const calls = [
            { label: 'guest', url: `${env.apiUrl}/api/hallOfFame`, headers: {} },
            { label: 'regular user', url: `${env.apiUrl}/api/hallOfFame`, headers: { Authorization: `Bearer ${userToken}` } },
            { label: 'guest with preview=true', url: `${env.apiUrl}/api/hallOfFame?preview=true`, headers: {} },
            { label: 'regular user with preview=true', url: `${env.apiUrl}/api/hallOfFame?preview=true`, headers: { Authorization: `Bearer ${userToken}` } },
            {
                label: 'guest attempting Pending filter',
                url: `${env.apiUrl}/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ contentStatus: { statusName: 'Pending' } }))}`,
                headers: {},
            },
            {
                label: 'invalid token with preview=true',
                url: `${env.apiUrl}/api/hallOfFame?preview=true`,
                headers: { Authorization: 'Bearer invalid.jwt.token' },
            },
        ];

        for (const c of calls) {
            const res = await fetch(c.url, { headers: c.headers });
            assert.equal(res.status, 200, `${c.label} expected 200, got ${res.status}`);
            const data = await res.json();
            assert.ok(Array.isArray(data), `${c.label} expected array`);

            if (c.label.includes('Pending filter')) {
                assert.equal(data.length, 0, 'Pending filter by guest must return empty');
                continue;
            }

            assert.equal(data.length, 3, `${c.label} should only see the 3 Approved entries`);
            assert.deepEqual(
                data.map(item => item.id),
                ['hof-approved-sea', 'hof-approved-bscpe', 'hof-approved-bsce'],
                `${c.label} expected default -createdAt descending order`
            );
            for (const item of data) {
                assert.equal(item.contentStatus?.statusName, 'Approved');
                assertNoPrivateFields(item, { allowAdminNotes: false });
            }
        }
    });

    await t.test('GET /api/hallOfFame/:id enforces Approved-only for guests/users and returns 404 for non-Approved/Archived', async () => {
        const okRes = await fetch(`${env.apiUrl}/api/hallOfFame/hof-approved-bscpe`);
        assert.equal(okRes.status, 200);
        const okItem = await okRes.json();
        assert.equal(okItem.id, 'hof-approved-bscpe');
        assert.equal(okItem.contentStatus?.statusName, 'Approved');
        assert.equal(okItem.degree?.degreeAbbr, 'BSCpE');
        assertNoPrivateFields(okItem, { allowAdminNotes: false });

        const seaRes = await fetch(`${env.apiUrl}/api/hallOfFame/hof-approved-sea`);
        assert.equal(seaRes.status, 200);
        const seaItem = await seaRes.json();
        assert.equal(seaItem.degreeId, null);
        assert.equal(seaItem.degree, null);

        for (const hiddenId of ['hof-pending-bscpe', 'hof-flagged-bsce', 'hof-rejected-sea', 'hof-archived-sea', 'non-existent-id']) {
            const guestRes = await fetch(`${env.apiUrl}/api/hallOfFame/${hiddenId}`);
            assert.equal(guestRes.status, 404, `guest GET ${hiddenId} should be 404`);

            const userPreviewRes = await fetch(`${env.apiUrl}/api/hallOfFame/${hiddenId}?preview=true`, {
                headers: { Authorization: `Bearer ${userToken}` },
            });
            assert.equal(userPreviewRes.status, 404, `regular user preview GET ${hiddenId} should be 404`);
        }
    });

    await t.test('supports Admin preview (?preview=true & ?preview=1 via Bearer or cookie) excluding Archived and never leaking Accomplishment PII', async () => {
        // Admin WITHOUT preview=true gets public Approved-only view
        const nonPreviewRes = await fetch(`${env.apiUrl}/api/hallOfFame`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(nonPreviewRes.status, 200);
        const nonPreviewData = await nonPreviewRes.json();
        assert.equal(nonPreviewData.length, 3);
        for (const item of nonPreviewData) {
            assertNoPrivateFields(item, { allowAdminNotes: false });
        }

        // Admin WITH ?preview=true via Bearer
        const previewBearerRes = await fetch(`${env.apiUrl}/api/hallOfFame?preview=true`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(previewBearerRes.status, 200);
        assert.equal(previewBearerRes.headers.get('cache-control'), 'private, no-store');
        const previewData = await previewBearerRes.json();
        assert.equal(previewData.length, 6, 'Admin preview should see 6 non-Archived entries');
        assert.equal(previewData.some(i => i.id === 'hof-archived-sea'), false, 'Archived must be excluded');
        const pendingItem = previewData.find(i => i.id === 'hof-pending-bscpe');
        assert.ok(pendingItem);
        assert.equal(pendingItem.adminNotes, 'HOF_PENDING_NOTE');
        assert.equal(pendingItem.contentStatus?.statusName, 'Pending');
        for (const item of previewData) {
            assertNoPrivateFields(item, { allowAdminNotes: true });
        }

        // Admin WITH ?preview=1 via adminToken cookie
        const previewCookieRes = await fetch(`${env.apiUrl}/api/hallOfFame/hof-flagged-bsce?preview=1`, {
            headers: { Cookie: `adminToken=${adminToken}` },
        });
        assert.equal(previewCookieRes.status, 200);
        assert.equal(previewCookieRes.headers.get('cache-control'), 'private, no-store');
        const flaggedItem = await previewCookieRes.json();
        assert.equal(flaggedItem.contentStatus?.statusName, 'Flagged');
        assert.equal(flaggedItem.adminNotes, 'HOF_FLAGGED_NOTE');
        assertNoPrivateFields(flaggedItem, { allowAdminNotes: true });

        // Admin preview on Archived :id still returns 404
        const archivedRes = await fetch(`${env.apiUrl}/api/hallOfFame/hof-archived-sea?preview=true`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(archivedRes.status, 404);

        // Precedence: Bearer userToken + Cookie adminToken must NOT grant admin preview
        const mixedAuthRes = await fetch(`${env.apiUrl}/api/hallOfFame?preview=true`, {
            headers: {
                Authorization: `Bearer ${userToken}`,
                Cookie: `adminToken=${adminToken}`,
            },
        });
        assert.equal(mixedAuthRes.status, 200);
        const mixedData = await mixedAuthRes.json();
        assert.equal(mixedData.length, 3, 'Bearer userToken must override adminToken cookie');
        for (const item of mixedData) {
            assertNoPrivateFields(item, { allowAdminNotes: false });
        }

        // Empty Bearer header ("Bearer " / "Bearer") + Cookie adminToken must NOT grant admin preview
        for (const emptyAuthHeader of ['Bearer ', 'Bearer', 'Bearer null', 'Basic dXNlcjpwYXNz']) {
            const emptyBearerListRes = await fetch(`${env.apiUrl}/api/hallOfFame?preview=true`, {
                headers: {
                    Authorization: emptyAuthHeader,
                    Cookie: `adminToken=${adminToken}`,
                },
            });
            assert.equal(emptyBearerListRes.status, 200);
            const emptyBearerListData = await emptyBearerListRes.json();
            assert.equal(
                emptyBearerListData.length,
                3,
                `Authorization "${emptyAuthHeader}" must not fall back to adminToken cookie`
            );
            for (const item of emptyBearerListData) {
                assertNoPrivateFields(item, { allowAdminNotes: false });
            }

            const emptyBearerPendingRes = await fetch(`${env.apiUrl}/api/hallOfFame/hof-pending-bscpe?preview=true`, {
                headers: {
                    Authorization: emptyAuthHeader,
                    Cookie: `adminToken=${adminToken}`,
                },
            });
            assert.equal(
                emptyBearerPendingRes.status,
                404,
                `Authorization "${emptyAuthHeader}" must not allow Pending detail preview via cookie`
            );
        }
    });

    await t.test('isolates public feedCache from Admin preview responses and caches non-preview public requests', async () => {
        // 1. Public list caches MISS -> HIT
        const missRes = await fetch(`${env.apiUrl}/api/hallOfFame?_sort=-createdAt`);
        assert.equal(missRes.status, 200);
        assert.equal(missRes.headers.get('x-cache'), 'MISS');
        assert.match(missRes.headers.get('cache-control') || '', /^public, max-age=\d+/);

        const hitRes = await fetch(`${env.apiUrl}/api/hallOfFame?_sort=-createdAt`);
        assert.equal(hitRes.status, 200);
        assert.equal(hitRes.headers.get('x-cache'), 'HIT');

        // 2. Admin preview list then immediate Guest ?preview=true list
        const adminList = await fetch(`${env.apiUrl}/api/hallOfFame?preview=true`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(adminList.status, 200);
        assert.equal(adminList.headers.get('x-cache'), null);

        const guestPreviewList = await fetch(`${env.apiUrl}/api/hallOfFame?preview=true`);
        assert.equal(guestPreviewList.status, 200);
        assert.equal(guestPreviewList.headers.get('cache-control'), 'private, no-store');
        const guestListBody = await guestPreviewList.json();
        assert.equal(guestListBody.length, 3);
        for (const item of guestListBody) {
            assertNoPrivateFields(item, { allowAdminNotes: false });
        }

        // 3. Guest ?preview=true on Approved :id then immediate Admin ?preview=true on same :id
        const guestDetail = await fetch(`${env.apiUrl}/api/hallOfFame/hof-approved-bscpe?preview=true`);
        assert.equal(guestDetail.status, 200);
        const guestDetailBody = await guestDetail.json();
        assert.equal('adminNotes' in guestDetailBody, false);

        const adminDetail = await fetch(`${env.apiUrl}/api/hallOfFame/hof-approved-bscpe?preview=true`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(adminDetail.status, 200);
        const adminDetailBody = await adminDetail.json();
        assert.equal(adminDetailBody.adminNotes, 'HOF_ADMIN_NOTE_1');

        // 4. Admin ?preview=true on Pending :id then immediate Guest ?preview=true on same :id -> 404
        const adminPending = await fetch(`${env.apiUrl}/api/hallOfFame/hof-pending-bscpe?preview=true`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(adminPending.status, 200);

        const guestPending = await fetch(`${env.apiUrl}/api/hallOfFame/hof-pending-bscpe?preview=true`);
        assert.equal(guestPending.status, 404);
    });

    await t.test('rejects private relation/field filters, sorts, and includes with 403', async () => {
        const forbiddenUrls = [
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ accomplishment: { contactPhone: { contains: '63917' } } }))}`,
            `/api/hallOfFame?accomplishment.contactPhone=63917`,
            `/api/hallOfFame?accomplishment_id=${encodeURIComponent(fixtures.accId)}`,
            `/api/hallOfFame?admin.username=admin`,
            `/api/hallOfFame?admin_id=1`,
            `/api/hallOfFame?_sort=-accomplishment.submittedAt`,
            `/api/hallOfFame?_include=accomplishment`,
            `/api/hallOfFame?_include=admin`,
            `/api/hallOfFame?_embed=accomplishments`,
            `/api/hallOfFame?_expand=auth`,
            `/api/hallOfFame?notifications.id=1`,
            `/api/hallOfFame?adminNotes:contains=HOF`,
            `/api/hallOfFame?_sort=adminNotes`,
            `/api/hallOfFame/hof-approved-bscpe?_include=accomplishment`,
            `/api/hallOfFame/hof-approved-bscpe?_include=admin`,
            // Nested relation-traversal PII/moderation oracle probes
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ degree: { profiles: { some: { email: { contains: '@' } } } } }))}`,
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ status: { bulletins: { some: { author: { profile: { phone: { contains: '09' } } } } } } }))}`,
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ status: { events: { some: { id: '1' } } } }))}`,
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ status: { is: { bulletins: { some: { id: '1' } } } } }))}`,
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ degree: { is: { unknownRel: { some: { id: '1' } } } } }))}`,
            `/api/hallOfFame?degree.profiles.some.email:contains=@`,
            `/api/hallOfFame?status.events.id=1`,
            `/api/hallOfFame?_sort=degree.profiles._count`,
            `/api/hallOfFame?_sort=status.bulletins._count`,
            `/api/hallOfFame?_sort=degree._count`,
            `/api/hallOfFame/hof-approved-bscpe?_where=${encodeURIComponent(JSON.stringify({ degree: { profiles: { some: { email: { contains: '@' } } } } }))}`,
            `/api/hallOfFame/hof-approved-bscpe?_where=${encodeURIComponent(JSON.stringify({ status: { events: { some: { id: '1' } } } }))}`,
        ];

        for (const url of forbiddenUrls) {
            const res = await fetch(`${env.apiUrl}${url}`);
            assert.equal(res.status, 403, `Expected 403 for ${url}, got ${res.status}`);
        }
    });

    await t.test('blocks cross-endpoint HallOfFame/Accomplishment/Admin blind-oracle traversal on generic /api/:table with 403', async () => {
        const crossEndpointForbiddenUrls = [
            `/api/degrees?_where=${encodeURIComponent(JSON.stringify({ hallOfFame: { some: { accomplishment: { contactPhone: { contains: '63917' } } } } }))}`,
            `/api/degrees?_where=${encodeURIComponent(JSON.stringify({ hallOfFame: { some: { admin: { username: { contains: 'a' } } } } }))}`,
            `/api/degrees?_where=${encodeURIComponent(JSON.stringify({ hall_of_fame: { some: { id: 'hof-approved-bscpe' } } }))}`,
            `/api/contentStatuses?_where=${encodeURIComponent(JSON.stringify({ hallOfFame: { some: { adminNotes: { contains: 'HOF_PENDING_NOTE' } } } }))}`,
            `/api/degrees?_include=hallOfFame`,
            `/api/degrees?_embed=hallOfFame`,
            `/api/degrees?_expand=hall_of_fame`,
            `/api/degrees?hallOfFame.some.id=hof-approved-bscpe`,
            `/api/degrees?hall_of_fame.some.accomplishment.contactPhone:contains=63917`,
            `/api/degrees?_sort=hallOfFame._count`,
            `/api/degrees/${encodeURIComponent(fixtures.bscpeId)}?_include=hallOfFame`,
            `/api/contentStatuses?_include=hallOfFame`,
            `/api/bulletins?_include=admin`,
            `/api/bulletins?_where=${encodeURIComponent(JSON.stringify({ adminNotes: { contains: 'NOTE' } }))}`,
        ];

        for (const url of crossEndpointForbiddenUrls) {
            const res = await fetch(`${env.apiUrl}${url}`);
            assert.equal(res.status, 403, `Expected 403 for ${url}, got ${res.status}`);
        }

        // Legitimate generic /api/degrees and /api/contentStatuses queries still succeed
        const degreesOk = await fetch(`${env.apiUrl}/api/degrees?degreeAbbr=BSCpE`);
        assert.equal(degreesOk.status, 200);
        const degreesData = await degreesOk.json();
        assert.equal(degreesData.length, 1);
        assert.equal(degreesData[0].degreeAbbr, 'BSCpE');

        const statusesOk = await fetch(`${env.apiUrl}/api/contentStatuses?statusName=Approved`);
        assert.equal(statusesOk.status, 200);
        const statusesData = await statusesOk.json();
        assert.equal(statusesData.length, 1);
    });

    await t.test('supports filtering by Degree Program, SEA only (degreeId=null), createdAt range, title contains, sorting, and pagination', async () => {
        // Degree filter via _where.degree.degreeAbbr
        const byAbbrWhere = await fetch(
            `${env.apiUrl}/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ degree: { degreeAbbr: 'BSCpE' } }))}`
        );
        assert.equal(byAbbrWhere.status, 200);
        const abbrWhereBody = await byAbbrWhere.json();
        assert.deepEqual(abbrWhereBody.map(i => i.id), ['hof-approved-bscpe']);

        // Degree filter via flat degree.degreeAbbr
        const byAbbrFlat = await fetch(`${env.apiUrl}/api/hallOfFame?degree.degreeAbbr=BSCE`);
        assert.equal(byAbbrFlat.status, 200);
        assert.deepEqual((await byAbbrFlat.json()).map(i => i.id), ['hof-approved-bsce']);

        // Degree filter via degreeId
        const byDegreeId = await fetch(`${env.apiUrl}/api/hallOfFame?degreeId=${encodeURIComponent(fixtures.bscpeId)}`);
        assert.equal(byDegreeId.status, 200);
        assert.deepEqual((await byDegreeId.json()).map(i => i.id), ['hof-approved-bscpe']);

        // SEA only via _where={"degreeId":null}
        const seaWhere = await fetch(
            `${env.apiUrl}/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ degreeId: null }))}`
        );
        assert.equal(seaWhere.status, 200);
        assert.deepEqual((await seaWhere.json()).map(i => i.id), ['hof-approved-sea']);

        // SEA only via flat degreeId=null
        const seaFlat = await fetch(`${env.apiUrl}/api/hallOfFame?degreeId=null`);
        assert.equal(seaFlat.status, 200);
        assert.deepEqual((await seaFlat.json()).map(i => i.id), ['hof-approved-sea']);

        // Date range via _where
        const dateWhere = await fetch(
            `${env.apiUrl}/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({
                createdAt: { gte: '2026-06-01T00:00:00.000Z', lte: '2026-07-01T23:59:59.999Z' }
            }))}`
        );
        assert.equal(dateWhere.status, 200);
        assert.deepEqual((await dateWhere.json()).map(i => i.id), ['hof-approved-sea', 'hof-approved-bscpe']);

        // Date range via flat createdAt:gte & createdAt:lte
        const dateFlat = await fetch(
            `${env.apiUrl}/api/hallOfFame?createdAt:gte=2026-05-01T00:00:00.000Z&createdAt:lte=2026-06-20T00:00:00.000Z`
        );
        assert.equal(dateFlat.status, 200);
        assert.deepEqual((await dateFlat.json()).map(i => i.id), ['hof-approved-bscpe', 'hof-approved-bsce']);

        // Title contains via _where and flat
        const titleWhere = await fetch(
            `${env.apiUrl}/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ title: { contains: 'Topnotcher' } }))}`
        );
        assert.equal(titleWhere.status, 200);
        assert.deepEqual((await titleWhere.json()).map(i => i.id), ['hof-approved-bscpe']);

        const titleFlat = await fetch(`${env.apiUrl}/api/hallOfFame?title:contains=Milestone`);
        assert.equal(titleFlat.status, 200);
        assert.deepEqual((await titleFlat.json()).map(i => i.id), ['hof-approved-sea']);

        // Pagination: _page & _per_page
        const pagedRes = await fetch(`${env.apiUrl}/api/hallOfFame?_page=1&_per_page=2`);
        assert.equal(pagedRes.status, 200);
        const pagedBody = await pagedRes.json();
        assert.equal(pagedBody.first, 1);
        assert.equal(pagedBody.prev, null);
        assert.equal(pagedBody.next, 2);
        assert.equal(pagedBody.last, 2);
        assert.equal(pagedBody.pages, 2);
        assert.equal(pagedBody.items, 3);
        assert.equal(pagedBody.data.length, 2);

        // Pagination: _limit without _page
        const limitRes = await fetch(`${env.apiUrl}/api/hallOfFame?_limit=2`);
        assert.equal(limitRes.status, 200);
        const limitBody = await limitRes.json();
        assert.equal(limitBody.items, 3);
        assert.equal(limitBody.data.length, 2);

        // _include=none omits relations
        const scalarsRes = await fetch(`${env.apiUrl}/api/hallOfFame?_include=none&_limit=1`);
        assert.equal(scalarsRes.status, 200);
        const scalarsBody = await scalarsRes.json();
        assert.equal('contentStatus' in scalarsBody.data[0], false);
        assert.equal('degree' in scalarsBody.data[0], false);

        // Invalid pagination, unknown top-level fields/sorts, & _where JSON return 400 (not 403 or 500)
        for (const badUrl of [
            '/api/hallOfFame?_page=0&_per_page=2',
            '/api/hallOfFame?_page=1&_per_page=-1',
            '/api/hallOfFame?_limit=abc',
            '/api/hallOfFame?_where=not-json',
            '/api/hallOfFame?_where=[]',
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ title: 'a' }))}&_where=${encodeURIComponent(JSON.stringify({ title: 'b' }))}`,
            `/api/hallOfFame?_where=${encodeURIComponent(JSON.stringify({ unknownField: 'x' }))}`,
            '/api/hallOfFame?_sort=unknownField',
            '/api/hallOfFame?_sort=contentStatus.statusName',
            '/api/hallOfFame/hof-approved-bscpe?_where=not-json',
            '/api/hallOfFame/hof-approved-bscpe?_where=[]',
            `/api/hallOfFame/hof-approved-bscpe?_where=${encodeURIComponent(JSON.stringify({ title: 'a' }))}&_where=${encodeURIComponent(JSON.stringify({ title: 'b' }))}`,
        ]) {
            const badRes = await fetch(`${env.apiUrl}${badUrl}`);
            assert.equal(badRes.status, 400, `Expected 400 for ${badUrl}, got ${badRes.status}`);
        }
    });
});
