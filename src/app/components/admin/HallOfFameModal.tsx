import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Award, Check, Link2, Loader2, Search, Trophy, X } from 'lucide-react';
import { toast } from 'sonner';
import {
    api,
    unwrapListResponse,
    type ConsentedAccomplishmentSummary,
    type DegreeData,
} from '@/app/views/api';
import { formatDate, getDegreeBadgeClass } from '@/app/views/formatters';
import { ImageUpload } from '@components/user/ImageUpload';
import {
    HALL_OF_FAME_ASSIGNABLE_STATUSES,
    filterConsentedAccomplishments,
} from '@pages/admin/adminHallOfFameHelpers';

import { Button } from '@components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@components/ui/dialog';
import {
    Form,
    FormControl,
    FormDescription,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@components/ui/form';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Textarea } from '@components/ui/textarea';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@components/ui/select';

const SEA_WIDE_VALUE = 'SEA';

const formSchema = z.object({
    title: z
        .string()
        .trim()
        .min(2, { message: 'Title must be at least 2 characters.' })
        .max(200, { message: 'Title must be 200 characters or fewer.' }),
    degreeId: z.string().min(1),
    readTimeMinutes: z
        .number({ message: 'Read time must be a whole number.' })
        .int({ message: 'Read time must be a whole number.' })
        .min(1, { message: 'Read time must be at least 1 minute.' })
        .max(60, { message: 'Read time cannot exceed 60 minutes.' }),
    content: z
        .string()
        .trim()
        .min(10, { message: 'Content must be at least 10 characters.' }),
    status: z.enum(HALL_OF_FAME_ASSIGNABLE_STATUSES),
    adminNotes: z.string().max(1000, { message: 'Admin notes must be 1000 characters or fewer.' }).optional(),
    bannerImage: z.string().nullable().optional(),
    accomplishmentId: z.string().nullable().optional(),
});

type HallOfFameFormValues = z.infer<typeof formSchema>;

export interface HallOfFameModalInitialData {
    id?: string;
    title: string;
    degreeId?: string | null;
    category?: string;
    bannerImage?: string | null;
    content?: string;
    description?: string;
    readTimeMinutes?: number;
    status?: string;
    adminNotes?: string | null;
    accomplishmentId?: string | null;
    accomplishment?: ConsentedAccomplishmentSummary | null;
}

interface HallOfFameModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    initialData?: HallOfFameModalInitialData | null;
    onSaved?: () => void;
}

function getConsentBadge(consent?: string) {
    if (consent === 'full_name') {
        return {
            label: 'Full Name Consent',
            className: 'bg-green-100 text-green-800 border-green-200',
        };
    }
    return {
        label: 'General Terms Consent',
        className: 'bg-blue-100 text-blue-800 border-blue-200',
    };
}

function normalizeAssignableStatus(status?: string): HallOfFameFormValues['status'] {
    if (
        status &&
        (HALL_OF_FAME_ASSIGNABLE_STATUSES as readonly string[]).includes(status)
    ) {
        return status as HallOfFameFormValues['status'];
    }
    return 'Pending';
}

export function HallOfFameModal({
    open,
    onOpenChange,
    initialData,
    onSaved,
}: HallOfFameModalProps) {
    const isEditMode = Boolean(initialData?.id);

    const [degrees, setDegrees] = useState<DegreeData[]>([]);
    const [loadingDegrees, setLoadingDegrees] = useState(false);

    const [consentedAccomplishments, setConsentedAccomplishments] = useState<ConsentedAccomplishmentSummary[]>([]);
    const [loadingAccomplishments, setLoadingAccomplishments] = useState(false);
    const [accomplishmentQuery, setAccomplishmentQuery] = useState('');
    const [selectedAccomplishment, setSelectedAccomplishment] = useState<ConsentedAccomplishmentSummary | null>(
        () => initialData?.accomplishment || null
    );

    const [previewUrl, setPreviewUrl] = useState<string | null>(() => initialData?.bannerImage || null);
    const initializedSessionRef = useRef<string | null>(null);

    const form = useForm<HallOfFameFormValues>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            title: initialData?.title || '',
            degreeId: initialData?.degreeId || SEA_WIDE_VALUE,
            readTimeMinutes: initialData?.readTimeMinutes || 3,
            content: initialData?.content || initialData?.description || '',
            status: normalizeAssignableStatus(initialData?.status),
            adminNotes: initialData?.adminNotes || '',
            bannerImage: initialData?.bannerImage || null,
            accomplishmentId: initialData?.accomplishmentId || null,
        },
    });

    const watchedDegreeId = form.watch('degreeId');
    const watchedAccomplishmentId = form.watch('accomplishmentId');

    // Fetch Degree Programs when modal opens
    useEffect(() => {
        if (!open || degrees.length > 0) return;
        let cancelled = false;
        setLoadingDegrees(true);
        api.get('/degrees')
            .then((res) => {
                if (cancelled) return;
                const { items } = unwrapListResponse<DegreeData>(res);
                setDegrees(items);
            })
            .catch((err) => {
                if (!cancelled) {
                    console.error('Failed to load degrees for Hall of Fame modal:', err);
                }
            })
            .finally(() => {
                if (!cancelled) setLoadingDegrees(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, degrees.length]);

    // Fetch Consented Accomplishments when modal opens
    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoadingAccomplishments(true);
        api.get('/admin/accomplishments/consented')
            .then((res) => {
                if (cancelled) return;
                const { items } = unwrapListResponse<ConsentedAccomplishmentSummary>(res);
                setConsentedAccomplishments(filterConsentedAccomplishments(items, ''));
            })
            .catch((err) => {
                if (!cancelled) {
                    console.error('Failed to load consented accomplishments:', err);
                    setConsentedAccomplishments([]);
                }
            })
            .finally(() => {
                if (!cancelled) setLoadingAccomplishments(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open]);

    // Initialize form values once per modal session (create or edit:<id>) so async lookups
    // or parent re-renders never wipe in-progress edits.
    useEffect(() => {
        if (!open) {
            initializedSessionRef.current = null;
            return;
        }

        const sessionKey = initialData?.id ? `edit:${initialData.id}` : 'create';
        if (initializedSessionRef.current === sessionKey) {
            return;
        }
        initializedSessionRef.current = sessionKey;

        if (initialData) {
            const matchedDegreeId =
                initialData.degreeId ||
                (initialData.category && initialData.category !== 'SEA'
                    ? degrees.find((d) => d.degreeAbbr.toUpperCase() === initialData.category?.toUpperCase())?.id
                    : undefined) ||
                SEA_WIDE_VALUE;

            form.reset({
                title: initialData.title || '',
                degreeId: matchedDegreeId,
                readTimeMinutes: initialData.readTimeMinutes || 3,
                content: initialData.content || initialData.description || '',
                status: normalizeAssignableStatus(initialData.status),
                adminNotes: initialData.adminNotes || '',
                bannerImage: initialData.bannerImage || null,
                accomplishmentId: initialData.accomplishmentId || null,
            });
            setPreviewUrl(initialData.bannerImage || null);
            setSelectedAccomplishment(initialData.accomplishment || null);
        } else {
            form.reset({
                title: '',
                degreeId: SEA_WIDE_VALUE,
                readTimeMinutes: 3,
                content: '',
                status: 'Pending',
                adminNotes: '',
                bannerImage: null,
                accomplishmentId: null,
            });
            setPreviewUrl(null);
            setSelectedAccomplishment(null);
        }
        setAccomplishmentQuery('');
    }, [open, initialData, degrees, form]);

    // Non-destructive degreeId backfill if only category abbreviation was provided and degrees load later
    useEffect(() => {
        if (!open || !initialData || initialData.degreeId || degrees.length === 0) return;
        if (!initialData.category || initialData.category === 'SEA') return;
        if (form.getFieldState('degreeId').isDirty) return;

        const matched = degrees.find(
            (d) => d.degreeAbbr.toUpperCase() === initialData.category?.toUpperCase()
        );
        if (matched && form.getValues('degreeId') === SEA_WIDE_VALUE) {
            form.setValue('degreeId', matched.id, { shouldDirty: false });
        }
    }, [open, initialData, degrees, form]);

    // Hydrate selectedAccomplishment summary from fetched consented list if initialData only had accomplishmentId
    useEffect(() => {
        if (!open || !watchedAccomplishmentId || selectedAccomplishment) return;
        const found = consentedAccomplishments.find((item) => item.id === watchedAccomplishmentId);
        if (found) {
            setSelectedAccomplishment(found);
        }
    }, [open, consentedAccomplishments, watchedAccomplishmentId, selectedAccomplishment]);

    const filteredAccomplishments = useMemo(
        () => filterConsentedAccomplishments(consentedAccomplishments, accomplishmentQuery),
        [consentedAccomplishments, accomplishmentQuery]
    );

    const selectedDegreeAbbr = useMemo(() => {
        if (!watchedDegreeId || watchedDegreeId === SEA_WIDE_VALUE) return 'SEA';
        const found = degrees.find((d) => d.id === watchedDegreeId);
        if (found) return found.degreeAbbr;
        if (initialData?.degreeId === watchedDegreeId && initialData.category && initialData.category !== 'SEA') {
            return initialData.category;
        }
        return 'SEA';
    }, [watchedDegreeId, degrees, initialData?.degreeId, initialData?.category]);

    const handleFileSelect = (fileOrUrl: string | File) => {
        if (typeof fileOrUrl !== 'string') return;
        setPreviewUrl(fileOrUrl);
        form.setValue('bannerImage', fileOrUrl, { shouldValidate: true });
    };

    const handleClearImage = () => {
        setPreviewUrl(null);
        form.setValue('bannerImage', null, { shouldValidate: true });
    };

    const handleSelectAccomplishment = (item: ConsentedAccomplishmentSummary) => {
        setSelectedAccomplishment(item);
        form.setValue('accomplishmentId', item.id, { shouldValidate: true });
    };

    const handleClearAccomplishment = () => {
        setSelectedAccomplishment(null);
        form.setValue('accomplishmentId', null, { shouldValidate: true });
    };

    async function onSubmit(values: HallOfFameFormValues) {
        const payload = {
            title: values.title.trim(),
            degreeId: values.degreeId === SEA_WIDE_VALUE ? null : values.degreeId,
            readTimeMinutes: values.readTimeMinutes,
            content: values.content.trim(),
            status: values.status,
            adminNotes: values.adminNotes?.trim() ? values.adminNotes.trim() : null,
            bannerImage: previewUrl || null,
            accomplishmentId: values.accomplishmentId || null,
        };

        try {
            if (isEditMode && initialData?.id) {
                await api.patch(`/admin/hall-of-fame/${encodeURIComponent(initialData.id)}`, payload);
                toast.success('Hall of Fame entry updated!');
            } else {
                await api.post('/admin/hall-of-fame', payload);
                toast.success('Hall of Fame entry created!');
            }
            onSaved?.();
            onOpenChange(false);
        } catch (err) {
            console.error('Failed to save Hall of Fame entry:', err);
            const backendError = axios.isAxiosError(err) ? err.response?.data?.error : undefined;
            toast.error(
                typeof backendError === 'string' && backendError
                    ? backendError
                    : 'Failed to save Hall of Fame entry. Please try again.'
            );
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-[680px] max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-gray-900">
                        <Trophy className="w-5 h-5 text-brand-primary shrink-0" />
                        <span>{isEditMode ? 'Edit Hall of Fame Entry' : 'Create Hall of Fame Entry'}</span>
                    </DialogTitle>
                    <DialogDescription>
                        {isEditMode
                            ? 'Update Hall of Fame showcase details, degree program, publication status, or linked consented accomplishment.'
                            : 'Publish a new SEA Alumni Association Hall of Fame showcase entry.'}
                    </DialogDescription>
                </DialogHeader>

                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
                        {/* Title */}
                        <FormField
                            control={form.control}
                            name="title"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Title</FormLabel>
                                    <FormControl>
                                        <Input
                                            placeholder="e.g., Engr. Maria Santos Ranks Top 2 in Civil Engineering Licensure Exam"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        {/* Degree Program, Status & Read Time */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                            <FormField
                                control={form.control}
                                name="degreeId"
                                render={({ field }) => (
                                    <FormItem className="sm:col-span-6">
                                        <FormLabel className="flex items-center justify-between gap-2">
                                            <span>Degree Program</span>
                                            <span
                                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getDegreeBadgeClass(selectedDegreeAbbr)}`}
                                            >
                                                {selectedDegreeAbbr}
                                            </span>
                                        </FormLabel>
                                        <Select
                                            onValueChange={field.onChange}
                                            value={field.value}
                                            disabled={loadingDegrees}
                                        >
                                            <FormControl>
                                                <SelectTrigger aria-label="Degree Program">
                                                    <SelectValue placeholder="Select degree program" />
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                <SelectItem value={SEA_WIDE_VALUE}>
                                                    SEA-wide (No Specific Degree)
                                                </SelectItem>
                                                {initialData?.degreeId &&
                                                    !degrees.some((d) => d.id === initialData.degreeId) && (
                                                        <SelectItem value={initialData.degreeId}>
                                                            {initialData.category && initialData.category !== 'SEA'
                                                                ? initialData.category
                                                                : 'Loading degree program...'}
                                                        </SelectItem>
                                                    )}
                                                {degrees.map((degree) => (
                                                    <SelectItem key={degree.id} value={degree.id}>
                                                        {degree.degreeAbbr} — {degree.degreeName}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="status"
                                render={({ field }) => (
                                    <FormItem className="sm:col-span-4">
                                        <FormLabel>Status</FormLabel>
                                        <Select onValueChange={field.onChange} value={field.value}>
                                            <FormControl>
                                                <SelectTrigger aria-label="Status">
                                                    <SelectValue placeholder="Select status" />
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                {HALL_OF_FAME_ASSIGNABLE_STATUSES.map((statusOption) => (
                                                    <SelectItem key={statusOption} value={statusOption}>
                                                        {statusOption}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="readTimeMinutes"
                                render={({ field }) => (
                                    <FormItem className="sm:col-span-2">
                                        <FormLabel>Read (min)</FormLabel>
                                        <FormControl>
                                            <Input
                                                type="number"
                                                min={1}
                                                max={60}
                                                {...field}
                                                value={Number.isNaN(field.value) ? '' : field.value}
                                                onChange={(e) =>
                                                    field.onChange(
                                                        e.target.value === '' ? Number.NaN : Number(e.target.value)
                                                    )
                                                }
                                            />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        {/* Banner Image (Optional) */}
                        <FormField
                            control={form.control}
                            name="bannerImage"
                            render={() => (
                                <FormItem>
                                    <FormLabel>Banner Image (Optional)</FormLabel>
                                    <FormControl>
                                        <ImageUpload
                                            previewUrl={previewUrl}
                                            onFileSelect={handleFileSelect}
                                            onClear={handleClearImage}
                                            placeholderText="Click or drag to upload Hall of Fame banner"
                                            aspectRatio={16 / 9}
                                            cropShape="rect"
                                        />
                                    </FormControl>
                                    <FormDescription>
                                        Displayed on Article View cards and the dedicated Hall of Fame detail page.
                                    </FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        {/* Content */}
                        <FormField
                            control={form.control}
                            name="content"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Content</FormLabel>
                                    <FormControl>
                                        <Textarea
                                            placeholder="Write the full Hall of Fame feature story here..."
                                            className="min-h-[160px]"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        {/* Optional Linked Consented Accomplishment Picker */}
                        <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                            <div className="flex items-start justify-between gap-2">
                                <div>
                                    <Label className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
                                        <Link2 className="w-4 h-4 text-brand-primary" />
                                        <span>Linked Consented Accomplishment (Optional)</span>
                                    </Label>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Only alumni accomplishments with <strong>Full Name</strong> or{' '}
                                        <strong>General Terms</strong> publication consent can be linked. Approving a
                                        linked entry awards the alumnus the <strong>Hall of Fame</strong> achievement.
                                    </p>
                                </div>
                            </div>

                            {selectedAccomplishment || watchedAccomplishmentId ? (
                                <div className="flex items-start justify-between gap-3 rounded-md border border-brand-primary/30 bg-white p-3 shadow-xs">
                                    <div className="flex-1 min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Award className="w-4 h-4 text-brand-primary shrink-0" />
                                            <span className="font-semibold text-sm text-gray-900 truncate max-w-full">
                                                {selectedAccomplishment?.title || 'Linked Consented Accomplishment'}
                                            </span>
                                            {selectedAccomplishment && (
                                                <span
                                                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${getConsentBadge(selectedAccomplishment.publicationConsent).className}`}
                                                >
                                                    {getConsentBadge(selectedAccomplishment.publicationConsent).label}
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-xs text-gray-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                            {selectedAccomplishment ? (
                                                <>
                                                    <span>
                                                        Alumnus:{' '}
                                                        <strong>
                                                            {selectedAccomplishment.user?.profile?.userName || 'Unknown Alumnus'}
                                                        </strong>
                                                    </span>
                                                    {selectedAccomplishment.category?.categoryName && (
                                                        <span>• {selectedAccomplishment.category.categoryName}</span>
                                                    )}
                                                    {selectedAccomplishment.submittedAt && (
                                                        <span>• {formatDate(selectedAccomplishment.submittedAt, 'short')}</span>
                                                    )}
                                                </>
                                            ) : (
                                                <span className="truncate">
                                                    Accomplishment ID: <code>{watchedAccomplishmentId}</code>
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={handleClearAccomplishment}
                                        className="h-8 px-2 text-gray-500 hover:text-red-600 shrink-0"
                                        aria-label="Remove linked accomplishment"
                                    >
                                        <X className="w-4 h-4 mr-1" />
                                        Unlink
                                    </Button>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    <div className="relative">
                                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                        <Input
                                            value={accomplishmentQuery}
                                            onChange={(e) => setAccomplishmentQuery(e.target.value)}
                                            placeholder="Search consented accomplishments by title, alumnus, or exam..."
                                            aria-label="Search consented accomplishments"
                                            className="pl-9 bg-white h-9 text-sm"
                                        />
                                    </div>

                                    {loadingAccomplishments ? (
                                        <div className="flex items-center justify-center gap-2 py-4 text-xs text-gray-500 bg-white rounded-md border border-dashed">
                                            <Loader2 className="w-4 h-4 animate-spin text-brand-primary" />
                                            <span>Loading consented accomplishments...</span>
                                        </div>
                                    ) : filteredAccomplishments.length > 0 ? (
                                        <div className="max-h-44 overflow-y-auto rounded-md border border-gray-200 bg-white divide-y divide-gray-100">
                                            {filteredAccomplishments.map((item) => {
                                                const consentBadge = getConsentBadge(item.publicationConsent);
                                                const isPicked = watchedAccomplishmentId === item.id;
                                                return (
                                                    <button
                                                        key={item.id}
                                                        type="button"
                                                        onClick={() => handleSelectAccomplishment(item)}
                                                        className={`w-full text-left px-3 py-2.5 hover:bg-amber-50/70 transition-colors flex items-start justify-between gap-2 ${
                                                            isPicked ? 'bg-amber-50' : ''
                                                        }`}
                                                    >
                                                        <div className="min-w-0 space-y-0.5">
                                                            <div className="text-sm font-medium text-gray-900 truncate">
                                                                {item.title}
                                                            </div>
                                                            <div className="text-xs text-gray-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                                                <span>{item.user?.profile?.userName || 'Unknown Alumnus'}</span>
                                                                {item.user?.profile?.degree?.degreeAbbr && (
                                                                    <span>• {item.user.profile.degree.degreeAbbr}</span>
                                                                )}
                                                                {item.category?.categoryName && (
                                                                    <span>• {item.category.categoryName}</span>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                            <span
                                                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${consentBadge.className}`}
                                                            >
                                                                {item.publicationConsent === 'full_name'
                                                                    ? 'Full Name'
                                                                    : 'General Terms'}
                                                            </span>
                                                            {isPicked && <Check className="w-4 h-4 text-brand-primary" />}
                                                        </div>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="py-3 px-3 text-xs text-gray-500 bg-white rounded-md border border-dashed text-center">
                                            {accomplishmentQuery.trim()
                                                ? 'No consented accomplishments match your search.'
                                                : 'No consented accomplishments available to link yet.'}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Admin Notes (Optional) */}
                        <FormField
                            control={form.control}
                            name="adminNotes"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Administrative Notes (Optional)</FormLabel>
                                    <FormControl>
                                        <Textarea
                                            placeholder="Internal editorial or moderation notes (visible only to admins in preview mode)..."
                                            rows={3}
                                            {...field}
                                            value={field.value ?? ''}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <DialogFooter className="gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => onOpenChange(false)}
                                disabled={form.formState.isSubmitting}
                            >
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                className="bg-brand-primary hover:bg-brand-primary-hover text-white"
                                disabled={form.formState.isSubmitting}
                            >
                                {form.formState.isSubmitting && (
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                )}
                                {form.formState.isSubmitting
                                    ? (isEditMode ? 'Saving Changes...' : 'Creating Entry...')
                                    : (isEditMode ? 'Save Changes' : 'Create Entry')}
                            </Button>
                        </DialogFooter>
                    </form>
                </Form>
            </DialogContent>
        </Dialog>
    );
}
