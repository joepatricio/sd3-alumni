import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
    Award,
    Trophy,
    Calendar,
    Loader2
} from 'lucide-react';
import { Button } from '@components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { LazyImage } from '@components/user/LazyImage';
import { DepartmentLogo } from '@components/user/DepartmentLogo';
import { FeedSidebarFilters } from '@components/user/FeedSidebarFilters';
import {
    FEED_FILTER_STORAGE_KEYS,
    DEFAULT_HALL_OF_FAME_FILTERS,
    sanitizeHallOfFameFilters,
    readFeedFilters,
    writeFeedFilters,
    clearFeedFilters,
    buildHallOfFameWhereClause,
    hasActiveHallOfFameFilters,
    type FeedViewMode,
} from '@components/user/feedFilterHelpers';
import { api, unwrapListResponse, type DegreeData, type HallOfFameData } from '@/app/views/api';
import { useAuth } from '@/app/views/auth';
import { formatDate, getDegreeBadgeClass } from '@/app/views/formatters';

const ARTICLE_ITEMS_PER_PAGE = 5;
const HEADLINE_ITEMS_PER_PAGE = 10;

export function HallOfFame() {
    const [storedFilters] = useState(() =>
        readFeedFilters(FEED_FILTER_STORAGE_KEYS.hallOfFame, sanitizeHallOfFameFilters)
    );
    const [viewMode, setViewMode] = useState<FeedViewMode>(storedFilters.viewMode);
    const [searchTitle, setSearchTitle] = useState<string>(storedFilters.searchTitle);
    const [debouncedSearchTitle, setDebouncedSearchTitle] = useState<string>(storedFilters.searchTitle);
    const [selectedDegree, setSelectedDegree] = useState<string>(storedFilters.selectedDegree);
    const [dateFrom, setDateFrom] = useState<string>(storedFilters.dateFrom);
    const [dateTo, setDateTo] = useState<string>(storedFilters.dateTo);
    const [visibleCount, setVisibleCount] = useState(() =>
        storedFilters.viewMode === 'headline' ? HEADLINE_ITEMS_PER_PAGE : ARTICLE_ITEMS_PER_PAGE
    );

    const { session, isLoading: authLoading, isRestricted } = useAuth();
    const [entries, setEntries] = useState<HallOfFameData[]>([]);
    const [totalEntries, setTotalEntries] = useState(0);
    const [degrees, setDegrees] = useState<DegreeData[]>([]);
    const [currentUserStatus, setCurrentUserStatus] = useState<string>('');
    const [loading, setLoading] = useState(true);

    const ITEMS_PER_PAGE = viewMode === 'article' ? ARTICLE_ITEMS_PER_PAGE : HEADLINE_ITEMS_PER_PAGE;

    useEffect(() => {
        if (searchTitle === debouncedSearchTitle) return;
        const timer = window.setTimeout(() => {
            setDebouncedSearchTitle(searchTitle);
            setVisibleCount(ITEMS_PER_PAGE);
        }, 220);
        return () => window.clearTimeout(timer);
    }, [searchTitle, debouncedSearchTitle, ITEMS_PER_PAGE]);

    useEffect(() => {
        writeFeedFilters(
            FEED_FILTER_STORAGE_KEYS.hallOfFame,
            {
                viewMode,
                searchTitle,
                selectedDegree,
                dateFrom,
                dateTo,
            },
            DEFAULT_HALL_OF_FAME_FILTERS
        );
    }, [viewMode, searchTitle, selectedDegree, dateFrom, dateTo]);

    const clearFilters = () => {
        setSearchTitle('');
        setDebouncedSearchTitle('');
        setSelectedDegree('All');
        setDateFrom('');
        setDateTo('');
        setVisibleCount(ITEMS_PER_PAGE);
        clearFeedFilters(FEED_FILTER_STORAGE_KEYS.hallOfFame);
    };

    useEffect(() => {
        let cancelled = false;
        api.get('/degrees')
            .then(res => {
                if (cancelled) return;
                const { items } = unwrapListResponse<DegreeData>(res);
                if (items.length > 0) {
                    setDegrees(items);
                }
            })
            .catch(err => console.error('Failed to fetch degrees:', err));
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        setCurrentUserStatus('');
        if (!session?.userId) {
            return;
        }
        let cancelled = false;
        api.get(`/users/${session.userId}`, { params: { _include: 'userStatus' } })
            .then(res => {
                if (cancelled) return;
                setCurrentUserStatus(res.data?.userStatus?.statusName || '');
            })
            .catch(err => {
                if (!cancelled) {
                    setCurrentUserStatus('');
                    console.error('Failed to fetch user status:', err);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [session?.userId]);

    useEffect(() => {
        let cancelled = false;
        const fetchEntries = async () => {
            setLoading(true);
            try {
                const whereClause = buildHallOfFameWhereClause({
                    searchTitle: debouncedSearchTitle,
                    selectedDegree,
                    dateFrom,
                    dateTo,
                });

                const res = await api.get('/hallOfFame', {
                    params: {
                        _limit: visibleCount,
                        _sort: '-createdAt',
                        _where: JSON.stringify(whereClause),
                        _include: 'status,degree',
                    },
                });

                if (cancelled) return;

                const { items, total } = unwrapListResponse<HallOfFameData>(res);
                setEntries(items);
                setTotalEntries(total);
            } catch (err) {
                if (!cancelled) {
                    console.error('Failed to fetch Hall of Fame entries:', err);
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };
        fetchEntries();
        return () => {
            cancelled = true;
        };
    }, [visibleCount, selectedDegree, dateFrom, dateTo, debouncedSearchTitle]);

    const hasActiveFilters = hasActiveHallOfFameFilters({
        searchTitle,
        selectedDegree,
        dateFrom,
        dateTo,
    });

    const canSubmitAccomplishment =
        !authLoading &&
        !isRestricted &&
        (!session?.userId || currentUserStatus === 'Regular' || currentUserStatus === 'Official');

    return (
        <div className="min-h-screen bg-gray-50">
            {/* Header */}
            <div>
                <div className="max-w-6xl mx-auto px-4 md:px-8 py-8">
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div className="min-w-0">
                            <h1 className="text-3xl font-bold mb-2">Hall of Fame</h1>
                            <p className="text-gray-600">
                                Celebrating the distinguished achievements and milestones of USJ-R School of
                                Engineering &amp; Architecture alumni.
                            </p>
                        </div>
                        {canSubmitAccomplishment && (
                            <Link
                                to="/accomplishments"
                                state={{ from: '/hall-of-fame' }}
                                className="flex items-center justify-center gap-2 bg-brand-primary text-white px-5 py-2.5 rounded-lg hover:bg-brand-primary-hover transition-colors font-semibold text-sm shrink-0"
                            >
                                <Award className="w-4 h-4" />
                                <span>Submit Accomplishment</span>
                            </Link>
                        )}
                    </div>
                </div>
            </div>

            <div className="max-w-6xl mx-auto px-4 md:px-8 py-8">
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
                    {/* Sidebar - Filters */}
                    <FeedSidebarFilters
                        searchTitle={searchTitle}
                        onSearchTitleChange={(val) => {
                            setSearchTitle(val);
                        }}
                        onSearchSubmit={() => {
                            if (searchTitle !== debouncedSearchTitle) {
                                setDebouncedSearchTitle(searchTitle);
                                setVisibleCount(ITEMS_PER_PAGE);
                            }
                        }}
                        viewMode={viewMode}
                        onViewModeChange={(mode) => {
                            setViewMode(mode);
                            setVisibleCount(mode === 'headline' ? HEADLINE_ITEMS_PER_PAGE : ARTICLE_ITEMS_PER_PAGE);
                        }}
                        dateFrom={dateFrom}
                        dateTo={dateTo}
                        onDateFromChange={(val) => {
                            setDateFrom(val);
                            setVisibleCount(ITEMS_PER_PAGE);
                        }}
                        onDateToChange={(val) => {
                            setDateTo(val);
                            setVisibleCount(ITEMS_PER_PAGE);
                        }}
                        hasActiveFilters={hasActiveFilters}
                        onClearFilters={clearFilters}
                    >
                        {/* Degree Program Filter */}
                        <div className="mb-6 pb-6 border-b border-gray-200">
                            <h3 className="font-bold mb-3 text-sm uppercase tracking-wide text-gray-700">
                                Degree Program
                            </h3>
                            <Select
                                value={selectedDegree}
                                onValueChange={(val) => {
                                    setSelectedDegree(val);
                                    setVisibleCount(ITEMS_PER_PAGE);
                                }}
                            >
                                <SelectTrigger className="w-full bg-white text-sm" aria-label="Degree Program">
                                    <SelectValue placeholder="All Programs" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="All">All Programs</SelectItem>
                                    <SelectItem value="SEA">SEA only</SelectItem>
                                    {degrees.map((degree) => (
                                        <SelectItem key={degree.id} value={degree.degreeAbbr}>
                                            {degree.degreeName} ({degree.degreeAbbr})
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    </FeedSidebarFilters>

                    {/* Main Content */}
                    <div className="lg:col-span-3">
                        {loading ? (
                            <div className="py-20 flex flex-col items-center justify-center">
                                <Loader2 className="w-12 h-12 text-brand-primary animate-spin mb-4" />
                                <p className="text-gray-500">Loading Hall of Fame entries...</p>
                            </div>
                        ) : (
                            <div className="space-y-6">
                                {entries.map((item) => {
                                    const degreeLabel = item.degree?.degreeAbbr || 'SEA';
                                    return (
                                        <div
                                            key={item.id}
                                            className="bg-white rounded-lg shadow-md overflow-hidden hover:shadow-lg transition-shadow relative group"
                                        >
                                            {viewMode === 'article' ? (
                                                /* Article View */
                                                <>
                                                    {item.bannerImage && (
                                                        <Link to={`/hall-of-fame/${item.id}`} className="block w-full h-64 overflow-hidden group">
                                                            <LazyImage
                                                                src={item.bannerImage}
                                                                alt={item.title}
                                                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                                            />
                                                        </Link>
                                                    )}
                                                    <div className="p-6">
                                                        <div className="flex items-center gap-3 mb-4 flex-wrap">
                                                            <div className="flex items-center gap-2">
                                                                <DepartmentLogo
                                                                    degreeAbbr={null}
                                                                    alt="SEA Alumni Association Admins"
                                                                    className="w-8 h-8 rounded-full object-contain bg-white border border-gray-100 p-0.5 shrink-0"
                                                                />
                                                                <span className="text-sm text-gray-600 font-medium">
                                                                    SEA Alumni Association Admins
                                                                </span>
                                                            </div>
                                                            <span className="text-gray-400">•</span>
                                                            <div className="flex items-center gap-1 text-sm text-gray-500">
                                                                <Calendar className="w-4 h-4" />
                                                                <span>{formatDate(item.createdAt, 'long')}</span>
                                                            </div>
                                                            <span className="text-gray-400">•</span>
                                                            <span className={`px-2.5 py-0.5 rounded-md border text-xs font-semibold shadow-xs ${getDegreeBadgeClass(degreeLabel)}`}>
                                                                {degreeLabel}
                                                            </span>
                                                        </div>
                                                        <Link
                                                            to={`/hall-of-fame/${item.id}`}
                                                            className="block group before:absolute before:inset-0 before:z-0"
                                                        >
                                                            <h2 className="text-2xl font-bold mb-3 group-hover:text-brand-primary transition-colors">
                                                                {item.title}
                                                            </h2>
                                                            <p className="text-gray-700 leading-relaxed line-clamp-3">
                                                                {item.content}
                                                            </p>
                                                        </Link>
                                                    </div>
                                                </>
                                            ) : (
                                                /* Headline View */
                                                <div className="p-6 flex gap-4">
                                                    <div className="flex-shrink-0">
                                                        <DepartmentLogo
                                                            degreeAbbr={item.degree?.degreeAbbr}
                                                            alt={`${degreeLabel} logo`}
                                                            className="w-16 h-16 rounded-full object-contain bg-white border border-gray-100 p-1 shrink-0"
                                                        />
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <Link
                                                            to={`/hall-of-fame/${item.id}`}
                                                            className="block group before:absolute before:inset-0 before:z-0"
                                                        >
                                                            <h2 className="text-xl font-bold mb-2 group-hover:text-brand-primary transition-colors">
                                                                {item.title}
                                                            </h2>
                                                        </Link>
                                                        <div className="flex items-center gap-2 mb-3 text-sm text-gray-600 flex-wrap">
                                                            <span className="font-medium">
                                                                SEA Alumni Association Admins
                                                            </span>
                                                            <span>•</span>
                                                            <div className="flex items-center gap-1 text-gray-500">
                                                                <Calendar className="w-3.5 h-3.5" />
                                                                <span>{formatDate(item.createdAt, 'long')}</span>
                                                            </div>
                                                            <span>•</span>
                                                            <span className={`px-2 py-0.5 rounded-md border text-xs font-semibold shadow-xs ${getDegreeBadgeClass(degreeLabel)}`}>
                                                                {degreeLabel}
                                                            </span>
                                                        </div>
                                                        <p className="text-gray-700 line-clamp-2">
                                                            {item.content}
                                                        </p>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Pagination */}
                        {!loading && entries.length < totalEntries && (
                            <div className="flex justify-center items-center gap-4 mt-8 mb-4">
                                <Button
                                    variant="outline"
                                    onClick={() => setVisibleCount(prev => prev + ITEMS_PER_PAGE)}
                                    className="px-8"
                                >
                                    Load More
                                </Button>
                            </div>
                        )}

                        {!loading && entries.length === 0 && (
                            <div className="bg-white rounded-lg shadow-md p-12 text-center">
                                <Trophy className="w-16 h-16 text-gray-300 mx-auto mb-4" />
                                <h3 className="text-xl font-bold mb-2 text-gray-700">
                                    No Hall of Fame Entries Found
                                </h3>
                                <p className="text-gray-600 mb-4">
                                    Try adjusting your filters to see more results.
                                </p>
                                {hasActiveFilters && (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={clearFilters}
                                        className="text-brand-primary border-brand-primary/30 hover:bg-brand-primary/10 hover:text-brand-primary text-xs font-medium"
                                    >
                                        Clear all filters
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
