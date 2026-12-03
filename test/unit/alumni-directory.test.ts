import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ALUMNI_DIRECTORY_FILTERS_KEY,
    CARD_ITEMS_PER_PAGE,
    COMPACT_ITEMS_PER_PAGE,
    DEFAULT_ALUMNI_DIRECTORY_FILTERS,
    getDirectoryItemsPerPage,
    sanitizeDirectoryFilters,
    readDirectoryFilters,
    writeDirectoryFilters,
    clearDirectoryFilters,
    buildDirectoryWhereClause,
    formatAlumniRoleCompany,
} from '../../src/app/pages/user/alumniDirectoryHelpers.ts';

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

test('getDirectoryItemsPerPage', () => {
    assert.equal(getDirectoryItemsPerPage('card'), CARD_ITEMS_PER_PAGE);
    assert.equal(getDirectoryItemsPerPage('compact'), COMPACT_ITEMS_PER_PAGE);
    assert.ok(COMPACT_ITEMS_PER_PAGE > CARD_ITEMS_PER_PAGE);
});

test('sanitizeDirectoryFilters', async (t) => {
    await t.test('returns defaults for invalid inputs and unknown viewMode', () => {
        assert.deepEqual(sanitizeDirectoryFilters(null), DEFAULT_ALUMNI_DIRECTORY_FILTERS);
        assert.deepEqual(sanitizeDirectoryFilters(undefined), DEFAULT_ALUMNI_DIRECTORY_FILTERS);
        assert.deepEqual(sanitizeDirectoryFilters([]), DEFAULT_ALUMNI_DIRECTORY_FILTERS);
        assert.deepEqual(
            sanitizeDirectoryFilters({
                name: 123,
                company: false,
                year: 2020,
                degreeId: null,
                viewMode: 'table',
            }),
            DEFAULT_ALUMNI_DIRECTORY_FILTERS
        );
    });

    await t.test('preserves valid fields including compact viewMode', () => {
        const input = {
            name: 'Maria',
            company: 'Acme Corp',
            year: '2020',
            degreeId: '10001',
            viewMode: 'compact' as const,
        };
        assert.deepEqual(sanitizeDirectoryFilters(input), input);
    });
});

test('readDirectoryFilters, writeDirectoryFilters, clearDirectoryFilters', async (t) => {
    await t.test('persists compact viewMode and removes key when reset to defaults', () => {
        const storage = createMemoryStorage();
        const compactState = {
            ...DEFAULT_ALUMNI_DIRECTORY_FILTERS,
            name: 'Juan',
            viewMode: 'compact' as const,
        };

        writeDirectoryFilters(compactState, storage);
        assert.deepEqual(readDirectoryFilters(storage), compactState);

        // Clearing search filters while keeping compact view still persists viewMode
        const compactOnly = {
            ...DEFAULT_ALUMNI_DIRECTORY_FILTERS,
            viewMode: 'compact' as const,
        };
        writeDirectoryFilters(compactOnly, storage);
        assert.deepEqual(readDirectoryFilters(storage), compactOnly);

        // Returning to full defaults removes storage entry
        writeDirectoryFilters(DEFAULT_ALUMNI_DIRECTORY_FILTERS, storage);
        assert.equal(storage.getItem(ALUMNI_DIRECTORY_FILTERS_KEY), null);
    });

    await t.test('handles malformed JSON and throwing storage safely', () => {
        const malformed = createMemoryStorage({
            [ALUMNI_DIRECTORY_FILTERS_KEY]: '{invalid-json',
        });
        assert.deepEqual(readDirectoryFilters(malformed), DEFAULT_ALUMNI_DIRECTORY_FILTERS);

        const throwing = createThrowingStorage();
        assert.deepEqual(readDirectoryFilters(throwing), DEFAULT_ALUMNI_DIRECTORY_FILTERS);
        assert.doesNotThrow(() =>
            writeDirectoryFilters(
                { ...DEFAULT_ALUMNI_DIRECTORY_FILTERS, viewMode: 'compact' },
                throwing
            )
        );
        assert.doesNotThrow(() => clearDirectoryFilters(throwing));
    });
});

test('buildDirectoryWhereClause', () => {
    assert.deepEqual(
        buildDirectoryWhereClause({
            name: '   ',
            company: '',
            year: '',
            degreeId: '',
        }),
        {
            user: { userStatus: { statusName: { notIn: ['Banned', 'Deactivated'] } } },
        }
    );

    assert.deepEqual(
        buildDirectoryWhereClause({
            name: '  Elena  ',
            company: '  Tech Co ',
            year: '2021',
            degreeId: '10002',
        }),
        {
            user: { userStatus: { statusName: { notIn: ['Banned', 'Deactivated'] } } },
            userName: { contains: 'Elena' },
            company: { contains: 'Tech Co' },
            batch: 2021,
            degreeId: '10002',
        }
    );

    assert.deepEqual(
        buildDirectoryWhereClause({
            name: '',
            company: '',
            year: 'not-a-year',
            degreeId: '',
        }),
        {
            user: { userStatus: { statusName: { notIn: ['Banned', 'Deactivated'] } } },
        }
    );
});

test('formatAlumniRoleCompany', () => {
    assert.equal(formatAlumniRoleCompany('Software Engineer', 'Acme'), 'Software Engineer at Acme');
    assert.equal(formatAlumniRoleCompany('Civil Engineer', ''), 'Civil Engineer');
    assert.equal(formatAlumniRoleCompany('', 'USJ-R'), 'USJ-R');
    assert.equal(formatAlumniRoleCompany('  ', null), '');
});
