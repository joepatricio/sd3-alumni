import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { getFirstAdmin, mintAdminToken, authenticateAdminPage } from '../helpers/auth.mjs';
import { installCsvDownloadCapture, captureCsvDownload } from '../helpers/csv.mjs';
import { checkDocumentOverflow } from '../helpers/layout.mjs';

let env;
let browser;
let adminToken;

before(async () => {
    env = await startTestEnv({ copyDb: true });
    const admin = getFirstAdmin(env.tempDbPath);
    assert.ok(admin, 'Expected at least one Admin row in copied test DB');
    adminToken = mintAdminToken({ id: admin.id, username: admin.username, jwtSecret: env.jwtSecret });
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

test('Milestone 4 Admin Hall of Fame API stubs enforce auth and return expected stub contracts', async (t) => {
    await t.test('unauthenticated requests to all 5 stub routes are rejected with 401', async () => {
        const checks = [
            ['GET', '/api/admin/hall-of-fame'],
            ['POST', '/api/admin/hall-of-fame'],
            ['PATCH', '/api/admin/hall-of-fame/hof-stub-1'],
            ['PUT', '/api/admin/hall-of-fame/hof-stub-1'],
            ['PATCH', '/api/admin/hall-of-fame/hof-stub-1/status'],
            ['POST', '/api/admin/hall-of-fame/hof-stub-1/status'],
            ['PUT', '/api/admin/hall-of-fame/hof-stub-1/status'],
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

    await t.test('authenticated GET stubs return 200 empty stub payloads with X-API-Stub header', async () => {
        const authHeaders = { Authorization: `Bearer ${adminToken}` };

        const hofRes = await fetch(`${env.apiUrl}/api/admin/hall-of-fame?_page=1&_per_page=20&searchContent=topnotcher`, {
            headers: authHeaders,
        });
        assert.equal(hofRes.status, 200);
        assert.equal(hofRes.headers.get('x-api-stub'), 'true');
        assert.equal(hofRes.headers.get('cache-control'), 'private, no-store');
        const hofJson = await hofRes.json();
        assert.equal(hofJson.stub, true);
        assert.equal(hofJson.items, 0);
        assert.deepEqual(hofJson.data, []);

        const consentedRes = await fetch(`${env.apiUrl}/api/admin/accomplishments/consented`, {
            headers: authHeaders,
        });
        assert.equal(consentedRes.status, 200);
        assert.equal(consentedRes.headers.get('x-api-stub'), 'true');
        assert.equal(consentedRes.headers.get('cache-control'), 'private, no-store');
        const consentedJson = await consentedRes.json();
        assert.equal(consentedJson.stub, true);
        assert.equal(consentedJson.items, 0);
        assert.deepEqual(consentedJson.data, []);
    });

    await t.test('authenticated write stubs return 501 Not Implemented with X-API-Stub header', async () => {
        const headers = {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
        };
        const writeChecks = [
            ['POST', '/api/admin/hall-of-fame', { title: 'Test', content: 'Test content body' }],
            ['PATCH', '/api/admin/hall-of-fame/hof-stub-1', { title: 'Updated' }],
            ['PUT', '/api/admin/hall-of-fame/hof-stub-1', { title: 'Updated' }],
            ['PATCH', '/api/admin/hall-of-fame/hof-stub-1/status', { status: 'Approved' }],
            ['POST', '/api/admin/hall-of-fame/hof-stub-1/status', { status: 'Approved' }],
            ['PUT', '/api/admin/hall-of-fame/hof-stub-1/status', { status: 'Approved' }],
        ];

        for (const [method, endpoint, body] of writeChecks) {
            const res = await fetch(`${env.apiUrl}${endpoint}`, {
                method,
                headers,
                body: JSON.stringify(body),
            });
            assert.equal(res.status, 501, `${method} ${endpoint} should return 501`);
            assert.equal(res.headers.get('x-api-stub'), 'true');
            const payload = await res.json();
            assert.equal(payload.stub, true);
            assert.match(payload.error, /Milestone 4 API stub/i);
        }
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
                    document.body.innerText.includes('Milestone 4 API Stub Active'),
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

            assert.equal(uiState.hasStubBanner, true, 'Stub notice banner should appear when stub: true');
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

            // Submit against live 501 stub and confirm graceful error toast without crash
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
            assert.equal(postRes.status(), 501);

            await page.waitForFunction(
                () => document.body.innerText.includes('Milestone 4 API stub'),
                { timeout: 5000 }
            );

            tracked.assertNoErrors({
                allowStatuses: [501],
                ignoreConsolePatterns: [/501/, /Failed to save Hall of Fame entry/],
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
});
