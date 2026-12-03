export type FeedViewMode = 'headline' | 'article';

export const FEED_FILTER_STORAGE_KEYS = {
    bulletin: 'bulletin_filters',
    hallOfFame: 'hall_of_fame_filters',
} as const;

export type FeedFilterStorageKey =
    (typeof FEED_FILTER_STORAGE_KEYS)[keyof typeof FEED_FILTER_STORAGE_KEYS];

export interface BulletinFilterState {
    viewMode: FeedViewMode;
    searchTitle: string;
    selectedCategory: string;
    officialOnly: boolean;
    dateFrom: string;
    dateTo: string;
}

export interface HallOfFameFilterState {
    viewMode: FeedViewMode;
    searchTitle: string;
    selectedDegree: string;
    dateFrom: string;
    dateTo: string;
}

export const DEFAULT_BULLETIN_FILTERS: BulletinFilterState = {
    viewMode: 'article',
    searchTitle: '',
    selectedCategory: 'All',
    officialOnly: false,
    dateFrom: '',
    dateTo: '',
};

export const DEFAULT_HALL_OF_FAME_FILTERS: HallOfFameFilterState = {
    viewMode: 'article',
    searchTitle: '',
    selectedDegree: 'All',
    dateFrom: '',
    dateTo: '',
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback;
}

function readViewMode(value: unknown, fallback: FeedViewMode): FeedViewMode {
    return value === 'headline' || value === 'article' ? value : fallback;
}

function resolveStorage(storage?: Storage): Storage | undefined {
    if (storage) return storage;
    try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
            return window.sessionStorage;
        }
    } catch {
        // Ignore SecurityError when storage is disabled
    }
    return undefined;
}

function isDeepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((item, idx) => isDeepEqual(item, b[idx]));
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return false;
        return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && isDeepEqual(a[key], b[key]));
    }
    return false;
}

export function sanitizeBulletinFilters(raw: unknown): BulletinFilterState {
    if (!isPlainObject(raw)) {
        return { ...DEFAULT_BULLETIN_FILTERS };
    }

    const rawCategory = readString(raw.selectedCategory, DEFAULT_BULLETIN_FILTERS.selectedCategory).trim();

    return {
        viewMode: readViewMode(raw.viewMode, DEFAULT_BULLETIN_FILTERS.viewMode),
        searchTitle: readString(raw.searchTitle, DEFAULT_BULLETIN_FILTERS.searchTitle),
        selectedCategory: rawCategory || DEFAULT_BULLETIN_FILTERS.selectedCategory,
        officialOnly: typeof raw.officialOnly === 'boolean' ? raw.officialOnly : DEFAULT_BULLETIN_FILTERS.officialOnly,
        dateFrom: readString(raw.dateFrom, DEFAULT_BULLETIN_FILTERS.dateFrom),
        dateTo: readString(raw.dateTo, DEFAULT_BULLETIN_FILTERS.dateTo),
    };
}

export function sanitizeHallOfFameFilters(raw: unknown): HallOfFameFilterState {
    if (!isPlainObject(raw)) {
        return { ...DEFAULT_HALL_OF_FAME_FILTERS };
    }

    const rawDegree = readString(raw.selectedDegree, DEFAULT_HALL_OF_FAME_FILTERS.selectedDegree).trim();

    return {
        viewMode: readViewMode(raw.viewMode, DEFAULT_HALL_OF_FAME_FILTERS.viewMode),
        searchTitle: readString(raw.searchTitle, DEFAULT_HALL_OF_FAME_FILTERS.searchTitle),
        selectedDegree: rawDegree || DEFAULT_HALL_OF_FAME_FILTERS.selectedDegree,
        dateFrom: readString(raw.dateFrom, DEFAULT_HALL_OF_FAME_FILTERS.dateFrom),
        dateTo: readString(raw.dateTo, DEFAULT_HALL_OF_FAME_FILTERS.dateTo),
    };
}

export function readFeedFilters<T>(
    key: FeedFilterStorageKey | string,
    sanitize: (raw: unknown) => T,
    storage?: Storage
): T {
    const target = resolveStorage(storage);
    if (!target) return sanitize(undefined);
    try {
        const saved = target.getItem(key);
        if (!saved) return sanitize(undefined);
        return sanitize(JSON.parse(saved));
    } catch (e) {
        console.error(`Failed to parse feed filters (${key}) from sessionStorage`, e);
        return sanitize(undefined);
    }
}

export function writeFeedFilters<T>(
    key: FeedFilterStorageKey | string,
    state: T,
    defaultState: T,
    storage?: Storage
): void {
    const target = resolveStorage(storage);
    if (!target) return;
    try {
        if (isDeepEqual(state, defaultState)) {
            target.removeItem(key);
        } else {
            target.setItem(key, JSON.stringify(state));
        }
    } catch (e) {
        console.error(`Failed to save feed filters (${key}) to sessionStorage`, e);
    }
}

export function clearFeedFilters(
    key: FeedFilterStorageKey | string,
    storage?: Storage
): void {
    const target = resolveStorage(storage);
    if (!target) return;
    try {
        target.removeItem(key);
    } catch (e) {
        console.error(`Failed to clear feed filters (${key}) from sessionStorage`, e);
    }
}

export function toDateRangeFilter(
    dateFrom: string,
    dateTo: string
): { gte?: string; lte?: string } | undefined {
    const range: { gte?: string; lte?: string } = {};
    const trimmedFrom = dateFrom.trim();
    const trimmedTo = dateTo.trim();

    if (trimmedFrom) {
        const fromDate = new Date(`${trimmedFrom}T00:00:00`);
        if (!Number.isNaN(fromDate.getTime())) {
            range.gte = fromDate.toISOString();
        }
    }

    if (trimmedTo) {
        const toDate = new Date(`${trimmedTo}T23:59:59.999`);
        if (!Number.isNaN(toDate.getTime())) {
            range.lte = toDate.toISOString();
        }
    }

    return range.gte || range.lte ? range : undefined;
}

export function buildBulletinWhereClause(
    filters: Omit<BulletinFilterState, 'viewMode'>
): Record<string, unknown> {
    const whereClause: Record<string, unknown> = {
        status: { statusName: 'Approved' },
        author: filters.officialOnly
            ? { userStatus: { statusName: 'Official' } }
            : { userStatus: { statusName: { not: 'Banned' } } },
    };

    const trimmedTitle = filters.searchTitle.trim();
    if (trimmedTitle) {
        whereClause.title = { contains: trimmedTitle };
    }

    if (filters.selectedCategory && filters.selectedCategory !== 'All') {
        whereClause.category = { bulletinCategoryName: filters.selectedCategory };
    }

    const dateRange = toDateRangeFilter(filters.dateFrom, filters.dateTo);
    if (dateRange) {
        whereClause.bulletinDate = dateRange;
    }

    return whereClause;
}

export function buildHallOfFameWhereClause(
    filters: Omit<HallOfFameFilterState, 'viewMode'>
): Record<string, unknown> {
    const whereClause: Record<string, unknown> = {
        status: { statusName: 'Approved' },
    };

    const trimmedTitle = filters.searchTitle.trim();
    if (trimmedTitle) {
        whereClause.title = { contains: trimmedTitle };
    }

    if (filters.selectedDegree === 'SEA') {
        whereClause.degreeId = null;
    } else if (filters.selectedDegree && filters.selectedDegree !== 'All') {
        whereClause.degree = { degreeAbbr: filters.selectedDegree };
    }

    const dateRange = toDateRangeFilter(filters.dateFrom, filters.dateTo);
    if (dateRange) {
        whereClause.createdAt = dateRange;
    }

    return whereClause;
}

export function hasActiveBulletinFilters(
    filters: Omit<BulletinFilterState, 'viewMode'>
): boolean {
    return Boolean(
        filters.searchTitle.trim() ||
        (filters.selectedCategory && filters.selectedCategory !== 'All') ||
        filters.officialOnly ||
        filters.dateFrom ||
        filters.dateTo
    );
}

export function hasActiveHallOfFameFilters(
    filters: Omit<HallOfFameFilterState, 'viewMode'>
): boolean {
    return Boolean(
        filters.searchTitle.trim() ||
        (filters.selectedDegree && filters.selectedDegree !== 'All') ||
        filters.dateFrom ||
        filters.dateTo
    );
}
