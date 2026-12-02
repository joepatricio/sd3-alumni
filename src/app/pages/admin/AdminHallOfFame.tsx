import { useCallback, useState } from 'react';
import { Info, Plus } from 'lucide-react';
import { AdminContentTable, type ContentItem } from '@components/admin/AdminContentTable';
import { HallOfFameModal } from '@components/admin/HallOfFameModal';
import { Button } from '@components/ui/button';
import { api, unwrapListResponse, type HallOfFameData } from '@/app/views/api';
import {
    HALL_OF_FAME_ASSIGNABLE_STATUSES,
    HALL_OF_FAME_DEGREE_CATEGORIES,
    HALL_OF_FAME_STATUSES,
    buildAdminHallOfFameQueryParams,
    getHallOfFameDegreeBadgeClass,
    mapHallOfFameToContentItem,
} from './adminHallOfFameHelpers';

const HALL_OF_FAME_STATUS_LIST = [...HALL_OF_FAME_STATUSES];
const HALL_OF_FAME_ASSIGNABLE_STATUS_LIST = [...HALL_OF_FAME_ASSIGNABLE_STATUSES];
const HALL_OF_FAME_DEGREE_CATEGORY_LIST = [...HALL_OF_FAME_DEGREE_CATEGORIES];

export function AdminHallOfFame() {
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [refreshTrigger, setRefreshTrigger] = useState(0);
    const [isApiStub, setIsApiStub] = useState(false);

    const fetchData: React.ComponentProps<typeof AdminContentTable>['fetchData'] = useCallback(async (params) => {
        const queryParams = buildAdminHallOfFameQueryParams({
            page: params.page,
            perPage: params.perPage,
            search: params.search,
            searchContent: params.searchContent,
            searchStartDate: params.searchStartDate,
            searchEndDate: params.searchEndDate,
            status: params.status,
            categories: params.categories,
            sort: params.sort,
        });

        const response = await api.get('/admin/hall-of-fame', {
            params: queryParams,
            signal: params.signal,
        });

        setIsApiStub(Boolean(response.data?.stub));

        const { items, total } = unwrapListResponse<HallOfFameData>(response);
        const mappedEntries: ContentItem[] = items.map(mapHallOfFameToContentItem);

        return { data: mappedEntries, total };
    }, []);

    const handleStatusChange = useCallback(
        async (id: string, newStatus: string, adminNotes?: string | null) => {
            await api.patch(`/admin/hall-of-fame/${encodeURIComponent(id)}/status`, {
                status: newStatus,
                adminNotes,
            });
        },
        []
    );

    const handleCreateSaved = useCallback(() => {
        setRefreshTrigger((prev) => prev + 1);
    }, []);

    const renderEditModal = useCallback(
        (item: ContentItem | null, onClose: () => void, onSaved: () => void) => {
            if (!item) return null;
            return (
                <HallOfFameModal
                    open={true}
                    onOpenChange={(open) => {
                        if (!open) onClose();
                    }}
                    initialData={{
                        id: item.id,
                        title: item.title,
                        degreeId: item.degreeId ?? null,
                        category: item.category,
                        bannerImage: item.bannerImage ?? null,
                        content: item.content ?? item.description,
                        description: item.description,
                        readTimeMinutes: item.readTimeMinutes ?? 3,
                        status: item.status,
                        adminNotes: item.adminNotes ?? null,
                        accomplishmentId: item.accomplishmentId ?? null,
                        accomplishment: item.accomplishment ?? null,
                    }}
                    onSaved={onSaved}
                />
            );
        },
        []
    );

    return (
        <div className="space-y-4">
            {isApiStub && (
                <div
                    role="status"
                    className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
                >
                    <Info className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                    <div>
                        <span className="font-semibold">Milestone 4 API Stub Active:</span>{' '}
                        Admin Hall of Fame endpoints are currently stubbed. Listing, BM25 content search,
                        creation/editing, and Hall of Fame achievement awarding will persist once backend
                        handlers are implemented.
                    </div>
                </div>
            )}

            <AdminContentTable
                title="Hall of Fame Management"
                description="Curate, publish, and moderate SEA Alumni Association Hall of Fame entries."
                contentType="HallOfFame"
                fetchData={fetchData}
                statuses={HALL_OF_FAME_STATUS_LIST}
                assignableStatuses={HALL_OF_FAME_ASSIGNABLE_STATUS_LIST}
                categories={HALL_OF_FAME_DEGREE_CATEGORY_LIST}
                primaryColorClass="bg-brand-primary hover:bg-brand-primary-hover text-white"
                outlineColorClass="text-brand-primary border-brand-primary hover:bg-brand-primary/10"
                onStatusChange={handleStatusChange}
                hideAuthorColumn
                hideAccountScopeFilter
                secondarySearchMode="content"
                categoryLabel="Degree Program"
                categoryBadgeClassName={getHallOfFameDegreeBadgeClass}
                refreshTrigger={refreshTrigger}
                headerActions={
                    <Button
                        type="button"
                        onClick={() => setIsCreateModalOpen(true)}
                        className="bg-brand-primary hover:bg-brand-primary-hover text-white gap-2"
                    >
                        <Plus className="w-4 h-4" />
                        <span>Create Hall of Fame Entry</span>
                    </Button>
                }
                renderEditModal={renderEditModal}
            />

            <HallOfFameModal
                open={isCreateModalOpen}
                onOpenChange={setIsCreateModalOpen}
                initialData={null}
                onSaved={handleCreateSaved}
            />
        </div>
    );
}
