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

function getActiveUsers(dbPath, count = 3) {
    const db = new Database(dbPath, { readonly: true });
    try {
        const rows = db.prepare(`
            SELECT u.id, ua.email, p.userName
            FROM User u
            JOIN UserAuth ua ON ua.userId = u.id
            JOIN Profile p ON p.userId = u.id
            JOIN UserStatus us ON us.id = u.userStatusId
            WHERE us.statusName IN ('Regular', 'Official')
            ORDER BY u.id ASC
            LIMIT ?
        `).all(count);
        assert.ok(rows.length >= count, `Expected at least ${count} Regular/Official users in temp DB`);
        return rows.map((r) => ({ id: String(r.id), email: String(r.email), userName: String(r.userName) }));
    } finally {
        db.close();
    }
}

function seedTempAccomplishmentFixtures(dbPath, { adminId, users }) {
    assertNotRepoDb(dbPath);
    const db = new Database(dbPath);
    try {
        const degrees = db.prepare('SELECT id, degreeAbbr FROM Degree').all();
        const degreeByAbbr = new Map(degrees.map((d) => [d.degreeAbbr, d.id]));
        const bsceId = degreeByAbbr.get('BSCE');
        const bscpeId = degreeByAbbr.get('BSCpE');
        const bsmeId = degreeByAbbr.get('BSME');
        assert.ok(bsceId && bscpeId && bsmeId, 'Expected BSCE, BSCpE, and BSME degrees');

        const verifiedStatus = db.prepare("SELECT id FROM AccomplishmentStatus WHERE statusName = 'Verified' LIMIT 1").get();
        const reviewStatus = db.prepare("SELECT id FROM AccomplishmentStatus WHERE statusName = 'Review' LIMIT 1").get();
        const boardCat = db.prepare("SELECT id FROM AccomplishmentCategory WHERE categoryName LIKE '%Board%' LIMIT 1").get()
            || db.prepare('SELECT id FROM AccomplishmentCategory LIMIT 1').get();
        const researchCat = db.prepare("SELECT id FROM AccomplishmentCategory WHERE categoryName LIKE '%Research%' LIMIT 1").get()
            || boardCat;
        assert.ok(verifiedStatus && reviewStatus && boardCat, 'Expected AccomplishmentStatus and AccomplishmentCategory rows');

        // Clear any pre-existing HallOfFame or test accomplishments in temp DB copy for deterministic counts
        db.prepare('DELETE FROM HallOfFame').run();

        const insertAcc = db.prepare(`
            INSERT INTO Accomplishment (
                id, userId, accomplishmentStatusId, accomplishmentCategoryId, submissionBatchId,
                title, details, submittedAt, reviewDate, adminId, adminNotes,
                contactPhone, educationStatus, publicationConsent, isBoardExam, examName, examYear, boardRank, boardRating
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const accFullNameId = 'm4-acc-full-name-1';
        const accGeneralTermsId = 'm4-acc-general-terms-2';
        const accInternalOnlyId = 'm4-acc-internal-only-3';
        const accUserThreeFullNameId = 'm4-acc-full-name-user3';

        insertAcc.run(
            accFullNameId, users[0].id, verifiedStatus.id, boardCat.id, 'm4-batch-1',
            'Civil Engineering Board Top 2 Placer', 'Ranked 2nd nationwide', '2026-04-01T08:00:00.000Z',
            '2026-04-02T08:00:00.000Z', adminId, 'Verified PRC certificate',
            '+639171111111', '1', 'full_name', 1, 'CE Licensure Exam', 2026, 2, 93.85
        );
        insertAcc.run(
            accGeneralTermsId, users[1].id, reviewStatus.id, researchCat.id, 'm4-batch-2',
            'ASEAN Renewable Energy Research Grant', 'Awarded regional grant', '2026-04-03T08:00:00.000Z',
            null, null, null,
            '+639172222222', '2', 'general_terms', 0, null, null, null, null
        );
        insertAcc.run(
            accInternalOnlyId, users[0].id, verifiedStatus.id, boardCat.id, 'm4-batch-3',
            'Confidential Internal Salary Promotion', 'Internal records only', '2026-04-04T08:00:00.000Z',
            '2026-04-04T09:00:00.000Z', adminId, 'Do not publish',
            '+639173333333', '1', 'internal_only', 0, null, null, null, null
        );
        insertAcc.run(
            accUserThreeFullNameId, users[2].id, verifiedStatus.id, boardCat.id, 'm4-batch-4',
            'Mechanical Engineering National Innovator', 'Patent recipient', '2026-04-05T08:00:00.000Z',
            '2026-04-05T10:00:00.000Z', adminId, 'Verified patent',
            '+639174444444', '4', 'full_name', 0, null, null, null, null
        );

        return {
            bsceId,
            bscpeId,
            bsmeId,
            accFullNameId,
            accGeneralTermsId,
            accInternalOnlyId,
            accUserThreeFullNameId,
        };
    } finally {
        db.close();
    }
}

function deleteTempHallOfFameRow(dbPath, id) {
    assertNotRepoDb(dbPath);
    const db = new Database(dbPath);
    try {
        db.prepare('DELETE FROM HallOfFame WHERE id = ?').run(id);
    } finally {
        db.close();
    }
}

let env;
let admin;
let adminToken;
let users;
let userTokens;
let fixtures;

before(async () => {
    env = await startTestEnv({ copyDb: true });
    admin = getFirstAdmin(env.tempDbPath);
    assert.ok(admin, 'Expected at least one Admin row in copied temp DB');
    adminToken = mintAdminToken({ id: admin.id, username: admin.username, jwtSecret: env.jwtSecret });

    users = getActiveUsers(env.tempDbPath, 3);
    userTokens = users.map((u) => jwt.sign({ id: u.id, email: u.email, role: 'user' }, env.jwtSecret, { expiresIn: '1h' }));
    fixtures = seedTempAccomplishmentFixtures(env.tempDbPath, { adminId: admin.id, users });
});

after(async () => {
    if (env) {
        await env.close();
    }
});

test('Milestone 4 Admin Hall of Fame APIs: auth, CRUD, consent guard, FTS5 BM25 & achievement awarding', async (t) => {
    const adminHeaders = {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
    };
    const adminGetHeaders = { Authorization: `Bearer ${adminToken}` };

    await t.test('1. Auth & role enforcement across all 5 Milestone 4 admin routes (401 unauth, 403 user)', async () => {
        const routes = [
            ['GET', '/api/admin/accomplishments/consented'],
            ['GET', '/api/admin/hall-of-fame'],
            ['POST', '/api/admin/hall-of-fame'],
            ['PATCH', '/api/admin/hall-of-fame/nonexistent-id'],
            ['PUT', '/api/admin/hall-of-fame/nonexistent-id'],
            ['PATCH', '/api/admin/hall-of-fame/nonexistent-id/status'],
            ['POST', '/api/admin/hall-of-fame/nonexistent-id/status'],
            ['PUT', '/api/admin/hall-of-fame/nonexistent-id/status'],
        ];

        for (const [method, endpoint] of routes) {
            const unauth = await fetch(`${env.apiUrl}${endpoint}`, {
                method,
                headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
                body: method === 'GET' ? undefined : JSON.stringify({ status: 'Approved' }),
            });
            assert.equal(unauth.status, 401, `${method} ${endpoint} should require admin auth`);

            const userRes = await fetch(`${env.apiUrl}${endpoint}`, {
                method,
                headers: {
                    Authorization: `Bearer ${userTokens[0]}`,
                    ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
                },
                body: method === 'GET' ? undefined : JSON.stringify({ status: 'Approved' }),
            });
            assert.equal(userRes.status, 403, `${method} ${endpoint} should reject non-admin user with 403`);
        }
    });

    await t.test('2. Canonical Hall of Fame Achievement (category 10002, tier 1, Trophy) is seeded in GET /api/achievements', async () => {
        const res = await fetch(`${env.apiUrl}/api/achievements`);
        assert.equal(res.status, 200);
        const list = await res.json();
        const hofAch = list.find((a) => a.achievementCategory === 10002 && a.achievementTier === 1);
        assert.ok(hofAch, 'Expected canonical Hall of Fame Achievement (10002, tier 1) in /api/achievements');
        assert.equal(hofAch.achievementTitle, 'Hall of Fame');
        assert.equal(hofAch.achievementIcon, 'Trophy');
    });

    await t.test('3. GET /api/admin/accomplishments/consented excludes internal_only and supports search & pagination', async () => {
        const res = await fetch(`${env.apiUrl}/api/admin/accomplishments/consented`, { headers: adminGetHeaders });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-api-stub'), null, 'Real handler must not send X-API-Stub header');
        assert.equal(res.headers.get('cache-control'), 'private, no-store');
        const body = await res.json();
        assert.equal(body.stub, undefined);
        assert.ok(Array.isArray(body.data));
        assert.ok(body.items >= 3);

        const ids = body.data.map((item) => item.id);
        assert.ok(ids.includes(fixtures.accFullNameId), 'Should include full_name accomplishment');
        assert.ok(ids.includes(fixtures.accGeneralTermsId), 'Should include general_terms accomplishment');
        assert.ok(ids.includes(fixtures.accUserThreeFullNameId), 'Should include user 3 consented accomplishment');
        assert.ok(!ids.includes(fixtures.accInternalOnlyId), 'Must NEVER include internal_only accomplishment');

        // Verify lightweight summary hydration (no private fields like attachmentPath / contactPhone)
        const fullNameItem = body.data.find((i) => i.id === fixtures.accFullNameId);
        assert.equal(fullNameItem.user?.profile?.userName, users[0].userName);
        assert.equal(fullNameItem.attachmentPath, undefined);
        assert.equal(fullNameItem.contactPhone, undefined);

        // Search filter
        const searchRes = await fetch(`${env.apiUrl}/api/admin/accomplishments/consented?search=Renewable`, {
            headers: adminGetHeaders,
        });
        assert.equal(searchRes.status, 200);
        const searchJson = await searchRes.json();
        assert.equal(searchJson.items, 1);
        assert.equal(searchJson.data[0].id, fixtures.accGeneralTermsId);

        // Invalid pagination returns 400
        const badPage = await fetch(`${env.apiUrl}/api/admin/accomplishments/consented?_page=0&_per_page=10`, {
            headers: adminGetHeaders,
        });
        assert.equal(badPage.status, 400);
    });

    let createdSeaId;
    let createdBsceId;
    let createdBscpeId;
    let createdBsmeDirectApprovedId;

    await t.test('4. POST /api/admin/hall-of-fame validates payloads, enforces consent guard (400 on internal_only), creates entries & invalidates public cache', async () => {
        // Warm public /api/hallOfFame cache first
        const warm1 = await fetch(`${env.apiUrl}/api/hallOfFame`);
        assert.equal(warm1.status, 200);
        const warm2 = await fetch(`${env.apiUrl}/api/hallOfFame`);
        assert.equal(warm2.headers.get('x-cache'), 'HIT');

        // Reject internal_only accomplishment with 400
        const internalRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                title: 'Unauthorized Internal Feature',
                degreeId: null,
                content: 'This must be rejected because the accomplishment is internal_only.',
                status: 'Approved',
                accomplishmentId: fixtures.accInternalOnlyId,
            }),
        });
        assert.equal(internalRes.status, 400);
        const internalJson = await internalRes.json();
        assert.match(internalJson.error, /consent|internal_only/i);

        // Reject nonexistent accomplishment, invalid degreeId, invalid status, invalid readTimeMinutes, empty title
        const badPayloads = [
            { title: 'Bad Acc', content: 'Valid content body', accomplishmentId: 'does-not-exist' },
            { title: 'Bad Degree', content: 'Valid content body', degreeId: 'does-not-exist' },
            { title: 'Bad Status', content: 'Valid content body', status: 'For Review' },
            { title: 'Bad ReadTime', content: 'Valid content body', readTimeMinutes: 0 },
            { title: '   ', content: 'Valid content body' },
            { title: 'No Content', content: '   ' },
        ];
        for (const payload of badPayloads) {
            const badRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify(payload),
            });
            assert.equal(badRes.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
        }

        // Create Entry A: SEA-wide (degreeId: null), Pending, linked to full_name accomplishment (user 0)
        const seaRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                title: 'SEA Institutional Robotics Milestone',
                degreeId: null,
                readTimeMinutes: 4,
                content: 'Robotics innovation robotics leadership robotics excellence across Cebu engineering alumni.',
                status: 'Pending',
                adminNotes: 'Draft awaiting final editorial check',
                accomplishmentId: fixtures.accFullNameId,
            }),
        });
        assert.equal(seaRes.status, 201);
        assert.equal(seaRes.headers.get('x-api-stub'), null);
        const seaEntry = await seaRes.json();
        createdSeaId = seaEntry.id;
        assert.equal(seaEntry.degreeId, null);
        assert.equal(seaEntry.degree, null);
        assert.equal(seaEntry.status.statusName, 'Pending');
        assert.equal(seaEntry.contentStatus.statusName, 'Pending');
        assert.equal(seaEntry.admin.id, admin.id);
        assert.equal(seaEntry.accomplishment.id, fixtures.accFullNameId);
        assert.equal(seaEntry.accomplishment.user.profile.userName, users[0].userName);

        // Public feed cache should have been invalidated (X-Cache: MISS)
        const afterPostPublic = await fetch(`${env.apiUrl}/api/hallOfFame`);
        assert.equal(afterPostPublic.headers.get('x-cache'), 'MISS');

        // Create Entry B: BSCE, Approved, unlinked — mentions robotics once (lower BM25 score than Entry A)
        const bsceRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                title: 'BSCE Bridge Engineering Award',
                degreeId: fixtures.bsceId,
                readTimeMinutes: 3,
                content: 'Structural bridge resilience workshop with a robotics demonstration in Cebu.',
                status: 'Approved',
            }),
        });
        assert.equal(bsceRes.status, 201);
        createdBsceId = (await bsceRes.json()).id;

        // Create Entry C: BSCpE, Flagged — has "Robotics" ONLY in title, NOT in content (tests content-only FTS5 scoping)
        const bscpeRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                title: 'Robotics Title Only Entry',
                degreeId: fixtures.bscpeId,
                readTimeMinutes: 5,
                content: 'Quantum photonics semiconductor breakthrough led by alumni researchers in Peña lab.',
                status: 'Flagged',
            }),
        });
        assert.equal(bscpeRes.status, 201);
        createdBscpeId = (await bscpeRes.json()).id;

        // Verify newly created Approved BSCE entry is immediately visible on public GET /api/hallOfFame
        const pubRes = await fetch(`${env.apiUrl}/api/hallOfFame`);
        assert.equal(pubRes.status, 200);
        const pubRows = await pubRes.json();
        assert.ok(pubRows.some((r) => r.id === createdBsceId), 'Approved Hall of Fame entry should appear in public feed');
        assert.ok(!pubRows.some((r) => r.id === createdSeaId), 'Pending entry must not appear in public feed');
    });

    await t.test('5. GET /api/admin/hall-of-fame supports filtering, sorting, pagination & SQLite FTS5 BM25 content search', async () => {
        // Basic paginated fetch
        const allRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10`, {
            headers: adminGetHeaders,
        });
        assert.equal(allRes.status, 200);
        const allJson = await allRes.json();
        assert.equal(allJson.items, 3);
        assert.equal(allJson.data.length, 3);

        // For Review status filter (Pending + Flagged) with compound sort
        const reviewWhere = encodeURIComponent(JSON.stringify({ status: { statusName: { in: ['Flagged', 'Pending'] } } }));
        const reviewRes = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&_where=${reviewWhere}&_sort=status.statusName,-createdAt`,
            { headers: adminGetHeaders }
        );
        assert.equal(reviewRes.status, 200);
        const reviewJson = await reviewRes.json();
        assert.equal(reviewJson.items, 2);
        assert.equal(reviewJson.data[0].status.statusName, 'Flagged');
        assert.equal(reviewJson.data[1].status.statusName, 'Pending');

        // Sort by nullable degree.degreeAbbr (mix of SEA-wide degreeId: null and non-null degrees)
        const degreeSortAsc = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&_sort=degree.degreeAbbr`,
            { headers: adminGetHeaders }
        );
        assert.equal(degreeSortAsc.status, 200);
        const degreeSortAscJson = await degreeSortAsc.json();
        assert.equal(degreeSortAscJson.items, 3);

        const degreeSortDesc = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&_sort=-degree.degreeAbbr`,
            { headers: adminGetHeaders }
        );
        assert.equal(degreeSortDesc.status, 200);
        assert.equal((await degreeSortDesc.json()).items, 3);

        // SEA only filter (degreeId: null)
        const seaWhere = encodeURIComponent(JSON.stringify({ degreeId: null }));
        const seaRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_where=${seaWhere}`, { headers: adminGetHeaders });
        assert.equal(seaRes.status, 200);
        const seaRows = await seaRes.json();
        assert.equal(seaRows.length, 1);
        assert.equal(seaRows[0].id, createdSeaId);

        // Combined SEA only + BSCE OR filter
        const orWhere = encodeURIComponent(
            JSON.stringify({ OR: [{ degreeId: null }, { degree: { degreeAbbr: { in: ['BSCE'] } } }] })
        );
        const orRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&_where=${orWhere}`, {
            headers: adminGetHeaders,
        });
        assert.equal(orRes.status, 200);
        const orJson = await orRes.json();
        assert.equal(orJson.items, 2);

        // FTS5 BM25 content search: "robot" prefix should rank Entry A (3 occurrences) ABOVE Entry B (1 occurrence)
        // and EXCLUDE Entry C (which only has "Robotics" in title, not content!)
        const bm25Res = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=robot`,
            { headers: adminGetHeaders }
        );
        assert.equal(bm25Res.status, 200);
        const bm25Json = await bm25Res.json();
        assert.equal(bm25Json.items, 2, 'Content-only FTS5 match should exclude title-only Entry C');
        assert.deepEqual(
            bm25Json.data.map((r) => r.id),
            [createdSeaId, createdBsceId],
            'BM25 should rank Entry A (higher term frequency) ahead of Entry B'
        );

        // Multi-word + FTS5 operator injection safety: "robotics" OR * (leadership) -> safe ranked match
        const trickyQuery = encodeURIComponent('"robotics" OR * (leadership)');
        const trickyRes = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=${trickyQuery}`,
            { headers: adminGetHeaders }
        );
        assert.equal(trickyRes.status, 200);
        const trickyJson = await trickyRes.json();
        assert.equal(trickyJson.items, 1);
        assert.equal(trickyJson.data[0].id, createdSeaId);

        // Explicit _sort overrides BM25 relevance order
        const sortedBm25Res = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=robot&_sort=title`,
            { headers: adminGetHeaders }
        );
        assert.equal(sortedBm25Res.status, 200);
        const sortedBm25Json = await sortedBm25Res.json();
        assert.deepEqual(sortedBm25Json.data.map((r) => r.id), [createdBsceId, createdSeaId]);

        // Edge cases: empty / whitespace returns all rows; punctuation-only / operator-only returns 0 rows with 200; 1-char & >200 char & Unicode work cleanly
        const whitespaceRes = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=${encodeURIComponent('   ')}`,
            { headers: adminGetHeaders }
        );
        assert.equal(whitespaceRes.status, 200);
        assert.equal((await whitespaceRes.json()).items, 3);

        for (const noTokenQuery of ['*** "" ()', 'OR NOT NEAR/5', 'AND OR NOT NEAR']) {
            const emptyRes = await fetch(
                `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=${encodeURIComponent(noTokenQuery)}`,
                { headers: adminGetHeaders }
            );
            assert.equal(emptyRes.status, 200, `Query "${noTokenQuery}" must not error`);
            const emptyJson = await emptyRes.json();
            assert.equal(emptyJson.items, 0);
            assert.deepEqual(emptyJson.data, []);
        }

        const oneCharRes = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=q`,
            { headers: adminGetHeaders }
        );
        assert.equal(oneCharRes.status, 200);
        const oneCharJson = await oneCharRes.json();
        assert.equal(oneCharJson.items, 1);
        assert.equal(oneCharJson.data[0].id, createdBscpeId);

        const unicodeRes = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=${encodeURIComponent('Peña')}`,
            { headers: adminGetHeaders }
        );
        assert.equal(unicodeRes.status, 200);
        assert.equal((await unicodeRes.json()).data[0].id, createdBscpeId);

        const veryLongRes = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=${encodeURIComponent('z'.repeat(250))}`,
            { headers: adminGetHeaders }
        );
        assert.equal(veryLongRes.status, 200);
        assert.equal((await veryLongRes.json()).items, 0);

        // Malformed _where & invalid pagination return 400
        assert.equal(
            (await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_where=not-json`, { headers: adminGetHeaders })).status,
            400
        );
        assert.equal(
            (await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_page=-1&_per_page=10`, { headers: adminGetHeaders })).status,
            400
        );
    });

    await t.test('6. Hall of Fame Achievement awarding, UserStatistic.achievements increment, notifications & strict idempotency', async () => {
        // Check user 0's baseline achievements, stats, and notifications while Entry A is still Pending
        const getUserState = async (userId, userToken) => {
            const [achsRes, statsRes, notifsRes] = await Promise.all([
                fetch(`${env.apiUrl}/api/userAchievements?userId=${encodeURIComponent(userId)}`),
                fetch(`${env.apiUrl}/api/userStatistics?userId=${encodeURIComponent(userId)}`),
                fetch(`${env.apiUrl}/api/notifications`, { headers: { Authorization: `Bearer ${userToken}` } }),
            ]);
            assert.equal(achsRes.status, 200);
            assert.equal(statsRes.status, 200);
            assert.equal(notifsRes.status, 200);
            const achs = await achsRes.json();
            const stats = await statsRes.json();
            const notifs = await notifsRes.json();
            return {
                hofAchievements: achs.filter((a) => a.achievement?.achievementCategory === 10002),
                achievementsCount: stats[0]?.achievements ?? 0,
                hofNotifs: (Array.isArray(notifs) ? notifs : notifs.data || []).filter((n) =>
                    String(n.notificationMessage || '').includes('Hall of Fame')
                ),
            };
        };

        const beforeUser0 = await getUserState(users[0].id, userTokens[0]);
        assert.equal(beforeUser0.hofAchievements.length, 0, 'Pending Hall of Fame entry must NOT award achievement yet');

        // Transition Entry A (linked to user 0's full_name accomplishment) from Pending -> Approved via PATCH /status
        const approveRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdSeaId}/status`, {
            method: 'PATCH',
            headers: adminHeaders,
            body: JSON.stringify({ status: 'Approved', adminNotes: 'Approved for publication' }),
        });
        assert.equal(approveRes.status, 200);
        const approvedEntry = await approveRes.json();
        assert.equal(approvedEntry.status.statusName, 'Approved');
        assert.equal(approvedEntry.adminNotes, 'Approved for publication');

        const afterApproveUser0 = await getUserState(users[0].id, userTokens[0]);
        assert.equal(afterApproveUser0.hofAchievements.length, 1, 'Approving linked entry should award Hall of Fame achievement once');
        assert.equal(
            afterApproveUser0.achievementsCount,
            beforeUser0.achievementsCount + 1,
            'UserStatistic.achievements should increment by 1'
        );
        assert.equal(
            afterApproveUser0.hofNotifs.length,
            beforeUser0.hofNotifs.length + 1,
            'System notification should be created for the awarded alumnus'
        );

        // Idempotency check 1: Re-saving as Approved via PATCH /:id must NOT duplicate achievement or increment stats again
        const resaveRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdSeaId}`, {
            method: 'PATCH',
            headers: adminHeaders,
            body: JSON.stringify({
                content: 'Updated robotics innovation content with superconducting magnets breakthrough.',
                status: 'Approved',
            }),
        });
        assert.equal(resaveRes.status, 200);

        // Idempotency check 2: Cycling Approved -> Pending -> Approved via POST/PUT /status
        assert.equal(
            (await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdSeaId}/status`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({ status: 'Pending' }),
            })).status,
            200
        );
        assert.equal(
            (await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdSeaId}/status`, {
                method: 'PUT',
                headers: adminHeaders,
                body: JSON.stringify({ status: 'Approved', adminNotes: '' }),
            })).status,
            200
        );

        const afterCycleUser0 = await getUserState(users[0].id, userTokens[0]);
        assert.equal(afterCycleUser0.hofAchievements.length, 1, 'Must stay strictly 1 Hall of Fame UserAchievement');
        assert.equal(
            afterCycleUser0.achievementsCount,
            beforeUser0.achievementsCount + 1,
            'UserStatistic.achievements must not double-increment'
        );
        assert.equal(
            afterCycleUser0.hofNotifs.length,
            beforeUser0.hofNotifs.length + 1,
            'Must not send duplicate Hall of Fame notifications'
        );

        // Verify FTS5 UPDATE trigger reflected the new content ("superconducting") immediately
        const ftsAfterPatch = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=superconducting`,
            { headers: adminGetHeaders }
        );
        assert.equal(ftsAfterPatch.status, 200);
        const ftsAfterPatchJson = await ftsAfterPatch.json();
        assert.equal(ftsAfterPatchJson.items, 1);
        assert.equal(ftsAfterPatchJson.data[0].id, createdSeaId);

        // Direct creation as Approved with user 2's consented accomplishment awards atomically on POST
        const beforeUser2 = await getUserState(users[2].id, userTokens[2]);
        const directRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                title: 'BSME Direct Approved Patent Feature',
                degreeId: fixtures.bsmeId,
                content: 'Mechanical engineering patent approved directly into Hall of Fame.',
                status: 'Approved',
                accomplishmentId: fixtures.accUserThreeFullNameId,
            }),
        });
        assert.equal(directRes.status, 201);
        createdBsmeDirectApprovedId = (await directRes.json()).id;

        const afterUser2 = await getUserState(users[2].id, userTokens[2]);
        assert.equal(afterUser2.hofAchievements.length, beforeUser2.hofAchievements.length + 1);
        assert.equal(afterUser2.achievementsCount, beforeUser2.achievementsCount + 1);

        // Editing an already-Approved unlinked entry (Entry B) to link user 1's general_terms accomplishment awards atomically on PATCH
        const beforeUser1 = await getUserState(users[1].id, userTokens[1]);
        const linkOnPatchRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdBsceId}`, {
            method: 'PATCH',
            headers: adminHeaders,
            body: JSON.stringify({ accomplishmentId: fixtures.accGeneralTermsId }),
        });
        assert.equal(linkOnPatchRes.status, 200);
        const afterUser1 = await getUserState(users[1].id, userTokens[1]);
        assert.equal(afterUser1.hofAchievements.length, beforeUser1.hofAchievements.length + 1);
        assert.equal(afterUser1.achievementsCount, beforeUser1.achievementsCount + 1);
    });

    await t.test('7. PATCH/PUT error paths, unlinking, 404 handling & FTS5 DELETE trigger sync', async () => {
        // Reject internal_only accomplishment on PATCH
        const badLinkRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdBsceId}`, {
            method: 'PATCH',
            headers: adminHeaders,
            body: JSON.stringify({ accomplishmentId: fixtures.accInternalOnlyId }),
        });
        assert.equal(badLinkRes.status, 400);

        // Unlink accomplishment via PATCH accomplishmentId: null and switch degree to SEA-wide
        const unlinkRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdBsceId}`, {
            method: 'PATCH',
            headers: adminHeaders,
            body: JSON.stringify({ accomplishmentId: null, degreeId: null }),
        });
        assert.equal(unlinkRes.status, 200);
        const unlinked = await unlinkRes.json();
        assert.equal(unlinked.accomplishmentId, null);
        assert.equal(unlinked.accomplishment, null);
        assert.equal(unlinked.degreeId, null);
        assert.equal(unlinked.degree, null);

        // 404 on missing ID for PATCH, PUT, and /status; 400 on invalid status
        assert.equal(
            (await fetch(`${env.apiUrl}/api/admin/hall-of-fame/missing-hof-id`, {
                method: 'PATCH',
                headers: adminHeaders,
                body: JSON.stringify({ title: 'Does not exist' }),
            })).status,
            404
        );
        assert.equal(
            (await fetch(`${env.apiUrl}/api/admin/hall-of-fame/missing-hof-id/status`, {
                method: 'PATCH',
                headers: adminHeaders,
                body: JSON.stringify({ status: 'Approved' }),
            })).status,
            404
        );
        assert.equal(
            (await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${createdSeaId}/status`, {
                method: 'PATCH',
                headers: adminHeaders,
                body: JSON.stringify({ status: 'NotARealStatus' }),
            })).status,
            400
        );

        // Verify FTS5 AFTER DELETE trigger removes deleted row from BM25 results immediately
        const beforeDeleteFts = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=patent`,
            { headers: adminGetHeaders }
        );
        assert.equal(beforeDeleteFts.status, 200);
        assert.equal((await beforeDeleteFts.json()).items, 1);

        deleteTempHallOfFameRow(env.tempDbPath, createdBsmeDirectApprovedId);

        const afterDeleteFts = await fetch(
            `${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=10&searchContent=patent`,
            { headers: adminGetHeaders }
        );
        assert.equal(afterDeleteFts.status, 200);
        assert.equal((await afterDeleteFts.json()).items, 0, 'FTS5 AFTER DELETE trigger should remove deleted entry immediately');
    });

    await t.test('8. Hardening regressions: auth precedence, status coalescing, readTimeMinutes/bannerImage validation, _order & concurrent award upsert', async () => {
        // 8a. Authorization header precedence: malformed/empty Authorization must NOT fall back to adminToken cookie
        for (const badAuthHeader of ['Bearer ', 'Bearer null', 'Bearer undefined', 'Basic dGVzdDp0ZXN0']) {
            const authPrecRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
                headers: {
                    Authorization: badAuthHeader,
                    Cookie: `adminToken=${adminToken}`,
                },
            });
            assert.equal(
                authPrecRes.status,
                401,
                `Malformed header "${badAuthHeader}" with adminToken cookie must return 401 (never fall back to cookie)`
            );
        }

        // 8b. Empty contentStatusId must not shadow valid status; explicit empty/null/non-string status must return 400
        const coalescePost = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                title: 'Status Coalescing Verification',
                content: 'Testing that empty contentStatusId does not shadow status Approved.',
                contentStatusId: '',
                status: 'Approved',
                readTimeMinutes: '4',
                bannerImage: '/uploads/hof-valid-banner.png',
            }),
        });
        assert.equal(coalescePost.status, 201);
        const coalesceCreated = await coalescePost.json();
        assert.equal(coalesceCreated.status.statusName, 'Approved');
        assert.equal(coalesceCreated.readTimeMinutes, 4);
        assert.equal(coalesceCreated.bannerImage, '/uploads/hof-valid-banner.png');

        const coalesceStatusPatch = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${coalesceCreated.id}/status`, {
            method: 'PATCH',
            headers: adminHeaders,
            body: JSON.stringify({ contentStatusId: '', status: 'Pending' }),
        });
        assert.equal(coalesceStatusPatch.status, 200);
        assert.equal((await coalesceStatusPatch.json()).status.statusName, 'Pending');

        for (const badStatusBody of [{ status: '' }, { status: null }, { contentStatusId: '   ' }, { status: 123 }]) {
            const badPatch = await fetch(`${env.apiUrl}/api/admin/hall-of-fame/${coalesceCreated.id}`, {
                method: 'PATCH',
                headers: adminHeaders,
                body: JSON.stringify(badStatusBody),
            });
            assert.equal(badPatch.status, 400, `PATCH /:id with ${JSON.stringify(badStatusBody)} must return 400`);
        }

        // 8c. Reject boolean/array readTimeMinutes and unsafe bannerImage URLs (XSS/path traversal)
        for (const badReadTime of [true, false, [3], { value: 3 }]) {
            const badRtRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({ title: 'Bad RT', content: 'Body', readTimeMinutes: badReadTime }),
            });
            assert.equal(badRtRes.status, 400, `readTimeMinutes=${JSON.stringify(badReadTime)} must return 400`);
        }

        for (const badBanner of [
            'javascript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            '//evil.example/banner.png',
            '/uploads/../etc/passwd',
            '/private/secret.png',
        ]) {
            const badBannerRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({ title: 'Bad Banner', content: 'Body', bannerImage: badBanner }),
            });
            assert.equal(badBannerRes.status, 400, `Unsafe bannerImage "${badBanner}" must return 400`);
        }

        // 8d. _sort=title&_order=desc sorts descending
        const descOrderRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_sort=title&_order=desc`, {
            headers: adminGetHeaders,
        });
        assert.equal(descOrderRes.status, 200);
        const descRows = await descOrderRes.json();
        assert.ok(descRows.length >= 2);
        const descTitles = descRows.map((r) => r.title);
        const expectedDesc = [...descTitles].sort((a, b) => b.localeCompare(a));
        assert.deepEqual(descTitles, expectedDesc, '_sort=title&_order=desc should return descending order');

        // 8e. Concurrent parallel Approved POSTs for a user lacking UserStatistic row create strictly 1 UserAchievement & upsert UserStatistic
        assertNotRepoDb(env.tempDbPath);
        const db = new Database(env.tempDbPath);
        try {
            db.prepare('DELETE FROM UserAchievement WHERE userId = ?').run(users[2].id);
            db.prepare('DELETE FROM UserStatistic WHERE userId = ?').run(users[2].id);
        } finally {
            db.close();
        }

        const concurrentResponses = await Promise.all([1, 2, 3].map((idx) =>
            fetch(`${env.apiUrl}/api/admin/hall-of-fame`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({
                    title: `Concurrent Upsert Feature ${idx}`,
                    content: `Concurrent Hall of Fame approval payload ${idx}`,
                    status: 'Approved',
                    accomplishmentId: fixtures.accUserThreeFullNameId,
                }),
            })
        ));
        for (const r of concurrentResponses) {
            assert.equal(r.status, 201, 'Every concurrent Approved POST must succeed without 500');
        }

        const [u2AchsRes, u2StatsRes] = await Promise.all([
            fetch(`${env.apiUrl}/api/userAchievements?userId=${encodeURIComponent(users[2].id)}`),
            fetch(`${env.apiUrl}/api/userStatistics?userId=${encodeURIComponent(users[2].id)}`),
        ]);
        const u2Achs = await u2AchsRes.json();
        const u2Stats = await u2StatsRes.json();
        assert.equal(
            u2Achs.filter((a) => a.achievement?.achievementCategory === 10002).length,
            1,
            'Concurrent approvals must create strictly 1 Hall of Fame UserAchievement'
        );
        assert.equal(
            u2Stats[0]?.achievements,
            1,
            'Missing UserStatistic row must be upserted with achievements = 1'
        );
    });
});
