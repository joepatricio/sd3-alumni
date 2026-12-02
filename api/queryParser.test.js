import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhere, parseSort, sanitizeFts5Query, buildFts5ColumnQuery } from './queryParser.js';

test('parseSort', async (t) => {
    await t.test('handles a single ascending field', () => {
        const result = parseSort('name');
        assert.deepEqual(result, [{ name: 'asc' }]);
    });

    await t.test('handles a single descending field', () => {
        const result = parseSort('-age');
        assert.deepEqual(result, [{ age: 'desc' }]);
    });

        await t.test('handles multiple fields with mixed directions and converts snake_case to camelCase', () => {
            const result = parseSort('-achievement_tier,id');
            assert.deepEqual(result, [{ achievementTier: 'desc' }, { id: 'asc' }]);
        });

        await t.test('returns undefined when no sort provided', () => {
            const result = parseSort(undefined);
            assert.equal(result, undefined);
        });

        await t.test('ignores non-string or empty sort entries safely without throwing', () => {
            assert.equal(parseSort([{ title: 'asc' }]), undefined);
            assert.equal(parseSort({ title: 'asc' }), undefined);
            assert.equal(parseSort('-'), undefined);
            assert.deepEqual(parseSort(['-created_at', { evil: 'asc' }, '']), [{ createdAt: 'desc' }]);
        });

        await t.test('supports optional _order parameter alongside _sort', () => {
            assert.deepEqual(parseSort('title', 'desc'), [{ title: 'desc' }]);
            assert.deepEqual(parseSort('title', 'DESC'), [{ title: 'desc' }]);
            assert.deepEqual(parseSort('status.status_name,created_at', 'asc,desc'), [
                { status: { statusName: 'asc' } },
                { createdAt: 'desc' }
            ]);
            assert.deepEqual(parseSort('-title', 'asc'), [{ title: 'desc' }]);
        });
    });

    test('parseWhere', async (t) => {
        await t.test('handles basic key-value query parameters', () => {
            const query = { name: 'Alice', age: '30' };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, { name: 'Alice', age: '30' }); // age is not in numericFields so it stays string
        });

        await t.test('handles numeric fields coercion', () => {
            const query = { batch: '2023', name: 'Alice' };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, { batch: 2023, name: 'Alice' });
        });

        await t.test('ignores pagination fields', () => {
            const query = { _page: '1', _limit: '10', name: 'Alice' };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, { name: 'Alice' });
        });

        await t.test('handles :in syntax', () => {
            const query = { 'batch:in': '2022,2023' };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, { batch: { in: [2022, 2023] } });
        });

        await t.test('handles flat comparison operators (:gt, :gte, :lt, :lte, :ne, :eq)', () => {
            const query = {
                'achievementTier:gt': '1',
                'batch:gte': '2020',
                'readTimeMinutes:lt': '10',
                'status:ne': 'Banned',
                'achievementTier:eq': '2'
            };
            const result = parseWhere(query, 'achievement');
            assert.deepEqual(result, {
                achievementTier: 2, // :eq produces exact match
                batch: { gte: 2020 },
                readTimeMinutes: { lt: 10 },
                status: { not: 'Banned' }
            });
            // Test single gt specifically with coercion
            const gtResult = parseWhere({ 'achievementTier:gt': '1' }, 'achievement');
            assert.deepEqual(gtResult, { achievementTier: { gt: 1 } });
        });

        await t.test('handles flat pattern matching operators (:contains, :startsWith, :endsWith)', () => {
            const query = {
                'achievementTitle:contains': 'Club',
                'achievementTitle:startsWith': 'Philanthropist',
                'achievementTitle:endsWith': 'I'
            };
            const result = parseWhere(query, 'achievement');
            assert.deepEqual(result, {
                achievementTitle: { endsWith: 'I' } // last write to same key
            });

            assert.deepEqual(
                parseWhere({ 'achievementTitle:contains': 'Club' }, 'achievement'),
                { achievementTitle: { contains: 'Club' } }
            );
            assert.deepEqual(
                parseWhere({ 'achievementTitle:startsWith': 'Philanthropist' }, 'achievement'),
                { achievementTitle: { startsWith: 'Philanthropist' } }
            );
            assert.deepEqual(
                parseWhere({ 'achievementTitle:endsWith': 'I' }, 'achievement'),
                { achievementTitle: { endsWith: 'I' } }
            );
        });

        await t.test('handles snake_case keys in flat parameters and maps to camelCase', () => {
            const query = {
                'achievement_tier:gt': '1',
                'achievement_title:contains': 'Club'
            };
            const result = parseWhere(query, 'achievement');
            assert.deepEqual(result, {
                achievementTier: { gt: 1 },
                achievementTitle: { contains: 'Club' }
            });
        });

        await t.test('handles simple _where JSON', () => {
            const query = { _where: JSON.stringify({ name: 'Alice' }) };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, { name: 'Alice' });
        });

        await t.test('handles _where with mapped operators', () => {
            const query = {
                _where: JSON.stringify({
                    or: [
                        { achievementTier: { gt: 1 } },
                        { batch: { in: [2022, 2023] } }
                    ]
                })
            };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, {
                OR: [
                    { achievementTier: { gt: 1 } },
                { batch: { in: [2022, 2023] } }
                ]
            });
        });

        await t.test('handles JSON server operators mapping in _where', () => {
            const query = {
                _where: JSON.stringify({
                    and: [
                        { name: { eq: 'Alice' } },
                        { role: { ne: 'Admin' } },
                        { status: { nin: ['Banned'] } }
                    ]
                })
            };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, {
                AND: [
                    { name: { equals: 'Alice' } },
                    { role: { not: 'Admin' } },
                    { status: { notIn: ['Banned'] } }
                ]
            });
        });

        await t.test('handles snake_case fields inside _where JSON', () => {
            const query = {
                _where: JSON.stringify({
                    achievement_tier: { gt: 1 },
                    achievement_title: { contains: 'Club' }
                })
            };
            const result = parseWhere(query, 'achievement');
            assert.deepEqual(result, {
                achievementTier: { gt: 1 },
                achievementTitle: { contains: 'Club' }
            });
        });

        await t.test('combines standard query with _where using AND array', () => {
            const query = {
                batch: '2023',
                _where: JSON.stringify({
                    or: [
                        { name: 'Alice' },
                        { name: 'Bob' }
                    ]
                })
            };
            const result = parseWhere(query, 'user');
            assert.deepEqual(result, {
                AND: [
                    { batch: 2023 },
                    { OR: [{ name: 'Alice' }, { name: 'Bob' }] }
                ]
            });
        });

        await t.test('handles event model key mappings for flat keys and _where', () => {
            const query = {
                'eventStatus.statusName': 'Approved',
                _where: JSON.stringify({
                    eventStatus: { statusName: 'Approved' },
                    eventDate: { gte: '2026-06-26T00:00:00.000Z' }
                })
            };
            const result = parseWhere(query, 'event');
            assert.deepEqual(result, {
                AND: [
                    { status: { is: { statusName: 'Approved' } } },
                    {
                        status: { statusName: 'Approved' },
                        eventDate: { gte: '2026-06-26T00:00:00.000Z' }
                    }
                ]
            });
        });

        await t.test('handles hallOfFame relation aliases for flat keys and _where (including snake_case)', () => {
            assert.deepEqual(
                parseWhere({ 'contentStatus.statusName': 'Approved', 'degree.degree_abbr': 'BSCpE' }, 'hallOfFame'),
                {
                    status: { is: { statusName: 'Approved' } },
                    degree: { is: { degreeAbbr: 'BSCpE' } }
                }
            );

            assert.deepEqual(
                parseWhere({
                    _where: JSON.stringify({
                        contentStatus: { statusName: 'Approved' },
                        degree: { degreeAbbr: 'BSCE' }
                    })
                }, 'hallOfFame'),
                {
                    status: { statusName: 'Approved' },
                    degree: { degreeAbbr: 'BSCE' }
                }
            );

            assert.deepEqual(
                parseWhere({
                    _where: JSON.stringify({
                        content_status: { status_name: 'Flagged' }
                    })
                }, 'hallOfFame'),
                {
                    status: { statusName: 'Flagged' }
                }
            );
        });

        await t.test('handles null coercion for SEA only degreeId without altering string pattern searches', () => {
            assert.deepEqual(
                parseWhere({ _where: JSON.stringify({ degreeId: null }) }, 'hallOfFame'),
                { degreeId: null }
            );
            assert.deepEqual(
                parseWhere({ degreeId: 'null' }, 'hallOfFame'),
                { degreeId: null }
            );
            assert.deepEqual(
                parseWhere({ 'degreeId:ne': 'null' }, 'hallOfFame'),
                { degreeId: { not: null } }
            );
            assert.deepEqual(
                parseWhere({ 'title:contains': 'null' }, 'hallOfFame'),
                { title: { contains: 'null' } }
            );
        });

        await t.test('handles createdAt gte/lte range merging and title contains in _where and flat queries', () => {
            assert.deepEqual(
                parseWhere({
                    _where: JSON.stringify({
                        createdAt: { gte: '2026-01-01T00:00:00.000Z', lte: '2026-12-31T23:59:59.999Z' },
                        title: { contains: 'Board' }
                    })
                }, 'hallOfFame'),
                {
                    createdAt: { gte: '2026-01-01T00:00:00.000Z', lte: '2026-12-31T23:59:59.999Z' },
                    title: { contains: 'Board' }
                }
            );

            assert.deepEqual(
                parseWhere({
                    'createdAt:gte': '2026-01-01T00:00:00.000Z',
                    'createdAt:lte': '2026-12-31T23:59:59.999Z',
                    'title:contains': 'Board'
                }, 'hallOfFame'),
                {
                    createdAt: { gte: '2026-01-01T00:00:00.000Z', lte: '2026-12-31T23:59:59.999Z' },
                    title: { contains: 'Board' }
                }
            );
        });

        await t.test('preserves null for numeric readTimeMinutes instead of coercing to 0', () => {
            assert.deepEqual(
                parseWhere({ readTimeMinutes: null }, 'hallOfFame'),
                { readTimeMinutes: null }
            );
            assert.deepEqual(
                parseWhere({ readTimeMinutes: 'null' }, 'hallOfFame'),
                { readTimeMinutes: null }
            );
        });
    });

test('sanitizeFts5Query & buildFts5ColumnQuery', async (t) => {
    await t.test('returns empty string for empty, whitespace, non-string, punctuation-only, or operator-only input', () => {
        assert.equal(sanitizeFts5Query(''), '');
        assert.equal(sanitizeFts5Query('   \t\n  '), '');
        assert.equal(sanitizeFts5Query(null), '');
        assert.equal(sanitizeFts5Query(undefined), '');
        assert.equal(sanitizeFts5Query(123), '');
        assert.equal(sanitizeFts5Query('*** "" () ^ : -- !@#$%'), '');
        assert.equal(sanitizeFts5Query('AND OR NOT NEAR'), '');
        assert.equal(sanitizeFts5Query('OR NOT NEAR/5'), '');
        assert.equal(buildFts5ColumnQuery('content', '*** "" ()'), '');
        assert.equal(buildFts5ColumnQuery('invalid-col', 'robotics'), '');
    });

    await t.test('strips FTS5 syntax operators and wraps surviving tokens for safe prefix matching', () => {
        assert.equal(sanitizeFts5Query('"test" OR * (foo)'), '"test"* "foo"*');
        assert.equal(sanitizeFts5Query('board AND exam NOT failed NEAR/3 cebu'), '"board"* "exam"* "failed"* "cebu"*');
        assert.equal(sanitizeFts5Query('a'), '"a"*');
        assert.equal(sanitizeFts5Query('Peña-2026:title'), '"Peña"* "2026"* "title"*');
        assert.equal(buildFts5ColumnQuery('content', '"test" OR * (foo)'), 'content : ("test"* "foo"*)');
    });

    await t.test('caps token count at 8 and truncates inputs longer than 150 characters', () => {
        const twelveWords = 'w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12';
        assert.equal(
            sanitizeFts5Query(twelveWords),
            '"w1"* "w2"* "w3"* "w4"* "w5"* "w6"* "w7"* "w8"*'
        );

        const longInput = 'a'.repeat(250);
        const sanitizedLong = sanitizeFts5Query(longInput);
        assert.equal(sanitizedLong, `"${'a'.repeat(150)}"*`);
    });
});
