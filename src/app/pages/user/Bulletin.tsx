import { useState, useEffect, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import {
    Plus,
    FileText,
    Calendar,
    Loader2
} from 'lucide-react';
import { Button } from '@components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { LazyImage } from '@components/user/LazyImage';
import { FeedSidebarFilters } from '@components/user/FeedSidebarFilters';
import {
    FEED_FILTER_STORAGE_KEYS,
    DEFAULT_BULLETIN_FILTERS,
    sanitizeBulletinFilters,
    readFeedFilters,
    writeFeedFilters,
    clearFeedFilters,
    buildBulletinWhereClause,
    hasActiveBulletinFilters,
    type FeedViewMode,
} from '@components/user/feedFilterHelpers';
import { api, unwrapListResponse, type BulletinData, type ProfileData } from '@/app/views/api';
import { useAuth } from '@/app/views/auth';
import { formatDate, getCategoryColor } from '@/app/views/formatters';

const loadCreateBulletinModal = () => import('@components/user/CreateBulletinModal').then(m => ({ default: m.CreateBulletinModal }));
const CreateBulletinModal = lazy(loadCreateBulletinModal);

const ARTICLE_ITEMS_PER_PAGE = 5;
const HEADLINE_ITEMS_PER_PAGE = 10;

export function Bulletin() {
    const [storedFilters] = useState(() =>
        readFeedFilters(FEED_FILTER_STORAGE_KEYS.bulletin, sanitizeBulletinFilters)
    );
    const [viewMode, setViewMode] = useState<FeedViewMode>(storedFilters.viewMode);
    const [searchTitle, setSearchTitle] = useState<string>(storedFilters.searchTitle);
    const [debouncedSearchTitle, setDebouncedSearchTitle] = useState<string>(storedFilters.searchTitle);
    const [officialOnly, setOfficialOnly] = useState<boolean>(storedFilters.officialOnly);
    const [dateFrom, setDateFrom] = useState<string>(storedFilters.dateFrom);
    const [dateTo, setDateTo] = useState<string>(storedFilters.dateTo);
    const [visibleCount, setVisibleCount] = useState(() =>
        storedFilters.viewMode === 'headline' ? HEADLINE_ITEMS_PER_PAGE : ARTICLE_ITEMS_PER_PAGE
    );

    const { session } = useAuth();
    const [bulletins, setBulletins] = useState<BulletinData[]>([]);
    const [totalBulletins, setTotalBulletins] = useState(0);
    const [profilesMap, setProfilesMap] = useState<Record<string, ProfileData>>({});
    const [currentUserStatus, setCurrentUserStatus] = useState<string>('');
    const [loading, setLoading] = useState(true);

    const [selectedCategory, setSelectedCategory] = useState<string>(storedFilters.selectedCategory);
    const [categories, setCategories] = useState<{ id: string; bulletinCategoryName: string }[]>([]);
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [isCreateLoading, setIsCreateLoading] = useState(false);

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
            FEED_FILTER_STORAGE_KEYS.bulletin,
            {
                viewMode,
                searchTitle,
                selectedCategory,
                officialOnly,
                dateFrom,
                dateTo,
            },
            DEFAULT_BULLETIN_FILTERS
        );
    }, [viewMode, searchTitle, selectedCategory, officialOnly, dateFrom, dateTo]);

    const clearFilters = () => {
        setSearchTitle('');
        setDebouncedSearchTitle('');
        setSelectedCategory('All');
        setOfficialOnly(false);
        setDateFrom('');
        setDateTo('');
        setVisibleCount(ITEMS_PER_PAGE);
        clearFeedFilters(FEED_FILTER_STORAGE_KEYS.bulletin);
    };

    const handleCreateBulletinClick = async () => {
        if (isCreateLoading || isCreateOpen) return;
        setIsCreateLoading(true);
        try {
            await loadCreateBulletinModal();
            setIsCreateOpen(true);
        } catch (error) {
            console.error("Failed to load create bulletin modal:", error);
        } finally {
            setIsCreateLoading(false);
        }
    };

    useEffect(() => {
        api.get('/bulletinCategories')
            .then(res => {
                const fetched = Array.isArray(res.data) ? res.data : (res.data?.data || []);
                if (fetched.length > 0) {
                    setCategories(fetched);
                }
            })
            .catch(err => console.error('Failed to fetch bulletin categories:', err));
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
                    console.error("Failed to fetch user status:", err);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [session?.userId]);

    useEffect(() => {
        let cancelled = false;
        const fetchData = async () => {
            setLoading(true);
            try {
                const whereClause = buildBulletinWhereClause({
                    searchTitle: debouncedSearchTitle,
                    selectedCategory,
                    officialOnly,
                    dateFrom,
                    dateTo,
                });

                const bRes = await api.get('/bulletins', {
                    params: {
                        _limit: visibleCount,
                        _sort: '-bulletinDate',
                        _where: JSON.stringify(whereClause),
                        _include: 'status,author,category'
                    }
                });

                if (cancelled) return;

                const { items: bData, total } = unwrapListResponse<BulletinData>(bRes);
                setBulletins(bData);
                setTotalBulletins(total);

                const pMap: Record<string, ProfileData> = {};
                (bData || []).forEach((b: BulletinData) => {
                    const prof = b.profile || b.author?.profile;
                    if (prof) pMap[b.authorId] = prof;
                });
                setProfilesMap(pMap);
            } catch (err) {
                if (!cancelled) {
                    console.error("Failed to fetch bulletins:", err);
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };
        fetchData();
        return () => {
            cancelled = true;
        };
    }, [visibleCount, officialOnly, dateFrom, dateTo, selectedCategory, debouncedSearchTitle]);

    const hasActiveFilters = hasActiveBulletinFilters({
        searchTitle,
        selectedCategory,
        officialOnly,
        dateFrom,
        dateTo,
    });

    const paginatedItems = bulletins;

    return (
        <div className="min-h-screen bg-gray-50">
            {/* Header */}
            <div className="">
                <div className="max-w-6xl mx-auto px-4 md:px-8 py-8">
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div>
                            <h1 className="text-3xl font-bold mb-2">Alumni Bulletin</h1>
                            <p className="text-gray-600">
                                Stay updated with the latest news and announcements from the
                                USJ-R alumni community
                            </p>
                        </div>
                        {(currentUserStatus === 'Regular' || currentUserStatus === 'Official') && (
                            <button
                                disabled={isCreateLoading || isCreateOpen}
                                onMouseEnter={loadCreateBulletinModal}
                                onFocus={loadCreateBulletinModal}
                                onClick={handleCreateBulletinClick}
                                className="flex items-center justify-center gap-2 bg-brand-primary text-white px-6 py-3 rounded-lg hover:bg-brand-primary-hover transition-colors font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                                {isCreateLoading ? (
                                    <>
                                        <Loader2 className="w-5 h-5 animate-spin" />
                                        <span>Loading...</span>
                                    </>
                                ) : (
                                    <>
                                        <Plus className="w-5 h-5" />
                                        <span>Create Bulletin</span>
                                    </>
                                )}
                            </button>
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
                        {/* Category Filter */}
                        <div className="mb-6 pb-6 border-b border-gray-200">
                            <h3 className="font-bold mb-3 text-sm uppercase tracking-wide text-gray-700">
                                Category
                            </h3>
                            <Select value={selectedCategory} onValueChange={(val) => { setSelectedCategory(val); setVisibleCount(ITEMS_PER_PAGE); }}>
                                <SelectTrigger className="w-full bg-white text-sm">
                                    <SelectValue placeholder="All Categories" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="All">All Categories</SelectItem>
                                    {categories.map((cat) => (
                                        <SelectItem key={cat.id || cat.bulletinCategoryName} value={cat.bulletinCategoryName}>
                                            {cat.bulletinCategoryName}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        {/* Scope Filter */}
                        <div className="mb-6 pb-6 border-b border-gray-200">
                            <h3 className="font-bold mb-3 text-sm uppercase tracking-wide text-gray-700">
                                Scope
                            </h3>
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={officialOnly}
                                    onChange={(e) => { setOfficialOnly(e.target.checked); setVisibleCount(ITEMS_PER_PAGE); }}
                                    className="w-4 h-4 text-brand-primary border-gray-300 rounded focus:ring-brand-primary"
                                />
                                <span className="text-sm text-gray-700">
                                    Official posts only
                                </span>
                            </label>
                        </div>
                    </FeedSidebarFilters>

                    {/* Main Content */}
                    <div className="lg:col-span-3">
                        {loading ? (
                            <div className="py-20 flex flex-col items-center justify-center">
                                <Loader2 className="w-12 h-12 text-brand-primary animate-spin mb-4" />
                                <p className="text-gray-500">Loading bulletins...</p>
                            </div>
                        ) : (
                            <div className="space-y-6">
                                {paginatedItems.map((item) => {
                                    const authorProfile = profilesMap[item.authorId];
                                    const categoryName = (typeof item.category === 'object' ? item.category?.bulletinCategoryName : item.category)
                                        || item.bulletinCategory?.bulletinCategoryName
                                        || 'General';
                                    return (
                                        <div
                                            key={item.id}
                                            className="bg-white rounded-lg shadow-md overflow-hidden hover:shadow-lg transition-shadow relative group"
                                        >
                                            {viewMode === 'article' ? (
                                                /* Article View */
                                                <>
                                                    {item.bulletinImage && (
                                                        <Link to={`/bulletin/${item.id}`} className="block w-full h-64 overflow-hidden group">
                                                            <LazyImage
                                                                src={item.bulletinImage}
                                                                alt={item.title}
                                                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                                            />
                                                        </Link>
                                                    )}
                                                    <div className="p-6">
                                                        <div className="flex items-center gap-3 mb-4 flex-wrap">
                                                            <Link
                                                                to={`/profile/${item.authorId}`}
                                                                className="flex items-center gap-2 hover:opacity-80 transition-opacity relative z-10"
                                                            >
                                                                <img
                                                                    src={authorProfile?.profileImage || "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&q=80&w=64&h=64"}
                                                                    alt={authorProfile?.userName || "Author"}
                                                                    className="w-8 h-8 rounded-full object-cover"
                                                                />
                                                                <span className="text-sm text-gray-600 font-medium">
                                                                    {authorProfile?.userName || "Unknown Author"}
                                                                </span>
                                                            </Link>
                                                            <span className="text-gray-400">•</span>
                                                            <div className="flex items-center gap-1 text-sm text-gray-500">
                                                                <Calendar className="w-4 h-4" />
                                                                <span>{formatDate(item.bulletinDate, 'long')}</span>
                                                            </div>
                                                            <span className="text-gray-400">•</span>
                                                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold shadow-xs ${getCategoryColor(categoryName)}`}>
                                                                {categoryName}
                                                            </span>
                                                        </div>
                                                        <Link
                                                            to={`/bulletin/${item.id}`}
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
                                                    <Link
                                                        to={`/profile/${item.authorId}`}
                                                        className="flex-shrink-0 hover:opacity-80 transition-opacity relative z-10"
                                                    >
                                                        <img
                                                            src={authorProfile?.profileImage || "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&q=80&w=64&h=64"}
                                                            alt={authorProfile?.userName || "Author"}
                                                            className="w-16 h-16 rounded-full object-cover"
                                                        />
                                                    </Link>
                                                    <div className="flex-1 min-w-0">
                                                        <Link
                                                            to={`/bulletin/${item.id}`}
                                                            className="block group before:absolute before:inset-0 before:z-0"
                                                        >
                                                            <h2 className="text-xl font-bold mb-2 group-hover:text-brand-primary transition-colors">
                                                                {item.title}
                                                            </h2>
                                                        </Link>
                                                        <div className="flex items-center gap-2 mb-3 text-sm text-gray-600 relative z-10 flex-wrap">
                                                            <Link
                                                                to={`/profile/${item.authorId}`}
                                                                className="hover:text-brand-primary transition-colors font-medium"
                                                            >
                                                                {authorProfile?.userName || "Unknown Author"}
                                                            </Link>
                                                            <span>•</span>
                                                            <div className="flex items-center gap-1 text-gray-500">
                                                                <Calendar className="w-3.5 h-3.5" />
                                                                <span>{formatDate(item.bulletinDate, 'long')}</span>
                                                            </div>
                                                            <span>•</span>
                                                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold shadow-xs ${getCategoryColor(categoryName)}`}>
                                                                {categoryName}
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
                        {!loading && bulletins.length < totalBulletins && (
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

                        {!loading && bulletins.length === 0 && (
                            <div className="bg-white rounded-lg shadow-md p-12 text-center">
                                <FileText className="w-16 h-16 text-gray-300 mx-auto mb-4" />
                                <h3 className="text-xl font-bold mb-2 text-gray-700">
                                    No Bulletin Items Found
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

            <Suspense fallback={null}>
                {isCreateOpen && (
                    <CreateBulletinModal
                        open={isCreateOpen}
                        onOpenChange={setIsCreateOpen}
                    />
                )}
            </Suspense>
        </div>
    );
}
