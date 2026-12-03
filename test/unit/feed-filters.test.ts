import test from 'node:test';
import assert from 'node:assert/strict';
import {
    FEED_FILTER_STORAGE_KEYS,
    DEFAULT_BULLETIN_FILTERS,
    DEFAULT_HALL_OF_FAME_FILTERS,
    sanitizeBulletinFilters,
    sanitizeHallOfFameFilters,
    readFeedFilters,
    writeFeedFilters,
    clearFeedFilters,
    toDateRangeFilter,
    buildBulletinWhereClause,
    buildHallOfFameWhereClause,
    hasActiveBulletinFilters,
    hasActiveHallOfFameFilters,
} from '../../src/app/components/user/feedFilterHelpers.ts';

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

function createThrowingStorage(): Storage {
    return {
        get length() {
            return 0;
        },
        clear() {
            throw new Error('Storage unavailable');
        },
        getItem() {
            throw new Error('Storage unavailable');
        },
        key() {
            throw new Error('Storage unavailable');
        },
        removeItem() {
            throw new Error('Storage unavailable');
        },
        setItem() {
            throw new Error('Storage unavailable');
        },
    };
}

test('sanitizeBulletinFilters & sanitizeHallOfFameFilters', async (t) => {
    await t.test('returns defaults for non-object or invalid fields', () => {
        assert.deepEqual(sanitizeBulletinFilters(null), DEFAULT_BULLETIN_FILTERS);
        assert.deepEqual(sanitizeHallOfFameFilters(undefined), DEFAULT_HALL_OF_FAME_FILTERS);

        assert.deepEqual(
            sanitizeBulletinFilters({
                viewMode: 'grid',
                searchTitle: 123,
                selectedCategory: '   ',
                officialOnly: 'yes',
                dateFrom: 42,
                dateTo: null,
            }),
            DEFAULT_BULLETIN_FILTERS
        );

        assert.deepEqual(
            sanitizeHallOfFameFilters({
                viewMode: 'compact',
                searchTitle: null,
                selectedDegree: '',
                dateFrom: false,
                dateTo: {},
            }),
            DEFAULT_HALL_OF_FAME_FILTERS
        );
    });

    await t.test('preserves valid filter fields', () => {
        const bulletinInput = {
            viewMode: 'headline' as const,
            searchTitle: 'Homecoming',
            selectedCategory: 'Announcements',
            officialOnly: true,
            dateFrom: '2026-01-01',
            dateTo: '2026-06-30',
        };
        assert.deepEqual(sanitizeBulletinFilters(bulletinInput), bulletinInput);

        const hofInput = {
            viewMode: 'headline' as const,
            searchTitle: 'Topnotcher',
            selectedDegree: 'SEA',
            dateFrom: '2026-02-01',
            dateTo: '2026-05-01',
        };
        assert.deepEqual(sanitizeHallOfFameFilters(hofInput), hofInput);
    });
});

test('readFeedFilters, writeFeedFilters, clearFeedFilters', async (t) => {
    await t.test('round-trips and isolates bulletin and hall of fame storage keys', () => {
        const storage = createMemoryStorage();
        const bulletinState = {
            viewMode: 'headline' as const,
            searchTitle: 'Alumni Gala',
            selectedCategory: 'Reunion',
            officialOnly: true,
            dateFrom: '2026-01-01',
            dateTo: '2026-12-31',
        };
        const hofState = {
            viewMode: 'article' as const,
            searchTitle: 'Board Top 1',
            selectedDegree: 'BSCE',
            dateFrom: '2026-03-01',
            dateTo: '2026-04-01',
        };

        writeFeedFilters(FEED_FILTER_STORAGE_KEYS.bulletin, bulletinState, DEFAULT_BULLETIN_FILTERS, storage);
        writeFeedFilters(FEED_FILTER_STORAGE_KEYS.hallOfFame, hofState, DEFAULT_HALL_OF_FAME_FILTERS, storage);

        assert.deepEqual(
            readFeedFilters(FEED_FILTER_STORAGE_KEYS.bulletin, sanitizeBulletinFilters, storage),
            bulletinState
        );
        assert.deepEqual(
            readFeedFilters(FEED_FILTER_STORAGE_KEYS.hallOfFame, sanitizeHallOfFameFilters, storage),
            hofState
        );

        clearFeedFilters(FEED_FILTER_STORAGE_KEYS.bulletin, storage);
        assert.equal(storage.getItem(FEED_FILTER_STORAGE_KEYS.bulletin), null);
        assert.deepEqual(
            readFeedFilters(FEED_FILTER_STORAGE_KEYS.hallOfFame, sanitizeHallOfFameFilters, storage),
            hofState
        );

        writeFeedFilters(
            FEED_FILTER_STORAGE_KEYS.hallOfFame,
            DEFAULT_HALL_OF_FAME_FILTERS,
            DEFAULT_HALL_OF_FAME_FILTERS,
            storage
        );
        assert.equal(storage.getItem(FEED_FILTER_STORAGE_KEYS.hallOfFame), null);
    });

    await t.test('handles malformed JSON and throwing storage safely', () => {
        const malformed = createMemoryStorage({
            [FEED_FILTER_STORAGE_KEYS.bulletin]: '{bad-json',
        });
        assert.deepEqual(
            readFeedFilters(FEED_FILTER_STORAGE_KEYS.bulletin, sanitizeBulletinFilters, malformed),
            DEFAULT_BULLETIN_FILTERS
        );

        const throwing = createThrowingStorage();
        assert.deepEqual(
            readFeedFilters(FEED_FILTER_STORAGE_KEYS.hallOfFame, sanitizeHallOfFameFilters, throwing),
            DEFAULT_HALL_OF_FAME_FILTERS
        );
        assert.doesNotThrow(() =>
            writeFeedFilters(
                FEED_FILTER_STORAGE_KEYS.hallOfFame,
                { ...DEFAULT_HALL_OF_FAME_FILTERS, searchTitle: 'award' },
                DEFAULT_HALL_OF_FAME_FILTERS,
                throwing
            )
        );
        assert.doesNotThrow(() => clearFeedFilters(FEED_FILTER_STORAGE_KEYS.hallOfFame, throwing));
    });
});

test('toDateRangeFilter', () => {
    assert.equal(toDateRangeFilter('', ''), undefined);
    assert.equal(toDateRangeFilter('   ', 'not-a-date'), undefined);

    const range = toDateRangeFilter('2026-03-01', '2026-03-15');
    assert.ok(range);
    assert.equal(range.gte, new Date('2026-03-01T00:00:00').toISOString());
    assert.equal(range.lte, new Date('2026-03-15T23:59:59.999').toISOString());

    const onlyFrom = toDateRangeFilter('2026-03-01', '');
    assert.deepEqual(onlyFrom, { gte: new Date('2026-03-01T00:00:00').toISOString() });
});

test('buildBulletinWhereClause', () => {
    assert.deepEqual(
        buildBulletinWhereClause({
            searchTitle: '   ',
            selectedCategory: 'All',
            officialOnly: false,
            dateFrom: '',
            dateTo: '',
        }),
        {
            status: { statusName: 'Approved' },
            author: { userStatus: { statusName: { not: 'Banned' } } },
        }
    );

    assert.deepEqual(
        buildBulletinWhereClause({
            searchTitle: '  Engineering Week  ',
            selectedCategory: 'Announcements',
            officialOnly: true,
            dateFrom: '2026-04-01',
            dateTo: '2026-04-30',
        }),
        {
            status: { statusName: 'Approved' },
            author: { userStatus: { statusName: 'Official' } },
            title: { contains: 'Engineering Week' },
            category: { bulletinCategoryName: 'Announcements' },
            bulletinDate: {
                gte: new Date('2026-04-01T00:00:00').toISOString(),
                lte: new Date('2026-04-30T23:59:59.999').toISOString(),
            },
        }
    );
});

test('buildHallOfFameWhereClause', () => {
    assert.deepEqual(
        buildHallOfFameWhereClause({
            searchTitle: '   ',
            selectedDegree: 'All',
            dateFrom: '',
            dateTo: '',
        }),
        {
            status: { statusName: 'Approved' },
        }
    );

    assert.deepEqual(
        buildHallOfFameWhereClause({
            searchTitle: '  Dean Award  ',
            selectedDegree: 'SEA',
            dateFrom: '2026-01-10',
            dateTo: '',
        }),
        {
            status: { statusName: 'Approved' },
            title: { contains: 'Dean Award' },
            degreeId: null,
            createdAt: {
                gte: new Date('2026-01-10T00:00:00').toISOString(),
            },
        }
    );

    assert.deepEqual(
        buildHallOfFameWhereClause({
            searchTitle: 'Topnotcher',
            selectedDegree: 'BSCpE',
            dateFrom: '',
            dateTo: '2026-05-20',
        }),
        {
            status: { statusName: 'Approved' },
            title: { contains: 'Topnotcher' },
            degree: { degreeAbbr: 'BSCpE' },
            createdAt: {
                lte: new Date('2026-05-20T23:59:59.999').toISOString(),
            },
        }
    );
});

test('hasActiveBulletinFilters & hasActiveHallOfFameFilters', () => {
    assert.equal(
        hasActiveBulletinFilters({
            searchTitle: '   ',
            selectedCategory: 'All',
            officialOnly: false,
            dateFrom: '',
            dateTo: '',
        }),
        false
    );
    assert.equal(
        hasActiveBulletinFilters({
            searchTitle: 'Scholarship',
            selectedCategory: 'All',
            officialOnly: false,
            dateFrom: '',
            dateTo: '',
        }),
        true
    );

    assert.equal(
        hasActiveHallOfFameFilters({
            searchTitle: '',
            selectedDegree: 'All',
            dateFrom: '',
            dateTo: '',
        }),
        false
    );
    assert.equal(
        hasActiveHallOfFameFilters({
            searchTitle: '   ',
            selectedDegree: 'SEA',
            dateFrom: '',
            dateTo: '',
        }),
        true
    );
});
