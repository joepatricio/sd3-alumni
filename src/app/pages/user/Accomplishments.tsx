import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { toast } from 'sonner';
import {
    AlertTriangle,
    ArrowLeft,
    Award,
    CheckCircle2,
    FileText,
    GraduationCap,
    Loader2,
    Mail,
    MessageSquare,
    Phone,
    Plus,
    RotateCcw,
    ShieldAlert,
    Trash2,
    User as UserIcon,
} from 'lucide-react';
import {
    api,
    EDUCATION_STATUS_OPTIONS,
    PUBLICATION_CONSENT_OPTIONS,
    unwrapListResponse,
    type AccomplishmentCategoryData,
    type AccomplishmentData,
    type ProfileData,
    type ProfileStatusData,
    type UserStatusData,
} from '@/app/views/api';
import { getStatusColor } from '@/app/views/formatters';
import { AccomplishmentFileUpload } from '@components/user/AccomplishmentFileUpload';
import { Alert, AlertDescription, AlertTitle } from '@components/ui/alert';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { Checkbox } from '@components/ui/checkbox';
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
const EDITABLE_ACCOMPLISHMENT_STATUSES = new Set(['Review', 'Dubious']);
const MAX_ENTRIES = 5;

function normalizeEducationStatusCode(value?: string | null): string {
    const raw = (value || '').trim();
    if (!raw) return '';
    const matched = EDUCATION_STATUS_OPTIONS.find(
        (opt) => opt.code === raw || raw.startsWith(`${opt.code}.`) || opt.label.toLowerCase() === raw.toLowerCase()
    );
    return matched ? matched.code : raw;
}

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

type AccomplishmentFormInput = z.input<ReturnType<typeof buildFormSchema>>;
type AccomplishmentFormValues = z.output<ReturnType<typeof buildFormSchema>>;

export function Accomplishments() {
    const location = useLocation();
    const navigate = useNavigate();
    const { id: routeEditId } = useParams<{ id?: string }>();
    const [searchParams] = useSearchParams();
    const editId = routeEditId || searchParams.get('edit') || null;
    const isEditMode = Boolean(editId);
    const cameFromHallOfFame = (location.state as { from?: string } | null)?.from === '/hall-of-fame';

    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [authUser, setAuthUser] = useState<AuthMeResponse | null>(null);
    const [restrictedReason, setRestrictedReason] = useState<string | null>(null);
    const [categories, setCategories] = useState<AccomplishmentCategoryData[]>([]);
    const [editingRecord, setEditingRecord] = useState<AccomplishmentData | null>(null);
    const [editLoadError, setEditLoadError] = useState<string | null>(null);
    const [removeExistingAttachment, setRemoveExistingAttachment] = useState(false);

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
    } = useForm<AccomplishmentFormInput, unknown, AccomplishmentFormValues>({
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

    useEffect(() => {
        let isMounted = true;
        const init = async () => {
            setLoading(true);
            setEditLoadError(null);
            setEditingRecord(null);
            setRemoveExistingAttachment(false);
            try {
                const requests: Promise<unknown>[] = [
                    api.get<AuthMeResponse>('/auth/me'),
                    api.get('/accomplishmentCategories'),
                ];
                if (editId) {
                    requests.push(api.get<AccomplishmentData>(`/accomplishments/${editId}`));
                }

                const [meRes, catRes, editRes] = await Promise.allSettled(requests);

                if (!isMounted) return;

                let loadedUser: AuthMeResponse | null = null;
                if (meRes.status === 'fulfilled') {
                    const user = (meRes.value as { data: AuthMeResponse }).data;
                    loadedUser = user;
                    setAuthUser(user);
                    const statusName = user.userStatus?.statusName;
                    if (statusName && RESTRICTED_USER_STATUSES.has(statusName)) {
                        setRestrictedReason(statusName);
                    } else {
                        setRestrictedReason(null);
                    }
                    if (!editId && user.profile?.phone) {
                        setValue('contactPhone', user.profile.phone);
                    }
                } else {
                    const status = (meRes.reason as { response?: { status?: number; data?: { error?: string } } })?.response?.status;
                    if (status === 403) {
                        setRestrictedReason('Restricted');
                    }
                }

                if (catRes.status === 'fulfilled') {
                    const { items } = unwrapListResponse<AccomplishmentCategoryData>(
                        (catRes.value as { data: unknown }).data
                    );
                    setCategories(items);
                } else {
                    toast.error('Failed to load accomplishment categories.');
                }

                if (editId && editRes) {
                    if (editRes.status === 'fulfilled') {
                        const record = (editRes.value as { data: AccomplishmentData }).data;
                        const recStatus = record.status?.statusName || '';
                        if (!EDITABLE_ACCOMPLISHMENT_STATUSES.has(recStatus)) {
                            setEditLoadError(
                                `This accomplishment is currently in "${recStatus || 'Unknown'}" status and can no longer be edited. Only Review or Dubious submissions can be edited.`
                            );
                        } else {
                            setEditingRecord(record);
                            reset({
                                contactPhone: record.contactPhone || loadedUser?.profile?.phone || '',
                                updateProfilePhone: false,
                                educationStatus: normalizeEducationStatusCode(record.educationStatus),
                                educationStatusOther: record.educationStatusOther || '',
                                publicationConsent: record.publicationConsent || '',
                                entries: [
                                    {
                                        accomplishmentCategoryId: record.accomplishmentCategoryId || '',
                                        title: record.title || '',
                                        details: record.details || '',
                                        examName: record.examName || '',
                                        examYear: record.examYear != null ? String(record.examYear) : '',
                                        boardRank: record.boardRank != null ? String(record.boardRank) : '',
                                        boardRating: record.boardRating != null ? String(record.boardRating) : '',
                                        file: null,
                                    },
                                ],
                            });
                        }
                    } else {
                        const apiError = (editRes.reason as { response?: { data?: { error?: string } } })?.response?.data?.error;
                        setEditLoadError(apiError || 'Failed to load this accomplishment for editing.');
                    }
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
    }, [editId, reset, setValue]);

    const onSubmit = async (values: AccomplishmentFormValues) => {
        if (restrictedReason) {
            toast.error(
                isEditMode
                    ? 'Your account status is currently restricted from editing accomplishments.'
                    : 'Your account status is currently restricted from submitting accomplishments.'
            );
            return;
        }

        setSubmitting(true);
        try {
            if (isEditMode && editId) {
                const entry = values.entries[0];
                const isBoard = Boolean(boardCategoryId && entry.accomplishmentCategoryId === boardCategoryId);
                const formData = new FormData();
                formData.append('title', entry.title.trim());
                formData.append('accomplishmentCategoryId', entry.accomplishmentCategoryId);
                formData.append('details', entry.details?.trim() || '');
                formData.append('publicationConsent', values.publicationConsent);
                formData.append('contactPhone', values.contactPhone.trim());
                formData.append('updateProfilePhone', String(Boolean(values.updateProfilePhone)));
                formData.append('educationStatus', values.educationStatus);
                formData.append(
                    'educationStatusOther',
                    values.educationStatus === '5' ? (values.educationStatusOther?.trim() || '') : ''
                );
                formData.append('examName', isBoard ? (entry.examName?.trim() || '') : '');
                formData.append('examYear', isBoard ? (entry.examYear?.trim() || '') : '');
                formData.append('boardRank', isBoard ? (entry.boardRank?.trim() || '') : '');
                formData.append('boardRating', isBoard ? (entry.boardRating?.trim() || '') : '');

                if (entry.file instanceof File) {
                    formData.append('attachment', entry.file);
                } else if (removeExistingAttachment) {
                    formData.append('removeAttachment', 'true');
                }

                await api.patch(`/accomplishments/${editId}`, formData, {
                    headers: { 'Content-Type': 'multipart/form-data' },
                });

                toast.success('Accomplishment updated successfully!');
                navigate('/profile', { state: { activeTab: 'accomplishments' } });
                return;
            }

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
        } catch (err) {
            const apiError = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(
                apiError ||
                    (isEditMode
                        ? 'Failed to update accomplishment. Please check your inputs and try again.'
                        : 'Failed to submit accomplishments. Please check your inputs and try again.')
            );
        } finally {
            setSubmitting(false);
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

    if (isEditMode && editLoadError) {
        return (
            <div className="min-h-screen bg-gray-50 py-10 px-4 md:px-8">
                <div className="max-w-3xl mx-auto space-y-6">
                    <Link
                        to="/profile"
                        state={{ activeTab: 'accomplishments' }}
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:text-brand-primary-hover"
                    >
                        <ArrowLeft className="w-4 h-4" />
                        Back to My Accomplishments
                    </Link>
                    <Alert variant="destructive" className="bg-red-50 border-red-200 text-red-900">
                        <ShieldAlert className="h-5 w-5 text-red-600" />
                        <AlertTitle className="font-bold text-red-900">Unable to Edit Accomplishment</AlertTitle>
                        <AlertDescription className="text-red-800">{editLoadError}</AlertDescription>
                    </Alert>
                </div>
            </div>
        );
    }

    const backTo = cameFromHallOfFame && !isEditMode ? '/hall-of-fame' : '/profile';
    const backState = backTo === '/profile' ? { activeTab: 'accomplishments' } : undefined;
    const editStatusName = editingRecord?.status?.statusName || 'Review';

    return (
        <div className="min-h-screen bg-gray-50 py-10 px-4 md:px-8">
            <div className="max-w-5xl mx-auto space-y-8">
                {/* Page Header */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                        <Link
                            to={backTo}
                            state={backState}
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:text-brand-primary-hover mb-2"
                        >
                            <ArrowLeft className="w-4 h-4" />
                            {cameFromHallOfFame && !isEditMode
                                ? 'Back to Hall of Fame'
                                : isEditMode
                                    ? 'Back to My Accomplishments'
                                    : 'Back to Profile'}
                        </Link>
                        <div className="flex items-center gap-3">
                            <div className="p-2.5 rounded-xl bg-brand-primary text-white shadow-xs">
                                <Award className="w-6 h-6" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2.5 flex-wrap">
                                    <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight">
                                        {isEditMode ? 'Edit Accomplishment' : 'Alumni Accomplishments'}
                                    </h1>
                                    {isEditMode && editingRecord && (
                                        <Badge
                                            variant="secondary"
                                            className={`text-xs font-semibold ${getStatusColor(editStatusName)}`}
                                        >
                                            {editStatusName}
                                        </Badge>
                                    )}
                                </div>
                                <p className="text-sm text-gray-600 mt-0.5">
                                    {isEditMode
                                        ? 'Update your submission details, board exam metadata, consent, or supporting document.'
                                        : 'Share your professional and academic milestones for USJ-R SEA alumni records and recognition.'}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Admin Feedback Banner (Edit Mode) */}
                {isEditMode && editingRecord?.adminNotes && (
                    <Alert className="bg-amber-50 border-amber-200 text-amber-900">
                        <MessageSquare className="h-5 w-5 text-amber-600" />
                        <AlertTitle className="font-bold text-amber-900">Admin Note</AlertTitle>
                        <AlertDescription className="text-amber-800 whitespace-pre-wrap">
                            {editingRecord.adminNotes}
                        </AlertDescription>
                    </Alert>
                )}

                {/* Restricted Account Status Guard */}
                {isRestricted && (
                    <Alert variant="destructive" className="bg-red-50 border-red-200 text-red-900">
                        <ShieldAlert className="h-5 w-5 text-red-600" />
                        <AlertTitle className="font-bold text-red-900">
                            {isEditMode ? 'Editing Unavailable' : 'Submissions Unavailable'} ({restrictedReason} Account)
                        </AlertTitle>
                        <AlertDescription className="text-red-800">
                            Accounts with status <strong>{restrictedReason}</strong> cannot {isEditMode ? 'edit' : 'submit new'} accomplishments. Please contact the alumni office if you believe this is an error.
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

                    {/* Section 2: Dynamic 1–5 Accomplishment Entries (locked to 1 in Edit Mode) */}
                    <Card className="bg-white border-gray-200 shadow-sm">
                        <CardHeader className="border-b border-gray-100 pb-4">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                <div>
                                    <CardTitle className="text-lg font-bold text-gray-900 flex items-center gap-2">
                                        <Award className="w-5 h-5 text-brand-primary" />
                                        {isEditMode
                                            ? 'Accomplishment Details'
                                            : `Accomplishments (${fields.length} / ${MAX_ENTRIES})`}
                                    </CardTitle>
                                    <CardDescription className="text-sm text-gray-600">
                                        {isEditMode
                                            ? 'Edit your accomplishment details below. You may keep, remove, or replace your supporting document (PDF or image, max 10 MB).'
                                            : 'Add up to 5 accomplishments per submission. Each entry may include 1 supporting file (PDF or image, max 10 MB).'}
                                    </CardDescription>
                                </div>
                                {!isEditMode && (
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
                                )}
                            </div>
                        </CardHeader>
                        <CardContent className="pt-5 space-y-6">
                            {!isEditMode && fields.length >= MAX_ENTRIES && (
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
                                        {!isEditMode && (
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
                                        )}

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

                                        <div className="space-y-2">
                                            <Label className="text-sm font-semibold text-gray-800">
                                                Attachment (if any)
                                            </Label>
                                            {isEditMode && editingRecord?.attachmentPath && !watchedEntries?.[index]?.file && (
                                                removeExistingAttachment ? (
                                                    <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                                                        <span>
                                                            Current attachment ({editingRecord.attachmentOriginalName || 'file'}) will be removed when you save.
                                                        </span>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            disabled={isRestricted || submitting}
                                                            onClick={() => setRemoveExistingAttachment(false)}
                                                            className="h-7 px-2 text-xs text-amber-900 hover:bg-amber-100 shrink-0"
                                                        >
                                                            <RotateCcw className="w-3.5 h-3.5 mr-1" />
                                                            Keep File
                                                        </Button>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3.5 py-2.5">
                                                        <div className="flex items-center gap-2.5 min-w-0">
                                                            <FileText className="w-4 h-4 text-brand-primary shrink-0" />
                                                            <div className="min-w-0">
                                                                <p className="text-xs font-semibold text-gray-900 truncate">
                                                                    {editingRecord.attachmentOriginalName || 'Current supporting document'}
                                                                </p>
                                                                <p className="text-[11px] text-gray-500">
                                                                    Current attachment (upload a new file below to replace it)
                                                                </p>
                                                            </div>
                                                        </div>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            disabled={isRestricted || submitting}
                                                            onClick={() => setRemoveExistingAttachment(true)}
                                                            className="h-7 px-2 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 shrink-0"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5 mr-1" />
                                                            Remove
                                                        </Button>
                                                    </div>
                                                )
                                            )}
                                            <Controller
                                                key={`file-${fieldItem.id}-${index}`}
                                                control={control}
                                                name={`entries.${index}.file`}
                                                render={({ field }) => (
                                                    <AccomplishmentFileUpload
                                                        file={field.value ?? null}
                                                        onFileSelect={(selectedFile) => {
                                                            field.onChange(selectedFile);
                                                            if (selectedFile) {
                                                                setRemoveExistingAttachment(false);
                                                            }
                                                        }}
                                                        disabled={isRestricted || submitting}
                                                        placeholderText={
                                                            isEditMode && editingRecord?.attachmentPath && !removeExistingAttachment
                                                                ? 'Click or drag to replace supporting document (optional)'
                                                                : 'Click or drag to attach supporting document (optional)'
                                                        }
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
                                    {isEditMode
                                        ? 'Changes are saved immediately to your submission for administrator review.'
                                        : (
                                            <>
                                                All submissions start in <span className="font-semibold text-gray-700">Review</span> status and are kept private until verified by an administrator.
                                            </>
                                        )}
                                </p>
                                <div className="flex items-center gap-3 shrink-0">
                                    {isEditMode && (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            disabled={submitting}
                                            onClick={() => navigate('/profile', { state: { activeTab: 'accomplishments' } })}
                                            className="border-gray-300"
                                        >
                                            Cancel
                                        </Button>
                                    )}
                                    <Button
                                        type="submit"
                                        disabled={isRestricted || submitting}
                                        className="bg-brand-primary hover:bg-brand-primary-hover text-white font-semibold px-6 py-2.5 shadow-sm"
                                    >
                                        {submitting ? (
                                            <>
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                                {isEditMode ? 'Saving...' : 'Submitting...'}
                                            </>
                                        ) : (
                                            <>
                                                <CheckCircle2 className="w-4 h-4" />
                                                {isEditMode ? 'Save Changes' : 'Submit Accomplishments'}
                                            </>
                                        )}
                                    </Button>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                </form>
            </div>
        </div>
    );
}
