import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import {
    applyPinchGesture,
    buildCroppedFileName,
    clamp,
    clampPanOffset,
    computeCoverScale,
    computeCropBoxSize,
    computeOutputDimensions,
    computeRenderedImageSize,
    computeResponsiveCropMaxHeight,
    computeSourceCropRect,
    getFileExtension,
    getMaxClientFileBytes,
    isHeifFile,
    isSupportedImageFile,
    MAX_CLIENT_SOURCE_FILE_BYTES,
    MAX_CROP_ZOOM,
    MAX_DIRECT_UPLOAD_FILE_BYTES,
    MIN_CROP_ZOOM,
    renderCroppedImageFile,
    zoomAroundPoint,
} from '../../src/app/components/user/imageCropUtils.ts';

test('file validation handles iOS HEIC, empty MIME, and rejects SVG / non-images', () => {
    assert.equal(getFileExtension('IMG_1234.HEIC'), '.heic');
    assert.equal(getFileExtension('blob'), '');
    assert.equal(getFileExtension('.hidden'), '');

    assert.equal(isHeifFile({ name: 'IMG_0001.HEIC', type: '' }), true);
    assert.equal(isHeifFile({ name: 'photo.heif', type: 'image/heif' }), true);
    assert.equal(isHeifFile({ name: 'photo.jpg', type: 'image/jpeg' }), false);

    assert.equal(isSupportedImageFile({ name: 'photo.jpg', type: 'image/jpeg' }), true);
    assert.equal(isSupportedImageFile({ name: 'IMG_0001.HEIC', type: '' }), true);
    assert.equal(isSupportedImageFile({ name: 'IMG_0002.JPG', type: 'application/octet-stream' }), true);
    assert.equal(isSupportedImageFile({ name: 'vector.svg', type: 'image/svg+xml' }), false);
    assert.equal(isSupportedImageFile({ name: 'vector.svg', type: '' }), false);
    assert.equal(isSupportedImageFile({ name: 'notes.pdf', type: 'application/pdf' }), false);
    assert.equal(isSupportedImageFile({ name: 'script.js', type: 'text/javascript' }), false);

    assert.equal(getMaxClientFileBytes(true), MAX_CLIENT_SOURCE_FILE_BYTES);
    assert.equal(getMaxClientFileBytes(false), MAX_DIRECT_UPLOAD_FILE_BYTES);
    assert.equal(MAX_DIRECT_UPLOAD_FILE_BYTES, 15 * 1024 * 1024);
});

test('cover scale, rendered size, and pan clamping prevent empty edges', () => {
    const natural = { width: 1200, height: 600 }; // 2:1 landscape
    const cropBox = { width: 300, height: 300 }; // 1:1 square

    const cover = computeCoverScale(natural, cropBox);
    assert.equal(cover, 0.5); // 600 * 0.5 = 300 height, 1200 * 0.5 = 600 width

    const rendered1x = computeRenderedImageSize(natural, cropBox, 1);
    assert.deepEqual(rendered1x, { width: 600, height: 300 });

    // At 1x, horizontal pan is bounded to [-150, 150], vertical pan is locked at 0
    assert.deepEqual(clampPanOffset({ x: 500, y: 100 }, natural, cropBox, 1), { x: 150, y: 0 });
    assert.deepEqual(clampPanOffset({ x: -500, y: -100 }, natural, cropBox, 1), { x: -150, y: 0 });

    // At 2x, rendered is 1200x600 -> maxOffsetX = 450, maxOffsetY = 150
    assert.deepEqual(clampPanOffset({ x: 999, y: -999 }, natural, cropBox, 2), { x: 450, y: -150 });
});

test('zoomAroundPoint preserves focal point and clamps zoom bounds', () => {
    const natural = { width: 1000, height: 1000 };
    const cropBox = { width: 300, height: 300 };

    // Center zoom from 1 -> 2 scales offset proportionally
    const centered = zoomAroundPoint(
        { zoom: 1, offsetX: 0, offsetY: 0 },
        2,
        { x: 0, y: 0 },
        natural,
        cropBox,
    );
    assert.deepEqual(centered, { zoom: 2, offsetX: 0, offsetY: 0 });

    // Focal zoom at (50, -30) from 1 -> 2 keeps image point under (50, -30) fixed
    const offCenter = zoomAroundPoint(
        { zoom: 1, offsetX: 0, offsetY: 0 },
        2,
        { x: 50, y: -30 },
        natural,
        cropBox,
    );
    assert.equal(offCenter.zoom, 2);
    assert.equal(offCenter.offsetX, -50);
    assert.equal(offCenter.offsetY, 30);

    // Clamps beyond MAX_CROP_ZOOM and below MIN_CROP_ZOOM
    const overMax = zoomAroundPoint(centered, 99, { x: 0, y: 0 }, natural, cropBox);
    assert.equal(overMax.zoom, MAX_CROP_ZOOM);
    const underMin = zoomAroundPoint(offCenter, 0.2, { x: 0, y: 0 }, natural, cropBox);
    assert.equal(underMin.zoom, MIN_CROP_ZOOM);
    assert.deepEqual({ x: underMin.offsetX, y: underMin.offsetY }, { x: 0, y: 0 });
});

test('applyPinchGesture supports two-finger zoom and simultaneous midpoint pan', () => {
    const natural = { width: 1000, height: 1000 };
    const cropBox = { width: 300, height: 300 };

    // Fingers spread from 100px apart to 200px apart centered at (0, 0) -> zoom doubles
    const zoomedIn = applyPinchGesture(
        { zoom: 1, offsetX: 0, offsetY: 0 },
        { x: -50, y: 0 },
        { x: 50, y: 0 },
        { x: -100, y: 0 },
        { x: 100, y: 0 },
        natural,
        cropBox,
    );
    assert.equal(zoomedIn.zoom, 2);
    assert.equal(zoomedIn.offsetX, 0);
    assert.equal(zoomedIn.offsetY, 0);

    // Two fingers translate right by +20px without changing distance -> pan right by +20px
    const panned = applyPinchGesture(
        zoomedIn,
        { x: -50, y: 0 },
        { x: 50, y: 0 },
        { x: -30, y: 0 },
        { x: 70, y: 0 },
        natural,
        cropBox,
    );
    assert.equal(panned.zoom, 2);
    assert.equal(panned.offsetX, 20);
    assert.equal(panned.offsetY, 0);

    // Degenerate identical points do not produce NaN
    const degenerate = applyPinchGesture(
        zoomedIn,
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 10, y: 10 },
        natural,
        cropBox,
    );
    assert.equal(Number.isFinite(degenerate.zoom), true);
    assert.equal(Number.isFinite(degenerate.offsetX), true);
});

test('computeSourceCropRect maps crop frame accurately into natural coordinates', () => {
    const natural = { width: 800, height: 400 }; // 2:1 landscape
    const cropBox = { width: 200, height: 200 }; // 1:1 square

    // Centered at 1x: crops middle 400x400 square -> sx=200, sy=0, sw=400, sh=400
    const centerRect = computeSourceCropRect(natural, cropBox, { zoom: 1, offsetX: 0, offsetY: 0 });
    assert.deepEqual(centerRect, { sx: 200, sy: 0, sw: 400, sh: 400 });

    // Panned all the way right (+100px CSS = +200px natural): reveals leftmost 400x400 square
    const leftSideRect = computeSourceCropRect(natural, cropBox, { zoom: 1, offsetX: 100, offsetY: 0 });
    assert.deepEqual(leftSideRect, { sx: 0, sy: 0, sw: 400, sh: 400 });

    // Panned all the way left (-100px CSS): reveals rightmost 400x400 square
    const rightSideRect = computeSourceCropRect(natural, cropBox, { zoom: 1, offsetX: -100, offsetY: 0 });
    assert.deepEqual(rightSideRect, { sx: 400, sy: 0, sw: 400, sh: 400 });

    // Zoomed 2x centered: crops central 200x200 square -> sx=300, sy=100, sw=200, sh=200
    const zoomedRect = computeSourceCropRect(natural, cropBox, { zoom: 2, offsetX: 0, offsetY: 0 });
    assert.deepEqual(zoomedRect, { sx: 300, sy: 100, sw: 200, sh: 200 });
});

test('computeCropBoxSize, computeOutputDimensions, buildCroppedFileName, and clamp', () => {
    assert.equal(clamp(NaN, 1, 4), 1);

    // Mobile square avatar
    assert.deepEqual(computeCropBoxSize(280, 1, 300), { width: 280, height: 280 });
    // Desktop 16:9 banner
    const bannerBox = computeCropBoxSize(440, 16 / 9, 280);
    assert.equal(bannerBox.width, 440);
    assert.equal(bannerBox.height, 248);

    // Caps oversized 4000x4000 source at 800x800
    assert.deepEqual(
        computeOutputDimensions({ sx: 0, sy: 0, sw: 4000, sh: 4000 }, 1, 800),
        { width: 800, height: 800 },
    );
    // Does not upscale small 250x250 source
    assert.deepEqual(
        computeOutputDimensions({ sx: 0, sy: 0, sw: 250, sh: 250 }, 1, 800),
        { width: 250, height: 250 },
    );

    assert.equal(buildCroppedFileName('IMG 0001.HEIC', 'image/jpeg'), 'IMG-0001-cropped.jpg');
    assert.equal(buildCroppedFileName('avatar.png', 'image/png'), 'avatar-cropped.png');
    assert.equal(buildCroppedFileName(undefined, 'image/jpeg'), 'image-cropped.jpg');

    // Responsive crop max-height caps short landscape viewports without shrinking desktop/portrait
    assert.equal(computeResponsiveCropMaxHeight(800, 300), 300);
    assert.equal(computeResponsiveCropMaxHeight(812, 300), 300);
    assert.equal(computeResponsiveCropMaxHeight(375, 300), 157);
    assert.equal(computeResponsiveCropMaxHeight(200, 300), 120);
    assert.equal(computeResponsiveCropMaxHeight(NaN, 280), 280);
});

test('renderCroppedImageFile rejects unloaded zero-dimension images cleanly', async () => {
    await assert.rejects(
        () =>
            renderCroppedImageFile({
                image: { naturalWidth: 0, naturalHeight: 0 } as HTMLImageElement,
                cropBox: { width: 200, height: 200 },
                state: { zoom: 1, offsetX: 0, offsetY: 0 },
                aspectRatio: 1,
                maxOutputDimension: 800,
            }),
        /not loaded/i,
    );
});

test('api request interceptor strips Content-Type for FormData payloads and preserves JSON default', async () => {
    registerHooks({
        load(url, context, nextLoad) {
            const res = nextLoad(url, context);
            if (res.source && url.includes('/src/app/')) {
                const src = typeof res.source === 'string'
                    ? res.source
                    : Buffer.from(res.source).toString('utf8');
                if (src.includes('import.meta.env')) {
                    return {
                        ...res,
                        source: `Object.assign(import.meta, { env: { VITE_API_BASE_URL: '/api/' } });\n${src}`,
                    };
                }
            }
            return res;
        },
    });

    const { api } = await import('../../src/app/views/api.ts');
    const capturedHeaders: Array<Record<string, unknown>> = [];

    const mockAdapter = async (config: Record<string, unknown>) => {
        const hdrs = config.headers as { toJSON?: () => Record<string, unknown> } | Record<string, unknown>;
        capturedHeaders.push(typeof hdrs?.toJSON === 'function' ? hdrs.toJSON() : { ...hdrs });
        return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    };

    const form = new FormData();
    form.append('image', new Blob(['x'], { type: 'image/jpeg' }), 'photo.jpg');

    // Default FormData request should have no Content-Type header after request interceptor (XHR sets multipart boundary)
    await api.post('/upload', form, { transformRequest: [], adapter: mockAdapter as never });
    assert.equal(capturedHeaders[0]['Content-Type'], undefined);
    assert.equal(capturedHeaders[0]['content-type'], undefined);

    // Explicit manual multipart/form-data header (e.g. Accomplishments.tsx) should also be stripped
    await api.post('/accomplishments', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        transformRequest: [],
        adapter: mockAdapter as never,
    });
    assert.equal(capturedHeaders[1]['Content-Type'], undefined);
    assert.equal(capturedHeaders[1]['content-type'], undefined);

    // Regular JSON payload should keep application/json
    await api.post('/profiles', { userName: 'Test' }, { transformRequest: [], adapter: mockAdapter as never });
    assert.equal(capturedHeaders[2]['Content-Type'], 'application/json');
});
