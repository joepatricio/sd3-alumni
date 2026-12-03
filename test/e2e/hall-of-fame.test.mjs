import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { REPO_ROOT, startTestEnv } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { getFirstAdmin, mintAdminToken, authenticateAdminPage } from '../helpers/auth.mjs';

// Valid 1x1 transparent PNG for testing the intermediate /images/logos/sea.png fallback stage
const ONE_BY_ONE_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
);

let env;
let browser;
let admin;
let adminToken;
let activeUsers;
let restrictedUsers;
let sampleApprovedBulletinTitle;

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

function mintUserToken({ id, email, jwtSecret }) {
    return jwt.sign({ id, email }, jwtSecret, { expiresIn: '24h' });
}

async function authenticateUserPage(page, baseUrl, token) {
    const parsedUrl = new URL(baseUrl);
    await page.setCookie({
        name: 'token',
        value: token,
        domain: parsedUrl.hostname,
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
    });
}

function seedBrowserFixtures(dbPath, adminId) {
    assertNotRepoDb(dbPath);
    const db = new Database(dbPath);
    try {
        const statuses = db.prepare('SELECT id, statusName FROM ContentStatus').all();
        const statusByName = new Map(statuses.map((s) => [s.statusName, s.id]));
        for (const reqStatus of ['Approved', 'Pending', 'Flagged', 'Rejected', 'Archived']) {
            assert.ok(statusByName.has(reqStatus), `Missing ContentStatus "${reqStatus}" in temp DB`);
        }

        const degrees = db.prepare('SELECT id, degreeAbbr FROM Degree').all();
        const degreeByAbbr = new Map(degrees.map((d) => [d.degreeAbbr, d.id]));
        const bscpeId = degreeByAbbr.get('BSCpE');
        const bsceId = degreeByAbbr.get('BSCE');
        assert.ok(bscpeId && bsceId, 'Expected BSCpE and BSCE in Degree table');

        // Ensure we have distinct users for both active statuses (Regular, Official)
        // and all restricted statuses (Suspended, Banned, Pending, Deactivated)
        const userStatuses = db.prepare('SELECT id, statusName FROM UserStatus').all();
        const userStatusByName = new Map(userStatuses.map((s) => [s.statusName, s.id]));
        const allUsers = db.prepare(`
            SELECT u.id, ua.email, us.statusName
            FROM User u
            JOIN UserAuth ua ON ua.userId = u.id
            JOIN UserStatus us ON us.id = u.userStatusId
            ORDER BY u.id ASC
        `).all();

        const usedIds = new Set();
        const pickOrAssignStatus = (statusName) => {
            const existing = allUsers.find((u) => u.statusName === statusName && !usedIds.has(u.id));
            if (existing) {
                usedIds.add(existing.id);
                return { id: String(existing.id), email: String(existing.email) };
            }
            const statusId = userStatusByName.get(statusName);
            assert.ok(statusId, `Missing UserStatus "${statusName}" in temp DB`);
            const spare = allUsers.find((u) => !usedIds.has(u.id));
            assert.ok(spare, `Need a spare user in temp DB to test status "${statusName}"`);
            usedIds.add(spare.id);
            db.prepare('UPDATE User SET userStatusId = ? WHERE id = ?').run(statusId, spare.id);
            return { id: String(spare.id), email: String(spare.email) };
        };

        const activeMap = {
            Regular: pickOrAssignStatus('Regular'),
            Official: pickOrAssignStatus('Official'),
        };
        const restrictedMap = {};
        for (const statusName of ['Suspended', 'Banned', 'Pending', 'Deactivated']) {
            restrictedMap[statusName] = pickOrAssignStatus(statusName);
        }
        const foundActive = activeMap.Regular;

        // Seed an Accomplishment with private PII to ensure Hall of Fame UI never renders it
        const accStatus =
            db.prepare("SELECT id FROM AccomplishmentStatus WHERE statusName = 'Verified' LIMIT 1").get() ||
            db.prepare('SELECT id FROM AccomplishmentStatus LIMIT 1').get();
        const accCategory = db.prepare('SELECT id FROM AccomplishmentCategory LIMIT 1').get();
        assert.ok(accStatus && accCategory, 'Expected AccomplishmentStatus and AccomplishmentCategory rows');

        const accId = 'e2e-hof-acc-1';
        db.prepare('DELETE FROM HallOfFame').run();
        db.prepare('DELETE FROM Accomplishment WHERE id = ?').run(accId);
        db.prepare(`
            INSERT INTO Accomplishment (
                id, userId, accomplishmentStatusId, accomplishmentCategoryId, submissionBatchId,
                title, details, submittedAt, reviewDate, adminId, adminNotes,
                contactPhone, educationStatus, publicationConsent, isBoardExam, examName, examYear, boardRank, boardRating,
                attachmentPath, attachmentOriginalName, attachmentMimeType, attachmentSize
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            accId, foundActive.id, accStatus.id, accCategory.id, 'e2e-hof-batch-1',
            'Private E2E Accomplishment', 'Private details', '2026-05-01T08:00:00.000Z', '2026-05-02T08:00:00.000Z',
            adminId, 'SECRET_E2E_ACC_NOTE',
            '+639179998877', 'Graduated', 'full_name', 1, 'CpE Board Exam', 2026, 1, 95.2,
            '/uploads/accomplishments/secret-e2e-cert.pdf', 'secret-e2e-cert.pdf', 'application/pdf', 2048
        );

        const hofRows = [
            {
                id: 'e2e-hof-approved-bscpe',
                adminId,
                adminNotes: 'E2E_HOF_ADMIN_NOTE_APPROVED',
                accomplishmentId: accId,
                contentStatusId: statusByName.get('Approved'),
                degreeId: bscpeId,
                createdAt: '2026-06-15T10:00:00.000Z',
                reviewDate: '2026-06-16T10:00:00.000Z',
                title: 'BSCpE Topnotcher Honor',
                readTimeMinutes: 4,
                content: 'First paragraph celebrating our BSCpE honoree.\n\nSecond paragraph detailing the milestone.',
                bannerImage: '/images/bulletin-success.jpg',
            },
            {
                id: 'e2e-hof-approved-bsce',
                adminId,
                adminNotes: null,
                accomplishmentId: null,
                contentStatusId: statusByName.get('Approved'),
                degreeId: bsceId,
                createdAt: '2026-05-10T10:00:00.000Z',
                reviewDate: '2026-05-11T10:00:00.000Z',
                title: 'BSCE National Award',
                readTimeMinutes: 3,
                content: 'BSCE award narrative.',
                bannerImage: null,
            },
            {
                id: 'e2e-hof-approved-sea',
                adminId,
                adminNotes: null,
                accomplishmentId: null,
                contentStatusId: statusByName.get('Approved'),
                degreeId: null,
                createdAt: '2026-07-01T10:00:00.000Z',
                reviewDate: '2026-07-01T12:00:00.000Z',
                title: 'SEA Community Milestone',
                readTimeMinutes: 5,
                content: 'SEA-wide milestone narrative.',
                bannerImage: null,
            },
            {
                id: 'e2e-hof-pending-bscpe',
                adminId,
                adminNotes: 'E2E_HOF_PENDING_NOTE',
                accomplishmentId: accId,
                contentStatusId: statusByName.get('Pending'),
                degreeId: bscpeId,
                createdAt: '2026-07-02T10:00:00.000Z',
                reviewDate: null,
                title: 'Pending BSCpE Feature',
                readTimeMinutes: 3,
                content: 'Pending content for admin preview.',
                bannerImage: null,
            },
            {
                id: 'e2e-hof-flagged-bsce',
                adminId,
                adminNotes: 'E2E_HOF_FLAGGED_NOTE',
                accomplishmentId: null,
                contentStatusId: statusByName.get('Flagged'),
                degreeId: bsceId,
                createdAt: '2026-07-03T10:00:00.000Z',
                reviewDate: null,
                title: 'Flagged BSCE Feature',
                readTimeMinutes: 3,
                content: 'Flagged content for admin preview.',
                bannerImage: null,
            },
            {
                id: 'e2e-hof-rejected-sea',
                adminId,
                adminNotes: 'E2E_HOF_REJECTED_NOTE',
                accomplishmentId: null,
                contentStatusId: statusByName.get('Rejected'),
                degreeId: null,
                createdAt: '2026-07-04T10:00:00.000Z',
                reviewDate: null,
                title: 'Rejected SEA Feature',
                readTimeMinutes: 3,
                content: 'Rejected content.',
                bannerImage: null,
            },
            {
                id: 'e2e-hof-archived-sea',
                adminId,
                adminNotes: 'E2E_HOF_ARCHIVED_NOTE',
                accomplishmentId: accId,
                contentStatusId: statusByName.get('Archived'),
                degreeId: null,
                createdAt: '2026-07-05T10:00:00.000Z',
                reviewDate: null,
                title: 'Archived SEA Feature',
                readTimeMinutes: 3,
                content: 'Archived content.',
                bannerImage: null,
            },
        ];

        const insertHof = db.prepare(`
            INSERT INTO HallOfFame (
                id, adminId, adminNotes, accomplishmentId, contentStatusId, degreeId,
                createdAt, reviewDate, title, readTimeMinutes, content, bannerImage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const row of hofRows) {
            insertHof.run(
                row.id, row.adminId, row.adminNotes, row.accomplishmentId,
                row.contentStatusId, row.degreeId, row.createdAt, row.reviewDate,
                row.title, row.readTimeMinutes, row.content, row.bannerImage
            );
        }

        // Seed a distinctive Approved bulletin so Bulletin title search is deterministic
        const bulletinCat = db.prepare('SELECT id FROM BulletinCategory LIMIT 1').get();
        assert.ok(bulletinCat, 'Expected at least one BulletinCategory in temp DB');
        const distinctiveBulletinTitle = 'Quantum Robotics Alumni Colloquium 2026';
        db.prepare(`
            INSERT INTO Bulletin (
                id, adminId, authorId, adminNotes, contentStatusId, bulletinCategoryId,
                bulletinDate, reviewDate, title, readTimeMinutes, content, bulletinImage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            'e2e-bulletin-search-target',
            adminId,
            foundActive.id,
            null,
            statusByName.get('Approved'),
            bulletinCat.id,
            '2026-06-20T09:00:00.000Z',
            '2026-06-20T10:00:00.000Z',
            distinctiveBulletinTitle,
            3,
            'Targeted E2E bulletin content for title search verification.',
            '/images/bulletin-image.jpg'
        );

        return {
            activeUsers: activeMap,
            restrictedUsers: restrictedMap,
            sampleApprovedBulletinTitle: distinctiveBulletinTitle,
        };
    } finally {
        db.close();
    }
}

async function clickHandleFromEvaluate(page, findFn, ...args) {
    const handle = await page.evaluateHandle(findFn, ...args);
    const el = handle.asElement();
    if (!el) {
        await handle.dispose();
        return false;
    }
    await el.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await el.click();
    await handle.dispose();
    return true;
}

async function clickButtonByText(page, text) {
    const clicked = await clickHandleFromEvaluate(
        page,
        (targetText) => {
            const btns = Array.from(document.querySelectorAll('button'));
            return btns.find((b) => (b.textContent || '').trim() === targetText) || null;
        },
        text
    );
    assert.ok(clicked, `Button "${text}" should exist`);
}

async function selectRadixOption(page, triggerSelector, optionTextSubstring) {
    await page.waitForSelector(triggerSelector, { timeout: 10000 });
    await page.click(triggerSelector);
    await page.waitForSelector('[role="listbox"] [role="option"]', { timeout: 5000 });
    const clicked = await clickHandleFromEvaluate(
        page,
        (sub) => {
            const opts = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]'));
            return opts.find((o) => (o.textContent || '').includes(sub)) || null;
        },
        optionTextSubstring
    );
    assert.ok(clicked, `Radix option containing "${optionTextSubstring}" should exist`);
    await page.waitForFunction(() => !document.querySelector('[role="listbox"]'), { timeout: 5000 });
}

async function setInputValue(page, selector, value) {
    await page.waitForSelector(selector, { timeout: 10000 });
    await page.evaluate(
        (sel, val) => {
            const input = document.querySelector(sel);
            if (!input) throw new Error(`Input not found: ${sel}`);
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(input, val);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
        },
        selector,
        value
    );
}

async function waitForApiGet(page, pathFragment, triggerFn) {
    const responsePromise = page.waitForResponse(
        (res) => res.request().method() === 'GET' && res.url().includes(pathFragment),
        { timeout: 15000 }
    );
    await triggerFn();
    const res = await responsePromise;
    return { url: res.url(), status: res.status() };
}

before(async () => {
    env = await startTestEnv({ copyDb: true });
    admin = getFirstAdmin(env.tempDbPath);
    adminToken = mintAdminToken({
        id: admin.id,
        username: admin.username,
        jwtSecret: env.jwtSecret,
    });
    const seeded = seedBrowserFixtures(env.tempDbPath, admin.id);
    activeUsers = seeded.activeUsers;
    restrictedUsers = seeded.restrictedUsers;
    sampleApprovedBulletinTitle = seeded.sampleApprovedBulletinTitle;
    browser = await launchBrowser();
});

after(async () => {
    if (browser) {
        await browser.close();
    }
    if (env) {
        await env.close();
    }
});

test('Guest /hall-of-fame: Approved-only feed, Article/Headline views, DepartmentLogo fallback, Degree/SEA/Date/Title filters, sessionStorage persistence & reset', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    const logoRequests = [];
    page.on('request', (req) => {
        const url = req.url();
        if (url.includes('/images/logos/')) {
            logoRequests.push(new URL(url).pathname);
        }
    });

    try {
        await page.goto(`${env.baseUrl}/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('BSCpE Topnotcher Honor'),
            { timeout: 20000 }
        );

        // Guest access stays on /hall-of-fame (no login redirect)
        assert.equal(new URL(page.url()).pathname, '/hall-of-fame');

        const initialText = await page.evaluate(() => document.body.textContent || '');
        assert.ok(initialText.includes('BSCpE Topnotcher Honor'), 'Approved BSCpE entry should render');
        assert.ok(initialText.includes('BSCE National Award'), 'Approved BSCE entry should render');
        assert.ok(initialText.includes('SEA Community Milestone'), 'Approved SEA entry should render');
        assert.ok(!initialText.includes('Pending BSCpE Feature'), 'Pending entry must not render for guest');
        assert.ok(!initialText.includes('Flagged BSCE Feature'), 'Flagged entry must not render for guest');
        assert.ok(!initialText.includes('Rejected SEA Feature'), 'Rejected entry must not render for guest');
        assert.ok(!initialText.includes('Archived SEA Feature'), 'Archived entry must not render for guest');

        // Guest sees Submit Accomplishment CTA (routes to login via /accomplishments), and sidebar must NOT have Scope filter
        const guestChecks = await page.evaluate(() => ({
            hasSubmitBtn: Boolean(document.querySelector('a[href="/accomplishments"]')),
            hasScopeText: (document.body.textContent || '').includes('Official posts only'),
            hasAdminAttribution: (document.body.textContent || '').includes('SEA Alumni Association Admins'),
            bannerImgLoaded: Array.from(document.querySelectorAll('img')).some(
                (img) => img.getAttribute('alt') === 'BSCpE Topnotcher Honor' && img.complete && img.naturalWidth > 0
            ),
        }));
        assert.equal(guestChecks.hasSubmitBtn, true, 'Submit Accomplishment CTA should be visible for guests');
        assert.equal(guestChecks.hasScopeText, false, 'Hall of Fame sidebar must not have Scope filter');
        assert.equal(guestChecks.hasAdminAttribution, true, 'Article view should show SEA Alumni Association Admins');

        // Wait briefly for banner image + fallback logos to finish loading
        await page.waitForFunction(
            () => {
                const imgs = Array.from(document.querySelectorAll('img')).filter((img) =>
                    (img.getAttribute('alt') || '').includes('SEA Alumni Association Admins')
                );
                return imgs.length === 3 && imgs.every((img) => img.complete && img.naturalWidth > 0);
            },
            { timeout: 10000 }
        );

        // Switch to Headline view and verify DepartmentLogo 3-stage fallback (department -> sea -> usjr-logo.png)
        logoRequests.length = 0;
        await clickButtonByText(page, 'Headline view');
        await page.waitForFunction(
            () => {
                const logos = Array.from(document.querySelectorAll('img')).filter((img) =>
                    (img.getAttribute('alt') || '').endsWith('logo')
                );
                return (
                    logos.length === 3 &&
                    logos.every((img) => img.complete && img.naturalWidth > 0 && img.src.includes('usjr-logo'))
                );
            },
            { timeout: 10000 }
        );

        assert.ok(logoRequests.includes('/images/logos/bscpe.png'), 'Headline view should attempt BSCpE logo');
        assert.ok(logoRequests.includes('/images/logos/bsce.png'), 'Headline view should attempt BSCE logo');
        assert.ok(logoRequests.includes('/images/logos/sea.png'), 'Headline view should attempt SEA logo fallback');
        assert.ok(logoRequests.length <= 10, `DepartmentLogo must not loop infinitely (got ${logoRequests.length} requests)`);

        // Degree Program filter: SEA only -> BSCpE -> All Programs
        const seaRes = await waitForApiGet(page, '/api/hallOfFame', async () => {
            await selectRadixOption(page, 'button[aria-label="Degree Program"]', 'SEA only');
        });
        assert.ok(seaRes.status === 200 || seaRes.status === 304);
        await page.waitForFunction(
            () => {
                const text = document.body.textContent || '';
                return text.includes('SEA Community Milestone') && !text.includes('BSCpE Topnotcher Honor');
            },
            { timeout: 10000 }
        );

        const bscpeRes = await waitForApiGet(page, '/api/hallOfFame', async () => {
            await selectRadixOption(page, 'button[aria-label="Degree Program"]', 'BSCpE');
        });
        assert.ok(bscpeRes.status === 200 || bscpeRes.status === 304);
        await page.waitForFunction(
            () => {
                const text = document.body.textContent || '';
                return text.includes('BSCpE Topnotcher Honor') && !text.includes('SEA Community Milestone');
            },
            { timeout: 10000 }
        );

        await waitForApiGet(page, '/api/hallOfFame', async () => {
            await selectRadixOption(page, 'button[aria-label="Degree Program"]', 'All Programs');
        });
        await page.waitForFunction(
            () => {
                const text = document.body.textContent || '';
                return text.includes('BSCpE Topnotcher Honor') && text.includes('BSCE National Award') && text.includes('SEA Community Milestone');
            },
            { timeout: 10000 }
        );

        // Date Range filter: June 2026 only -> matches BSCpE Topnotcher Honor (2026-06-15)
        const dateInputs = await page.$$('input[type="date"]');
        assert.equal(dateInputs.length, 2, 'Expected From and To date inputs');
        await waitForApiGet(page, '/api/hallOfFame', async () => {
            await page.evaluate(() => {
                const inputs = document.querySelectorAll('input[type="date"]');
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                setter.call(inputs[0], '2026-06-01');
                inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
                inputs[0].dispatchEvent(new Event('change', { bubbles: true }));
                setter.call(inputs[1], '2026-06-30');
                inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
                inputs[1].dispatchEvent(new Event('change', { bubbles: true }));
            });
        });
        await page.waitForFunction(
            () => {
                const text = document.body.textContent || '';
                return text.includes('BSCpE Topnotcher Honor') && !text.includes('BSCE National Award') && !text.includes('SEA Community Milestone');
            },
            { timeout: 10000 }
        );

        // Clear date filters before testing Title search persistence
        await waitForApiGet(page, '/api/hallOfFame', async () => {
            await clickButtonByText(page, 'Clear all filters');
        });

        // Title search + sessionStorage persistence across reload + Clear all filters
        const searchRes = await waitForApiGet(page, '/api/hallOfFame', async () => {
            await setInputValue(page, 'input[aria-label="Search by title"]', 'Milestone');
        });
        assert.ok(searchRes.status === 200 || searchRes.status === 304);
        const searchWhere = new URL(searchRes.url).searchParams.get('_where') || '';
        assert.match(searchWhere, /"title":\{"contains":"Milestone"\}/, 'API request should contain title contains filter');

        await page.waitForFunction(
            () => {
                const text = document.body.textContent || '';
                return text.includes('SEA Community Milestone') && !text.includes('BSCpE Topnotcher Honor');
            },
            { timeout: 10000 }
        );

        const storedBeforeReload = await page.evaluate(() =>
            JSON.parse(sessionStorage.getItem('hall_of_fame_filters') || 'null')
        );
        assert.equal(storedBeforeReload?.searchTitle, 'Milestone');
        assert.equal(storedBeforeReload?.viewMode, 'headline');

        // Reload and verify Title search + Headline view persisted from sessionStorage
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(
            () => {
                const input = document.querySelector('input[aria-label="Search by title"]');
                const text = document.body.textContent || '';
                return input?.value === 'Milestone' && text.includes('SEA Community Milestone') && !text.includes('BSCpE Topnotcher Honor');
            },
            { timeout: 20000 }
        );

        // Click "Clear all filters" and verify reset
        await waitForApiGet(page, '/api/hallOfFame', async () => {
            await clickButtonByText(page, 'Clear all filters');
        });
        await page.waitForFunction(
            () => {
                const input = document.querySelector('input[aria-label="Search by title"]');
                const text = document.body.textContent || '';
                return (
                    input?.value === '' &&
                    text.includes('BSCpE Topnotcher Honor') &&
                    text.includes('BSCE National Award') &&
                    text.includes('SEA Community Milestone')
                );
            },
            { timeout: 10000 }
        );

        // Switch back to default Article view -> sessionStorage entry should be cleaned up completely
        await clickButtonByText(page, 'Article view');
        try {
            await page.waitForFunction(
                () => sessionStorage.getItem('hall_of_fame_filters') === null,
                { timeout: 5000 }
            );
        } catch (err) {
            const actualStorage = await page.evaluate(() => sessionStorage.getItem('hall_of_fame_filters'));
            throw new Error(`Expected hall_of_fame_filters to be null after switching to Article view, got: ${actualStorage} (${err.message})`);
        }

        // Ignore expected 404 console logs for missing /images/logos/*.png asset files
        assertNoErrors({
            allowStatuses: [401], // guest /api/auth/me check returns 401
            ignoreConsolePatterns: [
                /Failed to load resource: the server responded with a status of 404/,
                /Failed to load resource: the server responded with a status of 401/,
            ],
        });
    } finally {
        await page.close();
    }
});

test('DepartmentLogo intermediate fallback: falls back from missing department PNG to /images/logos/sea.png when SEA logo exists', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    await page.setRequestInterception(true);
    page.on('request', (req) => {
        const pathname = new URL(req.url()).pathname;
        if (pathname === '/images/logos/sea.png') {
            req.respond({
                status: 200,
                contentType: 'image/png',
                body: ONE_BY_ONE_PNG,
            });
            return;
        }
        req.continue();
    });

    try {
        await page.goto(`${env.baseUrl}/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('BSCpE Topnotcher Honor'),
            { timeout: 20000 }
        );

        await clickButtonByText(page, 'Headline view');
        await page.waitForFunction(
            () => {
                const bscpeImg = document.querySelector('img[alt="BSCpE logo"]');
                return (
                    Boolean(bscpeImg) &&
                    bscpeImg.complete &&
                    bscpeImg.naturalWidth > 0 &&
                    bscpeImg.src.endsWith('/images/logos/sea.png')
                );
            },
            { timeout: 10000 }
        );

        const resolvedSrcs = await page.evaluate(() =>
            Array.from(document.querySelectorAll('img'))
                .filter((img) => (img.getAttribute('alt') || '').endsWith('logo'))
                .map((img) => ({ alt: img.alt, src: img.src, width: img.naturalWidth }))
        );
        assert.equal(resolvedSrcs.length, 3);
        for (const item of resolvedSrcs) {
            assert.ok(item.src.endsWith('/images/logos/sea.png'), `Expected ${item.alt} to stop at SEA logo, got ${item.src}`);
            assert.ok(item.width > 0, `Expected ${item.alt} to render non-zero naturalWidth`);
        }

        assertNoErrors({
            allowStatuses: [401],
            ignoreConsolePatterns: [
                /Failed to load resource: the server responded with a status of 404/,
                /Failed to load resource: the server responded with a status of 401/,
            ],
        });
    } finally {
        await page.close();
    }
});

test('/bulletin Title contains search persists in sessionStorage across reload and resets via Clear all filters', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    try {
        await page.goto(`${env.baseUrl}/bulletin`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForSelector('input[aria-label="Search by title"]', { timeout: 20000 });
        await page.waitForFunction(
            () => !(document.body.textContent || '').includes('Loading bulletins...'),
            { timeout: 20000 }
        );

        const searchRes = await waitForApiGet(page, '/api/bulletins', async () => {
            await setInputValue(page, 'input[aria-label="Search by title"]', 'Quantum Robotics');
        });
        assert.ok(searchRes.status === 200 || searchRes.status === 304);
        const whereParam = new URL(searchRes.url).searchParams.get('_where') || '';
        assert.match(whereParam, /"title":\{"contains":"Quantum Robotics"\}/, 'Bulletin API request should include title contains filter');

        await page.waitForFunction(
            (expectedTitle) => (document.body.textContent || '').includes(expectedTitle),
            { timeout: 10000 },
            sampleApprovedBulletinTitle
        );

        const stored = await page.evaluate(() =>
            JSON.parse(sessionStorage.getItem('bulletin_filters') || 'null')
        );
        assert.equal(stored?.searchTitle, 'Quantum Robotics');

        // Reload and confirm persistence
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(
            (expectedTitle) => {
                const input = document.querySelector('input[aria-label="Search by title"]');
                return input?.value === 'Quantum Robotics' && (document.body.textContent || '').includes(expectedTitle);
            },
            { timeout: 20000 },
            sampleApprovedBulletinTitle
        );

        // Clear all filters -> input empty, sessionStorage key cleared, unfiltered results restored
        const resetRes = await waitForApiGet(page, '/api/bulletins', async () => {
            await clickButtonByText(page, 'Clear all filters');
        });
        assert.ok(resetRes.status === 200 || resetRes.status === 304);
        const resetWhere = new URL(resetRes.url).searchParams.get('_where') || '';
        assert.ok(!resetWhere.includes('Quantum Robotics'), 'Cleared bulletin query should not filter by title');

        await page.waitForFunction(
            () => {
                const input = document.querySelector('input[aria-label="Search by title"]');
                return input?.value === '' && sessionStorage.getItem('bulletin_filters') === null;
            },
            { timeout: 10000 }
        );

        assertNoErrors({
            allowStatuses: [401],
            ignoreConsolePatterns: [/Failed to load resource: the server responded with a status of 401/],
        });
    } finally {
        await page.close();
    }
});

test('/hall-of-fame "Submit Accomplishment" button is visible and routes to /accomplishments for active Regular/Official users, and hidden for Suspended/Banned/Pending/Deactivated accounts', async () => {
    // 1. Both active Regular and Official users see the button and can navigate to /accomplishments
    for (const statusName of ['Regular', 'Official']) {
        const user = activeUsers[statusName];
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        try {
            const userToken = mintUserToken({ ...user, jwtSecret: env.jwtSecret });
            await authenticateUserPage(page, env.baseUrl, userToken);
            await page.goto(`${env.baseUrl}/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });

            await page.waitForSelector('a[href="/accomplishments"]', { timeout: 20000 });
            const btnText = await page.$eval('a[href="/accomplishments"]', (el) => (el.textContent || '').trim());
            assert.equal(btnText, 'Submit Accomplishment', `Expected Submit Accomplishment button for ${statusName} user`);

            await page.click('a[href="/accomplishments"]');
            await page.waitForFunction(
                () => window.location.pathname === '/accomplishments',
                { timeout: 15000 }
            );
        } finally {
            await page.close();
            await context.close();
        }
    }

    // 2. Restricted accounts (Suspended, Banned, Pending, Deactivated) must NOT see the button
    for (const statusName of ['Suspended', 'Banned', 'Pending', 'Deactivated']) {
        const user = restrictedUsers[statusName];
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        try {
            const token = mintUserToken({ ...user, jwtSecret: env.jwtSecret });
            await authenticateUserPage(page, env.baseUrl, token);
            const authMePromise = page.waitForResponse(
                (res) => res.request().method() === 'GET' && res.url().includes('/api/auth/me'),
                { timeout: 15000 }
            );

            await page.goto(`${env.baseUrl}/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            const authMeRes = await authMePromise;
            if (authMeRes.status() === 200) {
                await page.waitForResponse(
                    (res) => res.request().method() === 'GET' && res.url().includes(`/api/users/${user.id}`),
                    { timeout: 10000 }
                ).catch(() => null);
            }
            await page.waitForFunction(
                () => (document.body.textContent || '').includes('BSCpE Topnotcher Honor'),
                { timeout: 20000 }
            );
            // Give React one microtask/paint tick after user status resolves
            await new Promise((r) => setTimeout(r, 200));

            const hasSubmitBtn = await page.evaluate(() => Boolean(document.querySelector('a[href="/accomplishments"]')));
            assert.equal(hasSubmitBtn, false, `Submit Accomplishment must be hidden for ${statusName} account`);
        } finally {
            await page.close();
            await context.close();
        }
    }
});

test('/hall-of-fame/:id public detail view renders cleanly without comments/author controls/PII and enforces NotFound for unauthorized non-approved or Archived entries', async () => {
    const tracked = await createTrackedPage(browser);
    const { page } = tracked;

    try {
        // Approved entry as guest
        await page.goto(`${env.baseUrl}/hall-of-fame/e2e-hof-approved-bscpe`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('BSCpE Topnotcher Honor'),
            { timeout: 20000 }
        );

        await page.waitForFunction(
            () => {
                const seaImg = document.querySelector('img[alt="SEA Alumni Association Admins"]');
                return Boolean(seaImg) && seaImg.complete && seaImg.naturalWidth > 0;
            },
            { timeout: 10000 }
        );

        const detailAudit = await page.evaluate(() => {
            const article = document.querySelector('article');
            const articleText = article?.textContent || '';
            const fullText = document.body.textContent || '';
            const paragraphs = Array.from(article?.querySelectorAll('.prose p') || []).map((p) => p.textContent?.trim());
            const authorProfileLinks = Array.from(article?.querySelectorAll('a[href^="/profile"]') || []);
            const commentInputs = document.querySelectorAll('textarea');
            const editDeleteButtons = Array.from(article?.querySelectorAll('button') || []).filter((b) =>
                /edit|delete|comment/i.test(b.textContent || '')
            );
            return {
                articleText,
                fullText,
                paragraphs,
                authorProfileLinkCount: authorProfileLinks.length,
                commentInputCount: commentInputs.length,
                editDeleteButtonCount: editDeleteButtons.length,
            };
        });

        assert.ok(detailAudit.articleText.includes('SEA Alumni Association Admins'));
        assert.ok(detailAudit.articleText.includes('BSCpE'));
        assert.deepEqual(detailAudit.paragraphs, [
            'First paragraph celebrating our BSCpE honoree.',
            'Second paragraph detailing the milestone.',
        ]);
        assert.equal(detailAudit.authorProfileLinkCount, 0, 'Detail view must not link to author profiles');
        assert.equal(detailAudit.commentInputCount, 0, 'Detail view must not render comment inputs');
        assert.equal(detailAudit.editDeleteButtonCount, 0, 'Detail view must not render edit/delete/comment buttons');
        assert.ok(!detailAudit.fullText.includes('Comments'), 'Detail view must not render Comments section');
        assert.ok(!detailAudit.fullText.includes('E2E_HOF_ADMIN_NOTE_APPROVED'), 'Public detail must not leak adminNotes');
        assert.ok(!detailAudit.fullText.includes('SECRET_E2E_ACC_NOTE'), 'Public detail must not leak Accomplishment notes');
        assert.ok(!detailAudit.fullText.includes('+639179998877'), 'Public detail must not leak Accomplishment phone');
        assert.ok(!detailAudit.fullText.includes('secret-e2e-cert.pdf'), 'Public detail must not leak Accomplishment attachment');

        // Unauthorized non-approved & Archived entries MUST render NotFound for guest
        for (const [id, forbiddenTitle] of [
            ['e2e-hof-pending-bscpe', 'Pending BSCpE Feature'],
            ['e2e-hof-flagged-bsce', 'Flagged BSCE Feature'],
            ['e2e-hof-rejected-sea', 'Rejected SEA Feature'],
            ['e2e-hof-archived-sea', 'Archived SEA Feature'],
        ]) {
            await page.goto(`${env.baseUrl}/hall-of-fame/${id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(
                () => (document.body.textContent || '').includes('404 - Not Found'),
                { timeout: 15000 }
            );
            const text = await page.evaluate(() => document.body.textContent || '');
            assert.ok(!text.includes(forbiddenTitle), `Guest must not see "${forbiddenTitle}" at /hall-of-fame/${id}`);
        }

        // Active Regular user must ALSO get NotFound for Pending entry
        const userToken = mintUserToken({ ...activeUsers.Regular, jwtSecret: env.jwtSecret });
        await authenticateUserPage(page, env.baseUrl, userToken);
        await page.goto(`${env.baseUrl}/hall-of-fame/e2e-hof-pending-bscpe`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('404 - Not Found'),
            { timeout: 15000 }
        );
        const regularText = await page.evaluate(() => document.body.textContent || '');
        assert.ok(!regularText.includes('Pending BSCpE Feature'), 'Regular user must not see Pending entry');
    } finally {
        await page.close();
    }
});

test('/admin/preview/hall-of-fame/:id renders status & adminNotes banners for authenticated Admins, blocks Archived with NotFound, and redirects unauthenticated guests', async () => {
    // 1. Unauthenticated guest redirected to /admin/login
    const guestContext = await browser.createBrowserContext();
    const guestPage = await guestContext.newPage();
    try {
        await guestPage.goto(`${env.baseUrl}/admin/preview/hall-of-fame/e2e-hof-pending-bscpe`, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });
        await guestPage.waitForFunction(
            () => window.location.pathname === '/admin/login',
            { timeout: 15000 }
        );
        const guestText = await guestPage.evaluate(() => document.body.textContent || '');
        assert.ok(!guestText.includes('Pending BSCpE Feature'), 'Guest must not see preview content');
        assert.ok(!guestText.includes('E2E_HOF_PENDING_NOTE'), 'Guest must not see adminNotes');
    } finally {
        await guestPage.close();
        await guestContext.close();
    }

    // 2. Authenticated Admin preview checks
    const tracked = await createTrackedPage(browser);
    const { page } = tracked;
    try {
        await authenticateAdminPage(page, env.baseUrl, adminToken);

        // Pending entry with adminNotes
        await page.goto(`${env.baseUrl}/admin/preview/hall-of-fame/e2e-hof-pending-bscpe`, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('Pending BSCpE Feature'),
            { timeout: 20000 }
        );
        const pendingText = await page.evaluate(() => document.body.textContent || '');
        assert.ok(pendingText.includes('Admin Preview Mode: Viewing Hall of Fame entry with status "Pending"'));
        assert.ok(pendingText.includes('Administrative note: E2E_HOF_PENDING_NOTE'));
        assert.ok(pendingText.includes('This Hall of Fame entry is pending admin review and is not yet visible to the public.'));
        assert.ok(!pendingText.includes('SECRET_E2E_ACC_NOTE'), 'Admin preview must not leak Accomplishment PII');

        // Flagged entry with adminNotes
        await page.goto(`${env.baseUrl}/admin/preview/hall-of-fame/e2e-hof-flagged-bsce`, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('Flagged BSCE Feature'),
            { timeout: 20000 }
        );
        const flaggedText = await page.evaluate(() => document.body.textContent || '');
        assert.ok(flaggedText.includes('Admin Preview Mode: Viewing Hall of Fame entry with status "Flagged"'));
        assert.ok(flaggedText.includes('Administrative note: E2E_HOF_FLAGGED_NOTE'));
        assert.ok(flaggedText.includes('This Hall of Fame entry has status "Flagged" and is not visible to the public.'));

        // Approved entry with null adminNotes -> renders fallback notes copy
        await page.goto(`${env.baseUrl}/admin/preview/hall-of-fame/e2e-hof-approved-sea`, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('SEA Community Milestone'),
            { timeout: 20000 }
        );
        const approvedSeaText = await page.evaluate(() => document.body.textContent || '');
        assert.ok(approvedSeaText.includes('Admin Preview Mode: Viewing Hall of Fame entry with status "Approved"'));
        assert.ok(approvedSeaText.includes('Reviewing administrator did not provide any additional notes or feedback.'));

        // Archived entry -> MUST return 404 NotFound even for authenticated Admin
        await page.goto(`${env.baseUrl}/admin/preview/hall-of-fame/e2e-hof-archived-sea`, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });
        await page.waitForFunction(
            () => (document.body.textContent || '').includes('404 - Not Found'),
            { timeout: 15000 }
        );
        const archivedText = await page.evaluate(() => document.body.textContent || '');
        assert.ok(!archivedText.includes('Archived SEA Feature'), 'Archived entry must not render in Admin Preview');
    } finally {
        await page.close();
    }
});

test('Navigation links: Navbar and MegaMenu route cleanly to /hall-of-fame (and QuickActions contains /hall-of-fame link)', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    try {
        await page.goto(`${env.baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForSelector('nav a[href="/hall-of-fame"]', { timeout: 20000 });

        // 1. Navbar link
        const navLinkText = await page.$eval('nav a[href="/hall-of-fame"]', (el) => (el.textContent || '').trim());
        assert.equal(navLinkText, 'Hall of Fame');
        await page.click('nav a[href="/hall-of-fame"]');
        await page.waitForFunction(
            () => window.location.pathname === '/hall-of-fame' && (document.querySelector('h1')?.textContent || '').trim() === 'Hall of Fame',
            { timeout: 15000 }
        );

        // 2. Navigate to /about, open MegaMenu via hamburger button, and click Hall of Fame
        await page.goto(`${env.baseUrl}/about`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForSelector('button[aria-label="Menu"]', { timeout: 15000 });
        await page.click('button[aria-label="Menu"]');
        await page.waitForFunction(
            () => Boolean(document.querySelector('ul a[href="/hall-of-fame"]')),
            { timeout: 5000 }
        );
        const megaText = await page.$eval('ul a[href="/hall-of-fame"]', (el) => (el.textContent || '').trim());
        assert.equal(megaText, 'Hall of Fame');
        await page.click('ul a[href="/hall-of-fame"]');
        await page.waitForFunction(
            () => window.location.pathname === '/hall-of-fame' && !document.querySelector('ul a[href="/hall-of-fame"]'),
            { timeout: 15000 }
        );

        // 3. Verify QuickActions.tsx includes the Hall of Fame route link (QuickActions is a standalone component not yet mounted on a page)
        const quickActionsSource = fs.readFileSync(
            path.join(REPO_ROOT, 'src', 'app', 'components', 'user', 'QuickActions.tsx'),
            'utf8'
        );
        assert.match(quickActionsSource, /to="\/hall-of-fame"/);
        assert.match(quickActionsSource, /Hall of Fame/);

        assertNoErrors({
            allowStatuses: [401],
            ignoreConsolePatterns: [
                /Failed to load resource: the server responded with a status of 404/,
                /Failed to load resource: the server responded with a status of 401/,
            ],
        });
    } finally {
        await page.close();
    }
});

test('Pagination "Load More", single debounced search request after Load More, positive PNG logo rendering, card click navigation, encoded ID defense, direct /accomplishments restriction, and 375px mobile layout', async () => {
    // 1. Seed 6 extra Approved Hall of Fame entries in 2025 (uncached date range, >5 Article View page size) and clean up in finally
    assertNotRepoDb(env.tempDbPath);
    const extraIds = ['e2e-hof-extra-1', 'e2e-hof-extra-2', 'e2e-hof-extra-3', 'e2e-hof-extra-4', 'e2e-hof-extra-5', 'e2e-hof-extra-6'];
    const db = new Database(env.tempDbPath);
    try {
        const approvedStatus = db.prepare("SELECT id FROM ContentStatus WHERE statusName = 'Approved' LIMIT 1").get();
        const insertStmt = db.prepare(`
            INSERT INTO HallOfFame (
                id, adminId, adminNotes, accomplishmentId, contentStatusId, degreeId,
                createdAt, reviewDate, title, readTimeMinutes, content, bannerImage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        extraIds.forEach((id, idx) => {
            insertStmt.run(
                id, admin.id, null, null, approvedStatus.id, null,
                `2025-01-0${idx + 1}T10:00:00.000Z`, `2025-01-0${idx + 1}T12:00:00.000Z`,
                `Extra Approved Honor ${idx + 1}`, 3, `Narrative for extra honor ${idx + 1}.`, null
            );
        });
    } finally {
        db.close();
    }

    try {
        // 1a. Pagination "Load More" + single debounced search request (no premature unfiltered fetch)
        const tracked = await createTrackedPage(browser);
        const { page, assertNoErrors } = tracked;
        try {
            await page.goto(`${env.baseUrl}/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('input[type="date"]', { timeout: 20000 });

            // Filter to 2025 (brand-new uncached query key) so the 6 seeded 2025 entries are fetched fresh
            await waitForApiGet(page, '/api/hallOfFame', async () => {
                await page.evaluate(() => {
                    const inputs = document.querySelectorAll('input[type="date"]');
                    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                    setter.call(inputs[0], '2025-01-01');
                    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
                    inputs[0].dispatchEvent(new Event('change', { bubbles: true }));
                    setter.call(inputs[1], '2025-12-31');
                    inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
                    inputs[1].dispatchEvent(new Event('change', { bubbles: true }));
                });
            });
            await page.waitForFunction(
                () => document.querySelectorAll('h2').length === 5 && (document.body.textContent || '').includes('Load More'),
                { timeout: 15000 }
            );

            await waitForApiGet(page, '/api/hallOfFame', async () => {
                await clickButtonByText(page, 'Load More');
            });
            await page.waitForFunction(
                () => document.querySelectorAll('h2').length === 6 && !(document.body.textContent || '').includes('Load More'),
                { timeout: 10000 }
            );

            // Track all /api/hallOfFame requests triggered while typing into Search after Load More
            const searchRequests = [];
            const onReq = (req) => {
                if (req.method() === 'GET' && req.url().includes('/api/hallOfFame')) {
                    searchRequests.push(req.url());
                }
            };
            page.on('request', onReq);
            await waitForApiGet(page, '/api/hallOfFame', async () => {
                await setInputValue(page, 'input[aria-label="Search by title"]', 'Honor 6');
            });
            // Allow any spurious follow-up debounce tick to fire if broken
            await new Promise((r) => setTimeout(r, 350));
            page.off('request', onReq);

            assert.equal(searchRequests.length, 1, `Expected exactly 1 debounced search request after Load More, got ${searchRequests.length}: ${JSON.stringify(searchRequests)}`);
            const searchParams = new URL(searchRequests[0]).searchParams;
            assert.equal(searchParams.get('_limit'), '5', 'Search should reset _limit back to ITEMS_PER_PAGE (5)');
            assert.match(searchParams.get('_where') || '', /"title":\{"contains":"Honor 6"\}/);
            await page.waitForFunction(
                () => document.querySelectorAll('h2').length === 1 && (document.body.textContent || '').includes('Extra Approved Honor 6'),
                { timeout: 10000 }
            );

            assertNoErrors({
                allowStatuses: [401],
                ignoreConsolePatterns: [
                    /Failed to load resource: the server responded with a status of 404/,
                    /Failed to load resource: the server responded with a status of 401/,
                ],
            });
        } finally {
            await page.close();
        }

        // 1b. Positive real department PNG rendering (/images/logos/bscpe.png) + clicking logo region navigates to detail page
        const logoTracked = await createTrackedPage(browser);
        try {
            const { page } = logoTracked;
            await page.setRequestInterception(true);
            page.on('request', (req) => {
                if (new URL(req.url()).pathname === '/images/logos/bscpe.png') {
                    req.respond({ status: 200, contentType: 'image/png', body: ONE_BY_ONE_PNG });
                    return;
                }
                req.continue();
            });

            await page.goto(`${env.baseUrl}/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(
                () => (document.body.textContent || '').includes('BSCpE Topnotcher Honor'),
                { timeout: 20000 }
            );
            await clickButtonByText(page, 'Headline view');
            await page.waitForFunction(
                () => {
                    const img = document.querySelector('img[alt="BSCpE logo"]');
                    return Boolean(img) && img.complete && img.naturalWidth > 0 && img.src.endsWith('/images/logos/bscpe.png');
                },
                { timeout: 10000 }
            );

            // Clicking the logo slot (previously blocked by relative z-10) should navigate to the detail page
            await page.click('img[alt="BSCpE logo"]');
            await page.waitForFunction(
                () => window.location.pathname === '/hall-of-fame/e2e-hof-approved-bscpe',
                { timeout: 15000 }
            );
        } finally {
            await logoTracked.page.close();
        }

        // 1c. URL-encoded ?preview=true in public /hall-of-fame/:id must NOT trigger admin preview even with adminToken cookie
        const injectionContext = await browser.createBrowserContext();
        const injectionPage = await injectionContext.newPage();
        try {
            await authenticateAdminPage(injectionPage, env.baseUrl, adminToken);
            const apiUrls = [];
            injectionPage.on('request', (req) => {
                if (req.url().includes('/api/hallOfFame/')) {
                    apiUrls.push(req.url());
                }
            });
            await injectionPage.goto(`${env.baseUrl}/hall-of-fame/e2e-hof-approved-bscpe%3Fpreview%3Dtrue`, {
                waitUntil: 'domcontentloaded',
                timeout: 60000,
            });
            await injectionPage.waitForFunction(
                () => (document.body.textContent || '').includes('404 - Not Found'),
                { timeout: 15000 }
            );
            assert.ok(apiUrls.length >= 1, 'Expected detail API request');
            assert.equal(apiUrls.some((u) => new URL(u).searchParams.has('preview')), false, `Encoded ID must not inject preview query param: ${JSON.stringify(apiUrls)}`);
            const pageText = await injectionPage.evaluate(() => document.body.textContent || '');
            assert.ok(!pageText.includes('E2E_HOF_ADMIN_NOTE_APPROVED'), 'Encoded ID must not leak adminNotes');
        } finally {
            await injectionPage.close();
            await injectionContext.close();
        }

        // 1d. Restricted accounts navigating directly to /accomplishments are blocked from submitting
        for (const statusName of ['Suspended', 'Banned', 'Pending', 'Deactivated']) {
            const user = restrictedUsers[statusName];
            const ctx = await browser.createBrowserContext();
            const p = await ctx.newPage();
            try {
                const token = mintUserToken({ ...user, jwtSecret: env.jwtSecret });
                await authenticateUserPage(p, env.baseUrl, token);
                await p.goto(`${env.baseUrl}/accomplishments`, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await p.waitForFunction(
                    () => {
                        if (window.location.pathname === '/login') return true;
                        const text = document.body.textContent || '';
                        return text.includes('Account Restricted') || text.includes('Submissions Restricted') || text.includes('cannot submit') || !text.includes('Loading...');
                    },
                    { timeout: 20000 }
                );
                await new Promise((r) => setTimeout(r, 300));
                const canSubmitDirectly = await p.evaluate(() => {
                    if (window.location.pathname !== '/accomplishments') return false;
                    const submitBtn = Array.from(document.querySelectorAll('button[type="submit"]'))
                        .find((b) => /submit/i.test(b.textContent || ''));
                    return Boolean(submitBtn && !submitBtn.disabled);
                });
                assert.equal(canSubmitDirectly, false, `${statusName} user must be blocked from submitting on /accomplishments directly`);
            } finally {
                await p.close();
                await ctx.close();
            }
        }

        // 1e. Mobile viewport (375x812): MegaMenu navigation & no horizontal overflow on /hall-of-fame
        const mobileTracked = await createTrackedPage(browser);
        try {
            const { page } = mobileTracked;
            await page.setViewport({ width: 375, height: 812 });
            await page.goto(`${env.baseUrl}/about`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('button[aria-label="Menu"]', { timeout: 15000 });
            await page.click('button[aria-label="Menu"]');
            await page.waitForSelector('ul a[href="/hall-of-fame"]', { timeout: 5000 });
            await page.click('ul a[href="/hall-of-fame"]');
            await page.waitForFunction(
                () => window.location.pathname === '/hall-of-fame' && (document.body.textContent || '').includes('BSCpE Topnotcher Honor'),
                { timeout: 20000 }
            );
            const overflow = await page.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                clientWidth: document.documentElement.clientWidth,
            }));
            assert.ok(
                overflow.scrollWidth <= overflow.clientWidth + 1,
                `Mobile /hall-of-fame should not horizontally overflow (scrollWidth=${overflow.scrollWidth}, clientWidth=${overflow.clientWidth})`
            );
        } finally {
            await mobileTracked.page.close();
        }
    } finally {
        const cleanupDb = new Database(env.tempDbPath);
        try {
            const placeholders = extraIds.map(() => '?').join(',');
            cleanupDb.prepare(`DELETE FROM HallOfFame WHERE id IN (${placeholders})`).run(...extraIds);
        } finally {
            cleanupDb.close();
        }
    }
});
