import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Link, useSearchParams } from 'react-router-dom';
import {
    endOfMonth,
    endOfWeek,
    endOfYear,
    format,
    startOfMonth,
    startOfWeek,
    startOfYear,
} from 'date-fns';
import {
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    Award,
    ChevronLeft,
    ChevronRight,
    Download,
    Eye,
    FileText,
    Loader2,
    Paperclip,
    Search,
    ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import {
    api,
    getEducationStatusLabel,
    getPublicationConsentLabel,
    unwrapListResponse,
    type AccomplishmentCategoryData,
    type AccomplishmentData,
    type AccomplishmentStatusData,
} from '@/app/views/api';
import { formatDate, getStatusColor } from '@/app/views/formatters';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@components/ui/dialog';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@components/ui/tabs';
import { Textarea } from '@components/ui/textarea';
import {
    ColumnVisibilityDropdown,
    createDefaultColumnVisibility,
    escapeCsvCell,
    type ColumnOption,
} from '@components/admin/ColumnVisibilityDropdown';
import {
    readAdminAccomplishmentsFilters,
    writeAdminAccomplishmentsFilters,
} from '@components/admin/adminFilterStorage';

const ACCOMPLISHMENT_TABLE_COLUMNS = [
    { key: 'title', label: 'Title' },
    { key: 'alumnus', label: 'Alumnus' },
    { key: 'category', label: 'Category' },
    { key: 'consent', label: 'Consent' },
    { key: 'submittedAt', label: 'Submitted' },
    { key: 'status', label: 'Status' },
] as const satisfies readonly ColumnOption[];

type AccomplishmentColumnKey = (typeof ACCOMPLISHMENT_TABLE_COLUMNS)[number]['key'];

const CONSENT_SHORT_LABELS: Record<string, string> = {
    full_name: 'Full Name',
    general_terms: 'General Terms',
    internal_only: 'Internal Only',
};

const CONSENT_FILTER_OPTIONS = [
    { value: 'full_name', label: 'Full Name' },
    { value: 'general_terms', label: 'General Terms' },
    { value: 'internal_only', label: 'Internal Only' },
] as const;

const FALLBACK_STATUSES = ['Review', 'Verified', 'Dubious', 'Rejected', 'Archived'];
const BOARD_CATEGORY_NAME = 'Board / Licensure Exam';
const BOARD_TOPNOTCHERS_CATEGORY = 'Board / Licensure Exam (Topnotchers)';

function isBoardAccomplishment(item: AccomplishmentData): boolean {
    return Boolean(item.isBoardExam || item.category?.categoryName === BOARD_CATEGORY_NAME);
}

function isTopnotcher(item: AccomplishmentData): boolean {
    return isBoardAccomplishment(item) && item.boardRank != null && item.boardRank <= 10;
}

function formatCombinedCategory(item: AccomplishmentData): string {
    if (isBoardAccomplishment(item)) {
        const examLabel = item.examName?.trim() || BOARD_CATEGORY_NAME;
        const prefix = isTopnotcher(item) ? `[Topnotcher - Top ${item.boardRank}] ` : '';
        const meta: string[] = [];
        if (item.examYear) meta.push(`(${item.examYear})`);
        if (item.boardRating != null) meta.push(`${item.boardRating}%`);
        return `${prefix}${examLabel}${meta.length > 0 ? ` ${meta.join(' • ')}` : ''}`;
    }
    return item.category?.categoryName || 'N/A';
}

export function AdminAccomplishments() {
    const [searchParams, setSearchParams] = useSearchParams();
    const urlTab = searchParams.get('tab');

    const [initialFilters] = useState(() =>
        readAdminAccomplishmentsFilters({ allowedStatuses: ['All', ...FALLBACK_STATUSES] })
    );

    const [dbStatuses, setDbStatuses] = useState<AccomplishmentStatusData[]>([]);
    const [categories, setCategories] = useState<AccomplishmentCategoryData[]>([]);
    const [items, setItems] = useState<AccomplishmentData[]>([]);
    const [totalItems, setTotalItems] = useState(0);
    const [loading, setLoading] = useState(true);
    const [isExportingCsv, setIsExportingCsv] = useState(false);
    const isExportingCsvRef = useRef(false);

    const [activeTab, setActiveTab] = useState(() => urlTab || initialFilters.activeTab);
    const [itemsPerPage, setItemsPerPage] = useState(initialFilters.itemsPerPage);
    const [currentPage, setCurrentPage] = useState(() =>
        urlTab && urlTab !== initialFilters.activeTab ? 1 : initialFilters.currentPage
    );

    // Draft filter inputs
    const [searchAlumnus, setSearchAlumnus] = useState(initialFilters.searchAlumnus);
    const [searchText, setSearchText] = useState(initialFilters.searchText);
    const [selectedCategories, setSelectedCategories] = useState<string[]>(initialFilters.categories);
    const [selectedConsent, setSelectedConsent] = useState<string[]>(initialFilters.consent);
    const [datePreset, setDatePreset] = useState(initialFilters.datePreset);
    const [startDate, setStartDate] = useState(initialFilters.startDate);
    const [endDate, setEndDate] = useState(initialFilters.endDate);

    // Applied filter states
    const [appliedSearchAlumnus, setAppliedSearchAlumnus] = useState(initialFilters.searchAlumnus);
    const [appliedSearchText, setAppliedSearchText] = useState(initialFilters.searchText);
    const [appliedCategories, setAppliedCategories] = useState<string[]>(initialFilters.categories);
    const [appliedConsent, setAppliedConsent] = useState<string[]>(initialFilters.consent);
    const [appliedDatePreset, setAppliedDatePreset] = useState(initialFilters.datePreset);
    const [appliedStartDate, setAppliedStartDate] = useState(initialFilters.startDate);
    const [appliedEndDate, setAppliedEndDate] = useState(initialFilters.endDate);

    const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(
        initialFilters.sortConfig
    );

    const [visibleColumns, setVisibleColumns] = useState<Record<AccomplishmentColumnKey, boolean>>(() =>
        createDefaultColumnVisibility(ACCOMPLISHMENT_TABLE_COLUMNS)
    );
    const visibleColumnsRef = useRef(visibleColumns);
    useEffect(() => {
        visibleColumnsRef.current = visibleColumns;
    }, [visibleColumns]);

    const sortConfigRef = useRef(sortConfig);
    useEffect(() => {
        sortConfigRef.current = sortConfig;
    }, [sortConfig]);

    // Inspect / Review Dialog state
    const [inspectItem, setInspectItem] = useState<AccomplishmentData | null>(null);
    const [reviewStatus, setReviewStatus] = useState<string>('Review');
    const [reviewNotes, setReviewNotes] = useState<string>('');
    const [savingReview, setSavingReview] = useState(false);

    // Attachment preview blob state inside Inspect dialog
    const [attachmentLoading, setAttachmentLoading] = useState(false);
    const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
    const [attachmentError, setAttachmentError] = useState<string | null>(null);

    useEffect(() => {
        const tab = searchParams.get('tab');
        if (tab) {
            setActiveTab(tab);
        }
    }, [searchParams]);

    // Persist filters
    useEffect(() => {
        writeAdminAccomplishmentsFilters({
            activeTab,
            searchAlumnus: appliedSearchAlumnus,
            searchText: appliedSearchText,
            categories: appliedCategories,
            consent: appliedConsent,
            datePreset: appliedDatePreset,
            startDate: appliedStartDate,
            endDate: appliedEndDate,
            sortConfig,
            itemsPerPage,
            currentPage,
        });
    }, [
        activeTab,
        appliedSearchAlumnus,
        appliedSearchText,
        appliedCategories,
        appliedConsent,
        appliedDatePreset,
        appliedStartDate,
        appliedEndDate,
        sortConfig,
        itemsPerPage,
        currentPage,
    ]);

    const selectableCategoryOptions = useMemo(() => {
        const names = categories.map(c => c.categoryName);
        const options: string[] = [];
        let insertedTopnotchers = false;
        for (const name of names) {
            options.push(name);
            if (name === BOARD_CATEGORY_NAME) {
                options.push(BOARD_TOPNOTCHERS_CATEGORY);
                insertedTopnotchers = true;
            }
        }
        if (!insertedTopnotchers) {
            options.push(BOARD_CATEGORY_NAME, BOARD_TOPNOTCHERS_CATEGORY);
        }
        return options;
    }, [categories]);

    // Fetch lookups
    useEffect(() => {
        const controller = new AbortController();
        const fetchLookups = async () => {
            try {
                const [statusRes, catRes] = await Promise.all([
                    api.get('/accomplishmentStatuses', { signal: controller.signal }),
                    api.get('/accomplishmentCategories', { signal: controller.signal }),
                ]);
                if (controller.signal.aborted) return;
                const statusList = unwrapListResponse<AccomplishmentStatusData>(statusRes).items;
                const catList = unwrapListResponse<AccomplishmentCategoryData>(catRes).items;
                setDbStatuses(statusList);
                setCategories(catList);
                if (statusList.length > 0) {
                    const validSet = new Set(['All', ...statusList.map(s => s.statusName)]);
                    setActiveTab(prev => (validSet.has(prev) ? prev : 'All'));
                }
                if (catList.length > 0) {
                    const validCatNames = new Set([
                        'All',
                        BOARD_CATEGORY_NAME,
                        BOARD_TOPNOTCHERS_CATEGORY,
                        ...catList.map(c => c.categoryName),
                    ]);
                    const sanitizeSelection = (prev: string[]) => {
                        const filtered = prev.filter(c => validCatNames.has(c));
                        return filtered.length > 0 ? filtered : ['All'];
                    };
                    setSelectedCategories(sanitizeSelection);
                    setAppliedCategories(sanitizeSelection);
                }
            } catch (err) {
                if (axios.isCancel(err) || (err as { code?: string })?.code === 'ERR_CANCELED' || controller.signal.aborted) {
                    return;
                }
                console.error('Failed to fetch accomplishment lookups:', err);
            }
        };
        fetchLookups();
        return () => controller.abort();
    }, []);

    const statusTabs = ['All', ...(dbStatuses.length > 0 ? dbStatuses.map(s => s.statusName) : FALLBACK_STATUSES)];

    const buildQueryFiltersAndSort = useCallback(() => {
        const andConditions: Array<Record<string, unknown>> = [];

        if (activeTab !== 'All') {
            andConditions.push({ status: { statusName: activeTab } });
        }

        if (appliedSearchAlumnus.trim()) {
            andConditions.push({
                user: {
                    profile: {
                        userName: { contains: appliedSearchAlumnus.trim() },
                    },
                },
            });
        }

        if (appliedSearchText.trim()) {
            const q = appliedSearchText.trim();
            andConditions.push({
                OR: [
                    { title: { contains: q } },
                    { details: { contains: q } },
                    { examName: { contains: q } },
                ],
            });
        }

        const activeCategoryFilters = appliedCategories.filter(c => c !== 'All');
        if (activeCategoryFilters.length > 0) {
            const categoryOrConditions: Array<Record<string, unknown>> = activeCategoryFilters.map(cat => {
                if (cat === BOARD_TOPNOTCHERS_CATEGORY) {
                    return { isBoardExam: true, boardRank: { lte: 10 } };
                }
                if (cat === BOARD_CATEGORY_NAME) {
                    return {
                        OR: [
                            { isBoardExam: true },
                            { category: { categoryName: BOARD_CATEGORY_NAME } },
                        ],
                    };
                }
                return { category: { categoryName: cat } };
            });
            andConditions.push(
                categoryOrConditions.length === 1
                    ? categoryOrConditions[0]
                    : { OR: categoryOrConditions }
            );
        }

        const activeConsents = appliedConsent.filter(c => c !== 'All');
        if (activeConsents.length === 1) {
            andConditions.push({ publicationConsent: activeConsents[0] });
        } else if (activeConsents.length > 1) {
            andConditions.push({ publicationConsent: { in: activeConsents } });
        }

        if (appliedStartDate || appliedEndDate) {
            const dateFilter: Record<string, string> = {};
            if (appliedStartDate) {
                dateFilter.gte = new Date(`${appliedStartDate}T00:00:00.000Z`).toISOString();
            }
            if (appliedEndDate) {
                dateFilter.lte = new Date(`${appliedEndDate}T23:59:59.999Z`).toISOString();
            }
            andConditions.push({ submittedAt: dateFilter });
        }

        const whereClause = andConditions.length > 1
            ? { AND: andConditions }
            : (andConditions.length === 1 ? andConditions[0] : {});

        let sortStr: string | undefined;
        if (sortConfig) {
            let sortKey = sortConfig.key;
            if (sortKey === 'alumnus') sortKey = 'user.profile.userName';
            else if (sortKey === 'category') sortKey = 'category.categoryName';
            else if (sortKey === 'status') sortKey = 'status.statusName';
            sortStr = sortConfig.direction === 'desc' ? `-${sortKey}` : sortKey;
        }

        return { whereClause, sortStr };
    }, [
        activeTab,
        appliedSearchAlumnus,
        appliedSearchText,
        appliedCategories,
        appliedConsent,
        appliedStartDate,
        appliedEndDate,
        sortConfig,
    ]);

    const fetchAccomplishments = useCallback(async (signal?: AbortSignal) => {
        setLoading(true);
        try {
            const { whereClause, sortStr } = buildQueryFiltersAndSort();
            const res = await api.get('/admin/accomplishments', {
                params: {
                    _page: currentPage,
                    _per_page: itemsPerPage,
                    _sort: sortStr,
                    _where: Object.keys(whereClause).length > 0 ? JSON.stringify(whereClause) : undefined,
                },
                signal,
            });
            const { items: list, total } = unwrapListResponse<AccomplishmentData>(res);
            if (!signal?.aborted) {
                const maxPage = Math.max(1, Math.ceil(total / itemsPerPage));
                if (total > 0 && currentPage > maxPage) {
                    setCurrentPage(maxPage);
                    return;
                }
                setItems(list);
                setTotalItems(total);
            }
        } catch (err) {
            if (axios.isCancel(err) || (err as { code?: string })?.code === 'ERR_CANCELED' || signal?.aborted) {
                return;
            }
            console.error('Failed to fetch admin accomplishments:', err);
            toast.error('Failed to load accomplishments.');
        } finally {
            if (!signal?.aborted) {
                setLoading(false);
            }
        }
    }, [buildQueryFiltersAndSort, currentPage, itemsPerPage]);

    useEffect(() => {
        const controller = new AbortController();
        fetchAccomplishments(controller.signal);
        return () => controller.abort();
    }, [fetchAccomplishments]);

    // Load attachment blob when Inspect dialog opens
    useEffect(() => {
        let active = true;
        let createdUrl: string | null = null;

        setAttachmentUrl(null);
        setAttachmentError(null);

        if (!inspectItem?.attachmentPath) {
            setAttachmentLoading(false);
            return;
        }

        const loadAttachment = async () => {
            setAttachmentLoading(true);
            try {
                const res = await api.get(`/accomplishments/${inspectItem.id}/attachment`, {
                    responseType: 'blob',
                });
                if (!active) return;
                const blob = res.data instanceof Blob
                    ? res.data
                    : new Blob([res.data], { type: inspectItem.attachmentMimeType || 'application/octet-stream' });
                createdUrl = URL.createObjectURL(blob);
                setAttachmentUrl(createdUrl);
            } catch (err) {
                if (!active) return;
                console.error('Failed to load accomplishment attachment preview:', err);
                setAttachmentError('Failed to load attachment preview.');
            } finally {
                if (active) {
                    setAttachmentLoading(false);
                }
            }
        };

        loadAttachment();

        return () => {
            active = false;
            if (createdUrl) {
                URL.revokeObjectURL(createdUrl);
            }
        };
    }, [inspectItem]);

    const handleSort = (key: string) => {
        setSortConfig(prev => {
            if (!prev || prev.key !== key) return { key, direction: 'desc' };
            if (prev.direction === 'desc') return { key, direction: 'asc' };
            return null;
        });
    };

    const renderSortIcon = (key: string) => {
        if (sortConfig?.key !== key) return <ArrowUpDown size={14} className="text-gray-400" />;
        return sortConfig.direction === 'asc'
            ? <ArrowUp size={14} className="text-gray-700" />
            : <ArrowDown size={14} className="text-gray-700" />;
    };

    const handleToggleColumn = useCallback((key: AccomplishmentColumnKey) => {
        const current = visibleColumnsRef.current;
        const currentlyVisible = current[key];
        const visibleCount = Object.values(current).filter(Boolean).length;
        if (currentlyVisible && visibleCount <= 1) return;
        const nextVisible = !currentlyVisible;
        const nextColumns = { ...current, [key]: nextVisible };
        visibleColumnsRef.current = nextColumns;
        setVisibleColumns(nextColumns);
        const currentSort = sortConfigRef.current;
        if (!nextVisible && currentSort?.key === key) {
            sortConfigRef.current = null;
            setSortConfig(null);
        }
    }, []);

    const handleShowAllColumns = useCallback(() => {
        const allVisible = createDefaultColumnVisibility(ACCOMPLISHMENT_TABLE_COLUMNS);
        visibleColumnsRef.current = allVisible;
        setVisibleColumns(allVisible);
    }, []);

    const handleApplyFilters = () => {
        setAppliedSearchAlumnus(searchAlumnus);
        setAppliedSearchText(searchText);
        setAppliedCategories(selectedCategories);
        setAppliedConsent(selectedConsent);
        setAppliedDatePreset(datePreset);
        setAppliedStartDate(startDate);
        setAppliedEndDate(endDate);
        setCurrentPage(1);
    };

    const handleClearFilters = () => {
        setSearchAlumnus('');
        setSearchText('');
        setSelectedCategories(['All']);
        setSelectedConsent(['All']);
        setDatePreset('all');
        setStartDate('');
        setEndDate('');
        setAppliedSearchAlumnus('');
        setAppliedSearchText('');
        setAppliedCategories(['All']);
        setAppliedConsent(['All']);
        setAppliedDatePreset('all');
        setAppliedStartDate('');
        setAppliedEndDate('');
        setCurrentPage(1);
    };

    const handleDatePresetChange = (val: string) => {
        setDatePreset(val);
        const now = new Date();
        let nextStart = '';
        let nextEnd = '';
        if (val === 'this_week') {
            nextStart = format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
            nextEnd = format(endOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
        } else if (val === 'this_month') {
            nextStart = format(startOfMonth(now), 'yyyy-MM-dd');
            nextEnd = format(endOfMonth(now), 'yyyy-MM-dd');
        } else if (val === 'this_year') {
            nextStart = format(startOfYear(now), 'yyyy-MM-dd');
            nextEnd = format(endOfYear(now), 'yyyy-MM-dd');
        } else if (val === 'custom') {
            nextStart = startDate;
            nextEnd = endDate;
        }
        setStartDate(nextStart);
        setEndDate(nextEnd);
        if (val !== 'custom') {
            setAppliedDatePreset(val);
            setAppliedStartDate(nextStart);
            setAppliedEndDate(nextEnd);
            setCurrentPage(1);
        }
    };

    const openInspectDialog = (item: AccomplishmentData) => {
        setInspectItem(item);
        setReviewStatus(item.status?.statusName || 'Review');
        setReviewNotes(item.adminNotes || '');
    };

    const handleSaveReview = async () => {
        if (!inspectItem) return;
        setSavingReview(true);
        try {
            await api.patch(`/admin/accomplishments/${inspectItem.id}/status`, {
                status: reviewStatus,
                adminNotes: reviewNotes,
            });
            toast.success(`Accomplishment updated to ${reviewStatus}`);
            setInspectItem(null);
            fetchAccomplishments();
        } catch (err: unknown) {
            const axiosErr = err as { response?: { data?: { error?: string } } };
            toast.error(axiosErr?.response?.data?.error || 'Failed to update accomplishment status');
        } finally {
            setSavingReview(false);
        }
    };

    const handleExportCSV = async () => {
        if (isExportingCsvRef.current) return;
        isExportingCsvRef.current = true;
        setIsExportingCsv(true);
        try {
            const { whereClause, sortStr } = buildQueryFiltersAndSort();
            const res = await api.get('/admin/accomplishments', {
                params: {
                    _sort: sortStr,
                    _where: Object.keys(whereClause).length > 0 ? JSON.stringify(whereClause) : undefined,
                },
            });
            const { items: rows } = unwrapListResponse<AccomplishmentData>(res);

            const hasBoardExamRow = rows.some(isBoardAccomplishment);
            const csvCols: Array<{ header: string; getValue: (row: AccomplishmentData) => unknown }> = [];
            if (visibleColumns.title) csvCols.push({ header: 'Title', getValue: r => r.title });
            if (visibleColumns.alumnus) {
                csvCols.push({ header: 'Alumnus', getValue: r => r.user?.profile?.userName || 'Unknown' });
                csvCols.push({ header: 'Degree', getValue: r => r.user?.profile?.degree?.degreeAbbr || 'N/A' });
                csvCols.push({ header: 'Batch', getValue: r => r.user?.profile?.batch ?? 'N/A' });
            }
            if (visibleColumns.category) {
                csvCols.push({
                    header: 'Category',
                    getValue: r => isBoardAccomplishment(r)
                        ? (r.examName?.trim() || BOARD_CATEGORY_NAME)
                        : (r.category?.categoryName || 'N/A'),
                });
                if (hasBoardExamRow) {
                    csvCols.push({
                        header: 'Exam Year',
                        getValue: r => (isBoardAccomplishment(r) && r.examYear != null ? r.examYear : ''),
                    });
                    csvCols.push({
                        header: 'Board Rank',
                        getValue: r => (isBoardAccomplishment(r) && r.boardRank != null ? r.boardRank : ''),
                    });
                    csvCols.push({
                        header: 'Board Rating',
                        getValue: r => (isBoardAccomplishment(r) && r.boardRating != null ? `${r.boardRating}%` : ''),
                    });
                }
            }
            if (visibleColumns.consent) csvCols.push({ header: 'Publication Consent', getValue: r => CONSENT_SHORT_LABELS[r.publicationConsent] || r.publicationConsent });
            if (visibleColumns.submittedAt) csvCols.push({ header: 'Submitted At', getValue: r => formatDate(r.submittedAt, 'short') });
            if (visibleColumns.status) csvCols.push({ header: 'Status', getValue: r => r.status?.statusName || 'Review' });
            csvCols.push({ header: 'Admin Notes', getValue: r => r.adminNotes || '' });

            const headerLine = csvCols.map(c => escapeCsvCell(c.header)).join(',');
            const bodyLines = rows.map(row => csvCols.map(c => escapeCsvCell(c.getValue(row))).join(','));
            const blob = new Blob([[headerLine, ...bodyLines].join('\n')], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'accomplishments_export.csv';
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (err) {
            console.error('Failed to export accomplishments CSV:', err);
            toast.error('Failed to export CSV.');
        } finally {
            isExportingCsvRef.current = false;
            setIsExportingCsv(false);
        }
    };

    const onTabChange = (val: string) => {
        setActiveTab(val);
        setCurrentPage(1);
        setSearchParams({ tab: val }, { replace: true });
    };

    const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
    const isImageAttachment = Boolean(inspectItem?.attachmentMimeType?.startsWith('image/'));
    const isPdfAttachment = inspectItem?.attachmentMimeType === 'application/pdf';

    return (
        <div className="space-y-6 animate-in fade-in duration-500">
            <div className="flex flex-col gap-2">
                <h1 className="text-3xl font-bold tracking-tight text-gray-900">Accomplishments Review</h1>
                <p className="text-gray-500">Verify alumni-submitted milestones, board exam results, and private supporting documents.</p>
            </div>

            <Tabs value={activeTab} onValueChange={onTabChange} className="w-full">
                <div className="overflow-x-auto pb-2 flex justify-between items-center gap-4">
                    <TabsList className="inline-flex min-w-full sm:min-w-0 flex-1">
                        {statusTabs.map(status => (
                            <TabsTrigger key={status} value={status}>
                                {status}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </div>

                <div className="p-4 bg-white border rounded-md shadow-sm mb-6 flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="text-sm font-medium text-gray-700">Filters</div>
                        <div className="flex items-center gap-2 shrink-0">
                            <Button size="sm" variant="outline" onClick={handleClearFilters} className="w-24 border border-gray-300">
                                Clear
                            </Button>
                            <Button size="sm" className="w-24 bg-brand-primary hover:bg-brand-primary-hover text-white" onClick={handleApplyFilters}>
                                Submit
                            </Button>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                        {/* Row 1: Search */}
                        <div className="col-span-full flex flex-col sm:flex-row gap-2 min-w-0">
                            <div className="relative flex items-center flex-1 min-w-0">
                                <Search className="absolute left-3 text-gray-400 w-4 h-4 pointer-events-none" />
                                <Input
                                    placeholder="Search by Title, Details, or Exam..."
                                    className="pl-9 h-10 w-full bg-white border border-gray-300"
                                    value={searchText}
                                    onChange={(e) => setSearchText(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') handleApplyFilters(); }}
                                />
                            </div>
                            <div className="relative flex items-center flex-1 min-w-0">
                                <Input
                                    placeholder="Search by Alumnus..."
                                    className="h-10 w-full bg-white border border-gray-300"
                                    value={searchAlumnus}
                                    onChange={(e) => setSearchAlumnus(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') handleApplyFilters(); }}
                                />
                            </div>
                        </div>

                        {/* Row 2: Date (dedicated row matching Admin Hall of Fame) */}
                        <div className="col-span-full flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-sm font-medium text-gray-700 w-28 shrink-0">Date</span>
                            <Select value={datePreset} onValueChange={handleDatePresetChange}>
                                <SelectTrigger className="w-[140px] h-10 bg-white text-gray-700 border border-gray-300 shrink-0">
                                    <SelectValue placeholder="Preset Dates" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All Time</SelectItem>
                                    <SelectItem value="this_week">This Week</SelectItem>
                                    <SelectItem value="this_month">This Month</SelectItem>
                                    <SelectItem value="this_year">This Year</SelectItem>
                                    <SelectItem value="custom">Custom</SelectItem>
                                </SelectContent>
                            </Select>

                            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                <span className={`text-xs shrink-0 ${datePreset === 'custom' ? 'text-gray-500' : 'text-gray-300'}`}>From</span>
                                <Input
                                    type="date"
                                    className="h-10 w-40 bg-white px-2 text-sm text-gray-700 border border-gray-300 disabled:bg-gray-100 disabled:text-gray-400"
                                    value={startDate}
                                    disabled={datePreset !== 'custom'}
                                    onChange={(e) => setStartDate(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') handleApplyFilters(); }}
                                    aria-label="Submitted from date"
                                />
                                <span className={`text-xs shrink-0 ${datePreset === 'custom' ? 'text-gray-500' : 'text-gray-300'}`}>To</span>
                                <Input
                                    type="date"
                                    className="h-10 w-40 bg-white px-2 text-sm text-gray-700 border border-gray-300 disabled:bg-gray-100 disabled:text-gray-400"
                                    value={endDate}
                                    disabled={datePreset !== 'custom'}
                                    onChange={(e) => setEndDate(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') handleApplyFilters(); }}
                                    aria-label="Submitted to date"
                                />
                            </div>
                        </div>

                        {/* Row 3: Publication Consent multi-select buttons */}
                        <div className="col-span-full flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
                            <span className="text-sm font-medium text-gray-700 w-28 shrink-0">Consent</span>
                            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                                <Button
                                    variant={selectedConsent.includes('All') ? 'default' : 'outline'}
                                    className={selectedConsent.includes('All')
                                        ? 'border border-transparent bg-brand-secondary hover:bg-brand-secondary-hover text-white'
                                        : 'border border-gray-300'}
                                    onClick={() => {
                                        setSelectedConsent(['All']);
                                        setAppliedConsent(['All']);
                                        setCurrentPage(1);
                                    }}
                                    size="sm"
                                >
                                    All
                                </Button>
                                {CONSENT_FILTER_OPTIONS.map(opt => {
                                    const isSelected = selectedConsent.includes(opt.value);
                                    return (
                                        <Button
                                            key={opt.value}
                                            variant={isSelected ? 'default' : 'outline'}
                                            className={isSelected
                                                ? 'border border-transparent bg-brand-primary hover:bg-brand-primary-hover text-white'
                                                : 'border border-gray-300'}
                                            onClick={() => {
                                                let next: string[];
                                                if (selectedConsent.includes(opt.value)) {
                                                    next = selectedConsent.filter(c => c !== opt.value);
                                                    if (next.length === 0) next = ['All'];
                                                } else {
                                                    next = [...selectedConsent.filter(c => c !== 'All'), opt.value];
                                                }
                                                setSelectedConsent(next);
                                                setAppliedConsent(next);
                                                setCurrentPage(1);
                                            }}
                                            size="sm"
                                        >
                                            {opt.label}
                                        </Button>
                                    );
                                })}
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="border border-gray-300"
                                    onClick={() => {
                                        setSelectedConsent(['All']);
                                        setAppliedConsent(['All']);
                                        setCurrentPage(1);
                                    }}
                                >
                                    Clear All
                                </Button>
                            </div>
                        </div>

                        {/* Row 4: Merged Categories multi-select chips distributed evenly across rows */}
                        <div className="col-span-full flex flex-col sm:flex-row sm:items-start gap-2 min-w-0">
                            <span className="text-sm font-medium text-gray-700 w-28 shrink-0 sm:pt-1.5">
                                Categories
                            </span>
                            <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                <Button
                                    variant={selectedCategories.includes('All') ? 'default' : 'outline'}
                                    className={`w-full h-auto min-h-8 py-1.5 px-2.5 text-xs whitespace-normal text-left justify-start ${selectedCategories.includes('All')
                                        ? 'border border-transparent bg-brand-secondary hover:bg-brand-secondary-hover text-white'
                                        : 'border border-gray-300'
                                        }`}
                                    onClick={() => {
                                        setSelectedCategories(['All']);
                                        setAppliedCategories(['All']);
                                        setCurrentPage(1);
                                    }}
                                    size="sm"
                                >
                                    All
                                </Button>
                                {selectableCategoryOptions.map(cat => {
                                    const isSelected = selectedCategories.includes(cat);
                                    const isTopnotcherChip = cat === BOARD_TOPNOTCHERS_CATEGORY;
                                    return (
                                        <Button
                                            key={cat}
                                            variant={isSelected ? 'default' : 'outline'}
                                            className={`w-full h-auto min-h-8 py-1.5 px-2.5 text-xs whitespace-normal text-left justify-start ${isSelected
                                                ? (isTopnotcherChip
                                                    ? 'border border-amber-400 bg-amber-100 text-amber-900 hover:bg-amber-200'
                                                    : 'border border-transparent bg-brand-primary hover:bg-brand-primary-hover text-white')
                                                : 'border border-gray-300'
                                                }`}
                                            onClick={() => {
                                                let next: string[];
                                                if (selectedCategories.includes(cat)) {
                                                    next = selectedCategories.filter(c => c !== cat);
                                                    if (next.length === 0) next = ['All'];
                                                } else {
                                                    next = [...selectedCategories.filter(c => c !== 'All'), cat];
                                                }
                                                setSelectedCategories(next);
                                                setAppliedCategories(next);
                                                setCurrentPage(1);
                                            }}
                                            size="sm"
                                        >
                                            {cat}
                                        </Button>
                                    );
                                })}
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full h-auto min-h-8 py-1.5 px-2.5 text-xs border border-gray-300 text-left justify-start"
                                    onClick={() => {
                                        setSelectedCategories(['All']);
                                        setAppliedCategories(['All']);
                                        setCurrentPage(1);
                                    }}
                                >
                                    Clear All
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>

                <TabsContent value={activeTab}>
                    <Card className="border-none shadow-md">
                        <CardHeader className="flex flex-row items-center justify-between gap-4">
                            <div>
                                <CardTitle>{activeTab === 'All' ? 'All Accomplishments' : `${activeTab} Accomplishments`}</CardTitle>
                                <CardDescription>
                                    Inspect submissions, view private attachments, and record verification decisions.
                                </CardDescription>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <ColumnVisibilityDropdown
                                    columns={ACCOMPLISHMENT_TABLE_COLUMNS}
                                    visibleColumns={visibleColumns}
                                    onToggleColumn={handleToggleColumn}
                                    onShowAll={handleShowAllColumns}
                                />
                                <Button
                                    variant="outline"
                                    onClick={handleExportCSV}
                                    disabled={isExportingCsv}
                                    className="gap-2 border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 shrink-0"
                                >
                                    <Download className="h-4 w-4" />
                                    {isExportingCsv ? 'Exporting...' : 'Export CSV'}
                                </Button>
                            </div>
                        </CardHeader>
                        <CardContent>
                            {loading ? (
                                <div className="py-12 flex items-center justify-center gap-2 text-gray-500">
                                    <Loader2 className="h-5 w-5 animate-spin text-brand-primary" />
                                    <span>Loading accomplishments...</span>
                                </div>
                            ) : items.length === 0 ? (
                                <div className="py-8 text-center border rounded-md border-dashed text-gray-500">
                                    No accomplishments found matching the current filters.
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    <div className="flex flex-col sm:flex-row items-center justify-between pb-2 gap-4">
                                        <div className="flex items-center gap-2">
                                            <span className="text-sm text-gray-500">Showing</span>
                                            <Select value={itemsPerPage.toString()} onValueChange={(val) => { setItemsPerPage(Number(val)); setCurrentPage(1); }}>
                                                <SelectTrigger className="w-20 h-8 text-xs">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="10">10</SelectItem>
                                                    <SelectItem value="20">20</SelectItem>
                                                    <SelectItem value="50">50</SelectItem>
                                                    <SelectItem value="100">100</SelectItem>
                                                </SelectContent>
                                            </Select>
                                            <span className="text-sm text-gray-500">
                                                entries. {(currentPage - 1) * itemsPerPage + 1} to {Math.min(currentPage * itemsPerPage, totalItems)} of {totalItems} total.
                                            </span>
                                        </div>
                                        <div className="flex items-center space-x-2">
                                            <Button variant="outline" size="sm" onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}>
                                                <ChevronLeft className="h-4 w-4" />
                                            </Button>
                                            <div className="text-sm font-medium px-2">
                                                Page {currentPage} of {totalPages}
                                            </div>
                                            <Button variant="outline" size="sm" onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage >= totalPages}>
                                                <ChevronRight className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    </div>

                                    <div className="border rounded-md bg-white overflow-x-auto">
                                        <table className="w-full text-sm text-left">
                                            <thead className="bg-gray-50 text-gray-700">
                                                <tr className="divide-x divide-gray-200/70">
                                                    {visibleColumns.title && (
                                                        <th className="px-4 py-3 cursor-pointer hover:bg-gray-100" onClick={() => handleSort('title')}>
                                                            <div className="flex items-center gap-1">Title {renderSortIcon('title')}</div>
                                                        </th>
                                                    )}
                                                    {visibleColumns.alumnus && (
                                                        <th className="px-4 py-3 cursor-pointer hover:bg-gray-100" onClick={() => handleSort('alumnus')}>
                                                            <div className="flex items-center gap-1">Alumnus {renderSortIcon('alumnus')}</div>
                                                        </th>
                                                    )}
                                                    {visibleColumns.category && (
                                                        <th className="px-4 py-3 cursor-pointer hover:bg-gray-100" onClick={() => handleSort('category')}>
                                                            <div className="flex items-center gap-1">Category {renderSortIcon('category')}</div>
                                                        </th>
                                                    )}
                                                    {visibleColumns.consent && (
                                                        <th className="px-4 py-3 whitespace-nowrap">Consent</th>
                                                    )}
                                                    {visibleColumns.submittedAt && (
                                                        <th className="px-4 py-3 whitespace-nowrap cursor-pointer hover:bg-gray-100" onClick={() => handleSort('submittedAt')}>
                                                            <div className="flex items-center gap-1">Submitted {renderSortIcon('submittedAt')}</div>
                                                        </th>
                                                    )}
                                                    {visibleColumns.status && (
                                                        <th className="px-4 py-3 whitespace-nowrap cursor-pointer hover:bg-gray-100" onClick={() => handleSort('status')}>
                                                            <div className="flex items-center gap-1">Status {renderSortIcon('status')}</div>
                                                        </th>
                                                    )}
                                                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {items.map((item) => {
                                                    const statusName = item.status?.statusName || 'Review';
                                                    const alumnusName = item.user?.profile?.userName || 'Unknown';
                                                    const degreeAbbr = item.user?.profile?.degree?.degreeAbbr;
                                                    const batch = item.user?.profile?.batch;
                                                    return (
                                                        <tr key={item.id} className="border-t divide-x divide-gray-100 hover:bg-gray-50/70">
                                                            {visibleColumns.title && (
                                                                <td className="px-4 py-3 max-w-xs">
                                                                    <div className="font-medium text-gray-900 truncate" title={item.title}>
                                                                        {item.title}
                                                                    </div>
                                                                    {item.attachmentPath && (
                                                                        <span className="inline-flex items-center gap-1 text-[11px] text-gray-500 mt-0.5">
                                                                            <Paperclip className="h-3 w-3" />
                                                                            {item.attachmentOriginalName || 'Attachment'}
                                                                        </span>
                                                                    )}
                                                                </td>
                                                            )}
                                                            {visibleColumns.alumnus && (
                                                                <td className="px-4 py-3 whitespace-nowrap">
                                                                    <div className="font-medium text-gray-900">{alumnusName}</div>
                                                                    <div className="text-xs text-gray-500">
                                                                        {[degreeAbbr, batch ? `Batch ${batch}` : null].filter(Boolean).join(' • ') || '—'}
                                                                    </div>
                                                                </td>
                                                            )}
                                                            {visibleColumns.category && (
                                                                <td className="px-4 py-3 max-w-[260px]">
                                                                    {isBoardAccomplishment(item) ? (
                                                                        <div className="space-y-1">
                                                                            <div className="text-sm font-medium text-gray-800 truncate" title={formatCombinedCategory(item)}>
                                                                                {item.examName?.trim() || BOARD_CATEGORY_NAME}
                                                                            </div>
                                                                            {(isTopnotcher(item) || item.examYear || item.boardRating != null) && (
                                                                                <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
                                                                                    {isTopnotcher(item) && (
                                                                                        <Badge className="bg-amber-100 text-amber-800 border border-amber-300 text-[11px] px-1.5 py-0 shrink-0">
                                                                                            Topnotcher{item.boardRank != null ? ` • Top ${item.boardRank}` : ''}
                                                                                        </Badge>
                                                                                    )}
                                                                                    {item.examYear && <span>{item.examYear}</span>}
                                                                                    {item.examYear && item.boardRating != null && <span>•</span>}
                                                                                    {item.boardRating != null && <span>{item.boardRating}%</span>}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    ) : (
                                                                        <span className="font-medium text-gray-800 whitespace-nowrap">
                                                                            {item.category?.categoryName || 'N/A'}
                                                                        </span>
                                                                    )}
                                                                </td>
                                                            )}
                                                            {visibleColumns.consent && (
                                                                <td className="px-4 py-3 whitespace-nowrap text-xs text-gray-700">
                                                                    {CONSENT_SHORT_LABELS[item.publicationConsent] || item.publicationConsent}
                                                                </td>
                                                            )}
                                                            {visibleColumns.submittedAt && (
                                                                <td className="px-4 py-3 whitespace-nowrap text-gray-600">
                                                                    {formatDate(item.submittedAt, 'short')}
                                                                </td>
                                                            )}
                                                            {visibleColumns.status && (
                                                                <td className="px-4 py-3 whitespace-nowrap">
                                                                    <Badge className={`${getStatusColor(statusName)} border-0`}>
                                                                        {statusName}
                                                                    </Badge>
                                                                </td>
                                                            )}
                                                            <td className="px-4 py-3 text-right whitespace-nowrap">
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    onClick={() => openInspectDialog(item)}
                                                                    className="h-8 px-2.5 text-xs gap-1"
                                                                >
                                                                    <Eye className="h-3.5 w-3.5" />
                                                                    Review
                                                                </Button>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>

            {/* Inspect & Moderate Dialog */}
            <Dialog open={!!inspectItem} onOpenChange={(open) => !open && setInspectItem(null)}>
                <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <Award className="h-5 w-5 text-brand-primary" />
                            <span>Inspect Accomplishment</span>
                        </DialogTitle>
                        <DialogDescription>
                            Review alumnus submission details, supporting attachment, and set verification status.
                        </DialogDescription>
                    </DialogHeader>

                    {inspectItem && (
                        <div className="space-y-5 py-2">
                            {/* Alumnus Snapshot */}
                            <div className="rounded-lg border bg-gray-50/70 p-4 space-y-2">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div>
                                        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Alumnus Snapshot</p>
                                        <p className="text-base font-bold text-gray-900">
                                            {inspectItem.user?.profile?.userName || 'Unknown'}
                                        </p>
                                    </div>
                                    <Link
                                        to={`/admin/preview/user/${inspectItem.userId}`}
                                        className="text-xs font-semibold text-brand-primary hover:underline inline-flex items-center gap-1"
                                    >
                                        <Eye className="h-3.5 w-3.5" /> Preview Profile
                                    </Link>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-700 pt-1">
                                    <div><span className="font-semibold">Degree:</span> {inspectItem.user?.profile?.degree?.degreeName || 'N/A'} ({inspectItem.user?.profile?.degree?.degreeAbbr || 'N/A'})</div>
                                    <div><span className="font-semibold">Batch:</span> {inspectItem.user?.profile?.batch ?? 'N/A'}</div>
                                    <div><span className="font-semibold">Email:</span> {inspectItem.user?.profile?.email || 'N/A'}</div>
                                    <div><span className="font-semibold">Contact Phone:</span> {inspectItem.contactPhone || inspectItem.user?.profile?.phone || 'N/A'}</div>
                                    <div className="sm:col-span-2">
                                        <span className="font-semibold">Education Status:</span> {getEducationStatusLabel(inspectItem.educationStatus, inspectItem.educationStatusOther)}
                                    </div>
                                    <div className="sm:col-span-2">
                                        <span className="font-semibold">Publication Consent:</span> {getPublicationConsentLabel(inspectItem.publicationConsent)}
                                    </div>
                                </div>
                            </div>

                            {/* Accomplishment Details */}
                            <div className="rounded-lg border p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3 flex-wrap">
                                    <div>
                                        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                                            {inspectItem.category?.categoryName || 'Accomplishment'}
                                        </p>
                                        <h3 className="text-lg font-bold text-gray-900">{inspectItem.title}</h3>
                                    </div>
                                    <Badge className={`${getStatusColor(inspectItem.status?.statusName || 'Review')} border-0`}>
                                        {inspectItem.status?.statusName || 'Review'}
                                    </Badge>
                                </div>

                                {inspectItem.details && (
                                    <p className="text-sm text-gray-700 whitespace-pre-wrap">{inspectItem.details}</p>
                                )}

                                {inspectItem.isBoardExam && (
                                    <div className="rounded-md bg-amber-50 border border-amber-200 p-3 text-xs text-amber-950 grid grid-cols-2 sm:grid-cols-4 gap-2">
                                        <div><span className="font-semibold block">Exam Name</span>{inspectItem.examName || '—'}</div>
                                        <div><span className="font-semibold block">Exam Year</span>{inspectItem.examYear ?? '—'}</div>
                                        <div><span className="font-semibold block">Board Rank</span>{inspectItem.boardRank != null ? `Top ${inspectItem.boardRank}` : '—'}</div>
                                        <div><span className="font-semibold block">Rating</span>{inspectItem.boardRating != null ? `${inspectItem.boardRating}%` : '—'}</div>
                                    </div>
                                )}

                                <div className="flex flex-wrap gap-4 text-xs text-gray-500 pt-1">
                                    <span>Submitted: {formatDate(inspectItem.submittedAt, 'datetime')}</span>
                                    {inspectItem.reviewDate && (
                                        <span>Last Reviewed: {formatDate(inspectItem.reviewDate, 'datetime')}</span>
                                    )}
                                    {inspectItem.admin?.username && (
                                        <span>Reviewer: {inspectItem.admin.username}</span>
                                    )}
                                </div>
                            </div>

                            {/* Inline Attachment Preview */}
                            <div className="rounded-lg border p-4 space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                                        <FileText className="h-4 w-4 text-brand-primary" />
                                        <span>Supporting Attachment</span>
                                    </div>
                                    {attachmentUrl && inspectItem.attachmentPath && (
                                        <a
                                            href={attachmentUrl}
                                            download={inspectItem.attachmentOriginalName || 'attachment'}
                                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-primary hover:underline"
                                        >
                                            <Download className="h-3.5 w-3.5" />
                                            Download ({inspectItem.attachmentOriginalName || 'file'})
                                        </a>
                                    )}
                                </div>

                                {!inspectItem.attachmentPath ? (
                                    <p className="text-xs text-gray-500 italic">No attachment was uploaded with this entry.</p>
                                ) : attachmentLoading ? (
                                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-gray-500">
                                        <Loader2 className="h-4 w-4 animate-spin text-brand-primary" />
                                        Loading secure attachment...
                                    </div>
                                ) : attachmentError ? (
                                    <p className="text-xs text-red-600">{attachmentError}</p>
                                ) : attachmentUrl ? (
                                    isImageAttachment ? (
                                        <div className="border rounded-md bg-gray-50 p-2 flex justify-center">
                                            <img
                                                src={attachmentUrl}
                                                alt={inspectItem.attachmentOriginalName || 'Accomplishment attachment'}
                                                className="max-h-96 object-contain rounded"
                                            />
                                        </div>
                                    ) : isPdfAttachment ? (
                                        <iframe
                                            src={attachmentUrl}
                                            title={inspectItem.attachmentOriginalName || 'Accomplishment PDF'}
                                            className="w-full h-96 border rounded-md"
                                        />
                                    ) : (
                                        <p className="text-xs text-gray-600">Preview not available for this file type. Use the download link above.</p>
                                    )
                                ) : null}
                            </div>

                            {/* Moderation Controls */}
                            <div className="rounded-lg border p-4 space-y-4 bg-white">
                                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                                    <ShieldCheck className="h-4 w-4 text-brand-primary" />
                                    <span>Moderation Decision</span>
                                </div>

                                <div className="space-y-2">
                                    <Label>Verification Status</Label>
                                    <Select value={reviewStatus} onValueChange={setReviewStatus}>
                                        <SelectTrigger>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {(dbStatuses.length > 0 ? dbStatuses.map(s => s.statusName) : FALLBACK_STATUSES).map(name => (
                                                <SelectItem key={name} value={name}>
                                                    {name}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div className="space-y-2">
                                    <Label>Admin Notes (Visible to submitting alumnus)</Label>
                                    <Textarea
                                        rows={3}
                                        placeholder="Optional feedback or verification notes..."
                                        value={reviewNotes}
                                        onChange={(e) => setReviewNotes(e.target.value)}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    <DialogFooter>
                        <Button variant="outline" onClick={() => setInspectItem(null)} disabled={savingReview}>
                            Cancel
                        </Button>
                        <Button
                            onClick={handleSaveReview}
                            disabled={savingReview}
                            className="bg-brand-primary hover:bg-brand-primary-hover text-white"
                        >
                            {savingReview ? 'Saving...' : 'Save Decision'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
