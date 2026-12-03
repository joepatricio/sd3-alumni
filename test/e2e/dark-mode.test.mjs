import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { getFirstAdmin, mintAdminToken, authenticateAdminPage } from '../helpers/auth.mjs';
import { checkDocumentOverflow } from '../helpers/layout.mjs';

const THEME_STORAGE_KEY = 'sd3-alumni-theme';

let env;
let browser;
let adminToken;

function parseRgb(cssColor) {
  const match = cssColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  assert.ok(match, `Expected rgb/rgba color, got "${cssColor}"`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeLuminance([r, g, b]) {
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

before(async () => {
  env = await startTestEnv({ copyDb: true });
  const admin = getFirstAdmin(env.tempDbPath);
  adminToken = mintAdminToken({
    id: admin.id,
    username: admin.username,
    jwtSecret: env.jwtSecret,
  });
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  await env?.close();
});

test('Dark mode respects prefers-color-scheme default when no stored preference exists', async () => {
  const { page, assertNoErrors } = await createTrackedPage(browser);
  try {
    await page.setViewport({ width: 1280, height: 800 });

    // 1. Emulate light system preference
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.goto(`${env.frontendUrl}/`, { waitUntil: 'networkidle0' });
    await page.evaluate((key) => localStorage.removeItem(key), THEME_STORAGE_KEY);
    await page.reload({ waitUntil: 'networkidle0' });

    const lightState = await page.evaluate(() => ({
      isDark: document.documentElement.classList.contains('dark'),
      colorScheme: document.documentElement.style.colorScheme,
      ariaPressed: document.querySelector('[data-testid="theme-toggle"]')?.getAttribute('aria-pressed'),
      navBg: getComputedStyle(document.querySelector('nav')).backgroundColor,
    }));
    assert.equal(lightState.isDark, false);
    assert.equal(lightState.colorScheme, 'light');
    assert.equal(lightState.ariaPressed, 'false');
    assert.equal(lightState.navBg, 'rgb(255, 255, 255)');

    // 2. Emulate dark system preference (with no stored preference)
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await page.reload({ waitUntil: 'networkidle0' });

    const darkState = await page.evaluate(() => ({
      isDark: document.documentElement.classList.contains('dark'),
      colorScheme: document.documentElement.style.colorScheme,
      ariaPressed: document.querySelector('[data-testid="theme-toggle"]')?.getAttribute('aria-pressed'),
      navBg: getComputedStyle(document.querySelector('nav')).backgroundColor,
    }));
    assert.equal(darkState.isDark, true);
    assert.equal(darkState.colorScheme, 'dark');
    assert.equal(darkState.ariaPressed, 'true');
    assert.equal(darkState.navBg, 'rgb(30, 41, 59)');

    assertNoErrors('system prefers-color-scheme default');
  } finally {
    await page.close();
  }
});

test('TopBar theme toggle persists in localStorage, preserves brand styling, and maintains readable contrast', async () => {
  const { page, assertNoErrors } = await createTrackedPage(browser);
  try {
    await page.setViewport({ width: 1280, height: 800 });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.goto(`${env.frontendUrl}/`, { waitUntil: 'networkidle0' });
    await page.evaluate((key) => localStorage.removeItem(key), THEME_STORAGE_KEY);
    await page.reload({ waitUntil: 'networkidle0' });

    await page.waitForSelector('[data-testid="theme-toggle"]');
    await page.click('[data-testid="theme-toggle"]');

    const afterToggle = await page.evaluate((key) => {
      const topBar = document.querySelector('.bg-brand-primary');
      const nav = document.querySelector('nav');
      const navLink = nav?.querySelector('a');
      const footer = document.querySelector('footer');
      const eventsSection = document.querySelector('#events');
      const mainWrapper = document.querySelector('.min-h-\\[100dvh\\]');
      return {
        isDark: document.documentElement.classList.contains('dark'),
        stored: localStorage.getItem(key),
        ariaPressed: document.querySelector('[data-testid="theme-toggle"]')?.getAttribute('aria-pressed'),
        topBarBg: topBar ? getComputedStyle(topBar).backgroundColor : '',
        topBarColor: topBar ? getComputedStyle(topBar).color : '',
        navBg: nav ? getComputedStyle(nav).backgroundColor : '',
        navLinkColor: navLink ? getComputedStyle(navLink).color : '',
        footerBg: footer ? getComputedStyle(footer).backgroundColor : '',
        eventsSectionBg: eventsSection ? getComputedStyle(eventsSection).backgroundColor : '',
        canvasBg: mainWrapper ? getComputedStyle(mainWrapper).backgroundColor : '',
      };
    }, THEME_STORAGE_KEY);

    assert.equal(afterToggle.isDark, true);
    assert.equal(afterToggle.stored, 'dark');
    assert.equal(afterToggle.ariaPressed, 'true');

    // Brand TopBar keeps Engineering Ochre background and crisp white text
    assert.equal(afterToggle.topBarBg, 'rgb(217, 119, 6)');
    assert.equal(afterToggle.topBarColor, 'rgb(255, 255, 255)');

    // Dark surfaces and contrast
    assert.equal(afterToggle.canvasBg, 'rgb(15, 23, 42)');
    assert.equal(afterToggle.navBg, 'rgb(30, 41, 59)');
    assert.equal(afterToggle.footerBg, 'rgb(17, 24, 39)');

    // Explicit dark:* utility on #events section beats :where(.dark) .bg-white fallback
    assert.notEqual(
      afterToggle.eventsSectionBg,
      'rgb(30, 41, 59)',
      'Expected explicit dark:bg-slate-950/60 on #events to override .bg-white dark fallback'
    );

    // Nav link text contrast against dark navbar background meets WCAG AA (>= 4.5)
    const navContrast = contrastRatio(parseRgb(afterToggle.navLinkColor), parseRgb(afterToggle.navBg));
    assert.ok(navContrast >= 4.5, `Expected navbar link contrast >= 4.5, got ${navContrast.toFixed(2)}`);

    // Persists across full reload
    await page.reload({ waitUntil: 'networkidle0' });
    const afterReload = await page.evaluate((key) => ({
      isDark: document.documentElement.classList.contains('dark'),
      stored: localStorage.getItem(key),
    }), THEME_STORAGE_KEY);
    assert.equal(afterReload.isDark, true);
    assert.equal(afterReload.stored, 'dark');

    // Toggle back to light mode
    await page.click('[data-testid="theme-toggle"]');
    const backToLight = await page.evaluate((key) => ({
      isDark: document.documentElement.classList.contains('dark'),
      stored: localStorage.getItem(key),
      navBg: getComputedStyle(document.querySelector('nav')).backgroundColor,
    }), THEME_STORAGE_KEY);
    assert.equal(backToLight.isDark, false);
    assert.equal(backToLight.stored, 'light');
    assert.equal(backToLight.navBg, 'rgb(255, 255, 255)');

    assertNoErrors('topbar toggle persistence and contrast');
  } finally {
    await page.close();
  }
});

test('Mobile viewport (375x812) dark mode across MegaMenu and public routes has zero overflow', async () => {
  const { page, assertNoErrors } = await createTrackedPage(browser);
  try {
    await page.setViewport({ width: 375, height: 812 });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.goto(`${env.frontendUrl}/`, { waitUntil: 'networkidle0' });

    await page.waitForSelector('[data-testid="theme-toggle"]');
    await page.click('[data-testid="theme-toggle"]');

    // Open MegaMenu and verify dark surface & no overflow
    await page.click('button[aria-label="Menu"]');
    await page.waitForFunction(() => document.body.innerText.includes('Navigate'));
    const megaMenuBg = await page.evaluate(() => {
      const panel = document.querySelector('.fixed.top-\\[60px\\]');
      return panel ? getComputedStyle(panel).backgroundColor : '';
    });
    assert.equal(megaMenuBg, 'rgb(30, 41, 59)');

    const homeOverflow = await checkDocumentOverflow(page);
    assert.equal(homeOverflow.overflows, false, `Mobile home overflow: ${JSON.stringify(homeOverflow)}`);

    // Verify public routes render cleanly in dark mode
    for (const route of ['/bulletin', '/events', '/about', '/login', '/donate']) {
      await page.goto(`${env.frontendUrl}${route}`, { waitUntil: 'networkidle0' });
      const routeCheck = await page.evaluate(() => ({
        isDark: document.documentElement.classList.contains('dark'),
        hasToggle: Boolean(document.querySelector('[data-testid="theme-toggle"]')),
      }));
      assert.equal(routeCheck.isDark, true, `Expected dark class on ${route}`);
      assert.equal(routeCheck.hasToggle, true, `Expected theme toggle on ${route}`);

      const overflow = await checkDocumentOverflow(page);
      assert.equal(overflow.overflows, false, `Mobile overflow on ${route}: ${JSON.stringify(overflow)}`);
    }

    assertNoErrors('mobile dark mode routes');
  } finally {
    await page.close();
  }
});

test('Admin portal exposes working theme toggle and preserves dark mode', async () => {
  const { page, assertNoErrors } = await createTrackedPage(browser);
  try {
    await page.setViewport({ width: 1280, height: 800 });
    await authenticateAdminPage(page, env.frontendUrl, adminToken);
    await page.goto(`${env.frontendUrl}/admin`, { waitUntil: 'networkidle0' });

    await page.waitForSelector('[data-testid="theme-toggle"]');
    const beforeDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    await page.click('[data-testid="theme-toggle"]');
    const afterDark = await page.evaluate(() => ({
      isDark: document.documentElement.classList.contains('dark'),
      headerBg: getComputedStyle(document.querySelector('header')).backgroundColor,
    }));

    assert.equal(afterDark.isDark, !beforeDark);
    if (afterDark.isDark) {
      assert.equal(afterDark.headerBg, 'rgb(30, 41, 59)');
    } else {
      assert.equal(afterDark.headerBg, 'rgb(255, 255, 255)');
    }

    assertNoErrors('admin portal dark mode toggle');
  } finally {
    await page.close();
  }
});
