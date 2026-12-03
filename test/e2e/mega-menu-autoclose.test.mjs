import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { checkDocumentOverflow } from '../helpers/layout.mjs';

let env;
let browser;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function isMenuVisible(page) {
    return page.evaluate(() => Boolean(document.querySelector('[data-testid="mega-menu"]')));
}

async function openMenuByClick(page) {
    await page.waitForSelector('button[aria-label="Menu"]', { timeout: 15000 });
    await page.click('button[aria-label="Menu"]');
    await page.waitForSelector('[data-testid="mega-menu"]', { timeout: 10000 });
}

before(async () => {
    env = await startTestEnv({ copyDb: true });
    browser = await launchBrowser();
});

after(async () => {
    if (browser) await browser.close();
    if (env) await env.close();
});

test('Desktop: backdrop click, Escape key, toggle click, and outside TopBar clicks close MegaMenu cleanly', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    try {
        await page.setViewport({ width: 1280, height: 800 });
        await page.goto(`${env.baseUrl}/about`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await openMenuByClick(page);

        // Verify ARIA state & stacking order (TopBar > MegaMenu > backdrop > Navbar)
        const state = await page.evaluate(() => {
            const toggle = document.querySelector('button[aria-label="Menu"]');
            const menu = document.querySelector('[data-testid="mega-menu"]');
            const backdrop = document.querySelector('[data-testid="mega-menu-backdrop"]');
            const nav = document.querySelector('nav');
            const topBar = toggle?.closest('.sticky');
            return {
                ariaExpanded: toggle?.getAttribute('aria-expanded'),
                ariaControls: toggle?.getAttribute('aria-controls'),
                menuId: menu?.getAttribute('id'),
                topBarZ: topBar ? Number(getComputedStyle(topBar).zIndex) : NaN,
                menuZ: menu ? Number(getComputedStyle(menu).zIndex) : NaN,
                backdropZ: backdrop ? Number(getComputedStyle(backdrop).zIndex) : NaN,
                navZ: nav ? Number(getComputedStyle(nav).zIndex) : NaN,
            };
        });
        assert.equal(state.ariaExpanded, 'true');
        assert.equal(state.ariaControls, 'mega-menu');
        assert.equal(state.menuId, 'mega-menu');
        assert.ok(state.topBarZ > state.menuZ, `TopBar z (${state.topBarZ}) > MegaMenu z (${state.menuZ})`);
        assert.ok(state.menuZ > state.backdropZ, `MegaMenu z (${state.menuZ}) > backdrop z (${state.backdropZ})`);
        assert.ok(state.backdropZ > state.navZ, `backdrop z (${state.backdropZ}) > Navbar z (${state.navZ})`);

        // 1. Clicking hamburger button again closes without double-toggling back open
        await page.click('button[aria-label="Menu"]');
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 5000 });
        const collapsedAria = await page.$eval('button[aria-label="Menu"]', (el) => el.getAttribute('aria-expanded'));
        assert.equal(collapsedAria, 'false');

        // 2. Clicking outside on the backdrop closes the menu and stays on /about (no click-through)
        await openMenuByClick(page);
        const backdropClickPos = await page.evaluate(() => {
            const menuRect = document.querySelector('[data-testid="mega-menu"]').getBoundingClientRect();
            return {
                x: Math.floor(window.innerWidth / 2),
                y: Math.min(window.innerHeight - 20, Math.floor(menuRect.bottom + 40)),
            };
        });
        await page.mouse.click(backdropClickPos.x, backdropClickPos.y);
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 5000 });
        assert.equal(new URL(page.url()).pathname, '/about');

        // 3. Pressing Escape closes the menu and restores focus to hamburger button when focus was inside menu
        await openMenuByClick(page);
        await page.evaluate(() => {
            const firstLink = document.querySelector('[data-testid="mega-menu"] a');
            if (firstLink instanceof HTMLElement) firstLink.focus();
        });
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 5000 });
        const activeLabel = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
        assert.equal(activeLabel, 'Menu', 'Escape should restore focus to the hamburger menu button');

        // 4. Clicking TopBar Logo closes the menu and navigates to /
        await openMenuByClick(page);
        await page.click('a.favi-alum');
        await page.waitForFunction(
            () => window.location.pathname === '/' && !document.querySelector('[data-testid="mega-menu"]'),
            { timeout: 10000 }
        );

        assertNoErrors({
            allowStatuses: [401],
            ignoreConsolePatterns: [
                /Failed to load resource: the server responded with a status of 401/,
                /Failed to load resource: the server responded with a status of 404/,
            ],
        });
    } finally {
        await page.close();
    }
});

test('Desktop: route changes, protected redirects, browser back, external links, and focus-out close MegaMenu', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    try {
        await page.setViewport({ width: 1280, height: 800 });
        await page.goto(`${env.baseUrl}/about`, { waitUntil: 'domcontentloaded', timeout: 60000 });

        // 1. Clicking an external social link closes the menu without leaving it open on return
        await openMenuByClick(page);
        await page.evaluate(() => {
            const socialLink = document.querySelector('[data-testid="mega-menu"] a[href^="https://"]');
            socialLink?.addEventListener('click', (e) => e.preventDefault(), { once: true });
        });
        await page.click('[data-testid="mega-menu"] a[href^="https://"]');
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 5000 });

        // 2. Clicking "Visit USJ-R Website" external link also closes the menu
        await openMenuByClick(page);
        await page.evaluate(() => {
            const usjrLink = document.querySelector('[data-testid="mega-menu"] a[href="https://usjr.edu.ph/"]');
            usjrLink?.addEventListener('click', (e) => e.preventDefault(), { once: true });
        });
        await page.click('[data-testid="mega-menu"] a[href="https://usjr.edu.ph/"]');
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 5000 });

        // 3. Unauthenticated redirect (/directory -> /login) closes the menu
        await openMenuByClick(page);
        await page.click('[data-testid="mega-menu"] a[href="/directory"]');
        await page.waitForFunction(
            () => window.location.pathname === '/login' && !document.querySelector('[data-testid="mega-menu"]'),
            { timeout: 15000 }
        );

        // 4. Browser history.back() while menu is open closes the menu automatically
        await openMenuByClick(page);
        await page.goBack({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
            () => window.location.pathname === '/about' && !document.querySelector('[data-testid="mega-menu"]'),
            { timeout: 10000 }
        );

        // 5. Moving keyboard focus outside TopBar and MegaMenu (e.g. into Navbar) closes the menu
        await openMenuByClick(page);
        await page.evaluate(() => {
            const navLink = document.querySelector('nav a');
            if (navLink instanceof HTMLElement) navLink.focus();
        });
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 5000 });

        assertNoErrors({
            allowStatuses: [401],
            ignoreConsolePatterns: [
                /Failed to load resource: the server responded with a status of 401/,
                /Failed to load resource: the server responded with a status of 404/,
            ],
        });
    } finally {
        await page.close();
    }
});

test('Desktop pointer hover: safe region (TopBar + MegaMenu) stays open, brief exit cancels, sustained exit auto-closes', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    try {
        await page.setViewport({ width: 1280, height: 800 });
        await page.goto(`${env.baseUrl}/about`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await openMenuByClick(page);

        const rects = await page.evaluate(() => {
            const menu = document.querySelector('[data-testid="mega-menu"]').getBoundingClientRect();
            const toggle = document.querySelector('button[aria-label="Menu"]').getBoundingClientRect();
            return {
                toggleCenter: { x: toggle.left + toggle.width / 2, y: toggle.top + toggle.height / 2 },
                menuCenter: { x: menu.left + menu.width / 2, y: menu.top + menu.height / 2 },
                outsidePoint: { x: menu.left + menu.width / 2, y: Math.min(window.innerHeight - 20, menu.bottom + 80) },
            };
        });

        // 1. Move cursor smoothly from TopBar into MegaMenu -> must remain open even after 600ms
        await page.mouse.move(rects.toggleCenter.x, rects.toggleCenter.y);
        await page.mouse.move(rects.menuCenter.x, rects.menuCenter.y, { steps: 6 });
        await sleep(600);
        assert.equal(await isMenuVisible(page), true, 'Menu must remain open while cursor hovers inside MegaMenu');

        // 2. Move briefly outside (< 350ms) and return into MegaMenu -> accidental exit must NOT close it
        await page.mouse.move(rects.outsidePoint.x, rects.outsidePoint.y);
        await sleep(100);
        await page.mouse.move(rects.menuCenter.x, rects.menuCenter.y);
        await sleep(500);
        assert.equal(await isMenuVisible(page), true, 'Brief accidental exit followed by re-entry must keep menu open');

        // 3. Move cursor outside MegaMenu and leave it outside -> must auto-close after brief delay
        await page.mouse.move(rects.outsidePoint.x, rects.outsidePoint.y);
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 2000 });

        assertNoErrors({
            allowStatuses: [401],
            ignoreConsolePatterns: [
                /Failed to load resource: the server responded with a status of 401/,
                /Failed to load resource: the server responded with a status of 404/,
            ],
        });
    } finally {
        await page.close();
    }
});

test('Mobile viewport (375x812): touch open stays open, backdrop tap & navigation close cleanly with zero overflow', async () => {
    const tracked = await createTrackedPage(browser);
    const { page, assertNoErrors } = tracked;

    try {
        await page.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true });
        await page.goto(`${env.baseUrl}/about`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForSelector('button[aria-label="Menu"]', { timeout: 15000 });

        // 1. Tap hamburger via touch -> menu opens and stays open (touch pointerleave must not auto-close it)
        await page.tap('button[aria-label="Menu"]');
        await page.waitForSelector('[data-testid="mega-menu"]', { timeout: 10000 });
        await sleep(650);
        assert.equal(await isMenuVisible(page), true, 'Mobile touch-opened menu must remain open after waiting');

        // Verify zero horizontal overflow with MegaMenu open on 375px mobile viewport
        const openOverflow = await checkDocumentOverflow(page);
        assert.equal(openOverflow.overflows, false, `Mobile menu must not cause horizontal overflow: ${JSON.stringify(openOverflow)}`);

        // 2. Tap backdrop (or empty TopBar area if menu fills viewport) -> menu closes cleanly
        const tapDismiss = await page.evaluate(() => {
            const menuRect = document.querySelector('[data-testid="mega-menu"]').getBoundingClientRect();
            if (menuRect.bottom + 20 < window.innerHeight) {
                return { x: Math.floor(window.innerWidth / 2), y: Math.floor((menuRect.bottom + window.innerHeight) / 2) };
            }
            const topBar = document.querySelector('button[aria-label="Menu"]').closest('.sticky').getBoundingClientRect();
            return { x: Math.floor(topBar.left + topBar.width / 2), y: Math.floor(topBar.top + topBar.height / 2) };
        });
        await page.touchscreen.tap(tapDismiss.x, tapDismiss.y);
        await page.waitForFunction(() => !document.querySelector('[data-testid="mega-menu"]'), { timeout: 5000 });

        // 3. Re-open via touch and tap a MegaMenu link -> navigates and closes menu
        await page.tap('button[aria-label="Menu"]');
        await page.waitForSelector('[data-testid="mega-menu"] a[href="/events"]', { timeout: 5000 });
        await page.tap('[data-testid="mega-menu"] a[href="/events"]');
        await page.waitForFunction(
            () => window.location.pathname === '/events' && !document.querySelector('[data-testid="mega-menu"]'),
            { timeout: 15000 }
        );

        const closedOverflow = await checkDocumentOverflow(page);
        assert.equal(closedOverflow.overflows, false, `Mobile /events must not overflow: ${JSON.stringify(closedOverflow)}`);

        assertNoErrors({
            allowStatuses: [401],
            ignoreConsolePatterns: [
                /Failed to load resource: the server responded with a status of 401/,
                /Failed to load resource: the server responded with a status of 404/,
            ],
        });
    } finally {
        await page.close();
    }
});
