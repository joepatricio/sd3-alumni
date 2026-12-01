import { useId, type ReactNode } from 'react';
import { Search, LayoutGrid, List } from 'lucide-react';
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

    return (
        <div className="lg:col-span-1">
            <div className="bg-white rounded-lg shadow-md p-6 sticky top-24">
                {/* Search by Title */}
                <div className="mb-6 pb-6 border-b border-gray-200">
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
                <div className="mb-6 pb-6 border-b border-gray-200">
                    <h3 className="font-bold mb-3 text-sm uppercase tracking-wide text-gray-700">
                        View
                    </h3>
                    <div className="space-y-2">
                        <button
                            type="button"
                            onClick={() => onViewModeChange('article')}
                            className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg transition-colors ${viewMode === 'article'
                                ? 'bg-brand-primary text-white'
                                : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                                }`}
                        >
                            <LayoutGrid className="w-4 h-4" />
                            <span className="text-sm font-medium">Article view</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => onViewModeChange('headline')}
                            className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg transition-colors ${viewMode === 'headline'
                                ? 'bg-brand-primary text-white'
                                : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                                }`}
                        >
                            <List className="w-4 h-4" />
                            <span className="text-sm font-medium">Headline view</span>
                        </button>
                    </div>
                </div>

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
    );
}
