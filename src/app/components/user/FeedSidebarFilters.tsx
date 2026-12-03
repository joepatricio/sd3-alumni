import { useId, useState, type ReactNode } from 'react';
import { Search, LayoutGrid, List, SlidersHorizontal, ChevronDown } from 'lucide-react';
import { Input } from '@components/ui/input';
import { Button } from '@components/ui/button';
import type { FeedViewMode } from '@components/user/feedFilterHelpers';

export interface FeedSidebarFiltersProps {
    searchTitle: string;
    onSearchTitleChange: (value: string) => void;
    onSearchSubmit?: () => void;
    searchPlaceholder?: string;
    viewMode: FeedViewMode;
    onViewModeChange: (mode: FeedViewMode) => void;
    dateFrom: string;
    dateTo: string;
    onDateFromChange: (value: string) => void;
    onDateToChange: (value: string) => void;
    hasActiveFilters: boolean;
    onClearFilters: () => void;
    children?: ReactNode;
}

export function FeedSidebarFilters({
    searchTitle,
    onSearchTitleChange,
    onSearchSubmit,
    searchPlaceholder = 'Search by title...',
    viewMode,
    onViewModeChange,
    dateFrom,
    dateTo,
    onDateFromChange,
    onDateToChange,
    hasActiveFilters,
    onClearFilters,
    children,
}: FeedSidebarFiltersProps) {
    const dateFromId = useId();
    const dateToId = useId();
    const collapsibleFiltersId = useId();
    const [isFiltersOpen, setIsFiltersOpen] = useState(false);

    return (
        <div className="lg:col-span-1">
            <div className="bg-white rounded-lg shadow-md p-4 sm:p-6 lg:sticky lg:top-24">
                {/* Search by Title */}
                <div className="mb-4 pb-4 lg:mb-6 lg:pb-6 border-b border-gray-200">
                    <h3 className="font-bold mb-3 text-sm uppercase tracking-wide text-gray-700">
                        Search
                    </h3>
                    <div className="relative">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <Input
                            type="search"
                            value={searchTitle}
                            onChange={(e) => onSearchTitleChange(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    onSearchSubmit?.();
                                }
                            }}
                            placeholder={searchPlaceholder}
                            aria-label="Search by title"
                            className="pl-9 bg-white text-sm"
                        />
                    </div>
                </div>

                {/* View Mode */}
                <div className="mb-4 pb-4 lg:mb-6 lg:pb-6 border-b border-gray-200">
                    <h3 className="font-bold mb-3 text-sm uppercase tracking-wide text-gray-700">
                        View
                    </h3>
                    <div className="grid grid-cols-2 lg:grid-cols-1 gap-2">
                        <button
                            type="button"
                            onClick={() => onViewModeChange('article')}
                            className={`w-full flex items-center justify-center lg:justify-start gap-2.5 lg:gap-3 px-3 lg:px-4 py-2 rounded-lg transition-colors ${viewMode === 'article'
                                ? 'bg-brand-primary text-white'
                                : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                                }`}
                        >
                            <LayoutGrid className="w-4 h-4 shrink-0" />
                            <span className="text-sm font-medium">Article view</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => onViewModeChange('headline')}
                            className={`w-full flex items-center justify-center lg:justify-start gap-2.5 lg:gap-3 px-3 lg:px-4 py-2 rounded-lg transition-colors ${viewMode === 'headline'
                                ? 'bg-brand-primary text-white'
                                : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                                }`}
                        >
                            <List className="w-4 h-4 shrink-0" />
                            <span className="text-sm font-medium">Headline view</span>
                        </button>
                    </div>
                </div>

                {/* Mobile Collapsible Filters Toggle */}
                <button
                    type="button"
                    onClick={() => setIsFiltersOpen((prev) => !prev)}
                    aria-expanded={isFiltersOpen}
                    aria-controls={collapsibleFiltersId}
                    data-testid="feed-filters-toggle"
                    className="lg:hidden w-full flex items-center justify-between gap-2 px-4 py-2.5 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-700 transition-colors text-sm font-medium"
                >
                    <span className="flex items-center gap-2">
                        <SlidersHorizontal className="w-4 h-4 text-brand-primary" />
                        <span>Filters</span>
                        {hasActiveFilters && (
                            <span
                                className="inline-block w-2 h-2 rounded-full bg-brand-primary"
                                aria-label="Active filters"
                            />
                        )}
                    </span>
                    <ChevronDown
                        className={`w-4 h-4 text-gray-500 transition-transform duration-200 ${isFiltersOpen ? 'rotate-180' : ''}`}
                    />
                </button>

                {/* Collapsible Filters Container (collapsed by default on < lg viewports, always visible on lg+) */}
                <div
                    id={collapsibleFiltersId}
                    data-testid="feed-filters-collapsible"
                    className={
                        isFiltersOpen
                            ? 'block mt-5 pt-5 border-t border-gray-200 lg:mt-0 lg:pt-0 lg:border-t-0'
                            : 'hidden lg:block'
                    }
                >
                    {/* Page-specific filters */}
                    {children}

                    {/* Date Filter */}
                    <div>
                        <h3 className="font-bold mb-3 text-sm uppercase tracking-wide text-gray-700">
                            Filter
                        </h3>
                        <div className="space-y-3">
                            <div>
                                <label htmlFor={dateFromId} className="block text-xs text-gray-600 mb-1">
                                    From
                                </label>
                                <input
                                    id={dateFromId}
                                    type="date"
                                    value={dateFrom}
                                    onChange={(e) => onDateFromChange(e.target.value)}
                                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                                />
                            </div>
                            <div>
                                <label htmlFor={dateToId} className="block text-xs text-gray-600 mb-1">
                                    To
                                </label>
                                <input
                                    id={dateToId}
                                    type="date"
                                    value={dateTo}
                                    onChange={(e) => onDateToChange(e.target.value)}
                                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Clear Filters */}
                    {hasActiveFilters && (
                        <div className="mt-6 pt-6 border-t border-gray-200">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={onClearFilters}
                                className="w-full text-brand-primary border-brand-primary/30 hover:bg-brand-primary/10 hover:text-brand-primary text-xs font-medium"
                            >
                                Clear all filters
                            </Button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
