import { useState, useEffect } from 'react';
import { Search, Users, Loader2, List } from 'lucide-react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Switch } from '@components/ui/switch';
import { api, unwrapListResponse, type DegreeData, type AlumniCard, type ProfileData } from '@/app/views/api';
import { AuroraHero } from '@/components/hero-aura';
import { useDeviceCapabilities } from '@/lib/device';
import {
    readDirectoryFilters,
    writeDirectoryFilters,
    getDirectoryItemsPerPage,
    buildDirectoryWhereClause,
    formatAlumniRoleCompany,
    type DirectoryViewMode,
} from './alumniDirectoryHelpers';

export function AlumniDirectory() {
    const { isLowPower, isSmallScreen } = useDeviceCapabilities();
    const shouldSimplify = isLowPower || isSmallScreen;
    const [storedFilters] = useState(() => readDirectoryFilters());
    const [loading, setLoading] = useState(true);
    const [displayedAlumni, setDisplayedAlumni] = useState<AlumniCard[]>([]);
    const [degrees, setDegrees] = useState<DegreeData[]>([]);

    const [viewMode, setViewMode] = useState<DirectoryViewMode>(storedFilters.viewMode);
    const [currentPage, setCurrentPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [totalMatchingAlumni, setTotalMatchingAlumni] = useState(0);
    const [absoluteTotalAlumni, setAbsoluteTotalAlumni] = useState(0);

    // Form states
    const [searchName, setSearchName] = useState(() => storedFilters.name);
    const [searchCompany, setSearchCompany] = useState(() => storedFilters.company);
    const [collegeYear, setCollegeYear] = useState(() => storedFilters.year);
    const [collegeDegreeId, setCollegeDegreeId] = useState(() => storedFilters.degreeId);

    // Active filters
    const [activeFilters, setActiveFilters] = useState({
        name: storedFilters.name,
        company: storedFilters.company,
        year: storedFilters.year,
        degreeId: storedFilters.degreeId,
    });

    const isCompactView = viewMode === 'compact';
    const itemsPerPage = getDirectoryItemsPerPage(viewMode);

    useEffect(() => {
        writeDirectoryFilters({
            ...activeFilters,
            viewMode,
        });
    }, [activeFilters, viewMode]);

    useEffect(() => {
        api.get('/degrees').then(res => setDegrees(unwrapListResponse<DegreeData>(res).items));
        api.get('/users', {
            params: {
                _where: JSON.stringify({
                    userStatus: { statusName: { notIn: ['Banned', 'Deactivated'] } }
                }),
                _include: "userStatus"
            }
        }).then(res => setAbsoluteTotalAlumni(unwrapListResponse(res).total));
    }, []);

    useEffect(() => {
        if (degrees.length === 0) return;

        let cancelled = false;
        const fetchData = async () => {
            setLoading(true);
            try {
                const whereClause = buildDirectoryWhereClause(activeFilters);

                const res = await api.get('/profiles', {
                    params: {
                        _page: currentPage,
                        _per_page: itemsPerPage,
                        _where: JSON.stringify(whereClause),
                        _include: 'none'
                    }
                });

                if (cancelled) return;

                const { items: data, total } = unwrapListResponse<ProfileData>(res);

                setTotalMatchingAlumni(total);
                setTotalPages(Math.max(1, Math.ceil(total / itemsPerPage)));

                const mappedAlumni = data.map((profile: ProfileData) => {
                    const deg = degrees.find(d => String(d.id) === String(profile.degreeId));
                    return {
                        userId: profile.userId,
                        name: profile.userName,
                        company: profile.company || '',
                        currentJob: profile.currentJob || '',
                        batch: profile.batch,
                        degreeName: deg ? `${deg.degreeName} (${deg.degreeAbbr})` : 'Unknown Degree',
                        profileImage: profile.profileImage
                    };
                });

                setDisplayedAlumni(mappedAlumni);
            } catch (err) {
                if (!cancelled) {
                    console.error('Error fetching directory:', err);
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
    }, [currentPage, activeFilters, degrees, itemsPerPage]);

    const handleSearchSubmit = (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        setActiveFilters({
            name: searchName,
            company: searchCompany,
            year: collegeYear,
            degreeId: collegeDegreeId
        });
        setCurrentPage(1);
    };

    const handleClearFilters = () => {
        setSearchName('');
        setSearchCompany('');
        setCollegeYear('');
        setCollegeDegreeId('');
        setActiveFilters({ name: '', company: '', year: '', degreeId: '' });
        setCurrentPage(1);
    };

    const handleCompactToggle = (checked: boolean) => {
        setViewMode(checked ? 'compact' : 'card');
        setCurrentPage(1);
    };

    // Generate year options (current year back to 1950)
    const currentYear = new Date().getFullYear();
    const years = Array.from(
        { length: currentYear - 1950 },
        (_, i) => currentYear - i
    );

    const rangeStart = totalMatchingAlumni === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1;
    const rangeEnd = totalMatchingAlumni === 0 ? 0 : Math.min(rangeStart + displayedAlumni.length - 1, totalMatchingAlumni);
    const selectedDegreeLabel = activeFilters.degreeId
        ? degrees.find(d => String(d.id) === String(activeFilters.degreeId))?.degreeAbbr
        : undefined;
    const activeFilterSummaryParts = [
        activeFilters.name.trim() ? `Name: "${activeFilters.name.trim()}"` : null,
        activeFilters.company.trim() ? `Company: "${activeFilters.company.trim()}"` : null,
        activeFilters.year ? `Batch: ${activeFilters.year}` : null,
        selectedDegreeLabel ? `Program: ${selectedDegreeLabel}` : null,
    ].filter((part): part is string => Boolean(part));

    return (
        <div className="bg-gray-50 print:bg-white flex flex-col min-h-[calc(100vh-64px)] pb-12 print:pb-0 overflow-x-hidden">
            {/* Print-only Header */}
            <div className="hidden print:block max-w-6xl w-full mx-auto px-4 pt-4 pb-3 mb-4 border-b border-gray-300">
                <h1 className="text-2xl font-bold text-gray-900">USJ-R SEA Alumni Directory</h1>
                <p className="text-xs text-gray-600 mt-1">
                    {totalMatchingAlumni > 0
                        ? `Showing ${rangeStart}–${rangeEnd} of ${totalMatchingAlumni} alumni`
                        : '0 alumni found'}
                    {activeFilterSummaryParts.length > 0 ? ` • ${activeFilterSummaryParts.join(' • ')}` : ''}
                </p>
            </div>

            {/* Hero Section */}
            <AuroraHero
                className="h-auto pt-16 pb-20 px-4 md:px-8 mb-[-3.5rem] bg-transparent !overflow-visible print:hidden"
                blobContainerClassName="!overflow-visible"
            >
                <div className="max-w-6xl mx-auto text-center">
                    <motion.h1
                        initial={shouldSimplify ? false : { opacity: 0, y: 30 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={shouldSimplify ? { duration: 0 } : {
                            delay: 0.2,
                            duration: 0.7,
                            ease: "easeInOut",
                        }}
                        className="text-4xl md:text-5xl font-extrabold tracking-tight mb-3"
                    >
                        <span className="bg-gradient-to-b from-gray-900 to-gray-600 dark:from-slate-100 dark:to-slate-400 bg-clip-text text-transparent">
                            Welcome to the home of{" "}
                        </span>
                        <span className="bg-gradient-to-r from-brand-primary via-brand-accent to-brand-primary-hover bg-clip-text text-transparent">
                            {loading && displayedAlumni.length === 0 ? '...' : absoluteTotalAlumni} alumna
                        </span>
                    </motion.h1>
                    <motion.p
                        initial={shouldSimplify ? false : { opacity: 0, y: 30 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={shouldSimplify ? { duration: 0 } : {
                            delay: 0.4,
                            duration: 0.7,
                            ease: "easeInOut",
                        }}
                        className="text-base md:text-lg text-gray-600 max-w-2xl mx-auto leading-relaxed"
                    >
                        Connect with fellow Josenians from across generations and around the world
                    </motion.p>
                </div>
            </AuroraHero>

            <div className="flex-1 max-w-6xl w-full mx-auto px-4 md:px-8 print:px-4 relative z-10">
                {/* Search Sections */}
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden mb-8 print:hidden">
                    <div className="p-6 md:p-8 space-y-6">
                        {/* Unified Search Form */}
                        <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 md:grid-cols-4 gap-4">
                            {/* Name Search */}
                            <div className="md:col-span-3 relative md:order-first">
                                <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                                <input
                                    type="text"
                                    value={searchName}
                                    onChange={(e) => setSearchName(e.target.value)}
                                    placeholder="Search alumni by name..."
                                    className="w-full pl-12 pr-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-primary transition-all"
                                />
                            </div>

                            {/* Clear Button */}
                            <div className="md:col-span-1 flex order-last md:-order-1">
                                <button
                                    type="button"
                                    onClick={handleClearFilters}
                                    className="w-full px-4 py-3 bg-gray-100 text-gray-700 hover:bg-gray-200 rounded-lg transition-colors font-medium flex items-center justify-center"
                                >
                                    Clear Filters
                                </button>
                            </div>

                            {/* Company Search */}
                            <div className="md:col-span-1 relative">
                                <input
                                    type="text"
                                    value={searchCompany}
                                    onChange={(e) => setSearchCompany(e.target.value)}
                                    placeholder="Search by company..."
                                    className="w-full px-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-primary transition-all"
                                />
                            </div>

                            {/* Batch Filter */}
                            <div className="md:col-span-1">
                                <select
                                    value={collegeYear}
                                    onChange={(e) => {
                                        const newYear = e.target.value;
                                        setCollegeYear(newYear);
                                        setActiveFilters(prev => ({ ...prev, year: newYear }));
                                        setCurrentPage(1);
                                    }}
                                    className="w-full px-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-primary bg-white transition-all"
                                >
                                    <option value="">All Years</option>
                                    {years.map((year) => (
                                        <option key={year} value={year}>
                                            {year} Graduates
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Degree Filter */}
                            <div className="md:col-span-1">
                                <select
                                    value={collegeDegreeId}
                                    onChange={(e) => {
                                        const newDegreeId = e.target.value;
                                        setCollegeDegreeId(newDegreeId);
                                        setActiveFilters(prev => ({ ...prev, degreeId: newDegreeId }));
                                        setCurrentPage(1);
                                    }}
                                    className="w-full px-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-primary bg-white transition-all"
                                >
                                    <option value="">All Degree Programs</option>
                                    {degrees.map((deg) => {
                                        const name = `${deg.degreeName} (${deg.degreeAbbr})`;
                                        return (
                                            <option key={deg.id} value={deg.id}>
                                                {name}
                                            </option>
                                        );
                                    })}
                                </select>
                            </div>

                            {/* Submit Button */}
                            <div className="md:col-span-1 order-last">
                                <button
                                    type="submit"
                                    className="w-full px-4 py-3 bg-brand-primary text-white hover:bg-brand-primary-hover rounded-lg transition-colors font-medium flex items-center justify-center"
                                >
                                    Search
                                </button>
                            </div>
                        </form>

                        {/* View Options Bar */}
                        <div className="pt-4 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                            <p className="text-sm text-gray-500">
                                {loading && displayedAlumni.length === 0
                                    ? 'Loading alumni...'
                                    : totalMatchingAlumni > 0
                                        ? `Showing ${rangeStart}–${rangeEnd} of ${totalMatchingAlumni} alumni`
                                        : '0 alumni found'}
                            </p>
                            <div className="flex items-center gap-3">
                                <label
                                    htmlFor="compact-view-toggle"
                                    className="inline-flex items-center gap-2 text-sm font-medium text-gray-700 cursor-pointer select-none"
                                >
                                    <List className="w-4 h-4 text-gray-500" />
                                    <span>Compact View</span>
                                </label>
                                <Switch
                                    id="compact-view-toggle"
                                    checked={isCompactView}
                                    onCheckedChange={handleCompactToggle}
                                    aria-label="Compact View"
                                    className="data-[state=checked]:bg-brand-primary cursor-pointer"
                                />
                            </div>
                        </div>
                    </div>
                </div>

                {/* Results Section */}
                {loading && displayedAlumni.length === 0 ? (
                    <div className="py-20 flex flex-col items-center justify-center">
                        <Loader2 className="w-12 h-12 text-brand-primary animate-spin mb-4" />
                        <p className="text-gray-500">Loading directory...</p>
                    </div>
                ) : displayedAlumni.length === 0 ? (
                    <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-12 text-center">
                        <Users className="w-16 h-16 text-gray-300 mx-auto mb-4" />
                        <h3 className="text-xl font-bold mb-2 text-gray-700">
                            No Alumni Found
                        </h3>
                        <p className="text-gray-500">
                            We couldn&apos;t find anyone matching your current filters. Try adjusting your search criteria.
                        </p>
                        <button
                            onClick={handleClearFilters}
                            className="mt-6 px-6 py-2 bg-brand-primary text-white rounded-lg hover:bg-brand-primary-hover transition-colors print:hidden"
                        >
                            Reset Search
                        </button>
                    </div>
                ) : (
                    <div
                        data-view-mode={viewMode}
                        className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}
                    >
                        {isCompactView ? (
                            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden print:shadow-none print:border-gray-300 print:rounded-none">
                                <div
                                    className="hidden md:grid md:grid-cols-12 print:grid print:grid-cols-12 gap-4 px-4 py-2.5 bg-gray-50 border-b border-gray-200 text-xs font-semibold uppercase tracking-wider text-gray-600"
                                    aria-hidden="true"
                                >
                                    <div className="col-span-3">Name</div>
                                    <div className="col-span-1">Batch</div>
                                    <div className="col-span-4">Degree Program</div>
                                    <div className="col-span-4">Role &amp; Company</div>
                                </div>
                                <ul
                                    className="divide-y divide-gray-100 print:divide-gray-300"
                                    aria-label="Alumni directory compact list"
                                >
                                    {displayedAlumni.map((person) => {
                                        const roleCompany = formatAlumniRoleCompany(person.currentJob, person.company);
                                        return (
                                            <li
                                                key={person.userId}
                                                className="px-4 py-2.5 hover:bg-gray-50 transition-colors grid grid-cols-1 md:grid-cols-12 print:grid-cols-12 gap-1 md:gap-4 print:gap-4 items-baseline print:py-1.5 print:break-inside-avoid"
                                            >
                                                <div className="md:col-span-3 print:col-span-3 flex items-baseline justify-between gap-2 min-w-0">
                                                    <Link
                                                        to={`/profile/${person.userId}`}
                                                        className="font-semibold text-sm text-gray-900 hover:text-brand-primary hover:underline truncate print:whitespace-normal print:no-underline"
                                                    >
                                                        {person.name}
                                                    </Link>
                                                    <span className="md:hidden print:hidden text-xs font-medium text-brand-primary shrink-0 tabular-nums">
                                                        Batch {person.batch}
                                                    </span>
                                                </div>
                                                <div className="hidden md:block print:block md:col-span-1 print:col-span-1 text-sm text-brand-primary font-medium tabular-nums">
                                                    {person.batch}
                                                </div>
                                                <div className="md:col-span-4 print:col-span-4 text-xs md:text-sm print:text-xs text-gray-600 min-w-0 break-words">
                                                    {person.degreeName}
                                                </div>
                                                <div className="md:col-span-4 print:col-span-4 text-xs md:text-sm print:text-xs text-gray-700 min-w-0 break-words">
                                                    {roleCompany ? roleCompany : <span className="text-gray-400">—</span>}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                {displayedAlumni.map((person) => (
                                    <Link
                                        key={person.userId}
                                        to={`/profile/${person.userId}`}
                                        className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group"
                                    >
                                        <div className="p-6 flex items-start space-x-4">
                                            <img
                                                src={person.profileImage}
                                                alt={person.name}
                                                className="w-16 h-16 rounded-full object-cover border-2 border-gray-100 group-hover:border-brand-primary transition-colors"
                                            />
                                            <div className="flex-1 min-w-0">
                                                <h3 className="text-lg font-semibold text-gray-900 truncate">
                                                    {person.name}
                                                </h3>
                                                <p className="text-sm text-brand-primary font-medium mb-1">
                                                    Batch {person.batch}
                                                </p>
                                                <p className="text-xs text-gray-500 line-clamp-2 mb-2">
                                                    {person.degreeName}
                                                </p>
                                                {(person.currentJob || person.company) && (
                                                    <div className="mt-2 pt-2 border-t border-gray-50">
                                                        <p className="text-sm text-gray-700 truncate">
                                                            {person.currentJob && <span>{person.currentJob}</span>}
                                                            {person.currentJob && person.company && <span> at </span>}
                                                            {person.company && <span className="text-gray-600">{person.company}</span>}
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </Link>
                                ))}
                            </div>
                        )}

                        {/* Pagination */}
                        {totalPages > 1 && (
                            <div className="flex justify-center items-center mt-10 space-x-2 print:hidden">
                                <button
                                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                    disabled={currentPage === 1}
                                    className="px-4 py-2 bg-white border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 hover:text-brand-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
                                >
                                    Previous
                                </button>

                                <div className="flex items-center space-x-1">
                                    {(() => {
                                        const getVisiblePages = (current: number, total: number) => {
                                            if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
                                            if (current <= 4) return [1, 2, 3, 4, 5, '...', total];
                                            if (current >= total - 3) return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
                                            return [1, '...', current - 1, current, current + 1, '...', total];
                                        };
                                        const visiblePages = getVisiblePages(currentPage, totalPages);
                                        return visiblePages.map((page, index) => {
                                            if (page === '...') {
                                                return <span key={`ellipsis-${index}`} className="px-2 text-gray-500">...</span>;
                                            }
                                            return (
                                                <button
                                                    key={page}
                                                    onClick={() => setCurrentPage(page as number)}
                                                    className={`w-10 h-10 flex items-center justify-center rounded-lg font-medium transition-colors border shadow-sm ${currentPage === page
                                                        ? 'bg-brand-primary text-white border-brand-primary'
                                                        : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50 hover:text-brand-primary'
                                                        }`}
                                                >
                                                    {page}
                                                </button>
                                            );
                                        });
                                    })()}
                                </div>


                                <button
                                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                    disabled={currentPage === totalPages}
                                    className="px-4 py-2 bg-white border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 hover:text-brand-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
                                >
                                    Next
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
