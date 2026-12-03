import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { startTestEnv } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { checkDocumentOverflow, checkFilterGeometry } from '../helpers/layout.mjs';

let env;
let browser;
let userToken;

function pickActiveUser(dbPath) {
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
        assert.ok(row, 'Expected at least one Regular or Official user in temp DB');
        return { id: String(row.id), email: String(row.email) };
    } finally {
        db.close();
    }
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

async function waitForDirectoryLoaded(page, expectedMode) {
    await page.waitForFunction(
        (mode) => {
            const region = document.querySelector('[data-view-mode]');
            if (!region) return false;
            if (mode && region.getAttribute('data-view-mode') !== mode) return false;
            if (region.className.includes('opacity-60')) return false;
            return true;
        },
        { timeout: 15000 },
        expectedMode
    );
}

before(async () => {
    env = await startTestEnv({ copyDb: true });
    browser = await launchBrowser();
    const user = pickActiveUser(env.tempDbPath);
    userToken = jwt.sign({ id: user.id, email: user.email }, env.jwtSecret, { expiresIn: '24h' });
});

after(async () => {
    if (browser) {
        await browser.close();
    }
    if (env) {
        await env.close();
    }
});

test('Alumni Directory Compact View toggle, zero-image loading, persistence, print & mobile layout', async (t) => {
    const { page, assertNoErrors } = await createTrackedPage(browser, {
        viewport: { width: 1280, height: 900 },
    });

    try {
        await authenticateUserPage(page, env.baseUrl, userToken);

        const profileRequests = [];
        page.on('request', (req) => {
            const url = req.url();
            if (url.includes('/api/profiles')) {
                profileRequests.push(url);
            }
        });

        await t.test('defaults to Card View with toggle unchecked and 12 items per page', async () => {
            await page.goto(`${env.baseUrl}/directory`, { waitUntil: 'networkidle0' });
            await waitForDirectoryLoaded(page, 'card');

            const initialState = await page.evaluate(() => {
                const toggle = document.querySelector('#compact-view-toggle');
                const region = document.querySelector('[data-view-mode]');
                const images = region ? region.querySelectorAll('img').length : 0;
                const cards = region ? region.querySelectorAll('a[href^="/profile/"]').length : 0;
                return {
                    toggleFound: Boolean(toggle),
                    ariaChecked: toggle?.getAttribute('aria-checked'),
                    viewMode: region?.getAttribute('data-view-mode'),
                    images,
                    cards,
                };
            });

            assert.equal(initialState.toggleFound, true);
            assert.equal(initialState.ariaChecked, 'false');
            assert.equal(initialState.viewMode, 'card');
            assert.ok(initialState.cards > 0 && initialState.cards <= 12, `Expected 1..12 cards, got ${initialState.cards}`);
            assert.equal(initialState.images, initialState.cards);
            assert.ok(
                profileRequests.some((u) => u.includes('_per_page=12')),
                `Expected _per_page=12 request, saw: ${JSON.stringify(profileRequests)}`
            );

            const geom = await checkFilterGeometry(page, '.bg-white.rounded-xl.shadow-sm');
            assert.equal(geom.ok, true, `Filter geometry failed on desktop: ${JSON.stringify(geom)}`);
        });

        await t.test('toggling Compact View switches to text-only list with 0 images and 30 per page', async () => {
            profileRequests.length = 0;

            await page.click('#compact-view-toggle');
            await waitForDirectoryLoaded(page, 'compact');

            const compactState = await page.evaluate(() => {
                const toggle = document.querySelector('#compact-view-toggle');
                const region = document.querySelector('[data-view-mode="compact"]');
                const list = region?.querySelector('ul[aria-label="Alumni directory compact list"]');
                const rows = list ? list.querySelectorAll('li').length : 0;
                const links = list ? list.querySelectorAll('a[href^="/profile/"]').length : 0;
                const images = region ? region.querySelectorAll('img').length : -1;
                const firstHref = list?.querySelector('a[href^="/profile/"]')?.getAttribute('href') || '';
                const firstName = list?.querySelector('a[href^="/profile/"]')?.textContent?.trim() || '';
                return {
                    ariaChecked: toggle?.getAttribute('aria-checked'),
                    hasList: Boolean(list),
                    rows,
                    links,
                    images,
                    firstHref,
                    firstName,
                    stored: sessionStorage.getItem('alumni_directory_filters'),
                };
            });

            assert.equal(compactState.ariaChecked, 'true');
            assert.equal(compactState.hasList, true);
            assert.ok(compactState.rows > 0 && compactState.rows <= 30, `Expected 1..30 rows, got ${compactState.rows}`);
            assert.equal(compactState.links, compactState.rows);
            assert.equal(compactState.images, 0, 'Compact View must render zero <img> elements');
            assert.match(compactState.firstHref, /^\/profile\/.+$/);
            assert.ok(compactState.firstName.length > 0);
            assert.ok(
                profileRequests.some((u) => u.includes('_per_page=30')),
                `Expected _per_page=30 request, saw: ${JSON.stringify(profileRequests)}`
            );
            assert.ok(compactState.stored && JSON.parse(compactState.stored).viewMode === 'compact');
        });

        await t.test('reloading in Compact View persists mode and triggers zero avatar image requests', async () => {
            const avatarImageRequests = [];
            const onReq = (req) => {
                if (req.resourceType() === 'image') {
                    const url = req.url();
                    if (!url.includes('usjr-logo') && !url.includes('usjr-white')) {
                        avatarImageRequests.push(url);
                    }
                }
            };
            page.on('request', onReq);
            try {
                await page.reload({ waitUntil: 'networkidle0' });
                await waitForDirectoryLoaded(page, 'compact');
            } finally {
                page.off('request', onReq);
            }

            const afterReload = await page.evaluate(() => ({
                ariaChecked: document.querySelector('#compact-view-toggle')?.getAttribute('aria-checked'),
                viewMode: document.querySelector('[data-view-mode]')?.getAttribute('data-view-mode'),
                imagesInResults: document.querySelectorAll('[data-view-mode="compact"] img').length,
            }));

            assert.equal(afterReload.ariaChecked, 'true');
            assert.equal(afterReload.viewMode, 'compact');
            assert.equal(afterReload.imagesInResults, 0);
            assert.deepEqual(
                avatarImageRequests,
                [],
                `Expected zero avatar image requests in Compact View, got: ${JSON.stringify(avatarImageRequests)}`
            );
        });

        await t.test('Clear Filters preserves Compact View preference', async () => {
            await page.type('input[placeholder="Search alumni by name..."]', 'a');
            await page.click('button[type="submit"]');
            await waitForDirectoryLoaded(page, 'compact');

            await page.evaluate(() => {
                const buttons = Array.from(document.querySelectorAll('button'));
                const clearBtn = buttons.find((b) => b.textContent?.trim() === 'Clear Filters');
                if (!clearBtn) throw new Error('Clear Filters button not found');
                clearBtn.click();
            });
            await waitForDirectoryLoaded(page, 'compact');

            const state = await page.evaluate(() => ({
                nameValue: document.querySelector('input[placeholder="Search alumni by name..."]')?.value,
                ariaChecked: document.querySelector('#compact-view-toggle')?.getAttribute('aria-checked'),
                viewMode: document.querySelector('[data-view-mode]')?.getAttribute('data-view-mode'),
            }));

            assert.equal(state.nameValue, '');
            assert.equal(state.ariaChecked, 'true');
            assert.equal(state.viewMode, 'compact');
        });

        await t.test('print media hides filters/hero and shows print header with compact rows', async () => {
            await page.emulateMediaType('print');
            try {
                const printCheck = await page.evaluate(() => {
                    const printHeader = document.querySelector('h1');
                    const printHeaderVisible = Array.from(document.querySelectorAll('h1')).some((h1) => {
                        const style = window.getComputedStyle(h1.parentElement || h1);
                        return h1.textContent?.includes('USJ-R SEA Alumni Directory') && style.display !== 'none';
                    });
                    const filterCard = document.querySelector('form')?.closest('.bg-white');
                    const filterHidden = filterCard ? window.getComputedStyle(filterCard).display === 'none' : false;
                    const compactRows = document.querySelectorAll('ul[aria-label="Alumni directory compact list"] li').length;
                    return {
                        hasH1: Boolean(printHeader),
                        printHeaderVisible,
                        filterHidden,
                        compactRows,
                    };
                });

                assert.equal(printCheck.printHeaderVisible, true);
                assert.equal(printCheck.filterHidden, true);
                assert.ok(printCheck.compactRows > 0);
            } finally {
                await page.emulateMediaType('screen');
            }
        });

        await t.test('mobile viewport (375x812) has no horizontal overflow or clipped filter controls', async () => {
            await page.setViewport({ width: 375, height: 812, deviceScaleFactor: 1 });
            await waitForDirectoryLoaded(page, 'compact');

            const overflow = await checkDocumentOverflow(page);
            assert.equal(
                overflow.hasOverflow,
                false,
                `Horizontal overflow detected on mobile: ${JSON.stringify(overflow)}`
            );

            const geom = await checkFilterGeometry(page, '.bg-white.rounded-xl.shadow-sm');
            assert.equal(geom.ok, true, `Filter geometry failed on mobile: ${JSON.stringify(geom)}`);

            await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
        });

        await t.test('clicking a compact row link navigates to the alumnus profile and toggling off restores Card View', async () => {
            const firstHref = await page.$eval(
                'ul[aria-label="Alumni directory compact list"] a[href^="/profile/"]',
                (el) => el.getAttribute('href')
            );
            assert.ok(firstHref);

            await Promise.all([
                page.waitForFunction(
                    (expectedPath) => window.location.pathname === expectedPath,
                    { timeout: 10000 },
                    firstHref
                ),
                page.click('ul[aria-label="Alumni directory compact list"] a[href^="/profile/"]'),
            ]);

            await page.goto(`${env.baseUrl}/directory`, { waitUntil: 'networkidle0' });
            await waitForDirectoryLoaded(page, 'compact');

            await page.click('#compact-view-toggle');
            await waitForDirectoryLoaded(page, 'card');

            const restored = await page.evaluate(() => ({
                ariaChecked: document.querySelector('#compact-view-toggle')?.getAttribute('aria-checked'),
                viewMode: document.querySelector('[data-view-mode]')?.getAttribute('data-view-mode'),
                stored: sessionStorage.getItem('alumni_directory_filters'),
            }));

            assert.equal(restored.ariaChecked, 'false');
            assert.equal(restored.viewMode, 'card');
            assert.equal(restored.stored, null);
        });

        assertNoErrors();
    } finally {
        await page.close();
    }
});
