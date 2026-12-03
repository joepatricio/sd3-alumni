export interface Size2D {
    width: number;
    height: number;
}

export interface Point2D {
    x: number;
    y: number;
}

export interface CropState {
    zoom: number;
    offsetX: number;
    offsetY: number;
}

export interface SourceCropRect {
    sx: number;
    sy: number;
    sw: number;
    sh: number;
}

export const MIN_CROP_ZOOM = 1;
export const MAX_CROP_ZOOM = 4;
export const MAX_CLIENT_SOURCE_FILE_BYTES = 25 * 1024 * 1024; // Allow large raw mobile photos before cropping
export const MAX_DIRECT_UPLOAD_FILE_BYTES = 15 * 1024 * 1024; // Matches server POST /api/upload 15 MB ceiling when crop is disabled
export const MAX_UPLOAD_OUTPUT_BYTES = 5 * 1024 * 1024; // Target <= 5 MB after client-side crop/compression

export function getMaxClientFileBytes(enableCrop: boolean): number {
    return enableCrop ? MAX_CLIENT_SOURCE_FILE_BYTES : MAX_DIRECT_UPLOAD_FILE_BYTES;
}

/**
 * Computes a responsive max height for the crop viewport so short/landscape mobile
 * viewports (e.g., iPhone 667x375) keep the touch-action:none crop box compact
 * instead of filling the entire scrollable dialog and trapping vertical scroll.
 */
export function computeResponsiveCropMaxHeight(viewportHeight: number, baseMaxHeight: number): number {
    const safeBase = Math.max(120, Math.floor(Number.isFinite(baseMaxHeight) ? baseMaxHeight : 300));
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0 || viewportHeight >= 600) {
        return safeBase;
    }
    return Math.min(safeBase, Math.max(120, Math.floor(viewportHeight * 0.42)));
}

const IMAGE_FILE_EXTENSIONS = new Set([
    '.jpg',
    '.jpeg',
    '.png',
    '.webp',
    '.gif',
    '.bmp',
    '.heic',
    '.heif',
    '.avif',
]);

const HEIF_EXTENSIONS = new Set(['.heic', '.heif']);

export function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min === 0 ? 0 : min;
    if (min > max) return min === 0 ? 0 : min;
    const clamped = Math.min(max, Math.max(min, value));
    return clamped === 0 ? 0 : clamped;
}

export function getFileExtension(fileName: string): string {
    const trimmed = String(fileName || '').trim();
    const dotIdx = trimmed.lastIndexOf('.');
    if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return '';
    return trimmed.slice(dotIdx).toLowerCase();
}

export function isHeifFile(file: Pick<File, 'name' | 'type'>): boolean {
    const mime = String(file.type || '').toLowerCase();
    if (mime === 'image/heic' || mime === 'image/heif' || mime === 'image/heic-sequence' || mime === 'image/heif-sequence') {
        return true;
    }
    return HEIF_EXTENSIONS.has(getFileExtension(file.name));
}

/**
 * Validates whether a selected File looks like a supported raster image.
 * Explicitly tolerates empty `file.type` (common on iOS/mobile pickers for HEIC/iCloud files)
 * by falling back to file extension checks, while rejecting SVG to avoid script execution risks.
 */
export function isSupportedImageFile(file: Pick<File, 'name' | 'type'>): boolean {
    const mime = String(file.type || '').trim().toLowerCase();
    const ext = getFileExtension(file.name);

    if (mime === 'image/svg+xml' || ext === '.svg') {
        return false;
    }

    if (mime.startsWith('image/')) {
        return true;
    }

    if (!mime || mime === 'application/octet-stream') {
        return IMAGE_FILE_EXTENSIONS.has(ext);
    }

    return false;
}

/**
 * Computes the base scale factor so the natural image completely covers the crop box at zoom = 1.
 */
export function computeCoverScale(natural: Size2D, cropBox: Size2D): number {
    if (natural.width <= 0 || natural.height <= 0 || cropBox.width <= 0 || cropBox.height <= 0) {
        return 1;
    }
    return Math.max(cropBox.width / natural.width, cropBox.height / natural.height);
}

/**
 * Computes rendered image size in CSS pixels at a given zoom level.
 */
export function computeRenderedImageSize(natural: Size2D, cropBox: Size2D, zoom: number): Size2D {
    const safeZoom = clamp(zoom, MIN_CROP_ZOOM, MAX_CROP_ZOOM);
    const totalScale = computeCoverScale(natural, cropBox) * safeZoom;
    return {
        width: natural.width * totalScale,
        height: natural.height * totalScale,
    };
}

/**
 * Clamps center-relative pan offsets so the image edges never pull inside the crop frame.
 */
export function clampPanOffset(
    offset: Point2D,
    natural: Size2D,
    cropBox: Size2D,
    zoom: number,
): Point2D {
    const rendered = computeRenderedImageSize(natural, cropBox, zoom);
    const maxOffsetX = Math.max(0, (rendered.width - cropBox.width) / 2);
    const maxOffsetY = Math.max(0, (rendered.height - cropBox.height) / 2);
    return {
        x: clamp(offset.x, -maxOffsetX, maxOffsetX),
        y: clamp(offset.y, -maxOffsetY, maxOffsetY),
    };
}

/**
 * Applies a zoom change anchored around `focalPoint` (in coordinates relative to the crop box center),
 * keeping the image pixel under `focalPoint` stationary and clamping pan offsets within valid bounds.
 */
export function zoomAroundPoint(
    current: CropState,
    nextZoom: number,
    focalPoint: Point2D,
    natural: Size2D,
    cropBox: Size2D,
    minZoom: number = MIN_CROP_ZOOM,
    maxZoom: number = MAX_CROP_ZOOM,
): CropState {
    const oldZoom = clamp(current.zoom, minZoom, maxZoom);
    const clampedZoom = clamp(nextZoom, minZoom, maxZoom);
    const ratio = oldZoom > 0 ? clampedZoom / oldZoom : 1;

    const rawOffsetX = focalPoint.x - (focalPoint.x - current.offsetX) * ratio;
    const rawOffsetY = focalPoint.y - (focalPoint.y - current.offsetY) * ratio;
    const clampedOffset = clampPanOffset(
        { x: rawOffsetX, y: rawOffsetY },
        natural,
        cropBox,
        clampedZoom,
    );

    return {
        zoom: clampedZoom,
        offsetX: clampedOffset.x,
        offsetY: clampedOffset.y,
    };
}

/**
 * Computes the updated CropState from a two-finger pinch gesture moving from (prevA, prevB) to (nextA, nextB),
 * where points are in coordinates relative to the crop box center.
 */
export function applyPinchGesture(
    current: CropState,
    prevA: Point2D,
    prevB: Point2D,
    nextA: Point2D,
    nextB: Point2D,
    natural: Size2D,
    cropBox: Size2D,
    minZoom: number = MIN_CROP_ZOOM,
    maxZoom: number = MAX_CROP_ZOOM,
): CropState {
    const prevMid: Point2D = {
        x: (prevA.x + prevB.x) / 2,
        y: (prevA.y + prevB.y) / 2,
    };
    const nextMid: Point2D = {
        x: (nextA.x + nextB.x) / 2,
        y: (nextA.y + nextB.y) / 2,
    };

    const prevDist = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
    const nextDist = Math.hypot(nextB.x - nextA.x, nextB.y - nextA.y);

    const panned: CropState = {
        zoom: current.zoom,
        offsetX: current.offsetX + (nextMid.x - prevMid.x),
        offsetY: current.offsetY + (nextMid.y - prevMid.y),
    };

    if (prevDist < 1 || nextDist < 1) {
        const clamped = clampPanOffset(
            { x: panned.offsetX, y: panned.offsetY },
            natural,
            cropBox,
            panned.zoom,
        );
        return { zoom: panned.zoom, offsetX: clamped.x, offsetY: clamped.y };
    }

    const scaleFactor = nextDist / prevDist;
    return zoomAroundPoint(
        panned,
        panned.zoom * scaleFactor,
        nextMid,
        natural,
        cropBox,
        minZoom,
        maxZoom,
    );
}

/**
 * Computes responsive crop box dimensions fitting cleanly inside `availableWidth` and `maxHeight`
 * while preserving the requested `aspectRatio`.
 */
export function computeCropBoxSize(
    availableWidth: number,
    aspectRatio: number,
    maxHeight: number = 320,
): Size2D {
    const safeRatio = aspectRatio > 0 && Number.isFinite(aspectRatio) ? aspectRatio : 1;
    const maxW = Math.max(160, Math.floor(availableWidth));
    const maxH = Math.max(120, Math.floor(maxHeight));

    let width = maxW;
    let height = Math.round(width / safeRatio);

    if (height > maxH) {
        height = maxH;
        width = Math.round(height * safeRatio);
    }

    return {
        width: Math.max(1, width),
        height: Math.max(1, height),
    };
}

/**
 * Maps the visible crop frame back to source pixel coordinates in the natural image.
 */
export function computeSourceCropRect(
    natural: Size2D,
    cropBox: Size2D,
    state: CropState,
): SourceCropRect {
    const safeZoom = clamp(state.zoom, MIN_CROP_ZOOM, MAX_CROP_ZOOM);
    const totalScale = computeCoverScale(natural, cropBox) * safeZoom;
    const clampedOffset = clampPanOffset(
        { x: state.offsetX, y: state.offsetY },
        natural,
        cropBox,
        safeZoom,
    );

    const imgLeft = (cropBox.width - natural.width * totalScale) / 2 + clampedOffset.x;
    const imgTop = (cropBox.height - natural.height * totalScale) / 2 + clampedOffset.y;

    const rawSx = -imgLeft / totalScale;
    const rawSy = -imgTop / totalScale;
    const rawSw = cropBox.width / totalScale;
    const rawSh = cropBox.height / totalScale;

    const sx = clamp(rawSx, 0, Math.max(0, natural.width - 1));
    const sy = clamp(rawSy, 0, Math.max(0, natural.height - 1));
    const sw = clamp(rawSw, 1, Math.max(1, natural.width - sx));
    const sh = clamp(rawSh, 1, Math.max(1, natural.height - sy));

    return { sx, sy, sw, sh };
}

/**
 * Computes bounded export dimensions preserving exact crop aspect ratio without upscaling
 * past the natural cropped resolution.
 */
export function computeOutputDimensions(
    sourceRect: SourceCropRect,
    aspectRatio: number,
    maxOutputDimension: number,
): Size2D {
    const safeRatio = aspectRatio > 0 && Number.isFinite(aspectRatio) ? aspectRatio : 1;
    const safeMax = Math.max(64, Math.round(maxOutputDimension));
    const naturalLongest = Math.max(sourceRect.sw, sourceRect.sh);
    const targetLongest = Math.max(1, Math.min(safeMax, Math.round(naturalLongest)));

    if (safeRatio >= 1) {
        return {
            width: targetLongest,
            height: Math.max(1, Math.round(targetLongest / safeRatio)),
        };
    }

    return {
        width: Math.max(1, Math.round(targetLongest * safeRatio)),
        height: targetLongest,
    };
}

/**
 * Produces a clean, web-safe base filename with the target output extension.
 */
export function buildCroppedFileName(originalName: string | undefined, mimeType: string): string {
    const ext = mimeType === 'image/png' ? '.png' : mimeType === 'image/webp' ? '.webp' : '.jpg';
    const raw = String(originalName || 'image').trim();
    const dotIdx = raw.lastIndexOf('.');
    const stem = (dotIdx > 0 ? raw.slice(0, dotIdx) : raw)
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'image';
    return `${stem}-cropped${ext}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
    return new Promise((resolve) => {
        if (typeof canvas.toBlob === 'function') {
            canvas.toBlob((blob) => resolve(blob), mimeType, quality);
            return;
        }
        // Fallback for very old browsers without HTMLCanvasElement.prototype.toBlob
        try {
            const dataUrl = canvas.toDataURL(mimeType, quality);
            const parts = dataUrl.split(',');
            const byteString = atob(parts[1] || '');
            const bytes = new Uint8Array(byteString.length);
            for (let i = 0; i < byteString.length; i += 1) {
                bytes[i] = byteString.charCodeAt(i);
            }
            resolve(new Blob([bytes], { type: mimeType }));
        } catch {
            resolve(null);
        }
    });
}

/**
 * Renders the selected crop area from `image` onto an offscreen canvas and exports
 * a compressed, web-safe File (JPEG or PNG) sized for reliable upload on iOS and desktop.
 */
export async function renderCroppedImageFile(options: {
    image: HTMLImageElement;
    cropBox: Size2D;
    state: CropState;
    aspectRatio: number;
    maxOutputDimension: number;
    originalFileName?: string;
    preferPng?: boolean;
}): Promise<File> {
    const {
        image,
        cropBox,
        state,
        aspectRatio,
        maxOutputDimension,
        originalFileName,
        preferPng = false,
    } = options;

    const natural: Size2D = {
        width: image.naturalWidth,
        height: image.naturalHeight,
    };

    if (natural.width <= 0 || natural.height <= 0) {
        throw new Error('Image is not loaded yet.');
    }

    const sourceRect = computeSourceCropRect(natural, cropBox, state);
    const outSize = computeOutputDimensions(sourceRect, aspectRatio, maxOutputDimension);

    const canvas = document.createElement('canvas');
    canvas.width = outSize.width;
    canvas.height = outSize.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Could not initialize image canvas.');
    }

    try {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        const drawToCanvas = (fillWhiteBackground: boolean) => {
            ctx.clearRect(0, 0, outSize.width, outSize.height);
            if (fillWhiteBackground) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, outSize.width, outSize.height);
            }
            ctx.drawImage(
                image,
                sourceRect.sx,
                sourceRect.sy,
                sourceRect.sw,
                sourceRect.sh,
                0,
                0,
                outSize.width,
                outSize.height,
            );
        };

        let finalBlob: Blob | null = null;
        let finalMime = 'image/jpeg';

        if (preferPng) {
            drawToCanvas(false);
            const pngBlob = await canvasToBlob(canvas, 'image/png');
            if (pngBlob && pngBlob.size <= MAX_UPLOAD_OUTPUT_BYTES) {
                finalBlob = pngBlob;
                finalMime = 'image/png';
            }
        }

        if (!finalBlob) {
            drawToCanvas(true);
            finalMime = 'image/jpeg';
            for (const quality of [0.9, 0.82, 0.72, 0.6]) {
                const candidate = await canvasToBlob(canvas, 'image/jpeg', quality);
                if (candidate) {
                    finalBlob = candidate;
                    if (candidate.size <= MAX_UPLOAD_OUTPUT_BYTES) {
                        break;
                    }
                }
            }
        }

        if (!finalBlob) {
            throw new Error('Failed to export cropped image.');
        }

        const fileName = buildCroppedFileName(originalFileName, finalMime);
        return new File([finalBlob], fileName, {
            type: finalMime,
            lastModified: Date.now(),
        });
    } finally {
        // Release backing store immediately to stay within iOS Safari canvas memory budgets
        canvas.width = 0;
        canvas.height = 0;
    }
}
