import React, { useEffect, useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

const MAX_ACCOMPLISHMENT_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME_EXTENSIONS: Record<string, string[]> = {
    'application/pdf': ['.pdf'],
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/webp': ['.webp'],
};

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileExtension(filename: string): string {
    const idx = filename.lastIndexOf('.');
    return idx === -1 ? '' : filename.slice(idx).toLowerCase();
}

interface AccomplishmentFileUploadProps {
    file: File | null;
    onFileSelect: (file: File | null) => void;
    disabled?: boolean;
    error?: string;
    placeholderText?: string;
}

export function AccomplishmentFileUpload({
    file,
    onFileSelect,
    disabled = false,
    error,
    placeholderText = 'Click or drag to attach supporting document (optional)',
}: AccomplishmentFileUploadProps) {
    const [isDragging, setIsDragging] = useState(false);
    const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (file && (file.type || '').toLowerCase().startsWith('image/')) {
            const url = URL.createObjectURL(file);
            setImagePreviewUrl(url);
            return () => {
                URL.revokeObjectURL(url);
            };
        }
        setImagePreviewUrl(null);
        return undefined;
    }, [file]);

    const validateAndSelect = (candidate: File) => {
        const ext = getFileExtension(candidate.name || '');
        const mime = (candidate.type || '').toLowerCase();
        const allowedForMime = ALLOWED_MIME_EXTENSIONS[mime];

        if (!ALLOWED_EXTENSIONS.has(ext) || !allowedForMime || !allowedForMime.includes(ext)) {
            toast.error('Invalid file type. Only PDF, JPG, PNG, and WEBP files are allowed.');
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
            return;
        }

        if (candidate.size > MAX_ACCOMPLISHMENT_FILE_SIZE) {
            toast.error('File exceeds the 10 MB maximum size.');
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
            return;
        }

        onFileSelect(candidate);
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (disabled) return;
        const selected = e.target.files?.[0];
        if (selected) {
            validateAndSelect(selected);
        }
    };

    const handleClear = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (disabled) return;
        onFileSelect(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    const handleClick = () => {
        if (disabled) return;
        fileInputRef.current?.click();
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        if (!disabled) {
            setIsDragging(true);
        }
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        if (disabled) return;
        const dropped = e.dataTransfer.files?.[0];
        if (dropped) {
            validateAndSelect(dropped);
        }
    };

    return (
        <div className="space-y-1.5">
            <div
                onClick={handleClick}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={cn(
                    'border-2 border-dashed rounded-lg p-5 flex flex-col items-center justify-center transition-colors relative bg-white',
                    disabled
                        ? 'opacity-60 cursor-not-allowed border-gray-200 bg-gray-50'
                        : 'cursor-pointer',
                    !disabled && isDragging
                        ? 'border-brand-primary bg-brand-primary/10'
                        : !disabled && 'border-gray-300 hover:border-brand-primary',
                    error && 'border-red-400'
                )}
            >
                <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                    onChange={handleFileChange}
                    ref={fileInputRef}
                    disabled={disabled}
                    className="hidden"
                />

                {file ? (
                    (file.type || '').toLowerCase() === 'application/pdf' ? (
                        <div className="w-full flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-50 border border-gray-200">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="p-2.5 rounded-lg bg-brand-primary/10 text-brand-primary shrink-0">
                                    <FileText className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold text-gray-900 truncate">{file.name}</p>
                                    <p className="text-xs text-gray-500">PDF Document • {formatFileSize(file.size)}</p>
                                </div>
                            </div>
                            {!disabled && (
                                <button
                                    type="button"
                                    onClick={handleClear}
                                    aria-label="Remove attachment"
                                    className="p-1.5 rounded-full text-gray-500 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="w-full space-y-2">
                            <div className="relative w-full h-44 rounded-lg overflow-hidden bg-gray-100 border border-gray-200">
                                {imagePreviewUrl && (
                                    <img
                                        src={imagePreviewUrl}
                                        alt={file.name}
                                        className="w-full h-full object-contain"
                                    />
                                )}
                                {!disabled && (
                                    <button
                                        type="button"
                                        onClick={handleClear}
                                        aria-label="Remove attachment"
                                        className="absolute top-2 right-2 p-1.5 bg-black/60 hover:bg-black/80 text-white rounded-full transition-colors z-10"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                )}
                            </div>
                            <p className="text-xs text-gray-600 truncate text-center">
                                {file.name} ({formatFileSize(file.size)})
                            </p>
                        </div>
                    )
                ) : (
                    <>
                        <Upload className={cn('w-7 h-7 mb-2', isDragging ? 'text-brand-primary' : 'text-gray-400')} />
                        <p className="text-sm text-gray-700 font-medium text-center">{placeholderText}</p>
                        <p className="text-xs text-gray-400 mt-1">PDF, JPG, PNG, or WEBP (max. 10 MB)</p>
                    </>
                )}
            </div>
            {error && <p className="text-xs text-red-600 font-medium">{error}</p>}
        </div>
    );
}
