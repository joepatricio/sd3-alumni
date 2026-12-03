export type DirectoryViewMode = 'card' | 'compact';

export const ALUMNI_DIRECTORY_FILTERS_KEY = 'alumni_directory_filters';
export const CARD_ITEMS_PER_PAGE = 12;
export const COMPACT_ITEMS_PER_PAGE = 30;

export interface AlumniDirectoryFilterState {
    name: string;
    company: string;
    year: string;
    degreeId: string;
    viewMode: DirectoryViewMode;
}

export const DEFAULT_ALUMNI_DIRECTORY_FILTERS: AlumniDirectoryFilterState = {
    name: '',
    company: '',
    year: '',
    degreeId: '',
    viewMode: 'card',
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback;
}

function readViewMode(value: unknown, fallback: DirectoryViewMode): DirectoryViewMode {
    return value === 'card' || value === 'compact' ? value : fallback;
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

export function getDirectoryItemsPerPage(viewMode: DirectoryViewMode): number {
    return viewMode === 'compact' ? COMPACT_ITEMS_PER_PAGE : CARD_ITEMS_PER_PAGE;
}

export function sanitizeDirectoryFilters(raw: unknown): AlumniDirectoryFilterState {
    if (!isPlainObject(raw)) {
        return { ...DEFAULT_ALUMNI_DIRECTORY_FILTERS };
    }

    return {
        name: readString(raw.name, DEFAULT_ALUMNI_DIRECTORY_FILTERS.name),
        company: readString(raw.company, DEFAULT_ALUMNI_DIRECTORY_FILTERS.company),
        year: readString(raw.year, DEFAULT_ALUMNI_DIRECTORY_FILTERS.year),
        degreeId: readString(raw.degreeId, DEFAULT_ALUMNI_DIRECTORY_FILTERS.degreeId),
        viewMode: readViewMode(raw.viewMode, DEFAULT_ALUMNI_DIRECTORY_FILTERS.viewMode),
    };
}

export function readDirectoryFilters(storage?: Storage): AlumniDirectoryFilterState {
    const target = resolveStorage(storage);
    if (!target) return { ...DEFAULT_ALUMNI_DIRECTORY_FILTERS };
    try {
        const saved = target.getItem(ALUMNI_DIRECTORY_FILTERS_KEY);
        if (!saved) return { ...DEFAULT_ALUMNI_DIRECTORY_FILTERS };
        return sanitizeDirectoryFilters(JSON.parse(saved));
    } catch (e) {
        console.error('Failed to parse alumni directory filters from sessionStorage', e);
        return { ...DEFAULT_ALUMNI_DIRECTORY_FILTERS };
    }
}

export function isDefaultDirectoryFilters(state: AlumniDirectoryFilterState): boolean {
    return (
        state.name === DEFAULT_ALUMNI_DIRECTORY_FILTERS.name &&
        state.company === DEFAULT_ALUMNI_DIRECTORY_FILTERS.company &&
        state.year === DEFAULT_ALUMNI_DIRECTORY_FILTERS.year &&
        state.degreeId === DEFAULT_ALUMNI_DIRECTORY_FILTERS.degreeId &&
        state.viewMode === DEFAULT_ALUMNI_DIRECTORY_FILTERS.viewMode
    );
}

export function writeDirectoryFilters(
    state: AlumniDirectoryFilterState,
    storage?: Storage
): void {
    const target = resolveStorage(storage);
    if (!target) return;
    try {
        if (isDefaultDirectoryFilters(state)) {
            target.removeItem(ALUMNI_DIRECTORY_FILTERS_KEY);
        } else {
            target.setItem(ALUMNI_DIRECTORY_FILTERS_KEY, JSON.stringify(state));
        }
    } catch (e) {
        console.error('Failed to save alumni directory filters to sessionStorage', e);
    }
}

export function clearDirectoryFilters(storage?: Storage): void {
    const target = resolveStorage(storage);
    if (!target) return;
    try {
        target.removeItem(ALUMNI_DIRECTORY_FILTERS_KEY);
    } catch (e) {
        console.error('Failed to clear alumni directory filters from sessionStorage', e);
    }
}

export function buildDirectoryWhereClause(
    filters: Omit<AlumniDirectoryFilterState, 'viewMode'>
): Record<string, unknown> {
    const whereClause: Record<string, unknown> = {
        user: { userStatus: { statusName: { notIn: ['Banned', 'Deactivated'] } } },
    };

    const trimmedName = filters.name.trim();
    if (trimmedName) {
        whereClause.userName = { contains: trimmedName };
    }

    const trimmedCompany = filters.company.trim();
    if (trimmedCompany) {
        whereClause.company = { contains: trimmedCompany };
    }

    if (filters.year) {
        const parsedYear = parseInt(filters.year, 10);
        if (!Number.isNaN(parsedYear)) {
            whereClause.batch = parsedYear;
        }
    }

    if (filters.degreeId) {
        whereClause.degreeId = filters.degreeId;
    }

    return whereClause;
}

export function formatAlumniRoleCompany(currentJob?: string | null, company?: string | null): string {
    const job = (currentJob || '').trim();
    const comp = (company || '').trim();
    if (job && comp) return `${job} at ${comp}`;
    return job || comp || '';
}
