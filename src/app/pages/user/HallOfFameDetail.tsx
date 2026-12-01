import { useState, useEffect } from 'react';
import { Link, useParams, useLocation } from 'react-router-dom';
import {
    ArrowLeft,
    Calendar,
    Clock,
    Info,
    Loader2
} from 'lucide-react';
import { NotFound } from '@pages/NotFound';
import { LazyImage } from '@components/user/LazyImage';
import { DepartmentLogo } from '@components/user/DepartmentLogo';
import { api, type HallOfFameData } from '@/app/views/api';
import { formatDate, getDegreeBadgeClass } from '@/app/views/formatters';

export function HallOfFameDetail() {
    const { id } = useParams<{ id: string }>();
    const location = useLocation();
    const isPreview = location.pathname.includes('/admin/preview');

    const [entry, setEntry] = useState<HallOfFameData | null>(null);
    const [entryStatus, setEntryStatus] = useState<string>('');
    const [isAdmin, setIsAdmin] = useState(false);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (!id) {
            setEntry(null);
            setLoading(false);
            return;
        }

        let cancelled = false;
        const fetchEntry = async () => {
            setLoading(true);
            try {
                const [res, adminRes] = await Promise.all([
                    api.get(`/hallOfFame/${encodeURIComponent(id)}`, {
                        params: isPreview ? { preview: 'true' } : undefined,
                    }).catch(() => null),
                    isPreview ? api.get('/auth/admin/me').catch(() => null) : Promise.resolve(null),
                ]);

                if (cancelled) return;

                if (adminRes?.data?.admin) {
                    setIsAdmin(true);
                } else {
                    setIsAdmin(false);
                }

                const rawData = res?.data;
                const found: HallOfFameData | null = Array.isArray(rawData)
                    ? (rawData[0] ?? null)
                    : (rawData && typeof rawData === 'object' ? (rawData as HallOfFameData) : null);

                if (found) {
                    const statusName = found.contentStatus?.statusName
                        || found.status?.statusName
                        || '';
                    setEntryStatus(statusName);
                    setEntry(found);
                } else {
                    setEntryStatus('');
                    setEntry(null);
                }
            } catch (err) {
                if (!cancelled) {
                    console.error('Failed to fetch Hall of Fame details:', err);
                    setEntry(null);
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        fetchEntry();
        return () => {
            cancelled = true;
        };
    }, [id, isPreview]);

    if (loading) {
        return (
            <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center">
                <Loader2 className="w-12 h-12 text-brand-primary animate-spin mb-4" />
                <p className="text-gray-500">Loading Hall of Fame entry...</p>
            </div>
        );
    }

    const isAdminPreview = isPreview && isAdmin;
    const effectiveStatus = entry?.contentStatus?.statusName || entry?.status?.statusName || entryStatus;
    const isApproved = effectiveStatus === 'Approved';
    const isHidden = effectiveStatus === 'Archived';

    if (!entry || (!isApproved && !isAdminPreview) || isHidden) {
        return <NotFound />;
    }

    const degreeLabel = entry.degree?.degreeAbbr || 'SEA';

    return (
        <div className="min-h-screen bg-gray-50 pb-12">
            {isAdminPreview && (
                <>
                    <div className="bg-blue-50 px-4 py-3 border-b border-blue-200 text-center flex items-center justify-center gap-2">
                        <Info className="w-4 h-4 text-blue-800 shrink-0" />
                        <p className="text-blue-800 font-medium text-sm">
                            Admin Preview Mode: Viewing Hall of Fame entry with status &quot;{effectiveStatus || 'Unknown'}&quot;
                        </p>
                    </div>
                    <div className="bg-amber-50 px-4 py-3 border-b border-amber-200 text-center flex items-center justify-center gap-2">
                        <Info className="w-4 h-4 text-amber-800 shrink-0" />
                        <p className="text-amber-800 font-medium text-sm">
                            {entry.adminNotes && entry.adminNotes.trim()
                                ? `Administrative note: ${entry.adminNotes.trim()}`
                                : 'Reviewing administrator did not provide any additional notes or feedback.'}
                        </p>
                    </div>
                </>
            )}

            {/* Back Button */}
            <div className="max-w-4xl mx-auto px-4 md:px-8 pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <Link
                    to="/hall-of-fame"
                    className="inline-flex items-center gap-2 text-gray-600 hover:text-brand-primary transition-colors"
                >
                    <ArrowLeft className="w-4 h-4" />
                    <span className="font-medium">Back to Hall of Fame</span>
                </Link>
            </div>

            {/* Article */}
            <div className="max-w-4xl mx-auto px-4 md:px-8 py-8">
                {isAdminPreview && effectiveStatus === 'Pending' && (
                    <div className="bg-yellow-50 border-l-4 border-yellow-400 p-4 mb-6 rounded-r-md">
                        <div className="flex">
                            <div className="flex-shrink-0">
                                <Clock className="h-5 w-5 text-yellow-400" aria-hidden="true" />
                            </div>
                            <div className="ml-3">
                                <p className="text-sm text-yellow-700">
                                    This Hall of Fame entry is pending admin review and is not yet visible to the public.
                                </p>
                            </div>
                        </div>
                    </div>
                )}
                {isAdminPreview && ['Flagged', 'Rejected'].includes(effectiveStatus) && (
                    <div className="bg-red-50 border-l-4 border-red-500 p-4 mb-6 rounded-r-md">
                        <div className="flex">
                            <div className="flex-shrink-0">
                                <Info className="h-5 w-5 text-red-500" aria-hidden="true" />
                            </div>
                            <div className="ml-3">
                                <p className="text-sm text-red-700">
                                    This Hall of Fame entry has status &quot;{effectiveStatus}&quot; and is not visible to the public.
                                </p>
                            </div>
                        </div>
                    </div>
                )}

                <article className="bg-white rounded-lg shadow-md overflow-hidden">
                    {entry.bannerImage && (
                        <div className="w-full h-96 overflow-hidden">
                            <LazyImage
                                src={entry.bannerImage}
                                alt={entry.title}
                                className="w-full h-full object-cover"
                            />
                        </div>
                    )}

                    <div className="p-4 sm:p-8 md:p-12">
                        <h1 className="text-4xl font-bold mb-6">{entry.title}</h1>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 mb-8 border-b border-gray-200">
                            <div className="flex items-center gap-3 min-w-0">
                                <DepartmentLogo
                                    degreeAbbr={null}
                                    alt="SEA Alumni Association Admins"
                                    className="w-12 h-12 rounded-full object-contain bg-white border border-gray-100 p-1 shrink-0"
                                />
                                <div className="min-w-0">
                                    <p className="font-semibold text-gray-900 truncate">
                                        SEA Alumni Association Admins
                                    </p>
                                    <p className="text-sm text-gray-600 truncate">
                                        USJ-R School of Engineering &amp; Architecture
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 sm:gap-4 sm:ml-auto text-xs sm:text-sm text-gray-500">
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <Calendar className="w-4 h-4 shrink-0" />
                                    <span>{formatDate(entry.createdAt, 'full')}</span>
                                </div>
                                <span>•</span>
                                <span className={`px-2.5 py-0.5 rounded-md border text-xs font-semibold shrink-0 shadow-xs ${getDegreeBadgeClass(degreeLabel)}`}>
                                    {degreeLabel}
                                </span>
                            </div>
                        </div>

                        <div className="prose prose-lg max-w-none text-gray-700">
                            {(entry.content || '')
                                .split(/\r?\n\s*\r?\n/)
                                .map((paragraph) => paragraph.trim())
                                .filter((paragraph) => paragraph.length > 0)
                                .map((paragraph, index) => (
                                    <p key={index} className="mb-4 leading-relaxed">
                                        {paragraph}
                                    </p>
                                ))}
                        </div>
                    </div>
                </article>
            </div>
        </div>
    );
}
