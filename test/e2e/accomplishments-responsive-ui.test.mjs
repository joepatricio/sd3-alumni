import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { startTestEnv, REPO_ROOT } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { getFirstAdmin, mintAdminToken, authenticateAdminPage } from '../helpers/auth.mjs';
import { checkDocumentOverflow } from '../helpers/layout.mjs';

let env;
let browser;
let adminToken;
let regularUser;
let fixtures;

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

function seedUiFixtures(dbPath, adminId) {
    assertNotRepoDb(dbPath);
    const db = new Database(dbPath);
    try {
        const userRow = db
            .prepare(
                `SELECT u.id, ua.email, p.userName
                 FROM User u
                 JOIN UserStatus us ON u.userStatusId = us.id
                 JOIN UserAuth ua ON ua.userId = u.id
                 JOIN Profile p ON p.userId = u.id
                 WHERE us.statusName = 'Regular'
                 LIMIT 1`
            )
            .get();
        assert.ok(userRow, 'Temp DB must contain at least one Regular user');

        const contentStatuses = Object.fromEntries(
            db.prepare('SELECT statusName, id FROM ContentStatus').all().map((r) => [r.statusName, r.id])
        );
        const degrees = Object.fromEntries(
            db.prepare('SELECT degreeAbbr, id FROM Degree').all().map((r) => [r.degreeAbbr, r.id])
        );
        const accStatuses = Object.fromEntries(
            db.prepare('SELECT statusName, id FROM AccomplishmentStatus').all().map((r) => [r.statusName, r.id])
        );
        const accCategories = Object.fromEntries(
            db.prepare('SELECT categoryName, id FROM AccomplishmentCategory').all().map((r) => [r.categoryName, r.id])
        );

        const nowIso = new Date().toISOString();

        // Seed 1 Accomplishment for UI visibility on /accomplishments & /admin/accomplishments
        db.prepare(
            `INSERT OR IGNORE INTO Accomplishment (
                id, userId, accomplishmentStatusId, accomplishmentCategoryId, submissionBatchId,
                title, details, submittedAt, contactPhone, educationStatus, publicationConsent,
                isBoardExam, examName, examYear, boardRank, boardRating
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
            'm5ui-acc-01',
            userRow.id,
            accStatuses['Verified'],
            accCategories['Board / Licensure Exam'],
            'm5ui-batch-01',
            'Top 3 Mechanical Engineer Board Passer',
            'Seeded for Milestone 5 responsive UI audit.',
            nowIso,
            '+63 917 555 1234',
            '1',
            'full_name',
            1,
            'Mechanical Engineer Licensure Examination',
            2025,
            3,
            92.1
        );

        // Seed Approved degree HoF entry, Approved SEA-wide HoF entry, and Pending HoF entry
        db.prepare(
            `INSERT OR IGNORE INTO HallOfFame (
                id, adminId, adminNotes, accomplishmentId, contentStatusId, degreeId,
                createdAt, reviewDate, title, readTimeMinutes, content, bannerImage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
            'm5ui-hof-bsme',
            adminId,
            null,
            'm5ui-acc-01',
            contentStatuses['Approved'],
            degrees['BSME'],
            nowIso,
            nowIso,
            'M5 UI Approved BSME Honoree',
            4,
            'Recognizing outstanding Mechanical Engineering licensure excellence.',
            null
        );

        db.prepare(
            `INSERT OR IGNORE INTO HallOfFame (
                id, adminId, adminNotes, accomplishmentId, contentStatusId, degreeId,
                createdAt, reviewDate, title, readTimeMinutes, content, bannerImage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
            'm5ui-hof-sea',
            adminId,
            null,
            null,
            contentStatuses['Approved'],
            null,
            nowIso,
            nowIso,
            'M5 UI Approved SEA-Wide Honoree',
            3,
            'Recognizing cross-department SEA Alumni leadership.',
            null
        );

        db.prepare(
            `INSERT OR IGNORE INTO HallOfFame (
                id, adminId, adminNotes, accomplishmentId, contentStatusId, degreeId,
                createdAt, reviewDate, title, readTimeMinutes, content, bannerImage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
            'm5ui-hof-pending',
            adminId,
            'Awaiting final dean verification note.',
            null,
            contentStatuses['Pending'],
            degrees['BSCE'],
            nowIso,
            null,
            'M5 UI Pending Draft Honoree',
            3,
            'Pending draft content for Admin preview check.',
            null
        );

        return {
            user: { id: userRow.id, email: userRow.email, name: userRow.userName },
            approvedDegreeId: 'm5ui-hof-bsme',
            approvedSeaId: 'm5ui-hof-sea',
            pendingId: 'm5ui-hof-pending',
        };
    } finally {
        db.close();
    }
}

async function authenticateUserPage(page, baseUrl, userToken, userObj) {
    const parsedUrl = new URL(baseUrl);
    await page.setCookie({
        name: 'token',
        value: userToken,
        domain: parsedUrl.hostname,
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
    });
    await page.evaluateOnNewDocument(
        (token, u) => {
            try {
                window.sessionStorage.setItem('token', token);
                window.sessionStorage.setItem('user', JSON.stringify(u));
            } catch {
                // ignore
            }
        },
        userToken,
        userObj
    );
}

before(async () => {
    env = await startTestEnv({ copyDb: true });
    const admin = getFirstAdmin(env.tempDbPath);
    adminToken = mintAdminToken({
        id: admin.id,
        username: admin.username,
        jwtSecret: env.jwtSecret,
    });
    fixtures = seedUiFixtures(env.tempDbPath, admin.id);
    regularUser = {
        ...fixtures.user,
        token: jwt.sign(
            { id: fixtures.user.id, email: fixtures.user.email, role: 'user' },
            env.jwtSecret,
            { expiresIn: '24h' }
        ),
    };
    browser = await launchBrowser();
});

after(async () => {
    if (browser) await browser.close();
    if (env) await env.close();
});

test('Milestone 5 QA Matrix — Section D: Responsive UI & Intentional Department Logo Fallback Audit', async (t) => {
    const VIEWPORTS = [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 375, height: 812 },
    ];

    await t.test('D1. /hall-of-fame & /hall-of-fame/:id render cleanly across desktop & mobile with graceful default logo fallback (empty images/logos/ is intentional)', async () => {
        for (const vp of VIEWPORTS) {
            const tracker = await createTrackedPage(browser, { viewport: { width: vp.width, height: vp.height } });
            try {
                await tracker.page.goto(`${env.baseUrl}/hall-of-fame`, {
                    waitUntil: 'domcontentloaded',
                    timeout: 60000,
                });
                await tracker.page.waitForFunction(
                    () => (document.body.innerText || '').includes('M5 UI Approved BSME Honoree'),
                    { timeout: 20000 }
                );

                // Switch to Headline view if toggle exists to verify DepartmentLogo fallback renders cleanly
                await tracker.page.evaluate(() => {
                    const btns = Array.from(document.querySelectorAll('button'));
                    const headlineBtn = btns.find((b) => /headline/i.test(b.textContent || ''));
                    if (headlineBtn) headlineBtn.click();
                });
                await new Promise((r) => setTimeout(r, 400));

                // Verify all DepartmentLogo images have fallen back cleanly (naturalWidth > 0)
                const logoStatus = await tracker.page.evaluate(() => {
                    const imgs = Array.from(document.querySelectorAll('img')).filter((img) =>
                        /logo|emblem|sea|bsme|department/i.test(img.alt || '')
                    );
                    return imgs.map((img) => ({
                        alt: img.alt,
                        src: img.currentSrc || img.src,
                        complete: img.complete,
                        naturalWidth: img.naturalWidth,
                    }));
                });
                assert.ok(logoStatus.length >= 1, `[${vp.name}] Expected logo img(s) on /hall-of-fame`);
                for (const img of logoStatus) {
                    assert.ok(
                        img.complete && img.naturalWidth > 0,
                        `[${vp.name}] Fallback logo should render with naturalWidth > 0: ${JSON.stringify(img)}`
                    );
                }

                const overflow = await checkDocumentOverflow(tracker.page);
                assert.equal(overflow.hasOverflow, false, `[${vp.name}] /hall-of-fame overflowed: ${JSON.stringify(overflow)}`);

                // Navigate to Approved Detail View
                await tracker.page.goto(`${env.baseUrl}/hall-of-fame/${fixtures.approvedDegreeId}`, {
                    waitUntil: 'domcontentloaded',
                    timeout: 60000,
                });
                await tracker.page.waitForFunction(
                    () => (document.body.innerText || '').includes('M5 UI Approved BSME Honoree'),
                    { timeout: 20000 }
                );
                const detailCheck = await tracker.page.evaluate(() => {
                    const text = document.body.innerText || '';
                    const hasCommentBox = Boolean(
                        document.querySelector('textarea[placeholder*="comment" i], input[placeholder*="comment" i]')
                    );
                    const imgs = Array.from(document.querySelectorAll('img')).filter((img) => img.complete && img.naturalWidth > 0);
                    return { hasCommentBox, loadedImgs: imgs.length, hasAttribution: /SEA Alumni Association/i.test(text) };
                });
                assert.equal(detailCheck.hasCommentBox, false, `[${vp.name}] Detail view must have zero comment UI`);
                assert.ok(detailCheck.loadedImgs >= 1, `[${vp.name}] Detail view SEA fallback logo must render`);
                assert.equal(detailCheck.hasAttribution, true);

                const detailOverflow = await checkDocumentOverflow(tracker.page);
                assert.equal(
                    detailOverflow.hasOverflow,
                    false,
                    `[${vp.name}] /hall-of-fame/:id overflowed: ${JSON.stringify(detailOverflow)}`
                );

                // Ignore expected 401 from guest /api/auth/me check and expected 404 from intentionally empty /images/logos/
                tracker.assertNoErrors({
                    allowStatuses: [401],
                    ignoreConsolePatterns: [
                        /images\/logos\//i,
                        /Failed to load resource.*404/i,
                        /Failed to load resource.*401/i,
                    ],
                });
            } finally {
                await tracker.page.close();
            }
        }
    });

    await t.test('D2. /accomplishments renders cleanly for Regular alumni across desktop & mobile with zero overflow', async () => {
        for (const vp of VIEWPORTS) {
            const tracker = await createTrackedPage(browser, { viewport: { width: vp.width, height: vp.height } });
            try {
                await authenticateUserPage(tracker.page, env.baseUrl, regularUser.token, {
                    id: regularUser.id,
                    email: regularUser.email,
                    name: regularUser.name,
                });
                await tracker.page.goto(`${env.baseUrl}/accomplishments`, {
                    waitUntil: 'domcontentloaded',
                    timeout: 60000,
                });
                await tracker.page.waitForFunction(
                    () => (document.body.innerText || '').includes('Top 3 Mechanical Engineer Board Passer'),
                    { timeout: 20000 }
                );

                const overflow = await checkDocumentOverflow(tracker.page);
                assert.equal(overflow.hasOverflow, false, `[${vp.name}] /accomplishments overflowed: ${JSON.stringify(overflow)}`);
                tracker.assertNoErrors();
            } finally {
                await tracker.page.close();
            }
        }
    });

    await t.test('D3. Admin pages (/admin/accomplishments, /admin/hall-of-fame, /admin/users, /admin/preview/hall-of-fame/:id) render cleanly across desktop & mobile', async () => {
        const adminRoutes = [
            { path: '/admin/accomplishments', marker: 'Top 3 Mechanical Engineer Board Passer' },
            { path: '/admin/hall-of-fame', marker: 'M5 UI Approved BSME Honoree' },
            { path: '/admin/users', marker: 'User Management' },
            { path: `/admin/preview/hall-of-fame/${fixtures.pendingId}`, marker: 'Awaiting final dean verification note.' },
        ];

        for (const vp of VIEWPORTS) {
            const tracker = await createTrackedPage(browser, { viewport: { width: vp.width, height: vp.height } });
            try {
                await authenticateAdminPage(tracker.page, env.baseUrl, adminToken);

                for (const route of adminRoutes) {
                    await tracker.page.goto(`${env.baseUrl}${route.path}`, {
                        waitUntil: 'domcontentloaded',
                        timeout: 60000,
                    });
                    await tracker.page.waitForFunction(
                        (expectedText) => (document.body.innerText || '').includes(expectedText),
                        { timeout: 25000 },
                        route.marker
                    );

                    const overflow = await checkDocumentOverflow(tracker.page);
                    assert.equal(
                        overflow.hasOverflow,
                        false,
                        `[${vp.name}] ${route.path} overflowed horizontally: ${JSON.stringify(overflow)}`
                    );
                }

                tracker.assertNoErrors({
                    ignoreConsolePatterns: [/images\/logos\//i, /Failed to load resource.*404/i],
                });
            } finally {
                await tracker.page.close();
            }
        }
    });
});
