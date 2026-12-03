import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { startTestEnv, REPO_ROOT } from '../helpers/server.mjs';
import { launchBrowser, createTrackedPage } from '../helpers/browser.mjs';
import { checkDocumentOverflow } from '../helpers/layout.mjs';

let env;
let browser;
let regularUser;
let tempFixturesDir;
const createdUploadFiles = new Set();

function trackUploadedUrl(url) {
    if (typeof url === 'string' && url.startsWith('/uploads/')) {
        createdUploadFiles.add(path.join(REPO_ROOT, url.replace(/^\/+/, '')));
    }
}

async function createTwoTonePng(filePath, width = 240, height = 120) {
    const raw = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 3;
            if (x < width / 2) {
                // Left half: pure red
                raw[idx] = 220;
                raw[idx + 1] = 20;
                raw[idx + 2] = 20;
            } else {
                // Right half: pure blue
                raw[idx] = 20;
                raw[idx + 1] = 20;
                raw[idx + 2] = 220;
            }
        }
    }
    await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(filePath);
}

function getRegularUserFromTempDb(dbPath) {
    const db = new Database(dbPath, { readonly: true });
    try {
        const row = db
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
        assert.ok(row, 'Temp DB must contain at least one Regular user');
        return row;
    } finally {
        db.close();
    }
}

async function authenticateUserPage(page, frontendUrl, user) {
    const token = jwt.sign(
        { id: user.id, email: user.email },
        env.jwtSecret,
        { expiresIn: '2h' }
    );
    const originUrl = new URL(frontendUrl);
    await page.setCookie({
        name: 'token',
        value: token,
        domain: originUrl.hostname,
        path: '/',
        httpOnly: false,
        secure: false,
    });
    await page.goto(frontendUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate((t) => {
        localStorage.setItem('token', t);
    }, token);
}

before(async () => {
    tempFixturesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd3-img-upload-'));
    env = await startTestEnv({ copyDb: true });
    regularUser = getRegularUserFromTempDb(env.tempDbPath);
    browser = await launchBrowser();
});

after(async () => {
    for (const filePath of createdUploadFiles) {
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
            // ignore cleanup errors
        }
    }
    if (tempFixturesDir && fs.existsSync(tempFixturesDir)) {
        fs.rmSync(tempFixturesDir, { recursive: true, force: true });
    }
    if (browser) await browser.close();
    if (env) await env.close();
});

test('UI E2E: ImageUpload supports interactive crop, zoom, drag-pan, repeat selection, and mobile viewport', async (t) => {
    const samplePngPath = path.join(tempFixturesDir, 'two-tone-240x120.png');
    await createTwoTonePng(samplePngPath, 240, 120);

    await t.test('desktop profile edit: accessible input, zoom + drag pan crops left red half as 1:1 avatar, and repeat selection re-opens cropper', async () => {
        const { page, assertNoErrors } = await createTrackedPage(browser, {
            viewport: { width: 1280, height: 800 },
        });
        try {
            await authenticateUserPage(page, env.baseUrl, regularUser);
            await page.goto(`${env.baseUrl}/profile/edit`, { waitUntil: 'networkidle2' });

            const inputSelector = 'input[data-testid="image-upload-input"]';
            await page.waitForSelector(inputSelector, { timeout: 15000 });

            // Verify iOS-friendly input styling (NOT display: none), associated label,
            // and preview avatar tap target (with remove button kept outside the label)
            const inputMeta = await page.evaluate((sel) => {
                const input = document.querySelector(sel);
                const style = input ? getComputedStyle(input) : null;
                const label = input?.id ? document.querySelector(`label[for="${input.id}"]`) : null;
                const previewLabel = document.querySelector('label[data-testid="image-upload-preview-label"]');
                const removeBtn = document.querySelector('button[aria-label="Remove image"]');
                return {
                    exists: Boolean(input),
                    display: style?.display || null,
                    hasLabel: Boolean(label),
                    previewLabelMatchesInput: Boolean(previewLabel && input?.id && previewLabel.getAttribute('for') === input.id),
                    removeBtnOutsideLabel: Boolean(!removeBtn || !previewLabel?.contains(removeBtn)),
                };
            }, inputSelector);
            assert.equal(inputMeta.exists, true);
            assert.notEqual(inputMeta.display, 'none', 'File input must not use display:none (breaks iOS Safari picker)');
            assert.equal(inputMeta.hasLabel, true, 'File input must have an explicit <label htmlFor=...>');
            assert.equal(inputMeta.previewLabelMatchesInput, true, 'Preview avatar should be wrapped in <label htmlFor=...> for iOS tap affordance');
            assert.equal(inputMeta.removeBtnOutsideLabel, true, 'Remove button must stay outside preview <label> to avoid accidental picker launches');

            // Capture multipart Content-Type header sent to /api/upload
            let uploadContentType = '';
            let uploadedUrl = '';
            page.on('request', (req) => {
                if (req.url().includes('/api/upload') && req.method() === 'POST') {
                    uploadContentType = req.headers()['content-type'] || '';
                }
            });
            page.on('response', async (res) => {
                if (res.url().includes('/api/upload') && res.request().method() === 'POST' && res.status() === 200) {
                    try {
                        const body = await res.json();
                        if (body?.url) {
                            uploadedUrl = body.url;
                            trackUploadedUrl(body.url);
                        }
                    } catch {
                        // ignore
                    }
                }
            });

            // Upload 240x120 two-tone image (left=red, right=blue)
            const fileInput = await page.$(inputSelector);
            await fileInput.uploadFile(samplePngPath);

            // Crop dialog should open
            await page.waitForSelector('[data-testid="image-crop-dialog"]', { timeout: 10000 });
            await page.waitForSelector('[data-testid="image-crop-viewport"] img', { timeout: 10000 });

            // Wait until image finishes loading (Apply button becomes enabled)
            await page.waitForFunction(
                () => {
                    const btn = document.querySelector('[data-testid="image-crop-apply"]');
                    return Boolean(btn && !btn.disabled);
                },
                { timeout: 10000 }
            );

            // Initial zoom should be 100%
            const initialZoom = await page.$eval('[data-testid="image-crop-zoom-value"]', (el) => el.textContent?.trim());
            assert.equal(initialZoom, '100%');

            // Click Zoom In button -> 120%
            await page.click('button[aria-label="Zoom in"]');
            const zoomedLabel = await page.$eval('[data-testid="image-crop-zoom-value"]', (el) => el.textContent?.trim());
            assert.equal(zoomedLabel, '120%');

            // Drag image to the right inside the crop viewport to bring the RED left half into the crop frame
            const vpBox = await page.$eval('[data-testid="image-crop-viewport"]', (el) => {
                const r = el.getBoundingClientRect();
                return { x: r.left, y: r.top, width: r.width, height: r.height };
            });
            const startX = vpBox.x + vpBox.width / 2;
            const startY = vpBox.y + vpBox.height / 2;
            await page.mouse.move(startX, startY);
            await page.mouse.down();
            await page.mouse.move(startX + 260, startY, { steps: 10 });
            await page.mouse.up();

            // Apply crop and upload
            const uploadDonePromise = page.waitForResponse(
                (res) => res.url().includes('/api/upload') && res.request().method() === 'POST',
                { timeout: 15000 }
            );
            await page.click('[data-testid="image-crop-apply"]');
            const uploadRes = await uploadDonePromise;
            assert.equal(uploadRes.status(), 200);

            // Wait for crop dialog to close
            await page.waitForFunction(
                () => !document.querySelector('[data-testid="image-crop-dialog"]'),
                { timeout: 10000 }
            );

            // Verify multipart Content-Type includes a boundary generated by the browser
            assert.match(
                uploadContentType,
                /^multipart\/form-data;\s*boundary=/i,
                `Expected multipart/form-data with boundary, got: ${uploadContentType}`
            );

            // Verify uploaded cropped image is 1:1 square and predominantly RED (proving pan+crop took effect)
            assert.ok(uploadedUrl, 'Upload should return a /uploads/... URL');
            const imgRes = await fetch(`${env.apiUrl}${uploadedUrl}`);
            assert.equal(imgRes.status, 200);
            const imgBuf = Buffer.from(await imgRes.arrayBuffer());
            const meta = await sharp(imgBuf).metadata();
            assert.equal(meta.width, meta.height, `Expected 1:1 cropped avatar, got ${meta.width}x${meta.height}`);

            const stats = await sharp(imgBuf).stats();
            const meanRed = stats.channels[0].mean;
            const meanBlue = stats.channels[2].mean;
            assert.ok(
                meanRed > 180 && meanBlue < 60,
                `Expected cropped red half (R>180, B<60), got R=${meanRed.toFixed(1)}, B=${meanBlue.toFixed(1)}`
            );

            // Verify clicking "Crop & Zoom" on the already-cached preview hydrates naturalSize cleanly
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('button')).find((b) =>
                    b.textContent?.includes('Crop & Zoom')
                );
                btn?.click();
            });
            await page.waitForSelector('[data-testid="image-crop-dialog"]', { timeout: 10000 });
            await page.waitForFunction(
                () => {
                    const btn = document.querySelector('[data-testid="image-crop-apply"]');
                    return Boolean(btn && !btn.disabled);
                },
                { timeout: 10000 }
            );
            await page.evaluate(() => {
                const buttons = Array.from(document.querySelectorAll('[data-testid="image-crop-dialog"] button'));
                const cancelBtn = buttons.find((b) => b.textContent?.trim() === 'Cancel');
                cancelBtn?.click();
            });
            await page.waitForFunction(
                () => !document.querySelector('[data-testid="image-crop-dialog"]'),
                { timeout: 10000 }
            );

            // Verify re-selecting the exact same file opens the crop modal again (input.value reset fix for iOS)
            const fileInputAgain = await page.$(inputSelector);
            await fileInputAgain.uploadFile(samplePngPath);
            await page.waitForSelector('[data-testid="image-crop-dialog"]', { timeout: 10000 });

            // Cancel closes cleanly
            await page.evaluate(() => {
                const buttons = Array.from(document.querySelectorAll('[data-testid="image-crop-dialog"] button'));
                const cancelBtn = buttons.find((b) => b.textContent?.trim() === 'Cancel');
                cancelBtn?.click();
            });
            await page.waitForFunction(
                () => !document.querySelector('[data-testid="image-crop-dialog"]'),
                { timeout: 10000 }
            );

            // Persist the uploaded profile picture via "Accept Changes" and confirm it survives reload
            const patchProfilePromise = page.waitForResponse(
                (res) => res.url().includes('/api/profiles/') && res.request().method() === 'PATCH',
                { timeout: 15000 }
            );
            await page.evaluate(() => {
                const submitBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find((b) =>
                    b.textContent?.includes('Accept Changes')
                );
                submitBtn?.click();
            });
            const patchRes = await patchProfilePromise;
            assert.equal(patchRes.status(), 200, 'Saving profile with cropped avatar must return 200');

            await page.goto(`${env.baseUrl}/profile/edit`, { waitUntil: 'networkidle2' });
            await page.waitForSelector('label[data-testid="image-upload-preview-label"] img', { timeout: 15000 });
            const persistedSrc = await page.$eval(
                'label[data-testid="image-upload-preview-label"] img',
                (img) => img.getAttribute('src') || ''
            );
            assert.equal(persistedSrc, uploadedUrl, 'Persisted profile avatar should survive page reload');

            assertNoErrors();
        } finally {
            await page.close();
        }
    });

    await t.test('mobile 375x812 viewport: crop modal renders without horizontal overflow and fits viewport', async () => {
        const { page, assertNoErrors } = await createTrackedPage(browser, {
            viewport: { width: 375, height: 812, isMobile: true, hasTouch: true },
        });
        try {
            await authenticateUserPage(page, env.baseUrl, regularUser);
            await page.goto(`${env.baseUrl}/profile/edit`, { waitUntil: 'networkidle2' });

            const inputSelector = 'input[data-testid="image-upload-input"]';
            await page.waitForSelector(inputSelector, { timeout: 15000 });

            const fileInput = await page.$(inputSelector);
            await fileInput.uploadFile(samplePngPath);

            await page.waitForSelector('[data-testid="image-crop-dialog"]', { timeout: 10000 });
            await page.waitForFunction(
                () => {
                    const btn = document.querySelector('[data-testid="image-crop-apply"]');
                    return Boolean(btn && !btn.disabled);
                },
                { timeout: 10000 }
            );

            const overflow = await checkDocumentOverflow(page);
            assert.equal(overflow.hasOverflow, false, `Mobile crop modal caused horizontal overflow: ${JSON.stringify(overflow)}`);

            const dialogGeom = await page.evaluate(() => {
                const dialog = document.querySelector('[data-testid="image-crop-dialog"]');
                const viewport = document.querySelector('[data-testid="image-crop-viewport"]');
                const applyBtn = document.querySelector('[data-testid="image-crop-apply"]');
                const dRect = dialog?.getBoundingClientRect();
                const vRect = viewport?.getBoundingClientRect();
                const bRect = applyBtn?.getBoundingClientRect();
                return {
                    dialogFitsX: Boolean(dRect && dRect.left >= 0 && dRect.right <= window.innerWidth + 1),
                    viewportFitsX: Boolean(vRect && vRect.left >= 0 && vRect.right <= window.innerWidth + 1),
                    applyVisibleY: Boolean(bRect && bRect.bottom <= window.innerHeight + 1),
                    touchAction: viewport ? getComputedStyle(viewport).touchAction : '',
                };
            });

            assert.equal(dialogGeom.dialogFitsX, true, `Dialog overflows mobile width: ${JSON.stringify(dialogGeom)}`);
            assert.equal(dialogGeom.viewportFitsX, true, `Crop viewport overflows mobile width: ${JSON.stringify(dialogGeom)}`);
            assert.equal(dialogGeom.applyVisibleY, true, `Apply button overflows mobile height: ${JSON.stringify(dialogGeom)}`);
            assert.equal(dialogGeom.touchAction, 'none', 'Crop viewport must set touch-action: none for smooth touch drag/pinch');

            assertNoErrors();
        } finally {
            await page.close();
        }
    });

    await t.test('mobile landscape 667x375 viewport: crop modal stays bounded vertically and scrolls to Apply & Upload', async () => {
        const { page, assertNoErrors } = await createTrackedPage(browser, {
            viewport: { width: 667, height: 375, isMobile: true, hasTouch: true },
        });
        try {
            await authenticateUserPage(page, env.baseUrl, regularUser);
            await page.goto(`${env.baseUrl}/profile/edit`, { waitUntil: 'networkidle2' });

            const inputSelector = 'input[data-testid="image-upload-input"]';
            await page.waitForSelector(inputSelector, { timeout: 15000 });

            const fileInput = await page.$(inputSelector);
            await fileInput.uploadFile(samplePngPath);

            await page.waitForSelector('[data-testid="image-crop-dialog"]', { timeout: 10000 });
            await page.waitForFunction(
                () => {
                    const btn = document.querySelector('[data-testid="image-crop-apply"]');
                    return Boolean(btn && !btn.disabled);
                },
                { timeout: 10000 }
            );

            const overflow = await checkDocumentOverflow(page);
            assert.equal(overflow.hasOverflow, false, `Landscape crop modal caused horizontal overflow: ${JSON.stringify(overflow)}`);

            const landscapeGeom = await page.evaluate(() => {
                const dialog = document.querySelector('[data-testid="image-crop-dialog"]');
                const viewport = document.querySelector('[data-testid="image-crop-viewport"]');
                const applyBtn = document.querySelector('[data-testid="image-crop-apply"]');
                if (!dialog || !viewport || !applyBtn) return null;
                const dStyle = getComputedStyle(dialog);
                const dRect = dialog.getBoundingClientRect();
                const vRect = viewport.getBoundingClientRect();
                // Scroll dialog to bottom to ensure footer actions are reachable
                dialog.scrollTop = dialog.scrollHeight;
                const bRectAfterScroll = applyBtn.getBoundingClientRect();
                return {
                    overflowY: dStyle.overflowY,
                    dialogHeight: dRect.height,
                    cropViewportHeight: vRect.height,
                    viewportHeight: window.innerHeight,
                    dialogFitsY: dRect.top >= -1 && dRect.bottom <= window.innerHeight + 1,
                    applyReachableAfterScroll:
                        bRectAfterScroll.top >= dRect.top - 1 &&
                        bRectAfterScroll.bottom <= dRect.bottom + 1 &&
                        bRectAfterScroll.bottom <= window.innerHeight + 1,
                };
            });

            assert.ok(landscapeGeom, 'Landscape dialog geometry should be measurable');
            assert.equal(landscapeGeom.overflowY, 'auto', `Crop dialog must allow vertical scrolling on short viewports: ${JSON.stringify(landscapeGeom)}`);
            assert.ok(
                landscapeGeom.cropViewportHeight <= 180,
                `Crop viewport (touch-action:none) should shrink on 667x375 landscape to avoid trapping touch scroll: ${JSON.stringify(landscapeGeom)}`
            );
            assert.equal(landscapeGeom.dialogFitsY, true, `Crop dialog overflows landscape viewport height: ${JSON.stringify(landscapeGeom)}`);
            assert.equal(landscapeGeom.applyReachableAfterScroll, true, `Apply button must be reachable via scroll on 667x375 landscape: ${JSON.stringify(landscapeGeom)}`);

            assertNoErrors();
        } finally {
            await page.close();
        }
    });
});
