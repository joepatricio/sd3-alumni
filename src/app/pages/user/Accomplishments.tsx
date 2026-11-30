import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { toast } from 'sonner';
import {
    AlertTriangle,
    ArrowLeft,
    Award,
    CheckCircle2,
    Clock,
    Download,
    Eye,
    FileText,
    GraduationCap,
    Loader2,
    Mail,
    MessageSquare,
    Phone,
    Plus,
    ShieldAlert,
    Trash2,
    User as UserIcon,
} from 'lucide-react';
import {
    api,
    EDUCATION_STATUS_OPTIONS,
    getEducationStatusLabel,
    getPublicationConsentLabel,
    PUBLICATION_CONSENT_OPTIONS,
    unwrapListResponse,
    type AccomplishmentCategoryData,
    type AccomplishmentData,
    type ProfileData,
    type ProfileStatusData,
    type UserStatusData,
} from '@/app/views/api';
import { formatDate, getStatusColor } from '@/app/views/formatters';
import { AccomplishmentFileUpload } from '@components/user/AccomplishmentFileUpload';
import { Alert, AlertDescription, AlertTitle } from '@components/ui/alert';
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { Checkbox } from '@components/ui/checkbox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@components/ui/dialog';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { RadioGroup, RadioGroupItem } from '@components/ui/radio-group';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@components/ui/select';
import { Textarea } from '@components/ui/textarea';

interface AuthMeResponse {
    id: string;
    email?: string | null;
    profileId?: string;
    name?: string | null;
    userStatus?: UserStatusData | null;
    profileStatus?: ProfileStatusData | null;
    profile?: ProfileData | null;
}

const RESTRICTED_USER_STATUSES = new Set(['Suspended', 'Banned', 'Pending', 'Deactivated']);
const MAX_ENTRIES = 5;

const createEmptyEntry = () => ({
    accomplishmentCategoryId: '',
    title: '',
    details: '',
    examName: '',
    examYear: '',
    boardRank: '',
    boardRating: '',
    file: null as File | null,
});

const buildFormSchema = (boardCategoryIdRef: React.RefObject<string | null>) =>
    z
        .object({
            contactPhone: z.string().trim().min(1, 'Updated contact number is required.'),
            updateProfilePhone: z.boolean(),
            educationStatus: z.string().min(1, 'Please select your current education status.'),
            educationStatusOther: z.string().optional(),
            publicationConsent: z
                .string()
                .refine(
                    (val) => val === 'full_name' || val === 'general_terms' || val === 'internal_only',
                    { message: 'Please select a publication consent option.' }
                ),
            entries: z
                .array(
                    z.object({
                        accomplishmentCategoryId: z.string().min(1, 'Please select a category.'),
                        title: z.string().trim().min(1, 'Accomplishment title is required.'),
                        details: z.string().optional(),
                        examName: z.string().optional(),
                        examYear: z.string().optional(),
                        boardRank: z.string().optional(),
                        boardRating: z.string().optional(),
                        file: z.custom<File | null>(() => true).nullable().optional(),
                    })
                )
                .min(1, 'At least 1 accomplishment is required.')
                .max(MAX_ENTRIES, 'Maximum of 5 accomplishments per submission.'),
        })
        .superRefine((data, ctx) => {
            if (data.educationStatus === '5' && !data.educationStatusOther?.trim()) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['educationStatusOther'],
                    message: 'Please specify your current education status.',
                });
            }

            const boardId = boardCategoryIdRef.current;
            data.entries.forEach((entry, index) => {
                if (boardId && entry.accomplishmentCategoryId === boardId) {
                    if (!entry.examName?.trim()) {
                        ctx.addIssue({
                            code: z.ZodIssueCode.custom,
                            path: ['entries', index, 'examName'],
                            message: 'Exam name is required for Board / Licensure Exam entries.',
                        });
                    }
                    if (entry.examYear?.trim()) {
                        const year = Number(entry.examYear.trim());
                        if (!Number.isInteger(year) || year < 1950 || year > 2100) {
                            ctx.addIssue({
                                code: z.ZodIssueCode.custom,
                                path: ['entries', index, 'examYear'],
                                message: 'Enter a valid year between 1950 and 2100.',
                            });
                        }
                    }
                    if (entry.boardRank?.trim()) {
                        const rank = Number(entry.boardRank.trim());
                        if (!Number.isInteger(rank) || rank < 1) {
                            ctx.addIssue({
                                code: z.ZodIssueCode.custom,
                                path: ['entries', index, 'boardRank'],
                                message: 'Board rank must be a positive whole number.',
                            });
                        }
                    }
                    if (entry.boardRating?.trim()) {
                        const rating = Number(entry.boardRating.trim());
                        if (!Number.isFinite(rating) || rating < 0 || rating > 100) {
                            ctx.addIssue({
                                code: z.ZodIssueCode.custom,
                                path: ['entries', index, 'boardRating'],
                                message: 'Board rating must be between 0 and 100.',
                            });
                        }
                    }
                }
            });
        });

type AccomplishmentFormValues = z.infer<ReturnType<typeof buildFormSchema>>;

interface AttachmentPreviewState {
    accomplishment: AccomplishmentData;
    objectUrl: string;
    mimeType: string;
    fileName: string;
}

export function Accomplishments() {
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [authUser, setAuthUser] = useState<AuthMeResponse | null>(null);
    const [restrictedReason, setRestrictedReason] = useState<string | null>(null);
    const [categories, setCategories] = useState<AccomplishmentCategoryData[]>([]);
    const [submissions, setSubmissions] = useState<AccomplishmentData[]>([]);

    const [withdrawTarget, setWithdrawTarget] = useState<AccomplishmentData | null>(null);
    const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

    const [loadingAttachmentId, setLoadingAttachmentId] = useState<string | null>(null);
    const [attachmentPreview, setAttachmentPreview] = useState<AttachmentPreviewState | null>(null);

    const boardCategoryId = useMemo(
        () => categories.find((c) => c.categoryName === 'Board / Licensure Exam')?.id ?? null,
        [categories]
    );
    const boardCategoryIdRef = useRef<string | null>(null);
    boardCategoryIdRef.current = boardCategoryId;

    const formSchema = useMemo(() => buildFormSchema(boardCategoryIdRef), []);

    const {
        control,
        register,
        handleSubmit,
        watch,
        reset,
        setValue,
        formState: { errors },
    } = useForm<AccomplishmentFormValues>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            contactPhone: '',
            updateProfilePhone: false,
            educationStatus: '',
            educationStatusOther: '',
            publicationConsent: '',
            entries: [createEmptyEntry()],
        },
    });

    const { fields, append, remove } = useFieldArray({
        control,
        name: 'entries',
    });

    const watchedEducationStatus = watch('educationStatus');
    const watchedEntries = watch('entries');

    const loadSubmissions = useCallback(async () => {
        try {
            const res = await api.get('/accomplishments/me');
            const list = unwrapListResponse<AccomplishmentData>(res.data).items;
            setSubmissions(list);
        } catch (err) {
            console.error('Failed to load user accomplishments:', err);
        }
    }, []);

    useEffect(() => {
        let isMounted = true;
        const init = async () => {
            setLoading(true);
            try {
                const [meRes, catRes, myRes] = await Promise.allSettled([
                    api.get<AuthMeResponse>('/auth/me'),
                    api.get('/accomplishmentCategories'),
                    api.get('/accomplishments/me'),
                ]);

                if (!isMounted) return;

                if (meRes.status === 'fulfilled') {
                    const user = meRes.value.data;
                    setAuthUser(user);
                    const statusName = user.userStatus?.statusName;
                    if (statusName && RESTRICTED_USER_STATUSES.has(statusName)) {
                        setRestrictedReason(statusName);
                    } else {
                        setRestrictedReason(null);
                    }
                    if (user.profile?.phone) {
                        setValue('contactPhone', user.profile.phone);
                    }
                } else {
                    const status = (meRes.reason as { response?: { status?: number; data?: { error?: string } } })?.response?.status;
                    if (status === 403) {
                        setRestrictedReason('Restricted');
                    }
                }

                if (catRes.status === 'fulfilled') {
                    const { items } = unwrapListResponse<AccomplishmentCategoryData>(catRes.value.data);
                    setCategories(items);
                } else {
                    toast.error('Failed to load accomplishment categories.');
                }

                if (myRes.status === 'fulfilled') {
                    const { items } = unwrapListResponse<AccomplishmentData>(myRes.value.data);
                    setSubmissions(items);
                }
            } finally {
                if (isMounted) {
                    setLoading(false);
                }
            }
        };

        init();
        return () => {
            isMounted = false;
        };
    }, [setValue]);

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
            const objectUrl = URL.createObjectURL(res.data);
            const anchor = document.createElement('a');
            anchor.href = objectUrl;
            anchor.download = item.attachmentOriginalName || `accomplishment-${item.id}`;
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
            setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        } catch (err) {
            console.error('Error downloading attachment:', err);
            toast.error('Failed to download attachment.');
        } finally {
            setLoadingAttachmentId(null);
        }
    };

    const onSubmit = async (values: AccomplishmentFormValues) => {
        if (restrictedReason) {
            toast.error('Your account status is currently restricted from submitting accomplishments.');
            return;
        }

        setSubmitting(true);
        try {
            const formData = new FormData();
            formData.append('contactPhone', values.contactPhone.trim());
            formData.append('updateProfilePhone', String(Boolean(values.updateProfilePhone)));
            formData.append('educationStatus', values.educationStatus);
            if (values.educationStatus === '5' && values.educationStatusOther?.trim()) {
                formData.append('educationStatusOther', values.educationStatusOther.trim());
            }
            formData.append('publicationConsent', values.publicationConsent);

            const serializedEntries = values.entries.map((entry) => {
                const isBoard = Boolean(boardCategoryId && entry.accomplishmentCategoryId === boardCategoryId);
                return {
                    accomplishmentCategoryId: entry.accomplishmentCategoryId,
                    title: entry.title.trim(),
                    details: entry.details?.trim() || undefined,
                    isBoardExam: isBoard,
                    ...(isBoard
                        ? {
                              examName: entry.examName?.trim() || undefined,
                              examYear: entry.examYear?.trim() ? Number(entry.examYear.trim()) : undefined,
                              boardRank: entry.boardRank?.trim() ? Number(entry.boardRank.trim()) : undefined,
                              boardRating: entry.boardRating?.trim() ? Number(entry.boardRating.trim()) : undefined,
                          }
                        : {}),
                };
            });

            formData.append('entries', JSON.stringify(serializedEntries));

            values.entries.forEach((entry, index) => {
                if (entry.file instanceof File) {
                    formData.append(`attachment_${index}`, entry.file);
                }
            });

            await api.post('/accomplishments', formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });

            toast.success(
                serializedEntries.length === 1
                    ? 'Accomplishment submitted for review!'
                    : `${serializedEntries.length} accomplishments submitted for review!`
            );

            const nextPhone = values.updateProfilePhone
                ? values.contactPhone.trim()
                : (authUser?.profile?.phone || values.contactPhone.trim());

            if (values.updateProfilePhone && authUser?.profile) {
                setAuthUser({
                    ...authUser,
                    profile: { ...authUser.profile, phone: values.contactPhone.trim() },
                });
            }

            reset({
                contactPhone: nextPhone,
                updateProfilePhone: false,
                educationStatus: '',
                educationStatusOther: '',
                publicationConsent: '',
                entries: [createEmptyEntry()],
            });

            await loadSubmissions();
        } catch (err) {
            const apiError = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(apiError || 'Failed to submit accomplishments. Please check your inputs and try again.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleConfirmWithdraw = async () => {
        if (!withdrawTarget) return;
        const target = withdrawTarget;
        setWithdrawingId(target.id);
        try {
            await api.delete(`/accomplishments/${target.id}`);
            toast.success(`Withdrew "${target.title}".`);
            setWithdrawTarget(null);
            await loadSubmissions();
        } catch (err) {
            const apiError = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(apiError || 'Failed to withdraw accomplishment.');
        } finally {
            setWithdrawingId(null);
        }
    };

    const isRestricted = Boolean(restrictedReason);
    const displayEmail = authUser?.email || authUser?.profile?.email || 'Not available';
    const displayName = authUser?.profile?.userName || authUser?.name || 'Alumnus';
    const displayBatch = authUser?.profile?.batch ? String(authUser.profile.batch) : 'Not specified';

    if (loading) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center">
                <Loader2 className="w-10 h-10 text-brand-primary animate-spin" />
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gray-50 py-10 px-4 md:px-8">
            <div className="max-w-5xl mx-auto space-y-8">
                {/* Page Header */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                        <Link
                            to="/profile"
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:text-brand-primary-hover mb-2"
                        >
                            <ArrowLeft className="w-4 h-4" />
                            Back to Profile
                        </Link>
                        <div className="flex items-center gap-3">
                            <div className="p-2.5 rounded-xl bg-brand-primary text-white shadow-xs">
                                <Award className="w-6 h-6" />
                            </div>
                            <div>
                                <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight">
                                    Alumni Accomplishments
                                </h1>
                                <p className="text-sm text-gray-600 mt-0.5">
                                    Share your professional and academic milestones for USJ-R SEA alumni records and recognition.
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Restricted Account Status Guard */}
                {isRestricted && (
                    <Alert variant="destructive" className="bg-red-50 border-red-200 text-red-900">
                        <ShieldAlert className="h-5 w-5 text-red-600" />
                        <AlertTitle className="font-bold text-red-900">
                            Submissions Unavailable ({restrictedReason} Account)
                        </AlertTitle>
                        <AlertDescription className="text-red-800">
                            Accounts with status <strong>{restrictedReason}</strong> cannot submit new accomplishments. Please contact the alumni office if you believe this is an error.
                        </AlertDescription>
                    </Alert>
                )}

                {/* Submission Form */}
                <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
                    {/* Section 1: Alumnus Snapshot & Contact */}
                    <Card className="bg-white border-gray-200 shadow-sm">
                        <CardHeader className="border-b border-gray-100 pb-4">
                            <CardTitle className="text-lg font-bold text-gray-900 flex items-center gap-2">
                                <UserIcon className="w-5 h-5 text-brand-primary" />
                                Alumnus Information
                            </CardTitle>
                            <CardDescription className="text-sm text-gray-600">
                                Verified profile details are pre-filled automatically. Provide an updated contact number below.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="pt-5 space-y-5">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-3.5">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                                        <Mail className="w-3.5 h-3.5" />
                                        Email
                                    </p>
                                    <p className="text-sm font-medium text-gray-900 mt-1 break-all">{displayEmail}</p>
                                </div>
                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-3.5">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                                        <UserIcon className="w-3.5 h-3.5" />
                                        Name (Last, First, MI)
                                    </p>
                                    <p className="text-sm font-medium text-gray-900 mt-1">{displayName}</p>
                                </div>
                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-3.5">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                                        <GraduationCap className="w-3.5 h-3.5" />
                                        Year Graduated - Batch
                                    </p>
                                    <p className="text-sm font-medium text-gray-900 mt-1">{displayBatch}</p>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
                                <div className="space-y-2">
                                    <Label htmlFor="contactPhone" className="text-sm font-semibold text-gray-800 flex items-center gap-1.5">
                                        <Phone className="w-3.5 h-3.5 text-brand-primary" />
                                        Updated Contact Number <span className="text-red-500">*</span>
                                    </Label>
                                    <Input
                                        id="contactPhone"
                                        placeholder="e.g., +63 917 123 4567"
                                        disabled={isRestricted || submitting}
                                        {...register('contactPhone')}
                                        className="bg-white border-gray-300"
                                    />
                                    {errors.contactPhone && (
                                        <p className="text-xs text-red-600 font-medium">{errors.contactPhone.message}</p>
                                    )}
                                    <Controller
                                        control={control}
                                        name="updateProfilePhone"
                                        render={({ field }) => (
                                            <div className="flex items-center space-x-2 pt-1">
                                                <Checkbox
                                                    id="updateProfilePhone"
                                                    checked={field.value}
                                                    onCheckedChange={(checked) => field.onChange(checked === true)}
                                                    disabled={isRestricted || submitting}
                                                />
                                                <Label
                                                    htmlFor="updateProfilePhone"
                                                    className="text-xs text-gray-600 font-normal cursor-pointer"
                                                >
                                                    Also update my profile phone number
                                                </Label>
                                            </div>
                                        )}
                                    />
                                </div>

                                <div className="space-y-2">
                                    <Label className="text-sm font-semibold text-gray-800">
                                        Current Education Status <span className="text-red-500">*</span>
                                    </Label>
                                    <Controller
                                        control={control}
                                        name="educationStatus"
                                        render={({ field }) => (
                                            <Select
                                                value={field.value}
                                                onValueChange={field.onChange}
                                                disabled={isRestricted || submitting}
                                            >
                                                <SelectTrigger className="bg-white border-gray-300">
                                                    <SelectValue placeholder="Select your education status" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {EDUCATION_STATUS_OPTIONS.map((opt) => (
                                                        <SelectItem key={opt.code} value={opt.code}>
                                                            {opt.code}. {opt.label}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        )}
                                    />
                                    {errors.educationStatus && (
                                        <p className="text-xs text-red-600 font-medium">{errors.educationStatus.message}</p>
                                    )}

                                    {watchedEducationStatus === '5' && (
                                        <div className="pt-2 space-y-1.5">
                                            <Label htmlFor="educationStatusOther" className="text-xs font-semibold text-gray-700">
                                                Please specify your education status <span className="text-red-500">*</span>
                                            </Label>
                                            <Input
                                                id="educationStatusOther"
                                                placeholder="e.g., Pursuing Master's degree in Structural Engineering"
                                                disabled={isRestricted || submitting}
                                                {...register('educationStatusOther')}
                                                className="bg-white border-gray-300"
                                            />
                                            {errors.educationStatusOther && (
                                                <p className="text-xs text-red-600 font-medium">
                                                    {errors.educationStatusOther.message}
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    {/* Section 2: Dynamic 1–5 Accomplishment Entries */}
                    <Card className="bg-white border-gray-200 shadow-sm">
                        <CardHeader className="border-b border-gray-100 pb-4">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                <div>
                                    <CardTitle className="text-lg font-bold text-gray-900 flex items-center gap-2">
                                        <Award className="w-5 h-5 text-brand-primary" />
                                        Accomplishments ({fields.length} / {MAX_ENTRIES})
                                    </CardTitle>
                                    <CardDescription className="text-sm text-gray-600">
                                        Add up to 5 accomplishments per submission. Each entry may include 1 supporting file (PDF or image, max 10 MB).
                                    </CardDescription>
                                </div>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={isRestricted || submitting || fields.length >= MAX_ENTRIES}
                                    onClick={() => append(createEmptyEntry())}
                                    className="border-brand-primary text-brand-primary hover:bg-brand-primary hover:text-white font-semibold shrink-0"
                                >
                                    <Plus className="w-4 h-4" />
                                    Add Accomplishment
                                </Button>
                            </div>
                        </CardHeader>
                        <CardContent className="pt-5 space-y-6">
                            {fields.length >= MAX_ENTRIES && (
                                <Alert className="bg-amber-50 border-amber-200 text-amber-900">
                                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                                    <AlertDescription className="text-amber-800 text-xs sm:text-sm">
                                        Maximum of 5 accomplishments per submission. Submit additional accomplishments in a separate form.
                                    </AlertDescription>
                                </Alert>
                            )}

                            {fields.map((fieldItem, index) => {
                                const currentCategoryId = watchedEntries?.[index]?.accomplishmentCategoryId || '';
                                const isBoardExam = Boolean(boardCategoryId && currentCategoryId === boardCategoryId);
                                const entryErrors = errors.entries?.[index];

                                return (
                                    <div
                                        key={`${fieldItem.id}-${index}`}
                                        className="rounded-xl border border-gray-200 bg-gray-50/60 p-5 space-y-4"
                                    >
                                        <div className="flex items-center justify-between gap-3 border-b border-gray-200/80 pb-3">
                                            <div className="flex items-center gap-2">
                                                <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-brand-primary text-white text-xs font-bold">
                                                    {index + 1}
                                                </span>
                                                <h3 className="font-bold text-gray-900 text-sm sm:text-base">
                                                    Accomplishment #{index + 1}
                                                </h3>
                                            </div>
                                            {fields.length > 1 && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={isRestricted || submitting}
                                                    onClick={() => remove(index)}
                                                    className="text-red-600 hover:text-red-700 hover:bg-red-50"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                    Remove
                                                </Button>
                                            )}
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <Label className="text-sm font-semibold text-gray-800">
                                                    Category <span className="text-red-500">*</span>
                                                </Label>
                                                <Controller
                                                    key={`cat-${fieldItem.id}-${index}`}
                                                    control={control}
                                                    name={`entries.${index}.accomplishmentCategoryId`}
                                                    render={({ field }) => (
                                                        <Select
                                                            value={field.value}
                                                            onValueChange={field.onChange}
                                                            disabled={isRestricted || submitting}
                                                        >
                                                            <SelectTrigger className="bg-white border-gray-300">
                                                                <SelectValue placeholder="Select category" />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {categories.map((cat) => (
                                                                    <SelectItem key={cat.id} value={cat.id}>
                                                                        {cat.categoryName}
                                                                    </SelectItem>
                                                                ))}
                                                            </SelectContent>
                                                        </Select>
                                                    )}
                                                />
                                                {entryErrors?.accomplishmentCategoryId && (
                                                    <p className="text-xs text-red-600 font-medium">
                                                        {entryErrors.accomplishmentCategoryId.message}
                                                    </p>
                                                )}
                                            </div>

                                            <div className="space-y-1.5">
                                                <Label htmlFor={`entry-title-${index}`} className="text-sm font-semibold text-gray-800">
                                                    Title <span className="text-red-500">*</span>
                                                </Label>
                                                <Input
                                                    id={`entry-title-${index}`}
                                                    placeholder="e.g., Civil Engineering Board Exam Passer"
                                                    disabled={isRestricted || submitting}
                                                    {...register(`entries.${index}.title`)}
                                                    className="bg-white border-gray-300"
                                                />
                                                {entryErrors?.title && (
                                                    <p className="text-xs text-red-600 font-medium">
                                                        {entryErrors.title.message}
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        <div className="space-y-1.5">
                                            <Label htmlFor={`entry-details-${index}`} className="text-sm font-semibold text-gray-800">
                                                Details (optional)
                                            </Label>
                                            <Textarea
                                                id={`entry-details-${index}`}
                                                rows={3}
                                                placeholder="Provide concise context (institution, date, recognition, or milestone details)..."
                                                disabled={isRestricted || submitting}
                                                {...register(`entries.${index}.details`)}
                                                className="bg-white border-gray-300"
                                            />
                                        </div>

                                        {isBoardExam && (
                                            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-3">
                                                <div className="flex items-center gap-2 text-amber-900">
                                                    <GraduationCap className="w-4 h-4 text-brand-primary" />
                                                    <p className="text-sm font-bold">Board / Licensure Exam Details</p>
                                                </div>
                                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                                    <div className="space-y-1 sm:col-span-2 lg:col-span-1">
                                                        <Label htmlFor={`entry-examName-${index}`} className="text-xs font-semibold text-gray-800">
                                                            Exam Name <span className="text-red-500">*</span>
                                                        </Label>
                                                        <Input
                                                            id={`entry-examName-${index}`}
                                                            placeholder="e.g., CE Licensure Exam"
                                                            disabled={isRestricted || submitting}
                                                            {...register(`entries.${index}.examName`)}
                                                            className="bg-white border-gray-300"
                                                        />
                                                        {entryErrors?.examName && (
                                                            <p className="text-xs text-red-600 font-medium">
                                                                {entryErrors.examName.message}
                                                            </p>
                                                        )}
                                                    </div>

                                                    <div className="space-y-1">
                                                        <Label htmlFor={`entry-examYear-${index}`} className="text-xs font-semibold text-gray-800">
                                                            Exam Year
                                                        </Label>
                                                        <Input
                                                            id={`entry-examYear-${index}`}
                                                            type="number"
                                                            min={1950}
                                                            max={2100}
                                                            placeholder="e.g., 2025"
                                                            disabled={isRestricted || submitting}
                                                            {...register(`entries.${index}.examYear`)}
                                                            className="bg-white border-gray-300"
                                                        />
                                                        {entryErrors?.examYear && (
                                                            <p className="text-xs text-red-600 font-medium">
                                                                {entryErrors.examYear.message}
                                                            </p>
                                                        )}
                                                    </div>

                                                    <div className="space-y-1">
                                                        <Label htmlFor={`entry-boardRank-${index}`} className="text-xs font-semibold text-gray-800">
                                                            Board Rank (if Topnotcher)
                                                        </Label>
                                                        <Input
                                                            id={`entry-boardRank-${index}`}
                                                            type="number"
                                                            min={1}
                                                            placeholder="e.g., 1–10"
                                                            disabled={isRestricted || submitting}
                                                            {...register(`entries.${index}.boardRank`)}
                                                            className="bg-white border-gray-300"
                                                        />
                                                        {entryErrors?.boardRank && (
                                                            <p className="text-xs text-red-600 font-medium">
                                                                {entryErrors.boardRank.message}
                                                            </p>
                                                        )}
                                                    </div>

                                                    <div className="space-y-1">
                                                        <Label htmlFor={`entry-boardRating-${index}`} className="text-xs font-semibold text-gray-800">
                                                            Rating (%)
                                                        </Label>
                                                        <Input
                                                            id={`entry-boardRating-${index}`}
                                                            type="number"
                                                            step="0.01"
                                                            min={0}
                                                            max={100}
                                                            placeholder="e.g., 88.45"
                                                            disabled={isRestricted || submitting}
                                                            {...register(`entries.${index}.boardRating`)}
                                                            className="bg-white border-gray-300"
                                                        />
                                                        {entryErrors?.boardRating && (
                                                            <p className="text-xs text-red-600 font-medium">
                                                                {entryErrors.boardRating.message}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        <div className="space-y-1.5">
                                            <Label className="text-sm font-semibold text-gray-800">
                                                Attachment (if any)
                                            </Label>
                                            <Controller
                                                key={`file-${fieldItem.id}-${index}`}
                                                control={control}
                                                name={`entries.${index}.file`}
                                                render={({ field }) => (
                                                    <AccomplishmentFileUpload
                                                        file={field.value ?? null}
                                                        onFileSelect={(selectedFile) => field.onChange(selectedFile)}
                                                        disabled={isRestricted || submitting}
                                                    />
                                                )}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </CardContent>
                    </Card>

                    {/* Section 3: Publication Consent & Submit */}
                    <Card className="bg-white border-gray-200 shadow-sm">
                        <CardHeader className="border-b border-gray-100 pb-4">
                            <CardTitle className="text-lg font-bold text-gray-900">
                                Publication Consent <span className="text-red-500">*</span>
                            </CardTitle>
                            <CardDescription className="text-sm text-gray-600">
                                Do we have your consent to feature your achievements in our publications or platforms?
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="pt-5 space-y-5">
                            <Controller
                                control={control}
                                name="publicationConsent"
                                render={({ field }) => (
                                    <RadioGroup
                                        value={field.value}
                                        onValueChange={field.onChange}
                                        disabled={isRestricted || submitting}
                                        className="space-y-3"
                                    >
                                        {PUBLICATION_CONSENT_OPTIONS.map((option) => (
                                            <label
                                                key={option.value}
                                                htmlFor={`consent-${option.value}`}
                                                className="flex items-start gap-3 rounded-lg border border-gray-200 p-3.5 cursor-pointer hover:border-brand-primary/60 hover:bg-amber-50/30 transition-colors"
                                            >
                                                <RadioGroupItem
                                                    id={`consent-${option.value}`}
                                                    value={option.value}
                                                    className="mt-0.5 border-gray-400 text-brand-primary"
                                                />
                                                <span className="text-sm text-gray-800 leading-relaxed">{option.label}</span>
                                            </label>
                                        ))}
                                    </RadioGroup>
                                )}
                            />
                            {errors.publicationConsent && (
                                <p className="text-xs text-red-600 font-medium">{errors.publicationConsent.message}</p>
                            )}

                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-2 border-t border-gray-100">
                                <p className="text-xs text-gray-500">
                                    All submissions start in <span className="font-semibold text-gray-700">Review</span> status and are kept private until verified by an administrator.
                                </p>
                                <Button
                                    type="submit"
                                    disabled={isRestricted || submitting}
                                    className="bg-brand-primary hover:bg-brand-primary-hover text-white font-semibold px-6 py-2.5 shadow-sm"
                                >
                                    {submitting ? (
                                        <>
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                            Submitting...
                                        </>
                                    ) : (
                                        <>
                                            <CheckCircle2 className="w-4 h-4" />
                                            Submit Accomplishments
                                        </>
                                    )}
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </form>

                {/* Section 4: My Submissions */}
                <Card className="bg-white border-gray-200 shadow-sm">
                    <CardHeader className="border-b border-gray-100 pb-4">
                        <CardTitle className="text-lg font-bold text-gray-900 flex items-center gap-2">
                            <Clock className="w-5 h-5 text-brand-secondary" />
                            My Submissions ({submissions.length})
                        </CardTitle>
                        <CardDescription className="text-sm text-gray-600">
                            Track verification status, administrator feedback, attachments, and withdraw pending entries while under review.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="pt-5">
                        {submissions.length === 0 ? (
                            <div className="text-center py-10 text-gray-500">
                                <Award className="w-10 h-10 mx-auto text-gray-300 mb-3" />
                                <p className="font-medium text-gray-700">No accomplishments submitted yet.</p>
                                <p className="text-sm mt-1">Use the form above to submit your milestones.</p>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {submissions.map((item) => {
                                    const statusName = item.status?.statusName || 'Review';
                                    const canWithdraw = statusName === 'Review';
                                    const hasAttachment = Boolean(item.attachmentPath || item.attachmentOriginalName);

                                    return (
                                        <div
                                            key={item.id}
                                            className="rounded-xl border border-gray-200 bg-white p-5 space-y-3 hover:shadow-sm transition-shadow"
                                        >
                                            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                                                <div className="space-y-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <h4 className="font-bold text-base text-gray-900">{item.title}</h4>
                                                        <Badge className={getStatusColor(statusName)}>
                                                            {statusName}
                                                        </Badge>
                                                        {item.category?.categoryName && (
                                                            <Badge variant="outline" className="border-gray-300 text-gray-700 bg-gray-50">
                                                                {item.category.categoryName}
                                                            </Badge>
                                                        )}
                                                    </div>
                                                    <p className="text-xs text-gray-500">
                                                        Submitted {formatDate(item.submittedAt, 'datetime')}
                                                        {item.reviewDate ? ` • Reviewed ${formatDate(item.reviewDate, 'datetime')}` : ''}
                                                    </p>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                                    {hasAttachment && (
                                                        <>
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="sm"
                                                                disabled={loadingAttachmentId === item.id}
                                                                onClick={() => handleViewAttachment(item)}
                                                                className="border-gray-300 text-gray-700 hover:bg-gray-50"
                                                            >
                                                                {loadingAttachmentId === item.id ? (
                                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                                ) : (
                                                                    <Eye className="w-3.5 h-3.5" />
                                                                )}
                                                                View Attachment
                                                            </Button>
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="sm"
                                                                disabled={loadingAttachmentId === item.id}
                                                                onClick={() => handleDownloadAttachment(item)}
                                                                className="border-gray-300 text-gray-700 hover:bg-gray-50"
                                                            >
                                                                <Download className="w-3.5 h-3.5" />
                                                                Download
                                                            </Button>
                                                        </>
                                                    )}

                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        size="sm"
                                                        disabled={!canWithdraw || withdrawingId === item.id}
                                                        onClick={() => canWithdraw && setWithdrawTarget(item)}
                                                        title={
                                                            canWithdraw
                                                                ? 'Withdraw this submission'
                                                                : 'Only submissions in Review status can be withdrawn'
                                                        }
                                                        className={
                                                            canWithdraw
                                                                ? 'border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700'
                                                                : 'border-gray-200 text-gray-400 cursor-not-allowed'
                                                        }
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                        Withdraw
                                                    </Button>
                                                </div>
                                            </div>

                                            {item.details && (
                                                <p className="text-sm text-gray-700 whitespace-pre-line">{item.details}</p>
                                            )}

                                            {item.isBoardExam && (
                                                <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap gap-x-4 gap-y-1">
                                                    {item.examName && (
                                                        <span>
                                                            <strong>Exam:</strong> {item.examName}
                                                        </span>
                                                    )}
                                                    {item.examYear != null && (
                                                        <span>
                                                            <strong>Year:</strong> {item.examYear}
                                                        </span>
                                                    )}
                                                    {item.boardRank != null && (
                                                        <span>
                                                            <strong>Rank:</strong> Top {item.boardRank}
                                                        </span>
                                                    )}
                                                    {item.boardRating != null && (
                                                        <span>
                                                            <strong>Rating:</strong> {item.boardRating}%
                                                        </span>
                                                    )}
                                                </div>
                                            )}

                                            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-500 pt-1">
                                                <span>
                                                    <strong className="text-gray-700">Education Status:</strong>{' '}
                                                    {getEducationStatusLabel(item.educationStatus, item.educationStatusOther)}
                                                </span>
                                                <span>
                                                    <strong className="text-gray-700">Consent:</strong>{' '}
                                                    {getPublicationConsentLabel(item.publicationConsent)}
                                                </span>
                                                {item.attachmentOriginalName && (
                                                    <span className="inline-flex items-center gap-1">
                                                        <FileText className="w-3.5 h-3.5 text-gray-400" />
                                                        {item.attachmentOriginalName}
                                                    </span>
                                                )}
                                            </div>

                                            {item.adminNotes && (
                                                <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 flex items-start gap-2.5">
                                                    <MessageSquare className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                                                    <div className="text-xs sm:text-sm text-blue-950">
                                                        <p className="font-semibold text-blue-900">Administrator Notes</p>
                                                        <p className="mt-0.5 whitespace-pre-line">{item.adminNotes}</p>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* Withdraw Confirmation Dialog */}
            <AlertDialog open={Boolean(withdrawTarget)} onOpenChange={(open) => !open && setWithdrawTarget(null)}>
                <AlertDialogContent className="bg-white">
                    <AlertDialogHeader>
                        <AlertDialogTitle>Withdraw Accomplishment?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Are you sure you want to withdraw <strong>{withdrawTarget?.title}</strong>? This action cannot be undone and any attached file will be permanently removed.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={Boolean(withdrawingId)}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={(e) => {
                                e.preventDefault();
                                handleConfirmWithdraw();
                            }}
                            disabled={Boolean(withdrawingId)}
                            className="bg-red-600 hover:bg-red-700 text-white"
                        >
                            {withdrawingId ? (
                                <>
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                    Withdrawing...
                                </>
                            ) : (
                                'Confirm Withdraw'
                            )}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Attachment Preview Dialog */}
            <Dialog open={Boolean(attachmentPreview)} onOpenChange={(open) => !open && closeAttachmentPreview()}>
                <DialogContent className="bg-white max-w-3xl w-full">
                    <DialogHeader>
                        <DialogTitle className="truncate pr-6">{attachmentPreview?.fileName}</DialogTitle>
                        <DialogDescription>
                            {attachmentPreview?.accomplishment.title}
                        </DialogDescription>
                    </DialogHeader>
                    {attachmentPreview && (
                        <div className="space-y-4">
                            {attachmentPreview.mimeType.startsWith('image/') ? (
                                <div className="rounded-lg border border-gray-200 bg-gray-50 p-2 max-h-[65vh] overflow-auto flex justify-center">
                                    <img
                                        src={attachmentPreview.objectUrl}
                                        alt={attachmentPreview.fileName}
                                        className="max-h-[60vh] object-contain rounded"
                                    />
                                </div>
                            ) : attachmentPreview.mimeType === 'application/pdf' ? (
                                <div className="rounded-lg border border-gray-200 overflow-hidden h-[65vh] bg-gray-100">
                                    <iframe
                                        src={attachmentPreview.objectUrl}
                                        title={attachmentPreview.fileName}
                                        className="w-full h-full"
                                    />
                                </div>
                            ) : (
                                <p className="text-sm text-gray-600">
                                    Preview is unavailable for this file type. Use Download below to open the file.
                                </p>
                            )}
                            <div className="flex justify-end gap-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => handleDownloadAttachment(attachmentPreview.accomplishment)}
                                >
                                    <Download className="w-4 h-4" />
                                    Download File
                                </Button>
                                <Button
                                    type="button"
                                    onClick={closeAttachmentPreview}
                                    className="bg-brand-primary hover:bg-brand-primary-hover text-white"
                                >
                                    Close
                                </Button>
                            </div>
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}
