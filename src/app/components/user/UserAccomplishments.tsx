import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    Award,
    ClipboardCheck,
    Download,
    Edit,
    Eye,
    FileText,
    Loader2,
    MessageSquare,
    Plus,
    Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
    api,
    getEducationStatusLabel,
    getPublicationConsentLabel,
    unwrapListResponse,
    type AccomplishmentData,
} from '@/app/views/api';
import { formatDate, getStatusColor } from '@/app/views/formatters';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@components/ui/alert-dialog';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@components/ui/dialog';

interface AttachmentPreviewState {
    accomplishment: AccomplishmentData;
    objectUrl: string;
    mimeType: string;
    fileName: string;
}

export function UserAccomplishments() {
    const [loading, setLoading] = useState(true);
    const [submissions, setSubmissions] = useState<AccomplishmentData[]>([]);

    const [withdrawTarget, setWithdrawTarget] = useState<AccomplishmentData | null>(null);
    const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

    const [loadingAttachmentId, setLoadingAttachmentId] = useState<string | null>(null);
    const [attachmentPreview, setAttachmentPreview] = useState<AttachmentPreviewState | null>(null);

    const fetchData = useCallback(async () => {
        try {
            setLoading(true);
            const myRes = await api.get('/accomplishments/me');
            const loadedSubmissions = unwrapListResponse<AccomplishmentData>(myRes.data).items.filter(
                (item) => item.status?.statusName !== 'Archived'
            );
            setSubmissions(loadedSubmissions);
        } catch (err) {
            console.error('Failed to load accomplishments:', err);
            toast.error('Failed to load your accomplishments.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    useEffect(() => {
        return () => {
            if (attachmentPreview?.objectUrl) {
                URL.revokeObjectURL(attachmentPreview.objectUrl);
            }
        };
    }, [attachmentPreview]);

    const closeAttachmentPreview = () => {
        if (attachmentPreview?.objectUrl) {
            URL.revokeObjectURL(attachmentPreview.objectUrl);
        }
        setAttachmentPreview(null);
    };

    const handleViewAttachment = async (item: AccomplishmentData) => {
        setLoadingAttachmentId(item.id);
        try {
            const res = await api.get(`/accomplishments/${item.id}/attachment`, {
                responseType: 'blob',
            });
            const blob: Blob = res.data;
            const mimeType = item.attachmentMimeType || blob.type || 'application/octet-stream';
            const objectUrl = URL.createObjectURL(blob);
            if (attachmentPreview?.objectUrl) {
                URL.revokeObjectURL(attachmentPreview.objectUrl);
            }
            setAttachmentPreview({
                accomplishment: item,
                objectUrl,
                mimeType,
                fileName: item.attachmentOriginalName || 'attachment',
            });
        } catch (err) {
            console.error('Error loading attachment preview:', err);
            toast.error('Failed to load attachment preview.');
        } finally {
            setLoadingAttachmentId(null);
        }
    };

    const handleDownloadAttachment = async (item: AccomplishmentData) => {
        setLoadingAttachmentId(item.id);
        try {
            const res = await api.get(`/accomplishments/${item.id}/attachment`, {
                responseType: 'blob',
            });
            const blob: Blob = res.data;
            const objectUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = objectUrl;
            link.download = item.attachmentOriginalName || 'attachment';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        } catch (err) {
            console.error('Error downloading attachment:', err);
            toast.error('Failed to download attachment.');
        } finally {
            setLoadingAttachmentId(null);
        }
    };

    const handleWithdraw = async () => {
        if (!withdrawTarget) return;
        setWithdrawingId(withdrawTarget.id);
        try {
            await api.patch(`/accomplishments/${withdrawTarget.id}`, { status: 'Archived' });
            setSubmissions((prev) => prev.filter((s) => s.id !== withdrawTarget.id));
            toast.success('Accomplishment withdrawn.');
            setWithdrawTarget(null);
        } catch (err: unknown) {
            const axiosErr = err as { response?: { data?: { error?: string } } };
            toast.error(axiosErr?.response?.data?.error || 'Failed to withdraw accomplishment.');
        } finally {
            setWithdrawingId(null);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-12">
                <Loader2 className="w-8 h-8 text-brand-primary animate-spin" />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Submit New Accomplishment CTA */}
            <div className="bg-white rounded-lg shadow-sm border border-gray-100 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h3 className="font-bold text-lg text-gray-900">Self-Reported Accomplishments</h3>
                    <p className="text-sm text-gray-600 mt-1">
                        Submit board exam results, postgraduate degrees, grants, or honors for admin verification.
                        Submissions in <span className="font-semibold">Review</span> or <span className="font-semibold">Dubious</span> status can be edited or withdrawn below.
                    </p>
                </div>
                <Link
                    to="/accomplishments"
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-brand-primary hover:bg-brand-primary-hover text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
                >
                    <Plus className="w-4 h-4" />
                    Submit Accomplishment
                </Link>
            </div>

            {/* Submissions List */}
            <div className="bg-white rounded-lg shadow-sm border border-gray-100 overflow-hidden">
                <div className="p-6 border-b border-gray-100 flex items-center justify-between">
                    <h3 className="font-bold text-lg text-gray-900">Your Submissions</h3>
                    <span className="text-xs font-medium text-gray-500">
                        {submissions.length} {submissions.length === 1 ? 'entry' : 'entries'}
                    </span>
                </div>

                {submissions.length === 0 ? (
                    <div className="p-8 text-center text-gray-500">
                        <ClipboardCheck className="w-8 h-8 text-gray-300 mx-auto mb-3" />
                        <p className="mb-3">You haven&apos;t submitted any accomplishments yet.</p>
                        <Link
                            to="/accomplishments"
                            className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-primary hover:underline"
                        >
                            <Award className="w-4 h-4" />
                            Submit your first accomplishment
                        </Link>
                    </div>
                ) : (
                    <div className="divide-y divide-gray-100">
                        {submissions.map((item) => {
                            const statusName = item.status?.statusName || 'Review';
                            const canEdit = statusName === 'Review' || statusName === 'Dubious';
                            const canWithdraw = statusName === 'Review' || statusName === 'Dubious';
                            const isRejected = statusName === 'Rejected';
                            return (
                                <div key={item.id} className="p-6 hover:bg-gray-50/50 transition-colors space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                        <div className="min-w-0 space-y-1.5">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <h4 className="font-bold text-base text-gray-900 break-words">
                                                    {item.title}
                                                </h4>
                                                <Badge
                                                    variant="secondary"
                                                    className={`text-xs font-semibold ${getStatusColor(statusName)}`}
                                                >
                                                    {statusName}
                                                </Badge>
                                            </div>
                                            <div className="flex items-center gap-2 flex-wrap text-xs text-gray-500">
                                                <span className="font-medium text-gray-700">
                                                    {item.category?.categoryName || 'Uncategorized'}
                                                </span>
                                                <span>•</span>
                                                <span>Submitted {formatDate(item.submittedAt, 'short')}</span>
                                                <span>•</span>
                                                <span>{getPublicationConsentLabel(item.publicationConsent)}</span>
                                            </div>
                                        </div>

                                        {(canEdit || canWithdraw) && (
                                            <div className="flex items-center gap-2 shrink-0">
                                                {canEdit && (
                                                    <Button
                                                        asChild
                                                        size="sm"
                                                        variant="outline"
                                                        className="gap-1.5 border-gray-300"
                                                    >
                                                        <Link
                                                            to={`/accomplishments/${item.id}/edit`}
                                                            state={{ from: '/profile', activeTab: 'accomplishments' }}
                                                        >
                                                            <Edit className="w-3.5 h-3.5" />
                                                            Edit
                                                        </Link>
                                                    </Button>
                                                )}
                                                {canWithdraw && (
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => setWithdrawTarget(item)}
                                                        disabled={withdrawingId === item.id}
                                                        className="gap-1.5 border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                        Withdraw
                                                    </Button>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {isRejected && (
                                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                                            This application was rejected and can no longer be edited or reapplied. It will be automatically archived after 30 days.
                                        </p>
                                    )}

                                    {item.isBoardExam && (
                                        <div className="flex items-center gap-2 flex-wrap text-xs bg-amber-50/70 border border-amber-200/70 rounded-md px-3 py-2 text-amber-900">
                                            <Award className="w-3.5 h-3.5 text-brand-primary shrink-0" />
                                            <span className="font-semibold">{item.examName || 'Board / Licensure Exam'}</span>
                                            {item.examYear && <span>({item.examYear})</span>}
                                            {item.boardRank != null && (
                                                <Badge className="bg-brand-primary text-white text-[10px] px-1.5 py-0">
                                                    Top {item.boardRank}
                                                </Badge>
                                            )}
                                            {item.boardRating != null && <span>• {item.boardRating}%</span>}
                                        </div>
                                    )}

                                    {item.details && (
                                        <p className="text-sm text-gray-700 whitespace-pre-line">{item.details}</p>
                                    )}

                                    {item.educationStatus && (
                                        <p className="text-xs text-gray-500">
                                            Education Status: {getEducationStatusLabel(item.educationStatus, item.educationStatusOther)}
                                        </p>
                                    )}

                                    {item.adminNotes && (
                                        <div className="flex items-start gap-2 text-xs bg-gray-50 border border-gray-200 rounded-md p-3 text-gray-700">
                                            <MessageSquare className="w-3.5 h-3.5 mt-0.5 text-gray-500 shrink-0" />
                                            <div>
                                                <span className="font-semibold text-gray-800">Admin Note: </span>
                                                <span>{item.adminNotes}</span>
                                            </div>
                                        </div>
                                    )}

                                    {item.attachmentPath && (
                                        <div className="flex items-center gap-2 pt-1 flex-wrap">
                                            <FileText className="w-4 h-4 text-gray-400 shrink-0" />
                                            <span className="text-xs text-gray-600 truncate max-w-xs">
                                                {item.attachmentOriginalName || 'Supporting attachment'}
                                            </span>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => handleViewAttachment(item)}
                                                disabled={loadingAttachmentId === item.id}
                                                className="h-7 px-2 text-xs text-brand-primary hover:text-brand-primary-hover"
                                            >
                                                <Eye className="w-3.5 h-3.5 mr-1" />
                                                Preview
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => handleDownloadAttachment(item)}
                                                disabled={loadingAttachmentId === item.id}
                                                className="h-7 px-2 text-xs text-gray-600 hover:text-gray-900"
                                            >
                                                <Download className="w-3.5 h-3.5 mr-1" />
                                                Download
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Withdraw Confirmation */}
            <AlertDialog
                open={Boolean(withdrawTarget)}
                onOpenChange={(open) => {
                    if (!open && !withdrawingId) setWithdrawTarget(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Withdraw Accomplishment?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This will withdraw and archive &quot;{withdrawTarget?.title}&quot;. It will be removed from your active submissions.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={Boolean(withdrawingId)}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={handleWithdraw}
                            disabled={Boolean(withdrawingId)}
                            className="bg-red-600 hover:bg-red-700 text-white"
                        >
                            {withdrawingId ? 'Withdrawing...' : 'Withdraw'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Attachment Preview Dialog */}
            <Dialog open={Boolean(attachmentPreview)} onOpenChange={(open) => { if (!open) closeAttachmentPreview(); }}>
                <DialogContent className="max-w-3xl">
                    <DialogHeader>
                        <DialogTitle>{attachmentPreview?.fileName}</DialogTitle>
                        <DialogDescription>{attachmentPreview?.accomplishment.title}</DialogDescription>
                    </DialogHeader>
                    {attachmentPreview && (
                        <div className="mt-2">
                            {attachmentPreview.mimeType.startsWith('image/') ? (
                                <img
                                    src={attachmentPreview.objectUrl}
                                    alt={attachmentPreview.fileName}
                                    className="max-h-[70vh] w-auto mx-auto rounded-md object-contain"
                                />
                            ) : attachmentPreview.mimeType === 'application/pdf' ? (
                                <iframe
                                    src={attachmentPreview.objectUrl}
                                    title={attachmentPreview.fileName}
                                    className="w-full h-[70vh] rounded-md border"
                                />
                            ) : (
                                <p className="text-sm text-gray-600 py-6 text-center">
                                    Preview not available for this file type.
                                </p>
                            )}
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}
