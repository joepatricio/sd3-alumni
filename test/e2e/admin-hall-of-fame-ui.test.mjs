import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { REPO_ROOT, startTestEnv } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { getFirstAdmin, mintAdminToken, authenticateAdminPage } from '../helpers/auth.mjs';
import { installCsvDownloadCapture, captureCsvDownload } from '../helpers/csv.mjs';
import { checkDocumentOverflow } from '../helpers/layout.mjs';

function assertNotRepoDb(dbPath) {
    const normalize = (p) => {
        let resolved = path.resolve(p);
        if (fs.existsSync(resolved)) {
            try {
                resolved = fs.realpathSync.native(resolved);
            } catch {
                // fallback
            }
        }
        return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    const target = normalize(dbPath);
    if (target === normalize(path.join(REPO_ROOT, 'dev.db')) || target === normalize(path.join(REPO_ROOT, 'prisma', 'dev.db'))) {
        throw new Error(`Refusing to mutate repository database: ${dbPath}`);
    }
}

function seedTempConsentedAccomplishment(dbPath, adminId) {
    assertNotRepoDb(dbPath);
    const db = new Database(dbPath);
    try {
        const user = db.prepare(`
            SELECT u.id, p.userName
            FROM User u
            JOIN Profile p ON p.userId = u.id
            JOIN UserStatus us ON us.id = u.userStatusId
            WHERE us.statusName IN ('Regular', 'Official')
            ORDER BY u.id ASC
            LIMIT 1
        `).get();
        assert.ok(user, 'Expected an active Regular/Official user in temp DB');

        const status = db.prepare("SELECT id FROM AccomplishmentStatus WHERE statusName = 'Verified' LIMIT 1").get()
            || db.prepare('SELECT id FROM AccomplishmentStatus LIMIT 1').get();
        const category = db.prepare('SELECT id FROM AccomplishmentCategory LIMIT 1').get();
        assert.ok(status && category, 'Expected AccomplishmentStatus and AccomplishmentCategory rows');

        const consentedId = 'ui-e2e-consented-acc-1';
        const internalId = 'ui-e2e-internal-acc-2';
        db.prepare('DELETE FROM HallOfFame').run();
        const insertAcc = db.prepare(`
            INSERT INTO Accomplishment (
                id, userId, accomplishmentStatusId, accomplishmentCategoryId, submissionBatchId,
                title, details, submittedAt, reviewDate, adminId, publicationConsent, isBoardExam
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insertAcc.run(
            consentedId, user.id, status.id, category.id, 'ui-e2e-batch-1',
            'UI E2E Consented Solar Research Award', 'Solar microgrid breakthrough',
            '2026-04-10T08:00:00.000Z', '2026-04-11T08:00:00.000Z', adminId, 'full_name', 0
        );
        insertAcc.run(
            internalId, user.id, status.id, category.id, 'ui-e2e-batch-2',
            'UI E2E Secret Internal Record', 'Internal only',
            '2026-04-10T08:00:00.000Z', '2026-04-11T08:00:00.000Z', adminId, 'internal_only', 0
        );
        return { userId: String(user.id), userName: String(user.userName), consentedId, internalId };
    } finally {
        db.close();
    }
}

let env;
let browser;
let adminToken;
let seededFixture;

before(async () => {
    env = await startTestEnv({ copyDb: true });
    const admin = getFirstAdmin(env.tempDbPath);
    assert.ok(admin, 'Expected at least one Admin row in copied test DB');
    adminToken = mintAdminToken({ id: admin.id, username: admin.username, jwtSecret: env.jwtSecret });
    seededFixture = seedTempConsentedAccomplishment(env.tempDbPath, admin.id);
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

test('Milestone 4 Admin Hall of Fame APIs enforce auth and return live backend contracts', async (t) => {
    await t.test('unauthenticated requests to all 5 admin routes are rejected with 401', async () => {
        const checks = [
            ['GET', '/api/admin/hall-of-fame'],
            ['POST', '/api/admin/hall-of-fame'],
            ['PATCH', '/api/admin/hall-of-fame/hof-probe-1'],
            ['PUT', '/api/admin/hall-of-fame/hof-probe-1'],
            ['PATCH', '/api/admin/hall-of-fame/hof-probe-1/status'],
            ['POST', '/api/admin/hall-of-fame/hof-probe-1/status'],
            ['PUT', '/api/admin/hall-of-fame/hof-probe-1/status'],
            ['GET', '/api/admin/accomplishments/consented'],
        ];

        for (const [method, endpoint] of checks) {
            const res = await fetch(`${env.apiUrl}${endpoint}`, {
                method,
                headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
                body: method === 'GET' ? undefined : JSON.stringify({ title: 'Test' }),
            });
            assert.equal(res.status, 401, `${method} ${endpoint} should require admin auth`);
        }
    });

    await t.test('regular non-admin user tokens are rejected with 403 on all 5 admin routes', async () => {
        const regularUserToken = jwt.sign(
            { id: 'regular-user-probe', role: 'user' },
            env.jwtSecret,
            { expiresIn: '1h' }
        );
        const checks = [
            ['GET', '/api/admin/hall-of-fame'],
            ['POST', '/api/admin/hall-of-fame'],
            ['PATCH', '/api/admin/hall-of-fame/hof-probe-1'],
            ['PUT', '/api/admin/hall-of-fame/hof-probe-1'],
            ['PATCH', '/api/admin/hall-of-fame/hof-probe-1/status'],
            ['POST', '/api/admin/hall-of-fame/hof-probe-1/status'],
            ['PUT', '/api/admin/hall-of-fame/hof-probe-1/status'],
            ['GET', '/api/admin/accomplishments/consented'],
        ];

        for (const [method, endpoint] of checks) {
            const res = await fetch(`${env.apiUrl}${endpoint}`, {
                method,
                headers: {
                    Authorization: `Bearer ${regularUserToken}`,
                    ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
                },
                body: method === 'GET' ? undefined : JSON.stringify({ title: 'Test' }),
            });
            assert.equal(res.status, 403, `${method} ${endpoint} should reject non-admin user token with 403`);
        }
    });

    await t.test('authenticated GET routes return live payloads without X-API-Stub headers', async () => {
        const authHeaders = { Authorization: `Bearer ${adminToken}` };

        const hofRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=20&searchContent=topnotcher`, {
            headers: authHeaders,
        });
        assert.equal(hofRes.status, 200);
        assert.equal(hofRes.headers.get('x-api-stub'), null);
        assert.equal(hofRes.headers.get('cache-control'), 'private, no-store');
        const hofJson = await hofRes.json();
        assert.equal(hofJson.stub, undefined);
        assert.ok(Array.isArray(hofJson.data));

        const consentedRes = await fetch(`${env.apiUrl}/api/admin/accomplishments/consented`, {
            headers: authHeaders,
        });
        assert.equal(consentedRes.status, 200);
        assert.equal(consentedRes.headers.get('x-api-stub'), null);
        assert.equal(consentedRes.headers.get('cache-control'), 'private, no-store');
        const consentedJson = await consentedRes.json();
        assert.equal(consentedJson.stub, undefined);
        assert.ok(consentedJson.data.some((item) => item.id === seededFixture.consentedId));
        assert.ok(!consentedJson.data.some((item) => item.id === seededFixture.internalId));
    });
});

test('Admin Hall of Fame UI: navigation, filters, modal, table customization & Bulletin regression', async (t) => {
    await t.test('renders /admin/hall-of-fame from AdminLayout sidebar with zero console/API errors', async () => {
        const tracked = await createTrackedPage(browser, { viewport: { width: 1440, height: 900 } });
        const { page } = tracked;
        try {
            await authenticateAdminPage(page, env.baseUrl, adminToken);
            await page.goto(`${env.baseUrl}/admin`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('aside nav a', { timeout: 20000 });

            const navLabels = await page.evaluate(() =>
                Array.from(document.querySelectorAll('aside nav a')).map((a) => ({
                    text: (a.textContent || '').trim(),
                    href: a.getAttribute('href'),
                }))
            );
            assert.ok(
                navLabels.some((n) => n.text === 'Accomplishments' && n.href === '/admin/accomplishments'),
                'Sidebar should keep Accomplishments link'
            );
            assert.ok(
                navLabels.some((n) => n.text === 'Hall of Fame' && n.href === '/admin/hall-of-fame'),
                'Sidebar should expose separate Hall of Fame link'
            );

            await page.click('aside nav a[href="/admin/hall-of-fame"]');
            await page.waitForFunction(
                () =>
                    document.querySelector('h1')?.textContent?.trim() === 'Hall of Fame Management' &&
                    document.body.innerText.includes('Degree Program'),
                { timeout: 20000 }
            );

            const uiState = await page.evaluate(() => {
                const bodyText = document.body.innerText;
                const tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((el) => (el.textContent || '').trim());
                const inputs = Array.from(document.querySelectorAll('input')).map((el) => el.getAttribute('placeholder') || '');
                const buttons = Array.from(document.querySelectorAll('button:not([role="tab"])')).map((el) => (el.textContent || '').trim());
                const allCategoryButtons = buttons.filter((b) => b === 'All');
                return {
                    hasStubBanner: bodyText.includes('Milestone 4 API Stub Active'),
                    hasAccountScope: bodyText.includes('Account Scope'),
                    hasDegreeProgramFilter: bodyText.includes('Degree Program'),
                    tabs,
                    inputs,
                    buttons,
                    allCategoryButtonCount: allCategoryButtons.length,
                };
            });

            assert.equal(uiState.hasStubBanner, false, 'Stub notice banner must not render once live backend is active');
            assert.equal(uiState.hasAccountScope, false, 'Account Scope filter must be hidden on AdminHallOfFame');
            assert.equal(uiState.hasDegreeProgramFilter, true, 'Degree Program filter label should render');
            assert.deepEqual(uiState.tabs, ['All', 'For Review', 'Pending', 'Flagged', 'Approved', 'Rejected', 'Archived']);
            assert.ok(uiState.inputs.includes('Search by Title...'));
            assert.ok(uiState.inputs.includes('Search by Content (BM25)...'));
            assert.ok(!uiState.inputs.includes('Search by Author...'), 'Search by Author must be replaced by BM25 content search');
            assert.equal(uiState.allCategoryButtonCount, 1, 'Should render exactly one "All" button in Degree Program filters');
            for (const expectedBtn of ['SEA only', 'BSME', 'BSCE', 'BSIE', 'BSEE', 'BSECE', 'BSCpE', 'Create Hall of Fame Entry']) {
                assert.ok(uiState.buttons.includes(expectedBtn), `Expected button "${expectedBtn}"`);
            }

            // Submit a BM25 content search + Title search and verify query params + sessionStorage persistence
            const searchReqPromise = page.waitForRequest(
                (req) => req.url().includes('/api/admin/hall-of-fame') && req.url().includes('searchContent=board'),
                { timeout: 10000 }
            );
            await page.type('input[placeholder="Search by Title..."]', 'Topnotcher');
            await page.type('input[placeholder="Search by Content (BM25)..."]', 'board exam');
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Submit');
                btn?.click();
            });
            const searchReq = await searchReqPromise;
            const parsedUrl = new URL(searchReq.url());
            assert.equal(parsedUrl.searchParams.get('searchContent'), 'board exam');
            assert.ok(parsedUrl.searchParams.get('_where')?.includes('Topnotcher'));
            assert.equal(parsedUrl.searchParams.get('_sort'), null, 'BM25 search should clear default sort to preserve relevance order');

            const storedRaw = await page.evaluate(() => sessionStorage.getItem('admin_hall_of_fame_filters'));
            assert.ok(storedRaw, 'Hall of Fame filters should persist in sessionStorage');
            const stored = JSON.parse(storedRaw);
            assert.equal(stored.searchName, 'Topnotcher');
            assert.equal(stored.searchAuthor, 'board exam');

            // Clear filters resets sessionStorage
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Clear');
                btn?.click();
            });
            await page.waitForFunction(() => sessionStorage.getItem('admin_hall_of_fame_filters') === null, { timeout: 5000 });

            // Check horizontal overflow at 1440 and 1280
            const overflow1440 = await checkDocumentOverflow(page);
            assert.equal(overflow1440.hasOverflow, false, 'No horizontal overflow at 1440px');
            await page.setViewport({ width: 1280, height: 800 });
            const overflow1280 = await checkDocumentOverflow(page);
            assert.equal(overflow1280.hasOverflow, false, 'No horizontal overflow at 1280px');

            tracked.assertNoErrors();
        } finally {
            await page.close();
        }
    });

    await t.test('renders mocked Hall of Fame rows without Author column, exports CSV cleanly, and supports Create/Edit HallOfFameModal', async () => {
        const tracked = await createTrackedPage(browser, { viewport: { width: 1440, height: 900 } });
        const { page } = tracked;
        try {
            await authenticateAdminPage(page, env.baseUrl, adminToken);
            await installCsvDownloadCapture(page);

            const mockRows = [
                {
                    id: 'hof-sea-1',
                    contentStatusId: 'cs-approved',
                    degreeId: null,
                    createdAt: '2026-04-02T08:00:00.000Z',
                    title: 'SEA Institutional Excellence Award',
                    readTimeMinutes: 4,
                    content: 'Distinguished SEA-wide institutional milestone achieved by our alumni chapter.',
                    bannerImage: null,
                    adminNotes: 'Verified by editorial board',
                    accomplishmentId: 'acc-consented-1',
                    status: { id: 'cs-approved', statusName: 'Approved' },
                    degree: null,
                    accomplishment: {
                        id: 'acc-consented-1',
                        title: 'National Engineering Leadership Award',
                        publicationConsent: 'full_name',
                        submittedAt: '2026-03-20T00:00:00.000Z',
                        category: { id: 'cat-1', categoryName: 'Award / Honor' },
                        user: { profile: { userName: 'Engr. Maria Santos' } },
                    },
                },
                {
                    id: 'hof-bsce-2',
                    contentStatusId: 'cs-pending',
                    degreeId: 'deg-bsce',
                    createdAt: '2026-04-03T08:00:00.000Z',
                    title: 'BSCE Board Topnotcher Feature',
                    readTimeMinutes: 3,
                    content: 'Celebrating a Top 2 placer in the Civil Engineering Licensure Examination.',
                    bannerImage: null,
                    adminNotes: null,
                    accomplishmentId: null,
                    status: { id: 'cs-pending', statusName: 'Pending' },
                    degree: { id: 'deg-bsce', degreeAbbr: 'BSCE', degreeName: 'Bachelor of Science in Civil Engineering' },
                    accomplishment: null,
                },
            ];

            const mockConsented = [
                {
                    id: 'acc-consented-1',
                    title: 'National Engineering Leadership Award',
                    publicationConsent: 'full_name',
                    submittedAt: '2026-03-20T00:00:00.000Z',
                    category: { id: 'cat-1', categoryName: 'Award / Honor' },
                    user: { profile: { userName: 'Engr. Maria Santos', degree: { id: 'deg-bsce', degreeAbbr: 'BSCE', degreeName: 'Civil Engineering' } } },
                },
                {
                    id: 'acc-consented-2',
                    title: 'ASEAN Robotics Research Grant',
                    publicationConsent: 'general_terms',
                    submittedAt: '2026-03-22T00:00:00.000Z',
                    category: { id: 'cat-2', categoryName: 'Research Grant' },
                    user: { profile: { userName: 'Engr. Carlos Reyes', degree: { id: 'deg-bsece', degreeAbbr: 'BSECE', degreeName: 'Electronics Engineering' } } },
                },
                {
                    id: 'acc-internal-leak',
                    title: 'PRIVATE INTERNAL ONLY RECORD',
                    publicationConsent: 'internal_only',
                    submittedAt: '2026-03-23T00:00:00.000Z',
                    category: { id: 'cat-1', categoryName: 'Award / Honor' },
                    user: { profile: { userName: 'Hidden User' } },
                },
            ];

            await page.setRequestInterception(true);
            page.on('request', (req) => {
                const url = req.url();
                if (req.method() === 'GET' && url.includes('/api/admin/hall-of-fame')) {
                    return req.respond({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            first: 1,
                            prev: null,
                            next: null,
                            last: 1,
                            pages: 1,
                            items: mockRows.length,
                            data: mockRows,
                        }),
                    });
                }
                if (req.method() === 'GET' && url.includes('/api/admin/accomplishments/consented')) {
                    return req.respond({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({ items: mockConsented.length, data: mockConsented }),
                    });
                }
                return req.continue();
            });

            await page.goto(`${env.baseUrl}/admin/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('table tbody tr', { timeout: 20000 });

            // Verify columns (NO Author column)
            const headers = await page.evaluate(() =>
                Array.from(document.querySelectorAll('table thead tr th')).map((th) => (th.textContent || '').trim())
            );
            assert.deepEqual(headers, ['Title', 'Degree Program', 'Date Created', 'Status', 'Actions']);

            // Verify detail & admin preview links
            const rowLinks = await page.evaluate(() =>
                Array.from(document.querySelectorAll('table tbody tr:first-child a')).map((a) => a.getAttribute('href'))
            );
            assert.deepEqual(rowLinks, ['/hall-of-fame/hof-sea-1', '/admin/preview/hall-of-fame/hof-sea-1']);

            // Verify Columns dropdown omits Author and lists only the 4 Hall of Fame columns
            const colsHandle = await page.evaluateHandle(() =>
                Array.from(document.querySelectorAll('button')).find((b) =>
                    Array.from(b.querySelectorAll('span')).some((s) => s.textContent?.trim() === 'Columns')
                ) || null
            );
            const colsEl = colsHandle.asElement();
            assert.ok(colsEl, 'Columns dropdown trigger should exist');
            await colsEl.click();
            await colsHandle.dispose();
            await page.waitForSelector('[role="menu"] [role="menuitemcheckbox"]', { timeout: 5000 });
            const columnMenuLabels = await page.evaluate(() =>
                Array.from(document.querySelectorAll('[role="menu"] [role="menuitemcheckbox"]')).map((el) =>
                    (el.textContent || '').trim()
                )
            );
            assert.deepEqual(columnMenuLabels, ['Title', 'Degree Program', 'Date Created', 'Status']);
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 5000 });

            // Verify CSV export excludes Author and uses Degree Program + hall_of_fame filename
            const csvCapture = await captureCsvDownload(page, async () => {
                await page.evaluate(() => {
                    const btn = Array.from(document.querySelectorAll('button')).find((b) =>
                        (b.textContent || '').includes('Export CSV')
                    );
                    btn?.click();
                });
            });
            assert.match(csvCapture.filename, /^hall_of_fame_export_\d{4}-\d{2}-\d{2}\.csv$/);
            const parsedCsv = csvCapture.parsed;
            assert.deepEqual(parsedCsv.headers, ['Title', 'Degree Program', 'Date', 'Type', 'Status']);
            assert.equal(parsedCsv.rows.length, 2);
            assert.equal(parsedCsv.records[0]['Degree Program'], 'SEA');
            assert.equal(parsedCsv.records[0]['Type'], 'Hall of Fame');

            // Open Edit modal on first row and check prefilled linked accomplishment
            await page.evaluate(() => {
                const editBtn = Array.from(document.querySelectorAll('table tbody tr:first-child button')).find((b) =>
                    (b.textContent || '').includes('Edit')
                );
                editBtn?.click();
            });
            await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
            const editDialogText = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || '');
            assert.ok(editDialogText.includes('Edit Hall of Fame Entry'));
            assert.ok(editDialogText.includes('National Engineering Leadership Award'));
            assert.ok(editDialogText.includes('Full Name Consent'));
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 5000 });

            // Open Create modal and verify consented accomplishment picker excludes internal_only
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('button')).find((b) =>
                    (b.textContent || '').includes('Create Hall of Fame Entry')
                );
                btn?.click();
            });
            await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
            await page.waitForFunction(
                () => (document.querySelector('[role="dialog"]')?.textContent || '').includes('ASEAN Robotics Research Grant'),
                { timeout: 10000 }
            );
            const createDialogText = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || '');
            assert.ok(createDialogText.includes('Create Hall of Fame Entry'));
            assert.ok(createDialogText.includes('National Engineering Leadership Award'));
            assert.ok(createDialogText.includes('ASEAN Robotics Research Grant'));
            assert.ok(!createDialogText.includes('PRIVATE INTERNAL ONLY RECORD'), 'Picker must never display internal_only accomplishments');

            // Search and pick a consented accomplishment
            await page.type('input[aria-label="Search consented accomplishments"]', 'Robotics');
            await page.evaluate(() => {
                const pickBtn = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
                    (b.textContent || '').includes('ASEAN Robotics Research Grant')
                );
                pickBtn?.click();
            });
            await page.waitForFunction(
                () => (document.querySelector('[role="dialog"]')?.textContent || '').includes('General Terms Consent'),
                { timeout: 5000 }
            );

            // Submit with mocked non-existent accomplishmentId -> live API returns 400 with clear error toast
            await page.type('[role="dialog"] input[name="title"]', 'New Hall of Fame Feature');
            await page.type('[role="dialog"] textarea[name="content"]', 'Detailed description of an alumni achievement.');
            const postPromise = page.waitForResponse(
                (res) => res.request().method() === 'POST' && res.url().includes('/api/admin/hall-of-fame'),
                { timeout: 10000 }
            );
            await page.evaluate(() => {
                const submitBtn = Array.from(document.querySelectorAll('[role="dialog"] button[type="submit"]'))[0];
                submitBtn?.click();
            });
            const postRes = await postPromise;
            assert.equal(postRes.status(), 400);

            await page.waitForFunction(
                () => document.body.innerText.includes('Referenced accomplishment not found'),
                { timeout: 5000 }
            );

            tracked.assertNoErrors({
                allowStatuses: [400],
                ignoreConsolePatterns: [/400/, /Failed to save Hall of Fame entry/],
            });
        } finally {
            await page.close();
        }
    });

    await t.test('regression check: /admin/bulletins retains Author column, Account Scope filter, and Search by Author', async () => {
        const tracked = await createTrackedPage(browser, { viewport: { width: 1440, height: 900 } });
        const { page } = tracked;
        try {
            await authenticateAdminPage(page, env.baseUrl, adminToken);
            await page.goto(`${env.baseUrl}/admin/bulletins`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('table thead tr th', { timeout: 20000 });

            const state = await page.evaluate(() => ({
                headers: Array.from(document.querySelectorAll('table thead tr th')).map((th) => (th.textContent || '').trim()),
                hasAccountScope: document.body.innerText.includes('Account Scope'),
                hasAuthorSearch: Boolean(document.querySelector('input[placeholder="Search by Author..."]')),
            }));

            assert.deepEqual(state.headers, ['Title', 'Category', 'Author', 'Date Submitted', 'Status', 'Actions']);
            assert.equal(state.hasAccountScope, true);
            assert.equal(state.hasAuthorSearch, true);

            tracked.assertNoErrors();
        } finally {
            await page.close();
        }
    });

    await t.test('HallOfFameModal preserves edits & Unlink across delayed /api/degrees load and handles unhydrated accomplishmentId', async () => {
        const tracked = await createTrackedPage(browser, { viewport: { width: 1440, height: 900 } });
        const { page } = tracked;
        try {
            await authenticateAdminPage(page, env.baseUrl, adminToken);

            const mockRow = {
                id: 'hof-bsce-race',
                contentStatusId: 'cs-pending',
                degreeId: 'deg-bsce',
                createdAt: '2026-04-03T08:00:00.000Z',
                title: 'Original BSCE Feature',
                readTimeMinutes: 3,
                content: 'Original detailed content celebrating BSCE topnotcher.',
                bannerImage: null,
                adminNotes: 'Draft note',
                accomplishmentId: 'acc-consented-1',
                status: { id: 'cs-pending', statusName: 'Pending' },
                degree: { id: 'deg-bsce', degreeAbbr: 'BSCE', degreeName: 'Bachelor of Science in Civil Engineering' },
                accomplishment: null,
            };

            const mockDegrees = [
                { id: 'deg-bsce', degreeAbbr: 'BSCE', degreeName: 'Bachelor of Science in Civil Engineering' },
                { id: 'deg-bsme', degreeAbbr: 'BSME', degreeName: 'Bachelor of Science in Mechanical Engineering' },
            ];

            let capturedPatchBody = null;
            let degreesResolved = false;

            await page.setRequestInterception(true);
            page.on('request', (req) => {
                const url = req.url();
                if (req.method() === 'GET' && url.includes('/api/admin/hall-of-fame')) {
                    return req.respond({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({ first: 1, prev: null, next: null, last: 1, pages: 1, items: 1, data: [mockRow] }),
                    });
                }
                if (req.method() === 'GET' && url.includes('/api/degrees')) {
                    setTimeout(() => {
                        degreesResolved = true;
                        req.respond({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify(mockDegrees),
                        }).catch(() => {});
                    }, 700);
                    return;
                }
                if (req.method() === 'GET' && url.includes('/api/admin/accomplishments/consented')) {
                    return req.respond({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({ items: 0, data: [] }),
                    });
                }
                if (req.method() === 'PATCH' && url.includes('/api/admin/hall-of-fame/hof-bsce-race')) {
                    capturedPatchBody = JSON.parse(req.postData() || '{}');
                    return req.respond({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({ ...mockRow, ...capturedPatchBody }),
                    });
                }
                return req.continue();
            });

            await page.goto(`${env.baseUrl}/admin/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('table tbody tr', { timeout: 20000 });

            // Open Edit modal while /api/degrees is still in flight
            await page.evaluate(() => {
                const editBtn = Array.from(document.querySelectorAll('table tbody tr:first-child button')).find((b) =>
                    (b.textContent || '').includes('Edit')
                );
                editBtn?.click();
            });
            await page.waitForSelector('[role="dialog"]', { timeout: 10000 });

            // Immediately before /api/degrees resolves: badge must already show BSCE (not SEA), and Unlink must be visible
            const preLoadState = await page.evaluate(() => {
                const dlg = document.querySelector('[role="dialog"]');
                const badgeTexts = Array.from(dlg?.querySelectorAll('span') || []).map((s) => (s.textContent || '').trim());
                const unlinkBtn = dlg?.querySelector('button[aria-label="Remove linked accomplishment"]');
                return {
                    hasBsceBadge: badgeTexts.includes('BSCE'),
                    hasUnlinkBtn: Boolean(unlinkBtn),
                };
            });
            assert.equal(preLoadState.hasBsceBadge, true, 'Degree badge should immediately show BSCE while /api/degrees is loading');
            assert.equal(preLoadState.hasUnlinkBtn, true, 'Unlink button should render even when accomplishment object is not hydrated');

            // Edit Title and click Unlink BEFORE /api/degrees resolves
            const preEditTitle = await page.$eval('[role="dialog"] input[name="title"]', (el) => el.value);
            assert.equal(preEditTitle, 'Original BSCE Feature', 'Edit modal should prefill existing title');
            await page.click('[role="dialog"] input[name="title"]');
            await page.keyboard.press('End');
            await page.keyboard.type(' — Edited');
            await page.click('[role="dialog"] button[aria-label="Remove linked accomplishment"]');

            // Wait for delayed /api/degrees response to arrive and settle
            await page.waitForFunction(
                () => {
                    const trigger = document.querySelector('[role="dialog"] button[aria-label="Degree Program"]');
                    return trigger && !trigger.hasAttribute('disabled');
                },
                { timeout: 10000 }
            );
            assert.equal(degreesResolved, true, '/api/degrees should have resolved');

            // Verify edits & Unlink were NOT wiped by degrees loading
            const postLoadState = await page.evaluate(() => {
                const dlg = document.querySelector('[role="dialog"]');
                const titleInput = dlg?.querySelector('input[name="title"]');
                const unlinkBtn = dlg?.querySelector('button[aria-label="Remove linked accomplishment"]');
                return {
                    titleValue: titleInput ? titleInput.value : '',
                    hasUnlinkBtn: Boolean(unlinkBtn),
                };
            });
            assert.equal(postLoadState.titleValue, 'Original BSCE Feature — Edited', 'Typed title must survive /api/degrees resolution');
            assert.equal(postLoadState.hasUnlinkBtn, false, 'Unlinked accomplishment must stay unlinked after /api/degrees resolution');

            // Save changes and verify PATCH payload carries accomplishmentId: null and degreeId: 'deg-bsce'
            await page.evaluate(() => {
                const submitBtn = document.querySelector('[role="dialog"] button[type="submit"]');
                submitBtn?.click();
            });
            await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 });
            assert.ok(capturedPatchBody, 'PATCH request should have been sent');
            assert.equal(capturedPatchBody.title, 'Original BSCE Feature — Edited');
            assert.equal(capturedPatchBody.degreeId, 'deg-bsce');
            assert.equal(capturedPatchBody.accomplishmentId, null);

            tracked.assertNoErrors();
        } finally {
            await page.close();
        }
    });

    await t.test('Date preset preserves BM25 order, degree filter uses matching hover class, and For Review status change removes transitioned row', async () => {
        const tracked = await createTrackedPage(browser, { viewport: { width: 1440, height: 900 } });
        const { page } = tracked;
        try {
            await authenticateAdminPage(page, env.baseUrl, adminToken);

            let patchStatusShouldSucceed = false;
            let rowTransitioned = false;
            const pendingRow = {
                id: 'hof-review-1',
                contentStatusId: 'cs-pending',
                degreeId: 'deg-bsce',
                createdAt: '2026-04-03T08:00:00.000Z',
                title: 'Pending For Review Entry',
                readTimeMinutes: 3,
                content: 'Awaiting editorial approval.',
                bannerImage: null,
                adminNotes: null,
                accomplishmentId: null,
                status: { id: 'cs-pending', statusName: 'Pending' },
                degree: { id: 'deg-bsce', degreeAbbr: 'BSCE', degreeName: 'Civil Engineering' },
                accomplishment: null,
            };

            await page.setRequestInterception(true);
            page.on('request', (req) => {
                const url = req.url();
                if (req.method() === 'GET' && url.includes('/api/admin/hall-of-fame')) {
                    const rows = rowTransitioned ? [] : [pendingRow];
                    return req.respond({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({ first: 1, prev: null, next: null, last: rows.length ? 1 : 0, pages: rows.length ? 1 : 0, items: rows.length, data: rows }),
                    });
                }
                if (req.method() === 'PATCH' && url.includes('/api/admin/hall-of-fame/hof-review-1/status') && patchStatusShouldSucceed) {
                    rowTransitioned = true;
                    return req.respond({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({ ...pendingRow, status: { id: 'cs-approved', statusName: 'Approved' } }),
                    });
                }
                return req.continue();
            });

            await page.goto(`${env.baseUrl}/admin/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('table tbody tr', { timeout: 20000 });

            // 1. Selected Degree Program filter button should use degree-matched hover class (not hover:bg-primary/90)
            await page.evaluate(() => {
                const bsceBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'BSCE');
                bsceBtn?.click();
            });
            const bsceClass = await page.evaluate(() => {
                const bsceBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'BSCE');
                return bsceBtn?.className || '';
            });
            assert.ok(bsceClass.includes('bg-[#1155cc]'), 'Selected BSCE filter button should apply BSCE background');
            assert.ok(!bsceClass.includes('hover:bg-primary/90'), 'Selected BSCE filter button must not retain dark hover:bg-primary/90');

            // 2. Typing BM25 content query then picking Date Preset ("This Month") must clear _sort to preserve BM25 order
            const bm25PresetReqPromise = page.waitForRequest(
                (req) => req.url().includes('/api/admin/hall-of-fame') && req.url().includes('searchContent=licensure'),
                { timeout: 10000 }
            );
            await page.type('input[placeholder="Search by Content (BM25)..."]', 'licensure');
            await page.evaluate(() => {
                const trigger = Array.from(document.querySelectorAll('button[role="combobox"]')).find((b) =>
                    (b.textContent || '').includes('All Time')
                );
                trigger?.click();
            });
            await page.waitForSelector('[role="listbox"] [role="option"]', { timeout: 5000 });
            await page.evaluate(() => {
                const opt = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).find((o) =>
                    (o.textContent || '').trim() === 'This Month'
                );
                opt?.click();
            });
            const bm25PresetReq = await bm25PresetReqPromise;
            const bm25PresetUrl = new URL(bm25PresetReq.url());
            assert.equal(bm25PresetUrl.searchParams.get('searchContent'), 'licensure');
            assert.equal(bm25PresetUrl.searchParams.get('_sort'), null, 'Date preset with BM25 content search must clear default date sort');

            // 3. Switch to For Review tab (real pointer click for Radix Tabs) and test Status modal
            const forReviewTabHandle = await page.evaluateHandle(() =>
                Array.from(document.querySelectorAll('[role="tab"]')).find((t) => (t.textContent || '').trim() === 'For Review') || null
            );
            const forReviewTabEl = forReviewTabHandle.asElement();
            assert.ok(forReviewTabEl, 'For Review tab should exist');
            await forReviewTabEl.click();
            await forReviewTabHandle.dispose();
            await page.waitForFunction(
                () =>
                    Array.from(document.querySelectorAll('[role="tab"]')).some(
                        (t) => (t.textContent || '').trim() === 'For Review' && t.getAttribute('aria-selected') === 'true'
                    ),
                { timeout: 5000 }
            );
            await page.waitForSelector('table tbody tr button[title="Click to change status"]', { timeout: 10000 });
            await page.click('table tbody tr button[title="Click to change status"]');
            await page.waitForSelector('[role="dialog"]', { timeout: 5000 });

            // Change target status to Approved
            await page.evaluate(() => {
                const trigger = document.querySelector('[role="dialog"] button[role="combobox"]');
                trigger?.click();
            });
            await page.waitForSelector('[role="listbox"] [role="option"]', { timeout: 5000 });
            await page.evaluate(() => {
                const opt = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).find((o) =>
                    (o.textContent || '').trim() === 'Approved'
                );
                opt?.click();
            });

            // 3a. Submit against live API for mocked non-existent ID -> 404 error toast, dialog stays open
            const notFoundStatusPromise = page.waitForResponse(
                (res) => res.request().method() === 'PATCH' && res.url().includes('/api/admin/hall-of-fame/hof-review-1/status'),
                { timeout: 10000 }
            );
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
                    (b.textContent || '').trim() === 'Save Changes'
                );
                btn?.click();
            });
            const notFoundStatusRes = await notFoundStatusPromise;
            assert.equal(notFoundStatusRes.status(), 404);
            await page.waitForFunction(() => document.body.innerText.includes('Hall of Fame entry not found'), { timeout: 5000 });
            const dialogStillOpen = await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]')));
            assert.equal(dialogStillOpen, true, 'Status modal should stay open when PATCH fails with 404');

            // 3b. Now allow PATCH 200 -> row must be removed from For Review tab
            patchStatusShouldSucceed = true;
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
                    (b.textContent || '').trim() === 'Save Changes'
                );
                btn?.click();
            });
            await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 });
            await page.waitForFunction(
                () => document.body.innerText.includes('No items found for this category or search criteria.'),
                { timeout: 10000 }
            );

            tracked.assertNoErrors({
                allowStatuses: [404],
                ignoreConsolePatterns: [/404/, /Failed to update status/],
            });
        } finally {
            await page.close();
        }
    });

    await t.test('full-stack live backend workflow: create linked Hall of Fame entry, BM25 content search, edit, and approve to award achievement', async () => {
        const tracked = await createTrackedPage(browser, { viewport: { width: 1440, height: 900 } });
        const { page } = tracked;
        try {
            await authenticateAdminPage(page, env.baseUrl, adminToken);
            await page.goto(`${env.baseUrl}/admin/hall-of-fame`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(
                () => document.querySelector('h1')?.textContent?.trim() === 'Hall of Fame Management',
                { timeout: 20000 }
            );

            // Open Create modal and pick the live seeded consented accomplishment (never internal_only)
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('button')).find((b) =>
                    (b.textContent || '').includes('Create Hall of Fame Entry')
                );
                btn?.click();
            });
            await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
            await page.waitForFunction(
                () => (document.querySelector('[role="dialog"]')?.textContent || '').includes('UI E2E Consented Solar Research Award'),
                { timeout: 10000 }
            );
            const dlgText = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || '');
            assert.ok(!dlgText.includes('UI E2E Secret Internal Record'), 'Live picker must exclude internal_only accomplishments');

            await page.evaluate(() => {
                const pickBtn = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
                    (b.textContent || '').includes('UI E2E Consented Solar Research Award')
                );
                pickBtn?.click();
            });
            await page.waitForFunction(
                () => (document.querySelector('[role="dialog"]')?.textContent || '').includes('Full Name Consent'),
                { timeout: 5000 }
            );

            await page.type('[role="dialog"] input[name="title"]', 'Live Full-Stack Solar Microgrid Honor');
            await page.type(
                '[role="dialog"] textarea[name="content"]',
                'Celebrating pioneering photovoltaic microgrid engineering deployed across Visayas islands.'
            );

            const createResPromise = page.waitForResponse(
                (res) => res.request().method() === 'POST' && res.url().includes('/api/admin/hall-of-fame'),
                { timeout: 10000 }
            );
            await page.evaluate(() => {
                const submitBtn = document.querySelector('[role="dialog"] button[type="submit"]');
                submitBtn?.click();
            });
            const createRes = await createResPromise;
            assert.equal(createRes.status(), 201);
            await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 });

            // Newly persisted row should render in table
            await page.waitForFunction(
                () => document.body.innerText.includes('Live Full-Stack Solar Microgrid Honor'),
                { timeout: 10000 }
            );

            // Live FTS5 BM25 content search finds it by content-only word ("photovoltaic")
            await page.type('input[placeholder="Search by Content (BM25)..."]', 'photovoltaic');
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Submit');
                btn?.click();
            });
            await page.waitForFunction(
                () => document.querySelectorAll('table tbody tr').length === 1 &&
                    document.body.innerText.includes('Live Full-Stack Solar Microgrid Honor'),
                { timeout: 10000 }
            );

            // Transition status Pending -> Approved via Status modal and confirm Hall of Fame achievement is awarded
            await page.click('table tbody tr button[title="Click to change status"]');
            await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
            await page.evaluate(() => {
                const trigger = document.querySelector('[role="dialog"] button[role="combobox"]');
                trigger?.click();
            });
            await page.waitForSelector('[role="listbox"] [role="option"]', { timeout: 5000 });
            await page.evaluate(() => {
                const opt = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).find((o) =>
                    (o.textContent || '').trim() === 'Approved'
                );
                opt?.click();
            });
            const statusResPromise = page.waitForResponse(
                (res) => res.request().method() === 'PATCH' && res.url().includes('/status'),
                { timeout: 10000 }
            );
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
                    (b.textContent || '').trim() === 'Save Changes'
                );
                btn?.click();
            });
            const statusRes = await statusResPromise;
            assert.equal(statusRes.status(), 200);
            await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 });

            // Verify alumnus received Hall of Fame achievement via public userAchievements endpoint
            const achsRes = await fetch(`${env.apiUrl}/api/userAchievements?userId=${encodeURIComponent(seededFixture.userId)}`);
            assert.equal(achsRes.status, 200);
            const achs = await achsRes.json();
            assert.ok(
                achs.some((a) => a.achievement?.achievementCategory === 10002 && a.achievement?.achievementTitle === 'Hall of Fame'),
                'Approving linked Hall of Fame entry through Admin UI should award Hall of Fame achievement'
            );

            tracked.assertNoErrors();
        } finally {
            await page.close();
        }
    });
});
