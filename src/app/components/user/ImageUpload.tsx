import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Crop, RotateCcw, Upload, X, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { api } from '@/app/views/api';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/app/components/ui/dialog';
import { Slider } from '@/app/components/ui/slider';
import {
    applyPinchGesture,
    clampPanOffset,
    computeCropBoxSize,
    computeRenderedImageSize,
    computeResponsiveCropMaxHeight,
    getFileExtension,
    getMaxClientFileBytes,
    isHeifFile,
    isSupportedImageFile,
    MAX_CROP_ZOOM,
    MIN_CROP_ZOOM,
    renderCroppedImageFile,
    zoomAroundPoint,
    type CropState,
    type Point2D,
    type Size2D,
} from './imageCropUtils';

export type CropShape = 'rect' | 'round';

interface ImageUploadProps {
    previewUrl: string | null;
    onFileSelect: (fileOrUrl: string | File) => void;
    onClear: () => void;
    placeholderText?: string;
    /** Target crop aspect ratio (width / height). Defaults to 1 for 'round' and 16/9 for 'rect'. */
    aspectRatio?: number;
    /** Crop guide shape: 'round' for circular avatars, 'rect' for banners. Defaults to 'rect'. */
    cropShape?: CropShape;
    /** Enables the interactive crop & zoom modal before upload. Defaults to true. */
    enableCrop?: boolean;
    /** Maximum exported pixel dimension on the longest edge. */
    maxOutputDimension?: number;
}

interface PendingCropSource {
    src: string;
    isObjectUrl: boolean;
    originalFileName: string;
    preferPng: boolean;
    originalFile: File | null;
}

const DEFAULT_CROP_STATE: CropState = { zoom: MIN_CROP_ZOOM, offsetX: 0, offsetY: 0 };

function extractErrorMessage(error: unknown, fallback: string): string {
    if (error && typeof error === 'object') {
        const axiosErr = error as {
            response?: { data?: { error?: string; message?: string } };
            message?: string;
        };
        const apiMessage = axiosErr.response?.data?.error || axiosErr.response?.data?.message;
        if (typeof apiMessage === 'string' && apiMessage.trim()) {
            return apiMessage.trim();
        }
        if (typeof axiosErr.message === 'string' && axiosErr.message.trim()) {
            return axiosErr.message.trim();
        }
    }
    return fallback;
}

function isSameOriginOrLocalUrl(url: string): boolean {
    if (!url) return false;
    if (url.startsWith('/') || url.startsWith('blob:') || url.startsWith('data:')) {
        return true;
    }
    if (typeof window === 'undefined') return false;
    try {
        const parsed = new URL(url, window.location.origin);
        return parsed.origin === window.location.origin;
    } catch {
        return false;
    }
}

export function ImageUpload({
    previewUrl,
    onFileSelect,
    onClear,
    placeholderText = 'Click or drag to upload',
    aspectRatio,
    cropShape = 'rect',
    enableCrop = true,
    maxOutputDimension,
}: ImageUploadProps) {
    const resolvedAspectRatio = aspectRatio ?? (cropShape === 'round' ? 1 : 16 / 9);
    const resolvedMaxOutput = maxOutputDimension ?? (cropShape === 'round' ? 800 : 1600);

    const inputId = useId();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [isDragging, setIsDragging] = useState(false);
    const [isUploading, setIsUploading] = useState(false);

    // Crop modal state
    const [pendingSource, setPendingSource] = useState<PendingCropSource | null>(null);
    const [isCropOpen, setIsCropOpen] = useState(false);
    const [isApplyingCrop, setIsApplyingCrop] = useState(false);
    const [cropState, setCropState] = useState<CropState>(DEFAULT_CROP_STATE);
    const [naturalSize, setNaturalSize] = useState<Size2D | null>(null);
    const [cropLoadError, setCropLoadError] = useState<string | null>(null);
    const [stageContainerWidth, setStageContainerWidth] = useState<number>(320);
    const [viewportHeight, setViewportHeight] = useState<number>(() =>
        typeof window !== 'undefined' ? (window.visualViewport?.height || window.innerHeight) : 800,
    );

    const cropImageRef = useRef<HTMLImageElement | null>(null);
    const stageWrapperRef = useRef<HTMLDivElement | null>(null);
    const cropViewportRef = useRef<HTMLDivElement | null>(null);
    const activePointersRef = useRef<Map<number, Point2D>>(new Map());
    const cropStateRef = useRef<CropState>(cropState);
    cropStateRef.current = cropState;

    const baseCropMaxHeight = cropShape === 'round' ? 300 : 280;
    const cropBox = computeCropBoxSize(
        stageContainerWidth,
        resolvedAspectRatio,
        computeResponsiveCropMaxHeight(viewportHeight, baseCropMaxHeight),
    );
    const cropBoxRef = useRef<Size2D>(cropBox);
    cropBoxRef.current = cropBox;

    const naturalSizeRef = useRef<Size2D | null>(naturalSize);
    naturalSizeRef.current = naturalSize;

    const revokePendingSource = useCallback((source: PendingCropSource | null) => {
        if (source?.isObjectUrl && source.src) {
            URL.revokeObjectURL(source.src);
        }
    }, []);

    // Clean up any active object URL on unmount
    const pendingSourceRef = useRef<PendingCropSource | null>(pendingSource);
    pendingSourceRef.current = pendingSource;
    useEffect(() => {
        return () => {
            revokePendingSource(pendingSourceRef.current);
        };
    }, [revokePendingSource]);

    // Observe crop stage width so the crop viewport fits both mobile (375px) and desktop cleanly
    useEffect(() => {
        if (!isCropOpen) return;
        let observer: ResizeObserver | null = null;
        let rafId: number | null = null;

        const updateViewportHeight = () => {
            if (typeof window === 'undefined') return;
            const nextHeight = window.visualViewport?.height || window.innerHeight;
            if (nextHeight > 0) {
                setViewportHeight(nextHeight);
            }
        };

        const updateWidth = () => {
            const el = stageWrapperRef.current;
            if (!el) return;
            const measured = el.clientWidth;
            if (measured > 0) {
                setStageContainerWidth(Math.min(measured, cropShape === 'round' ? 320 : 440));
            }
        };

        const attach = () => {
            const el = stageWrapperRef.current;
            if (!el) {
                rafId = requestAnimationFrame(attach);
                return;
            }
            updateWidth();
            updateViewportHeight();
            if (typeof ResizeObserver !== 'undefined') {
                observer = new ResizeObserver(updateWidth);
                observer.observe(el);
            } else {
                window.addEventListener('resize', updateWidth);
            }
        };

        attach();
        window.addEventListener('resize', updateViewportHeight);
        window.visualViewport?.addEventListener('resize', updateViewportHeight);

        return () => {
            if (rafId !== null) cancelAnimationFrame(rafId);
            if (observer) observer.disconnect();
            window.removeEventListener('resize', updateWidth);
            window.removeEventListener('resize', updateViewportHeight);
            window.visualViewport?.removeEventListener('resize', updateViewportHeight);
        };
    }, [isCropOpen, cropShape]);

    // Defensively hydrate naturalSize for cached same-origin images where WebKit/iOS Safari
    // may mark img.complete === true before React's onLoad callback fires reliably.
    useEffect(() => {
        if (!isCropOpen || !pendingSource || naturalSize || cropLoadError) return;
        let rafId: number | null = null;
        const hydrateIfComplete = () => {
            const img = cropImageRef.current;
            if (!img) {
                rafId = requestAnimationFrame(hydrateIfComplete);
                return;
            }
            if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                });
                setCropLoadError(null);
            }
        };
        hydrateIfComplete();
        return () => {
            if (rafId !== null) cancelAnimationFrame(rafId);
        };
    }, [isCropOpen, pendingSource, naturalSize, cropLoadError]);

    // Re-clamp pan offsets whenever the crop viewport resizes
    useEffect(() => {
        if (!naturalSize) return;
        setCropState((prev) => {
            const clamped = clampPanOffset(
                { x: prev.offsetX, y: prev.offsetY },
                naturalSize,
                cropBox,
                prev.zoom,
            );
            if (clamped.x === prev.offsetX && clamped.y === prev.offsetY) return prev;
            return { ...prev, offsetX: clamped.x, offsetY: clamped.y };
        });
    }, [cropBox.width, cropBox.height, naturalSize]);

    // Attach non-passive wheel listener for smooth desktop cursor-anchored zoom
    useEffect(() => {
        if (!isCropOpen || cropLoadError) return;
        const viewportEl = cropViewportRef.current;
        if (!viewportEl) return;

        const handleWheel = (e: WheelEvent) => {
            const nat = naturalSizeRef.current;
            if (!nat) return;
            e.preventDefault();
            const rect = viewportEl.getBoundingClientRect();
            const focal: Point2D = {
                x: e.clientX - (rect.left + rect.width / 2),
                y: e.clientY - (rect.top + rect.height / 2),
            };
            const zoomStep = -e.deltaY * 0.002;
            setCropState((prev) =>
                zoomAroundPoint(
                    prev,
                    prev.zoom + zoomStep,
                    focal,
                    nat,
                    cropBoxRef.current,
                    MIN_CROP_ZOOM,
                    MAX_CROP_ZOOM,
                ),
            );
        };

        viewportEl.addEventListener('wheel', handleWheel, { passive: false });
        return () => viewportEl.removeEventListener('wheel', handleWheel);
    }, [isCropOpen, cropLoadError, naturalSize]);

    const uploadFile = useCallback(async (file: File) => {
        setIsUploading(true);
        const formData = new FormData();
        // Always include an explicit filename so iOS Safari / Blob uploads carry a valid name
        formData.append('image', file, file.name || 'upload.jpg');
        try {
            // Do NOT hardcode 'Content-Type': 'multipart/form-data' — letting XHR generate
            // the boundary avoids broken multipart uploads on iOS Safari and Axios 1.x.
            const res = await api.post('/upload', formData);
            if (res.data && res.data.url) {
                onFileSelect(res.data.url);
                toast.success('Image uploaded successfully!');
            } else {
                toast.error('Failed to upload image.');
            }
        } catch (error) {
            const message = extractErrorMessage(error, 'Error uploading image.');
            toast.error(message);
            console.error('Error in uploadFile:', error);
        } finally {
            setIsUploading(false);
        }
    }, [onFileSelect]);

    const closeCropModal = useCallback(() => {
        activePointersRef.current.clear();
        setIsCropOpen(false);
        setIsApplyingCrop(false);
        setNaturalSize(null);
        setCropLoadError(null);
        setCropState(DEFAULT_CROP_STATE);
        revokePendingSource(pendingSourceRef.current);
        pendingSourceRef.current = null;
        setPendingSource(null);
    }, [revokePendingSource]);

    const openCropForFile = useCallback((file: File) => {
        if (!isSupportedImageFile(file)) {
            toast.error('Please select a valid image file (JPG, PNG, WebP, GIF, or HEIC).');
            return;
        }
        const maxAllowedBytes = getMaxClientFileBytes(enableCrop);
        if (file.size > maxAllowedBytes) {
            const maxMb = Math.round(maxAllowedBytes / (1024 * 1024));
            toast.error(`Image is too large (max ${maxMb} MB). Please choose a smaller photo.`);
            return;
        }

        if (!enableCrop) {
            void uploadFile(file);
            return;
        }

        const objectUrl = URL.createObjectURL(file);
        const ext = getFileExtension(file.name);
        const preferPng = file.type === 'image/png' || ext === '.png';

        const nextSource: PendingCropSource = {
            src: objectUrl,
            isObjectUrl: true,
            originalFileName: file.name || 'image.jpg',
            preferPng,
            originalFile: file,
        };
        revokePendingSource(pendingSourceRef.current);
        pendingSourceRef.current = nextSource;
        setPendingSource(nextSource);
        setNaturalSize(null);
        setCropLoadError(null);
        setCropState(DEFAULT_CROP_STATE);
        activePointersRef.current.clear();
        setIsCropOpen(true);
    }, [enableCrop, revokePendingSource, uploadFile]);

    const openCropForExistingPreview = useCallback((e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!previewUrl) return;
        if (!isSameOriginOrLocalUrl(previewUrl)) {
            toast.error('External images cannot be re-cropped directly. Please upload a new photo.');
            return;
        }

        const cleanPath = previewUrl.split('?')[0] || 'image.jpg';
        const baseName = cleanPath.split('/').pop() || 'image.jpg';
        const preferPng = getFileExtension(baseName) === '.png';

        const nextSource: PendingCropSource = {
            src: previewUrl,
            isObjectUrl: false,
            originalFileName: baseName,
            preferPng,
            originalFile: null,
        };
        revokePendingSource(pendingSourceRef.current);
        pendingSourceRef.current = nextSource;
        setPendingSource(nextSource);
        setNaturalSize(null);
        setCropLoadError(null);
        setCropState(DEFAULT_CROP_STATE);
        activePointersRef.current.clear();
        setIsCropOpen(true);
    }, [previewUrl, revokePendingSource]);

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        // Reset immediately so re-selecting the same photo (or iOS's reused "image.jpg") fires onChange again.
        e.target.value = '';
        if (file) {
            openCropForFile(file);
        }
    };

    const clearImage = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        onClear();
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        if (isUploading) return;
        setIsDragging(true);
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        if (isUploading) return;
        const file = e.dataTransfer.files?.[0];
        if (file) {
            openCropForFile(file);
        }
    };

    const getLocalPoint = (clientX: number, clientY: number): Point2D => {
        const rect = cropViewportRef.current?.getBoundingClientRect();
        if (!rect) return { x: 0, y: 0 };
        return {
            x: clientX - (rect.left + rect.width / 2),
            y: clientY - (rect.top + rect.height / 2),
        };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!naturalSize) return;
        e.preventDefault();
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // Ignore synthetic or unsupported capture errors
        }
        activePointersRef.current.set(e.pointerId, getLocalPoint(e.clientX, e.clientY));
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const nat = naturalSizeRef.current;
        if (!nat || !activePointersRef.current.has(e.pointerId)) return;
        e.preventDefault();

        const nextPoint = getLocalPoint(e.clientX, e.clientY);

        if (activePointersRef.current.size === 1) {
            const prevPoint = activePointersRef.current.get(e.pointerId)!;
            activePointersRef.current.set(e.pointerId, nextPoint);

            const dx = nextPoint.x - prevPoint.x;
            const dy = nextPoint.y - prevPoint.y;

            setCropState((prev) => {
                const clamped = clampPanOffset(
                    { x: prev.offsetX + dx, y: prev.offsetY + dy },
                    nat,
                    cropBoxRef.current,
                    prev.zoom,
                );
                return { ...prev, offsetX: clamped.x, offsetY: clamped.y };
            });
            return;
        }

        if (activePointersRef.current.size >= 2) {
            const entries = Array.from(activePointersRef.current.entries()).slice(0, 2);
            const [firstId, firstPrev] = entries[0];
            const [secondId, secondPrev] = entries[1];

            activePointersRef.current.set(e.pointerId, nextPoint);

            const firstNext = e.pointerId === firstId ? nextPoint : firstPrev;
            const secondNext = e.pointerId === secondId ? nextPoint : secondPrev;

            setCropState((prev) =>
                applyPinchGesture(
                    prev,
                    firstPrev,
                    secondPrev,
                    firstNext,
                    secondNext,
                    nat,
                    cropBoxRef.current,
                    MIN_CROP_ZOOM,
                    MAX_CROP_ZOOM,
                ),
            );
        }
    };

    const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
        activePointersRef.current.delete(e.pointerId);
        try {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
            }
        } catch {
            // Ignore release errors
        }
    };

    const handleCropKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (!naturalSize) return;
        const nudge = e.shiftKey ? 24 : 8;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const dx = e.key === 'ArrowLeft' ? -nudge : e.key === 'ArrowRight' ? nudge : 0;
            const dy = e.key === 'ArrowUp' ? -nudge : e.key === 'ArrowDown' ? nudge : 0;
            setCropState((prev) => {
                const clamped = clampPanOffset(
                    { x: prev.offsetX + dx, y: prev.offsetY + dy },
                    naturalSize,
                    cropBox,
                    prev.zoom,
                );
                return { ...prev, offsetX: clamped.x, offsetY: clamped.y };
            });
        } else if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            handleZoomChange(cropState.zoom + 0.15);
        } else if (e.key === '-' || e.key === '_') {
            e.preventDefault();
            handleZoomChange(cropState.zoom - 0.15);
        }
    };

    const handleZoomChange = (nextZoom: number) => {
        if (!naturalSize) return;
        setCropState((prev) =>
            zoomAroundPoint(
                prev,
                nextZoom,
                { x: 0, y: 0 },
                naturalSize,
                cropBox,
                MIN_CROP_ZOOM,
                MAX_CROP_ZOOM,
            ),
        );
    };

    const handleResetCrop = () => {
        setCropState(DEFAULT_CROP_STATE);
    };

    const handleApplyCrop = async () => {
        const img = cropImageRef.current;
        if (!img || !naturalSize || !pendingSource) return;

        setIsApplyingCrop(true);
        try {
            const croppedFile = await renderCroppedImageFile({
                image: img,
                cropBox,
                state: cropStateRef.current,
                aspectRatio: resolvedAspectRatio,
                maxOutputDimension: resolvedMaxOutput,
                originalFileName: pendingSource.originalFileName,
                preferPng: pendingSource.preferPng,
            });
            closeCropModal();
            await uploadFile(croppedFile);
        } catch (error) {
            const message = extractErrorMessage(error, 'Failed to process cropped image.');
            toast.error(message);
            console.error('Error applying crop:', error);
            setIsApplyingCrop(false);
        }
    };

    const renderedImageSize = naturalSize
        ? computeRenderedImageSize(naturalSize, cropBox, cropState.zoom)
        : null;
    const imageLeft = renderedImageSize
        ? (cropBox.width - renderedImageSize.width) / 2 + cropState.offsetX
        : 0;
    const imageTop = renderedImageSize
        ? (cropBox.height - renderedImageSize.height) / 2 + cropState.offsetY
        : 0;

    return (
        <>
            <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={cn(
                    'border-2 border-dashed rounded-lg p-6 flex flex-col items-center justify-center transition-colors relative',
                    isDragging ? 'border-brand-primary bg-brand-primary/10' : 'border-gray-300 hover:border-brand-primary',
                )}
            >
                {/*
                    Use visually-hidden sr-only input paired with native <label htmlFor={inputId}>
                    instead of display:none + programmatic .click(), which is unreliable in iOS Safari/WKWebView.
                */}
                <input
                    id={inputId}
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    ref={fileInputRef}
                    disabled={isUploading}
                    className="sr-only"
                    data-testid="image-upload-input"
                />

                {isUploading ? (
                    <div className="flex flex-col items-center justify-center p-8">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary mb-2" />
                        <p className="text-sm text-gray-600 font-medium">Uploading...</p>
                    </div>
                ) : previewUrl ? (
                    <div className="w-full flex flex-col items-center gap-3">
                        <div className={cn('relative', cropShape === 'round' ? 'w-40 h-40' : 'w-full h-48')}>
                            <label
                                htmlFor={inputId}
                                title="Click to change photo"
                                data-testid="image-upload-preview-label"
                                className={cn(
                                    'block w-full h-full overflow-hidden bg-gray-100 cursor-pointer group transition-colors',
                                    cropShape === 'round'
                                        ? 'rounded-full border-2 border-gray-200 hover:border-brand-primary shadow-sm'
                                        : 'rounded-lg border border-transparent hover:border-brand-primary',
                                )}
                            >
                                <img
                                    src={previewUrl}
                                    alt="Preview"
                                    className="w-full h-full object-cover group-hover:opacity-90 transition-opacity"
                                />
                            </label>
                            <button
                                type="button"
                                onClick={clearImage}
                                aria-label="Remove image"
                                title="Remove image"
                                className={cn(
                                    'absolute p-1.5 bg-black/65 hover:bg-black/85 text-white rounded-full transition-colors z-10 cursor-pointer shadow-sm',
                                    cropShape === 'round' ? 'top-1 right-1' : 'top-2 right-2',
                                )}
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-2">
                            <label
                                htmlFor={inputId}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 hover:border-brand-primary cursor-pointer transition-colors"
                            >
                                <Upload className="w-3.5 h-3.5" />
                                Change Photo
                            </label>
                            {enableCrop && isSameOriginOrLocalUrl(previewUrl) && (
                                <button
                                    type="button"
                                    onClick={openCropForExistingPreview}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-brand-primary/40 bg-brand-primary/5 text-brand-primary hover:bg-brand-primary/10 cursor-pointer transition-colors"
                                >
                                    <Crop className="w-3.5 h-3.5" />
                                    Crop &amp; Zoom
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    <label
                        htmlFor={inputId}
                        className="w-full flex flex-col items-center justify-center cursor-pointer py-2 text-center"
                    >
                        <Upload className={cn('w-8 h-8 mb-2', isDragging ? 'text-brand-primary' : 'text-gray-400')} />
                        <p className="text-sm text-gray-600 font-medium">{placeholderText}</p>
                        <p className="text-xs text-gray-400 mt-1">
                            {enableCrop
                                ? 'PNG, JPG, WebP, or HEIC (automatically cropped & optimized)'
                                : 'PNG, JPG, WebP, or GIF (max 15 MB)'}
                        </p>
                    </label>
                )}
            </div>

            <Dialog
                open={isCropOpen}
                onOpenChange={(open) => {
                    if (!open && !isApplyingCrop) {
                        closeCropModal();
                    }
                }}
            >
                <DialogContent
                    className="z-[60] max-w-[calc(100%-1.5rem)] sm:max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-6"
                    data-testid="image-crop-dialog"
                >
                    <DialogHeader>
                        <DialogTitle className="text-gray-900">
                            {cropShape === 'round' ? 'Crop & Zoom Profile Picture' : 'Crop & Zoom Image'}
                        </DialogTitle>
                        <DialogDescription>
                            Drag to reposition. Use the slider, scroll wheel, or pinch with two fingers to zoom.
                        </DialogDescription>
                    </DialogHeader>

                    <div ref={stageWrapperRef} className="w-full flex flex-col items-center gap-4">
                        {cropLoadError ? (
                            <div className="w-full rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                                {cropLoadError}
                            </div>
                        ) : (
                            <div
                                ref={cropViewportRef}
                                role="application"
                                tabIndex={0}
                                aria-label="Image crop area. Use arrow keys to reposition and plus or minus keys to zoom."
                                onPointerDown={handlePointerDown}
                                onPointerMove={handlePointerMove}
                                onPointerUp={handlePointerUpOrCancel}
                                onPointerCancel={handlePointerUpOrCancel}
                                onKeyDown={handleCropKeyDown}
                                data-testid="image-crop-viewport"
                                style={{
                                    width: `${cropBox.width}px`,
                                    height: `${cropBox.height}px`,
                                }}
                                className={cn(
                                    'relative overflow-hidden bg-gray-900 touch-none select-none cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-brand-primary',
                                    cropShape === 'round' ? 'rounded-xl' : 'rounded-lg',
                                )}
                            >
                                {pendingSource && (
                                    <img
                                        ref={cropImageRef}
                                        src={pendingSource.src}
                                        alt="Crop preview"
                                        draggable={false}
                                        onLoad={(e) => {
                                            const img = e.currentTarget;
                                            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                                                setNaturalSize((prev) => {
                                                    if (prev && prev.width === img.naturalWidth && prev.height === img.naturalHeight) {
                                                        return prev;
                                                    }
                                                    return {
                                                        width: img.naturalWidth,
                                                        height: img.naturalHeight,
                                                    };
                                                });
                                                setCropLoadError(null);
                                            } else {
                                                setCropLoadError('Unable to read image dimensions. Please choose a different image.');
                                            }
                                        }}
                                        onError={() => {
                                            if (pendingSource.originalFile && isHeifFile(pendingSource.originalFile)) {
                                                setCropLoadError(
                                                    'This browser cannot preview HEIC/HEIF photos directly. Please convert the photo to JPG/PNG or use Safari on iOS/macOS.',
                                                );
                                            } else {
                                                setCropLoadError(
                                                    'Could not load this image file. Please select a valid JPG, PNG, WebP, or GIF image.',
                                                );
                                            }
                                        }}
                                        style={
                                            renderedImageSize
                                                ? {
                                                    width: `${renderedImageSize.width}px`,
                                                    height: `${renderedImageSize.height}px`,
                                                    transform: `translate3d(${imageLeft}px, ${imageTop}px, 0)`,
                                                }
                                                : { opacity: 0 }
                                        }
                                        className="absolute top-0 left-0 max-w-none pointer-events-none select-none will-change-transform"
                                    />
                                )}

                                {!naturalSize && !cropLoadError && (
                                    <div className="absolute inset-0 flex items-center justify-center">
                                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white" />
                                    </div>
                                )}

                                {/* Framing guide overlay */}
                                {naturalSize && cropShape === 'round' && (
                                    <div
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]"
                                    />
                                )}
                                {naturalSize && cropShape === 'rect' && (
                                    <div
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0 border-2 border-white/85 rounded-lg"
                                    >
                                        <div className="absolute inset-x-0 top-1/3 h-px bg-white/30" />
                                        <div className="absolute inset-x-0 top-2/3 h-px bg-white/30" />
                                        <div className="absolute inset-y-0 left-1/3 w-px bg-white/30" />
                                        <div className="absolute inset-y-0 left-2/3 w-px bg-white/30" />
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Zoom Controls */}
                        <div className="w-full space-y-2">
                            <div className="flex items-center justify-between text-xs text-gray-600">
                                <span className="font-medium">Zoom</span>
                                <div className="flex items-center gap-2">
                                    <span data-testid="image-crop-zoom-value" className="tabular-nums font-semibold text-gray-800">
                                        {Math.round(cropState.zoom * 100)}%
                                    </span>
                                    <button
                                        type="button"
                                        onClick={handleResetCrop}
                                        disabled={!naturalSize || isApplyingCrop}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-gray-600 hover:text-gray-900 rounded border border-gray-200 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                                    >
                                        <RotateCcw className="w-3 h-3" />
                                        Reset
                                    </button>
                                </div>
                            </div>

                            <div className="flex items-center gap-3">
                                <button
                                    type="button"
                                    onClick={() => handleZoomChange(cropState.zoom - 0.2)}
                                    disabled={!naturalSize || cropState.zoom <= MIN_CROP_ZOOM || isApplyingCrop}
                                    aria-label="Zoom out"
                                    className="p-1.5 rounded-md border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                                >
                                    <ZoomOut className="w-4 h-4" />
                                </button>
                                <Slider
                                    aria-label="Zoom level"
                                    min={MIN_CROP_ZOOM}
                                    max={MAX_CROP_ZOOM}
                                    step={0.01}
                                    value={[cropState.zoom]}
                                    onValueChange={(vals) => {
                                        if (typeof vals[0] === 'number') {
                                            handleZoomChange(vals[0]);
                                        }
                                    }}
                                    disabled={!naturalSize || isApplyingCrop}
                                    className="flex-1 [&_[data-slot=slider-track]]:h-2 [&_[data-slot=slider-track]]:bg-gray-200 [&_[data-slot=slider-range]]:bg-brand-primary [&_[data-slot=slider-thumb]]:border-brand-primary [&_[data-slot=slider-thumb]]:bg-white"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleZoomChange(cropState.zoom + 0.2)}
                                    disabled={!naturalSize || cropState.zoom >= MAX_CROP_ZOOM || isApplyingCrop}
                                    aria-label="Zoom in"
                                    className="p-1.5 rounded-md border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                                >
                                    <ZoomIn className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                    </div>

                    <DialogFooter className="gap-2">
                        <button
                            type="button"
                            onClick={closeCropModal}
                            disabled={isApplyingCrop}
                            className="px-4 py-2 text-sm font-semibold rounded-lg border border-gray-300 text-gray-700 bg-white hover:bg-gray-50 transition-colors disabled:opacity-50 cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleApplyCrop}
                            disabled={!naturalSize || Boolean(cropLoadError) || isApplyingCrop}
                            data-testid="image-crop-apply"
                            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-brand-primary text-white hover:bg-brand-primary-hover transition-colors disabled:opacity-50 cursor-pointer"
                        >
                            {isApplyingCrop ? 'Processing...' : 'Apply & Upload'}
                        </button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
