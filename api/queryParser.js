export const numericFields = new Set([
    'batch', 'donationAmount', 'achievementTier', 'lat', 'lng', 'responses', 'readTimeMinutes', 'likes', 'eventsAttended', 'eventsCreated', 'bulletinsCreated', 'commentsWritten', 'achievements', 'donatedAmount', 'userConnections', 'boardRank', 'boardRating', 'examYear'
]);

export function snakeToCamel(str) {
    if (typeof str !== 'string') return str;
    return str.replace(/_([a-z0-9])/gi, (_, letter) => letter.toUpperCase());
}

const SUFFIX_OPERATORS = [
    { suffix: ':in', op: 'in' },
    { suffix: ':nin', op: 'notIn' },
    { suffix: ':notIn', op: 'notIn' },
    { suffix: ':not_in', op: 'notIn' },
    { suffix: ':gte', op: 'gte' },
    { suffix: ':gt', op: 'gt' },
    { suffix: ':lte', op: 'lte' },
    { suffix: ':lt', op: 'lt' },
    { suffix: ':ne', op: 'not' },
    { suffix: ':not', op: 'not' },
    { suffix: ':eq', op: 'equals' },
    { suffix: ':equals', op: 'equals' },
    { suffix: ':contains', op: 'contains' },
    { suffix: ':startsWith', op: 'startsWith' },
    { suffix: ':starts_with', op: 'startsWith' },
    { suffix: ':endsWith', op: 'endsWith' },
    { suffix: ':ends_with', op: 'endsWith' }
];

export function extractOperator(key) {
    for (const { suffix, op } of SUFFIX_OPERATORS) {
        if (key.endsWith(suffix)) {
            return {
                cleanKey: key.slice(0, -suffix.length),
                operator: op,
                rawSuffix: suffix
            };
        }
    }
    return { cleanKey: key, operator: null, rawSuffix: '' };
}

function parseSingleValue(field, val) {
    if (val === null || val === 'null') return null;
    if (val === 'true') return true;
    if (val === 'false') return false;
    if (numericFields.has(field) && !isNaN(val) && String(val).trim() !== '') {
        return Number(val);
    }
    return val;
}

function buildFieldCondition(field, operator, val) {
    if (operator === 'in' || operator === 'notIn') {
        const values = typeof val === 'string' ? val.split(',') : (Array.isArray(val) ? val : [val]);
        const mappedValues = values.map(v => parseSingleValue(field, v));
        return { [operator]: mappedValues };
    }

    const parsedVal = parseSingleValue(field, val);

    if (!operator || operator === 'equals') {
        return parsedVal;
    }

    if (operator === 'contains' || operator === 'startsWith' || operator === 'endsWith') {
        return { [operator]: String(val) };
    }

    return { [operator]: parsedVal };
}

function mapKeysAndOperators(obj, modelName) {
    if (Array.isArray(obj)) {
        return obj.map(item => mapKeysAndOperators(item, modelName));
    } else if (typeof obj === 'object' && obj !== null) {
        const mapped = {};
        for (const [key, value] of Object.entries(obj)) {
            let mappedKey;
            if (key === 'or') mappedKey = 'OR';
            else if (key === 'and') mappedKey = 'AND';
            else if (key === 'eq') mappedKey = 'equals';
            else if (key === 'ne') mappedKey = 'not';
            else if (key === 'lt') mappedKey = 'lt';
            else if (key === 'lte') mappedKey = 'lte';
            else if (key === 'gt') mappedKey = 'gt';
            else if (key === 'gte') mappedKey = 'gte';
            else if (key === 'in') mappedKey = 'in';
            else if (key === 'nin') mappedKey = 'notIn';
            else {
                mappedKey = snakeToCamel(key);
                if (modelName === 'user') {
                    if (mappedKey === 'userId') mappedKey = 'id';
                } else if (modelName === 'bulletin') {
                    if (mappedKey === 'profileId') mappedKey = 'authorId';
                    else if (mappedKey === 'contentStatus') mappedKey = 'status';
                    else if (mappedKey === 'bulletinCategory') mappedKey = 'category';
                } else if (modelName === 'comment' || modelName === 'bulletinLike') {
                    if (mappedKey === 'profileId') mappedKey = 'userId';
                } else if (modelName === 'event') {
                    if (mappedKey === 'eventStatus') mappedKey = 'status';
                    else if (mappedKey === 'eventCategory') mappedKey = 'category';
                    else if (mappedKey === 'userRsvps') mappedKey = 'rsvps';
                } else if (modelName === 'donation') {
                    if (mappedKey === 'donationStatus') mappedKey = 'status';
                } else if (modelName === 'accomplishment') {
                    if (mappedKey === 'accomplishmentStatus') mappedKey = 'status';
                    else if (mappedKey === 'accomplishmentCategory') mappedKey = 'category';
                } else if (modelName === 'hallOfFame') {
                    if (mappedKey === 'contentStatus') mappedKey = 'status';
                }
            }

            let nextModelName = modelName;
            if (modelName === 'user') {
                if (mappedKey === 'accomplishments') nextModelName = 'accomplishment';
            } else if (modelName === 'event') {
                if (mappedKey === 'status') nextModelName = 'eventStatus';
                else if (mappedKey === 'category') nextModelName = 'eventCategory';
                else if (mappedKey === 'rsvps') nextModelName = 'userRsvp';
            } else if (modelName === 'bulletin') {
                if (mappedKey === 'status') nextModelName = 'contentStatus';
                else if (mappedKey === 'category') nextModelName = 'bulletinCategory';
            } else if (modelName === 'donation') {
                if (mappedKey === 'status') nextModelName = 'donationStatus';
            } else if (modelName === 'accomplishment') {
                if (mappedKey === 'status') nextModelName = 'accomplishmentStatus';
                else if (mappedKey === 'category') nextModelName = 'accomplishmentCategory';
                else if (mappedKey === 'user') nextModelName = 'user';
                else if (mappedKey === 'admin') nextModelName = 'admin';
            } else if (modelName === 'hallOfFame') {
                if (mappedKey === 'status') nextModelName = 'contentStatus';
                else if (mappedKey === 'degree') nextModelName = 'degree';
            }

            let finalValue = value;
            if (numericFields.has(mappedKey) && typeof value === 'string' && !isNaN(value) && value.trim() !== '') {
                finalValue = Number(value);
            }

            mapped[mappedKey] = mapKeysAndOperators(finalValue, nextModelName);
        }
        return mapped;
    }
    return obj;
}

function mapFlatKey(key, modelName) {
    const { cleanKey, rawSuffix } = extractOperator(key);

    const parts = cleanKey.split('.');
    let currentModel = modelName;
    const mappedParts = parts.map(part => {
        let mappedPart = snakeToCamel(part);
        if (currentModel === 'user') {
            if (mappedPart === 'userId') mappedPart = 'id';
        } else if (currentModel === 'bulletin') {
            if (mappedPart === 'profileId') mappedPart = 'authorId';
            else if (mappedPart === 'contentStatus') mappedPart = 'status';
            else if (mappedPart === 'bulletinCategory') mappedPart = 'category';
        } else if (currentModel === 'comment' || currentModel === 'bulletinLike') {
            if (mappedPart === 'profileId') mappedPart = 'userId';
        } else if (currentModel === 'event') {
            if (mappedPart === 'eventStatus') mappedPart = 'status';
            else if (mappedPart === 'eventCategory') mappedPart = 'category';
            else if (mappedPart === 'userRsvps') mappedPart = 'rsvps';
        } else if (currentModel === 'donation') {
            if (mappedPart === 'donationStatus') mappedPart = 'status';
        } else if (currentModel === 'accomplishment') {
            if (mappedPart === 'accomplishmentStatus') mappedPart = 'status';
            else if (mappedPart === 'accomplishmentCategory') mappedPart = 'category';
        } else if (currentModel === 'hallOfFame') {
            if (mappedPart === 'contentStatus') mappedPart = 'status';
        }

        if (currentModel === 'user') {
            if (mappedPart === 'accomplishments') currentModel = 'accomplishment';
        } else if (currentModel === 'event') {
            if (mappedPart === 'status') currentModel = 'eventStatus';
            else if (mappedPart === 'category') currentModel = 'eventCategory';
            else if (mappedPart === 'rsvps') currentModel = 'userRsvp';
        } else if (currentModel === 'bulletin') {
            if (mappedPart === 'status') currentModel = 'contentStatus';
            else if (mappedPart === 'category') currentModel = 'bulletinCategory';
        } else if (currentModel === 'donation') {
            if (mappedPart === 'status') currentModel = 'donationStatus';
        } else if (currentModel === 'accomplishment') {
            if (mappedPart === 'status') currentModel = 'accomplishmentStatus';
            else if (mappedPart === 'category') currentModel = 'accomplishmentCategory';
            else if (mappedPart === 'user') currentModel = 'user';
            else if (mappedPart === 'admin') currentModel = 'admin';
        } else if (currentModel === 'hallOfFame') {
            if (mappedPart === 'status') currentModel = 'contentStatus';
            else if (mappedPart === 'degree') currentModel = 'degree';
        }

        return mappedPart;
    });

    return mappedParts.join('.') + rawSuffix;
}

const RANGE_OPERATORS = new Set(['gt', 'gte', 'lt', 'lte']);

function isRangeConditionObject(val) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
    const keys = Object.keys(val);
    return keys.length > 0 && keys.every(k => RANGE_OPERATORS.has(k));
}

function assignCondition(target, field, cond) {
    if (isRangeConditionObject(target[field]) && isRangeConditionObject(cond)) {
        target[field] = { ...target[field], ...cond };
    } else {
        target[field] = cond;
    }
}

export function parseWhere(query, modelName) {
    const where = {};

    // First handle standard json-server matching or other query keys
    for (let [key, val] of Object.entries(query)) {
        if (key.startsWith('_')) continue; // Skip pagination and internal keywords

        const mappedKey = mapFlatKey(key, modelName);
        const { cleanKey, operator } = extractOperator(mappedKey);

            if (cleanKey.includes('.')) {
                const parts = cleanKey.split('.');
                let current = where;
                for (let i = 0; i < parts.length - 1; i++) {
                    if (!current[parts[i]]) {
                        current[parts[i]] = { is: {} };
                    } else if (!current[parts[i]].is) {
                        current[parts[i]] = { is: current[parts[i]] };
                    }
                    current = current[parts[i]].is;
                }
                const lastPart = parts[parts.length - 1];
                assignCondition(current, lastPart, buildFieldCondition(lastPart, operator, val));
            } else {
                assignCondition(where, cleanKey, buildFieldCondition(cleanKey, operator, val));
            }
        }

        // Now handle complex queries (_where)
        if (query._where) {
            try {
                const parsedWhere = typeof query._where === 'string' ? JSON.parse(query._where) : query._where;
                const prismaWhere = mapKeysAndOperators(parsedWhere, modelName);

                // Merge deep objects properly or just assign if not overlapping
                // For Prisma, we usually push these into an AND array if there's already conditions
                if (Object.keys(where).length > 0) {
                    if (!where.AND) where.AND = [];
                    // Push existing conditions to AND
                    const existingConditions = { ...where };
                    delete existingConditions.AND;
                    where.AND.push(existingConditions);
                    where.AND.push(prismaWhere);

                    // Remove the top level keys that we just pushed to AND
                    for (const k of Object.keys(existingConditions)) {
                        delete where[k];
                    }
                } else {
                    Object.assign(where, prismaWhere);
                }
            } catch (e) {
                console.error("Invalid _where JSON:", e.message);
            }
        }

        return where;
    }

    export function parseSort(sortQuery, orderQuery) {
        if (!sortQuery) return undefined;

        const fields = typeof sortQuery === 'string' ? sortQuery.split(',') : (Array.isArray(sortQuery) ? sortQuery : [sortQuery]);
        const orders = typeof orderQuery === 'string'
            ? orderQuery.split(',').map((o) => o.trim().toLowerCase())
            : (Array.isArray(orderQuery) ? orderQuery.map((o) => String(o).trim().toLowerCase()) : []);
        const defaultOrder = orders.length === 1 && (orders[0] === 'asc' || orders[0] === 'desc') ? orders[0] : 'asc';
        const parsed = [];
        for (let idx = 0; idx < fields.length; idx++) {
            const field = fields[idx];
            if (typeof field !== 'string') continue;
            const positionalOrder = orders[idx];
            let direction = (positionalOrder === 'asc' || positionalOrder === 'desc') ? positionalOrder : defaultOrder;
            let key = field.trim();
            if (!key) continue;
            if (key.startsWith('-')) {
                direction = 'desc';
                key = key.substring(1).trim();
            }
            if (!key) continue;
            key = snakeToCamel(key);

            if (key.includes('.')) {
                const parts = key.split('.');
                let obj = {};
                let current = obj;
                for (let i = 0; i < parts.length - 1; i++) {
                    current[parts[i]] = {};
                    current = current[parts[i]];
                }
                current[parts[parts.length - 1]] = direction;
                parsed.push(obj);
            } else {
                parsed.push({ [key]: direction });
            }
        }
        return parsed.length > 0 ? parsed : undefined;
    }

const FTS5_RESERVED_OPERATORS = new Set(['AND', 'OR', 'NOT', 'NEAR']);

export function sanitizeFts5Query(raw, { maxLength = 150, maxTokens = 8 } = {}) {
    if (typeof raw !== 'string') return '';
    const truncated = raw.trim().slice(0, maxLength);
    if (!truncated) return '';

    const withoutNearProximity = truncated.replace(/\bNEAR\s*\/\s*\d+\b/gi, ' ');
    const cleaned = withoutNearProximity.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (!cleaned) return '';

    const tokens = cleaned
        .split(/\s+/)
        .filter((token) => token.length > 0 && !FTS5_RESERVED_OPERATORS.has(token))
        .slice(0, maxTokens);

    if (tokens.length === 0) return '';
    return tokens.map((token) => `"${token}"*`).join(' ');
}

export function buildFts5ColumnQuery(column, raw, options) {
    if (typeof column !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(column)) {
        return '';
    }
    const sanitized = sanitizeFts5Query(raw, options);
    if (!sanitized) return '';
    return `${column} : (${sanitized})`;
}
