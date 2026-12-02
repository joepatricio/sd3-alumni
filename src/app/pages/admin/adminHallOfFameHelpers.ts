import type { ConsentedAccomplishmentSummary, HallOfFameData } from '@/app/views/api';
import type { ContentItem } from '@components/admin/AdminContentTable';
import { getDegreeBadgeClass } from '@/app/views/formatters';

export const HALL_OF_FAME_STATUSES = [
    'All',
    'For Review',
    'Pending',
    'Flagged',
    'Approved',
    'Rejected',
    'Archived',
] as const;

export const HALL_OF_FAME_ASSIGNABLE_STATUSES = [
    'Pending',
    'Flagged',
    'Approved',
    'Rejected',
    'Archived',
] as const;

export const HALL_OF_FAME_DEGREE_CATEGORIES = [
    'All',
    'SEA only',
    'BSME',
    'BSCE',
    'BSIE',
    'BSEE',
    'BSECE',
    'BSCpE',
] as const;

const DEGREE_HOVER_CLASS: Record<string, string> = {
    SEA: 'hover:bg-[#b45309]',
    BSME: 'hover:bg-[#0c343d]',
    BSCE: 'hover:bg-[#0d42a0]',
    BSIE: 'hover:bg-[#6b21a8]',
    BSEE: 'hover:bg-[#9e7700]',
    BSECE: 'hover:bg-[#3c78d8]',
    BSCPE: 'hover:bg-[#274e13]',
};

export function getHallOfFameDegreeBadgeClass(category: string): string {
    const normalized = (category || '').trim();
    const key =
        normalized.toLowerCase() === 'sea only' || normalized.toUpperCase() === 'SEA'
            ? 'SEA'
            : normalized.toUpperCase();
    const baseClass = getDegreeBadgeClass(key);
    const hoverClass = DEGREE_HOVER_CLASS[key] || 'hover:bg-gray-200';
    return `${baseClass} ${hoverClass}`;
}

export interface AdminHallOfFameFetchParams {
    page: number;
    perPage: number;
    search: string;
    searchContent?: string;
    searchStartDate?: string;
    searchEndDate?: string;
    status: string;
    categories?: string[];
    sort: { key: string; direction: 'asc' | 'desc' } | null;
}

export interface AdminHallOfFameQueryParams {
    _page: number;
    _per_page: number;
    _sort?: string;
    _where?: string;
    searchContent?: string;
}

export function buildAdminHallOfFameQueryParams(
    params: AdminHallOfFameFetchParams
): AdminHallOfFameQueryParams {
    const whereClause: Record<string, unknown> = {};

    if (params.status && params.status !== 'All') {
        if (params.status === 'For Review') {
            whereClause.status = { statusName: { in: ['Flagged', 'Pending'] } };
        } else {
            whereClause.status = { statusName: params.status };
        }
    }

    const trimmedTitle = (params.search || '').trim();
    if (trimmedTitle) {
        whereClause.title = { contains: trimmedTitle };
    }

    const activeCategories = (params.categories || []).filter((c) => c && c !== 'All');
    if (activeCategories.length > 0) {
        const includesSeaOnly = activeCategories.some(
            (c) => c.toLowerCase() === 'sea only' || c.toUpperCase() === 'SEA'
        );
        const degreeAbbrs = activeCategories.filter(
            (c) => c.toLowerCase() !== 'sea only' && c.toUpperCase() !== 'SEA'
        );

        if (includesSeaOnly && degreeAbbrs.length > 0) {
            whereClause.OR = [
                { degreeId: null },
                { degree: { degreeAbbr: { in: degreeAbbrs } } },
            ];
        } else if (includesSeaOnly) {
            whereClause.degreeId = null;
        } else if (degreeAbbrs.length > 0) {
            whereClause.degree = { degreeAbbr: { in: degreeAbbrs } };
        }
    }

    if (params.searchStartDate || params.searchEndDate) {
        const dateClause: Record<string, unknown> = {};
        if (params.searchStartDate) {
            const start = new Date(params.searchStartDate);
            if (!Number.isNaN(start.getTime())) {
                dateClause.gte = start.toISOString();
            }
        }
        if (params.searchEndDate) {
            const end = new Date(params.searchEndDate);
            if (!Number.isNaN(end.getTime())) {
                end.setDate(end.getDate() + 1);
                dateClause.lt = end.toISOString();
            }
        }
        if (Object.keys(dateClause).length > 0) {
            whereClause.createdAt = dateClause;
        }
    }

    const trimmedContent = (params.searchContent || '').trim();

    let sortStr: string | undefined;
    if (params.sort && params.sort.key !== 'author') {
        let sortKey = params.sort.key;
        if (sortKey === 'date' || sortKey === 'rawDate') sortKey = 'createdAt';
        else if (sortKey === 'status') sortKey = 'status.statusName';
        else if (sortKey === 'category') sortKey = 'degree.degreeAbbr';

        sortStr = params.sort.direction === 'desc' ? `-${sortKey}` : sortKey;
    }

    // Group Flagged items first on the For Review tab unless BM25 content search is ranking results
    if (params.status === 'For Review' && !trimmedContent) {
        if (sortStr && !sortStr.includes('status.statusName')) {
            sortStr = `status.statusName,${sortStr}`;
        } else if (!sortStr) {
            sortStr = 'status.statusName';
        }
    }

    return {
        _page: params.page,
        _per_page: params.perPage,
        _sort: sortStr,
        _where: Object.keys(whereClause).length > 0 ? JSON.stringify(whereClause) : undefined,
        searchContent: trimmedContent || undefined,
    };
}

export function mapHallOfFameToContentItem(entry: HallOfFameData): ContentItem {
    const statusName = entry.status?.statusName || entry.contentStatus?.statusName || 'Pending';
    const degreeAbbr = entry.degree?.degreeAbbr || 'SEA';
    const parsedTime = new Date(entry.createdAt).getTime();

    return {
        id: entry.id,
        title: entry.title,
        author: 'SEA Alumni Association Admins',
        date: entry.createdAt,
        type: 'HallOfFame',
        status: statusName,
        description: entry.content || '',
        content: entry.content || '',
        category: degreeAbbr,
        degreeId: entry.degreeId ?? null,
        bannerImage: entry.bannerImage ?? null,
        readTimeMinutes: entry.readTimeMinutes || 3,
        accomplishmentId: entry.accomplishmentId ?? null,
        accomplishment: entry.accomplishment ?? null,
        isOfficial: false,
        isBanned: false,
        isSuspended: false,
        isDeactivated: false,
        rawDate: Number.isNaN(parsedTime) ? 0 : parsedTime,
        adminNotes: entry.adminNotes ?? null,
    };
}

export function isConsentedAccomplishment(item: Pick<ConsentedAccomplishmentSummary, 'publicationConsent'>): boolean {
    return item.publicationConsent === 'full_name' || item.publicationConsent === 'general_terms';
}

export function filterConsentedAccomplishments(
    items: readonly ConsentedAccomplishmentSummary[],
    query: string
): ConsentedAccomplishmentSummary[] {
    const consentedOnly = items.filter(isConsentedAccomplishment);
    const trimmed = (query || '').trim().toLowerCase();
    if (!trimmed) return consentedOnly;

    return consentedOnly.filter((item) => {
        const haystack = [
            item.title,
            item.user?.profile?.userName,
            item.user?.profile?.degree?.degreeAbbr,
            item.category?.categoryName,
            item.examName,
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(trimmed);
    });
}
