import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ADMIN_FILTER_STORAGE_KEYS,
    DEFAULT_ADMIN_CONTENT_FILTERS,
    clearAllAdminFilters,
    getAdminContentFilterStorageKey,
    readAdminContentFilters,
    writeAdminContentFilters,
} from '../../src/app/components/admin/adminFilterStorage.ts';
import {
    HALL_OF_FAME_ASSIGNABLE_STATUSES,
    HALL_OF_FAME_DEGREE_CATEGORIES,
    HALL_OF_FAME_STATUSES,
    buildAdminHallOfFameQueryParams,
    filterConsentedAccomplishments,
    getHallOfFameDegreeBadgeClass,
    isConsentedAccomplishment,
    mapHallOfFameToContentItem,
} from '../../src/app/pages/admin/adminHallOfFameHelpers.ts';
import type { ConsentedAccomplishmentSummary, HallOfFameData } from '../../src/app/views/api.ts';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
    const store = new Map<string, string>(Object.entries(initial));
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.has(key) ? store.get(key)! : null;
        },
        key(index: number) {
            return Array.from(store.keys())[index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(key, String(value));
        },
    };
}

test('AdminHallOfFame filter storage isolation and sanitization', async (t) => {
    await t.test('maps HallOfFame to its own storage key isolated from Bulletins and Events', () => {
        assert.equal(getAdminContentFilterStorageKey('HallOfFame'), ADMIN_FILTER_STORAGE_KEYS.hallOfFame);
        assert.notEqual(ADMIN_FILTER_STORAGE_KEYS.hallOfFame, ADMIN_FILTER_STORAGE_KEYS.bulletins);
        assert.notEqual(ADMIN_FILTER_STORAGE_KEYS.hallOfFame, ADMIN_FILTER_STORAGE_KEYS.events);

        const storage = createMemoryStorage({ adminToken: 'keep-admin-token' });
        const hofState = {
            ...DEFAULT_ADMIN_CONTENT_FILTERS,
            activeTab: 'For Review',
            searchName: 'Topnotcher',
            searchAuthor: 'civil engineering licensure',
            searchCategories: ['SEA only', 'BSCE'],
            sortConfig: null,
            itemsPerPage: 50,
            currentPage: 2,
        };

        writeAdminContentFilters('HallOfFame', hofState, storage);
        assert.deepEqual(
            readAdminContentFilters(
                'HallOfFame',
                {
                    allowedStatuses: HALL_OF_FAME_STATUSES,
                    allowedCategories: HALL_OF_FAME_DEGREE_CATEGORIES,
                    allowedSortKeys: ['title', 'category', 'date', 'rawDate', 'status'],
                },
                storage
            ),
            hofState
        );
        assert.equal(storage.getItem(ADMIN_FILTER_STORAGE_KEYS.bulletins), null);
        assert.equal(storage.getItem(ADMIN_FILTER_STORAGE_KEYS.events), null);

        clearAllAdminFilters(storage);
        assert.equal(storage.getItem(ADMIN_FILTER_STORAGE_KEYS.hallOfFame), null);
        assert.equal(storage.getItem('adminToken'), 'keep-admin-token');
    });

    await t.test('drops author sortKey when disallowed for HallOfFame', () => {
        const storage = createMemoryStorage({
            [ADMIN_FILTER_STORAGE_KEYS.hallOfFame]: JSON.stringify({
                ...DEFAULT_ADMIN_CONTENT_FILTERS,
                sortConfig: { key: 'author', direction: 'asc' },
            }),
        });

        const read = readAdminContentFilters(
            'HallOfFame',
            {
                allowedStatuses: HALL_OF_FAME_STATUSES,
                allowedCategories: HALL_OF_FAME_DEGREE_CATEGORIES,
                allowedSortKeys: ['title', 'category', 'date', 'rawDate', 'status'],
            },
            storage
        );

        assert.deepEqual(read.sortConfig, DEFAULT_ADMIN_CONTENT_FILTERS.sortConfig);
    });
});

test('getHallOfFameDegreeBadgeClass', () => {
    assert.ok(getHallOfFameDegreeBadgeClass('SEA only').includes('#d97706'));
    assert.ok(getHallOfFameDegreeBadgeClass('SEA only').includes('hover:bg-[#b45309]'));
    assert.ok(getHallOfFameDegreeBadgeClass('SEA').includes('#d97706'));
    assert.ok(getHallOfFameDegreeBadgeClass('BSCE').includes('#1155cc'));
    assert.ok(getHallOfFameDegreeBadgeClass('BSCE').includes('hover:bg-[#0d42a0]'));
    assert.ok(getHallOfFameDegreeBadgeClass('BSME').includes('#134f5c'));
    assert.ok(getHallOfFameDegreeBadgeClass('BSCpE').includes('#38761d'));
    assert.ok(getHallOfFameDegreeBadgeClass('BSCpE').includes('hover:bg-[#274e13]'));
});

test('buildAdminHallOfFameQueryParams', async (t) => {
    await t.test('builds SEA only, specific degree, and combined OR filters', () => {
        const seaOnly = buildAdminHallOfFameQueryParams({
            page: 1,
            perPage: 20,
            search: '',
            status: 'All',
            categories: ['SEA only'],
            sort: { key: 'date', direction: 'desc' },
        });
        assert.deepEqual(JSON.parse(seaOnly._where!), { degreeId: null });
        assert.equal(seaOnly._sort, '-createdAt');

        const degreesOnly = buildAdminHallOfFameQueryParams({
            page: 2,
            perPage: 10,
            search: '  Board Exam  ',
            status: 'Approved',
            categories: ['BSCE', 'BSME'],
            sort: { key: 'category', direction: 'asc' },
        });
        assert.deepEqual(JSON.parse(degreesOnly._where!), {
            status: { statusName: 'Approved' },
            title: { contains: 'Board Exam' },
            degree: { degreeAbbr: { in: ['BSCE', 'BSME'] } },
        });
        assert.equal(degreesOnly._sort, 'degree.degreeAbbr');

        const combined = buildAdminHallOfFameQueryParams({
            page: 1,
            perPage: 20,
            search: '',
            status: 'All',
            categories: ['SEA only', 'BSEE'],
            sort: null,
        });
        assert.deepEqual(JSON.parse(combined._where!), {
            OR: [{ degreeId: null }, { degree: { degreeAbbr: { in: ['BSEE'] } } }],
        });
    });

    await t.test('preserves BM25 relevance order when searchContent is active on For Review tab', () => {
        const withBm25 = buildAdminHallOfFameQueryParams({
            page: 1,
            perPage: 20,
            search: '',
            searchContent: '  topnotcher civil engineering  ',
            status: 'For Review',
            categories: ['All'],
            sort: null,
        });
        assert.equal(withBm25.searchContent, 'topnotcher civil engineering');
        assert.equal(withBm25._sort, undefined);
        assert.deepEqual(JSON.parse(withBm25._where!), {
            status: { statusName: { in: ['Flagged', 'Pending'] } },
        });

        const withoutBm25 = buildAdminHallOfFameQueryParams({
            page: 1,
            perPage: 20,
            search: '',
            searchContent: '   ',
            status: 'For Review',
            categories: ['All'],
            sort: { key: 'date', direction: 'desc' },
        });
        assert.equal(withoutBm25.searchContent, undefined);
        assert.equal(withoutBm25._sort, 'status.statusName,-createdAt');
    });

    await t.test('ignores author sort key and invalid dates safely', () => {
        const res = buildAdminHallOfFameQueryParams({
            page: 1,
            perPage: 20,
            search: '',
            searchStartDate: 'not-a-date',
            searchEndDate: '2026-03-15',
            status: 'All',
            categories: [],
            sort: { key: 'author', direction: 'asc' },
        });
        assert.equal(res._sort, undefined);
        const parsedWhere = JSON.parse(res._where!);
        assert.equal(parsedWhere.createdAt.gte, undefined);
        assert.ok(parsedWhere.createdAt.lt.startsWith('2026-03-16'));
    });
});

test('mapHallOfFameToContentItem', () => {
    const seaWideEntry: HallOfFameData = {
        id: 'hof-1',
        contentStatusId: 'cs-1',
        degreeId: null,
        createdAt: '2026-04-01T10:00:00.000Z',
        title: 'SEA Excellence Award',
        readTimeMinutes: 4,
        content: 'Full story content here.',
        bannerImage: '/uploads/banner.jpg',
        adminNotes: 'Editorial check complete',
        accomplishmentId: 'acc-1',
        status: { id: 'cs-1', statusName: 'Approved' },
        degree: null,
        accomplishment: {
            id: 'acc-1',
            title: 'National Research Award',
            publicationConsent: 'full_name',
            user: { profile: { userName: 'Engr. Juan Dela Cruz' } },
        },
    };

    const mapped = mapHallOfFameToContentItem(seaWideEntry);
    assert.equal(mapped.type, 'HallOfFame');
    assert.equal(mapped.category, 'SEA');
    assert.equal(mapped.author, 'SEA Alumni Association Admins');
    assert.equal(mapped.status, 'Approved');
    assert.equal(mapped.degreeId, null);
    assert.equal(mapped.accomplishmentId, 'acc-1');
    assert.equal(mapped.accomplishment?.title, 'National Research Award');
    assert.equal(mapped.adminNotes, 'Editorial check complete');
    assert.ok(mapped.rawDate > 0);
});

test('filterConsentedAccomplishments excludes internal_only and filters cleanly', () => {
    const sample: ConsentedAccomplishmentSummary[] = [
        {
            id: 'a1',
            title: 'Top 3 Civil Engineering Board Exam',
            publicationConsent: 'full_name',
            examName: 'CELE',
            category: { id: 'c1', categoryName: 'Board / Licensure Exam' },
            user: { profile: { userName: 'Maria Santos', degree: { id: 'd1', degreeAbbr: 'BSCE', degreeName: 'Civil Engineering' } } },
        },
        {
            id: 'a2',
            title: 'IEEE Best Paper Award',
            publicationConsent: 'general_terms',
            category: { id: 'c2', categoryName: 'Research Grant' },
            user: { profile: { userName: 'Carlos Reyes', degree: { id: 'd2', degreeAbbr: 'BSECE', degreeName: 'Electronics Engineering' } } },
        },
        {
            id: 'a3',
            title: 'Private Top 1 Civil Engineering Board Exam',
            publicationConsent: 'internal_only',
            examName: 'CELE',
            category: { id: 'c1', categoryName: 'Board / Licensure Exam' },
            user: { profile: { userName: 'Secret Alumnus', degree: { id: 'd1', degreeAbbr: 'BSCE', degreeName: 'Civil Engineering' } } },
        },
    ];

    assert.equal(isConsentedAccomplishment(sample[0]), true);
    assert.equal(isConsentedAccomplishment(sample[1]), true);
    assert.equal(isConsentedAccomplishment(sample[2]), false);

    const allConsented = filterConsentedAccomplishments(sample, '');
    assert.deepEqual(allConsented.map((x) => x.id), ['a1', 'a2']);

    const celeSearch = filterConsentedAccomplishments(sample, 'CELE');
    assert.deepEqual(celeSearch.map((x) => x.id), ['a1']);

    const byName = filterConsentedAccomplishments(sample, 'carlos');
    assert.deepEqual(byName.map((x) => x.id), ['a2']);

    assert.equal(HALL_OF_FAME_ASSIGNABLE_STATUSES.includes('Approved'), true);
});
