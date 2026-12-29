import { useCallback, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGetApiV1PeriodsQueryKey } from '@/api/endpoints/periods';
import { getGetApiV1AuditLogsQueryKey } from '@/api/endpoints/audit-logs';
import { dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ColumnDef } from '@tanstack/react-table';
import { PageHeader, DataTable, Button, FilterSelect, FilterTextInput, FormDialog, ConfirmDialog, TruncatedText } from '@/components/core';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCan } from '@/hooks/useAuth';
import { useAuthStore } from '@/store/authStore';
import { useDebounce } from '@/hooks/useDebounce';
import { useQueryFilters } from '@/hooks/useQueryFilters';
import {
  comparePeriodStatus,
  periodsApi,
  getPeriodApiError,
  type PeriodApi,
  type PeriodPayload,
  type PeriodStatusApi,
} from '../api/periodsApi';
import { scoringConfigsApi } from '../api/scoringConfigsApi';

const STATUS_LABELS: Record<PeriodStatusApi, string> = {
  Draft: 'Nháp',
  Active: 'Đang áp dụng',
  Closed: 'Đã kết thúc',
  Published: 'Đã công bố',
};

const STATUS_BADGE: Record<PeriodStatusApi, string> = {
  Draft: 'bg-primary/5 text-muted-foreground',
  Active: 'bg-success/15 text-success',
  Closed: 'bg-muted text-muted-foreground',
  Published: 'bg-primary/10 text-primary',
};

const secondaryButtonClass = 'border-[#D3DCE2] dark:border-input';
const dangerButtonClass = 'border-[#C0352B] text-[#C0352B] hover:border-[#C0352B] hover:bg-[#C0352B]/5 hover:text-[#C0352B] disabled:opacity-50 dark:border-[#C0352B]';

type StatusAction = 'Active' | 'Closed';

interface FormState {
  startYear: string;
  endYear: string;
  name: string;
  status: PeriodStatusApi;
  scoringConfigId: string;
  maxBonusPointPerPeriod: string;
  maxBonusPointPerCriteria: string;
}

const emptyForm: FormState = { startYear: '', endYear: '', name: '', status: 'Active', scoringConfigId: '', maxBonusPointPerPeriod: '5', maxBonusPointPerCriteria: '1' };

function getPeriodForm(period: PeriodApi): FormState {
  return {
    startYear: String(period.startYear),
    endYear: String(period.endYear),
    name: period.name,
    status: period.status,
    scoringConfigId: period.scoringConfigId ?? '',
    maxBonusPointPerPeriod: String(period.maxBonusPointPerPeriod ?? 5),
    maxBonusPointPerCriteria: String(period.maxBonusPointPerCriteria ?? 1),
  };
}

function AdminPeriodManagementPage({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const can = useCan();
  const { filters: { periodSearch: search, periodStatus: statusFilter }, setters: { periodSearch: setSearch, periodStatus: setStatusFilter } } = useQueryFilters({ periodSearch: '', periodStatus: '' });
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<PeriodApi | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  // Đổi trạng thái kỳ là thao tác riêng, có xác nhận nêu hệ quả (không đổi trong form).
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);

  const periodsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1PeriodsQueryKey(), { search: debouncedSearch, status: statusFilter || undefined, page: 1, pageSize: 100, sortBy: 'updatedAt', sortOrder: 'desc' }),
    queryFn: () => periodsApi.list({ search: debouncedSearch || undefined, status: statusFilter as PeriodStatusApi || undefined, page: 1, pageSize: 100, sortBy: 'updatedAt', sortOrder: 'desc' }),
  });

  const periods = periodsQuery.data?.items ?? [];

  // Danh sách cấu hình điểm cho select bắt buộc trong form kỳ.
  const scoringConfigsQuery = useQuery({
    queryKey: ['scoring-configs', 'options'],
    queryFn: scoringConfigsApi.listAll,
  });
  const scoringConfigs = scoringConfigsQuery.data ?? [];

  const invalidate = () => invalidateQueryResources(queryClient, [getGetApiV1PeriodsQueryKey(), getGetApiV1AuditLogsQueryKey()]);

  const buildPayload = (period?: PeriodApi): PeriodPayload | null => {
    const startYear = Number(form.startYear);
    const endYear = Number(form.endYear);
    if (!Number.isInteger(startYear) || !Number.isInteger(endYear) || startYear < 1900 || endYear > 2200) {
      toast.error('Năm bắt đầu/kết thúc không hợp lệ.');
      return null;
    }
    if (endYear < startYear) {
      toast.error('Năm kết thúc phải lớn hơn hoặc bằng năm bắt đầu.');
      return null;
    }
    const lockedPeriod = period && period.status !== 'Draft' ? period : undefined;
    const scoringConfigId = lockedPeriod ? lockedPeriod.scoringConfigId : form.scoringConfigId;
    if (!scoringConfigId) {
      toast.error(lockedPeriod ? 'Kỳ thi đua không có cấu hình điểm để giữ nguyên khi lưu.' : 'Vui lòng chọn cấu hình điểm cho kỳ thi đua.');
      return null;
    }
    const maxBonusPointPerPeriod = lockedPeriod?.maxBonusPointPerPeriod ?? Number(form.maxBonusPointPerPeriod);
    const maxBonusPointPerCriteria = lockedPeriod?.maxBonusPointPerCriteria ?? Number(form.maxBonusPointPerCriteria);
    if (!Number.isFinite(maxBonusPointPerPeriod) || maxBonusPointPerPeriod <= 0 || !Number.isFinite(maxBonusPointPerCriteria) || maxBonusPointPerCriteria <= 0) {
      toast.error('Điểm thưởng tối đa trong kỳ và trên tiêu chí con phải lớn hơn 0.');
      return null;
    }
    // Tên trống -> tự sinh theo năm (BE cũng vậy); check trùng trên tên đã resolve
    const name = form.name.trim();
    const resolvedName = name || `${startYear}-${endYear}`;
    if (periods.some((p) => p.id !== period?.id && p.name.trim().toLowerCase() === resolvedName.toLowerCase())) {
      toast.error('Tên kỳ thi đua đã tồn tại, vui lòng chọn tên khác.');
      return null;
    }
    return { startYear, endYear, name: name || null, status: period?.status ?? form.status, scoringConfigId, maxBonusPointPerPeriod, maxBonusPointPerCriteria };
  };

  const createMutation = useMutation({
    mutationFn: (payload: PeriodPayload) => periodsApi.create(payload),
    onSuccess: async () => {
      toast.success('Đã tạo kỳ thi đua');
      setCreateOpen(false);
      await invalidate();
    },
    onError: (e) => toast.error(getPeriodApiError(e)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: PeriodPayload; statusAction?: StatusAction }) =>
      periodsApi.update(id, payload),
    onSuccess: async (updated, { statusAction: action }) => {
      toast.success(action === 'Closed' ? 'Đã kết thúc kỳ thi đua' : action === 'Active' ? 'Đã mở lại kỳ thi đua' : 'Đã cập nhật kỳ thi đua');
      setStatusAction(null);
      setSelected(updated);
      setEditOpen(false);
      await invalidate();
    },
    onError: (e) => toast.error(getPeriodApiError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => periodsApi.remove(id),
    onSuccess: async () => {
      toast.success('Đã xóa kỳ thi đua');
      setDeleteOpen(false);
      setSelected(null);
      await invalidate();
    },
    onError: (e) => toast.error(getPeriodApiError(e)),
  });

  const periodMutationPending = updateMutation.isPending || deleteMutation.isPending;
  const canEditPeriod = can('edit');
  const canDeletePeriod = can('delete');

  const openEdit = useCallback((period: PeriodApi) => {
    if (!can('edit')) return;
    setSelected(period);
    setForm(getPeriodForm(period));
    setEditOpen(true);
  }, [can]);

  const columns = useMemo<ColumnDef<PeriodApi>[]>(() => [
    {
      accessorKey: 'name',
      header: 'Tên kỳ',
      cell: ({ row }) => (
        <TruncatedText value={row.original.name} maxLines={2} className="whitespace-normal break-words leading-4" />
      ),
      meta: { className: 'font-medium', disableTooltip: true, list: { width: 'minmax(160px, 1.25fr)' } },
    },
    {
      accessorKey: 'startYear',
      header: 'Năm bắt đầu',
      enableSorting: true,
      sortDescFirst: false,
      meta: { align: 'right', sortable: true, list: { width: '144px' } },
    },
    {
      accessorKey: 'endYear',
      header: 'Năm kết thúc',
      enableSorting: true,
      sortDescFirst: false,
      meta: { align: 'right', sortable: true, list: { width: '144px' } },
    },
    {
      accessorKey: 'scoringConfigName',
      header: 'Cấu hình điểm',
      cell: ({ row }) => row.original.scoringConfigName || '—',
      meta: { className: '[&>span]:max-w-36 [&>span]:truncate', list: { width: 'minmax(140px, 1.1fr)' } },
    },
    {
      id: 'bonusLimits',
      header: 'Điểm thưởng',
      cell: ({ row }) => `${row.original.maxBonusPointPerPeriod}/kỳ · ${row.original.maxBonusPointPerCriteria}/tiêu chí`,
      meta: { align: 'right', list: { width: 'minmax(140px, 1.1fr)' } },
    },
    {
      accessorKey: 'status',
      header: 'Trạng thái',
      enableSorting: true,
      sortDescFirst: false,
      sortingFn: (rowA, rowB) => comparePeriodStatus(rowA.original.status, rowB.original.status),
      cell: ({ row }) => (
        <Badge className={STATUS_BADGE[row.original.status]}>{STATUS_LABELS[row.original.status]}</Badge>
      ),
      meta: { align: 'center', sortable: true, list: { width: '140px' } },
    },
    ...(canEditPeriod || canDeletePeriod ? [{
      id: 'actions',
      header: 'Thao tác',
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }: { row: { original: PeriodApi } }) => {
        const period = row.original;
        const rowNextStatus = period.status === 'Active' ? 'Closed' : period.status === 'Closed' ? 'Active' : null;

        return (
          <div
            className="flex items-center justify-end gap-1.5 whitespace-nowrap"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {canEditPeriod && (
              <Button
                variant="outline"
                size="sm"
                action="edit"
                className={secondaryButtonClass}
                disabled={periodMutationPending}
                onClick={() => openEdit(period)}
              >
                <Pencil className="size-3.5" />
                Sửa
              </Button>
            )}
            {canEditPeriod && rowNextStatus && (
              <Button
                variant="outline"
                size="sm"
                action="edit"
                className={rowNextStatus === 'Closed' ? dangerButtonClass : secondaryButtonClass}
                disabled={periodMutationPending}
                onClick={() => {
                  setSelected(period);
                  setStatusAction(rowNextStatus);
                }}
              >
                {rowNextStatus === 'Closed' ? 'Kết thúc kỳ' : 'Mở lại kỳ'}
              </Button>
            )}
            {canDeletePeriod && (
              <Button
                variant="outline"
                size="sm"
                action="delete"
                className={dangerButtonClass}
                disabled={period.status !== 'Draft' || periodMutationPending}
                disabledReason={period.status !== 'Draft' ? 'Chỉ có thể xóa kỳ thi đua ở trạng thái Nháp.' : undefined}
                onClick={() => {
                  setSelected(period);
                  setDeleteOpen(true);
                }}
              >
                <Trash2 className="size-3.5" />
                Xóa
              </Button>
            )}
          </div>
        );
      },
      meta: {
        align: 'right',
        disableTooltip: true,
        className: 'sticky right-0 z-10 shadow-[-6px_0_8px_-8px_rgba(31,27,26,0.32)]',
        list: { width: canEditPeriod ? (canDeletePeriod ? '280px' : '220px') : '132px' },
      },
    }] : []),
  ], [canDeletePeriod, canEditPeriod, openEdit, periodMutationPending]);

  const savedForm = editOpen && selected ? getPeriodForm(selected) : null;
  const editChanged = savedForm !== null && (
    form.startYear !== savedForm.startYear
    || form.endYear !== savedForm.endYear
    || form.name.trim() !== savedForm.name.trim()
    || (savedForm.status === 'Draft' && (
      form.scoringConfigId !== savedForm.scoringConfigId
      || form.maxBonusPointPerPeriod !== savedForm.maxBonusPointPerPeriod
      || form.maxBonusPointPerCriteria !== savedForm.maxBonusPointPerCriteria
    ))
  );

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!can('create') || createMutation.isPending) return;
    const payload = buildPayload();
    if (payload) createMutation.mutate(payload);
  };

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !can('edit') || !editChanged || periodMutationPending) return;
    const payload = buildPayload(selected);
    if (payload) updateMutation.mutate({ id: selected.id, payload });
  };

  const nextStatus = selected?.status === 'Active' ? 'Closed' : selected?.status === 'Closed' ? 'Active' : null;
  const handleStatusChange = () => {
    if (!selected || !can('edit') || !statusAction || statusAction !== nextStatus || periodMutationPending) return;
    const { id, startYear, endYear, name, scoringConfigId, maxBonusPointPerPeriod, maxBonusPointPerCriteria } = selected;
    if (!scoringConfigId) {
      toast.error('Kỳ thi đua không có cấu hình điểm để giữ nguyên khi lưu.');
      return;
    }
    updateMutation.mutate({
      id,
      statusAction,
      payload: { startYear, endYear, name, status: statusAction, scoringConfigId, maxBonusPointPerPeriod, maxBonusPointPerCriteria },
    });
  };

  const scoringLocked = editOpen && selected !== null && selected.status !== 'Draft';
  const scoringConfigName = scoringConfigs.find((config) => config.id === form.scoringConfigId)?.name ?? selected?.scoringConfigName;

  const periodForm = (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="p-start">Năm bắt đầu <span className="text-destructive">*</span></Label>
          <Input id="p-start" type="number" value={form.startYear} onChange={(e) => setForm((f) => ({ ...f, startYear: e.target.value }))} placeholder="VD: 2025" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-end">Năm kết thúc <span className="text-destructive">*</span></Label>
          <Input id="p-end" type="number" value={form.endYear} onChange={(e) => setForm((f) => ({ ...f, endYear: e.target.value }))} placeholder="VD: 2026" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="p-name">Tên kỳ <span className="text-xs font-normal text-muted-foreground">Để trống sẽ tự đặt theo năm, VD: 2025-2026</span></Label>
        <Input id="p-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="VD: Thi đua 2025-2026" maxLength={200} />
      </div>
      {editOpen && selected ? (
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Trạng thái: {STATUS_LABELS[selected.status]}</p>
          {nextStatus && <p className="text-xs text-muted-foreground">Dùng nút {nextStatus === 'Closed' ? 'Kết thúc kỳ' : 'Mở lại kỳ'} ở danh sách kỳ để thay đổi.</p>}
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="p-status">Trạng thái</Label>
          <Select
            value={form.status}
            onValueChange={(v) => setForm((f) => ({ ...f, status: (v ?? f.status) as PeriodStatusApi }))}
            itemToStringLabel={(status) => STATUS_LABELS[status as PeriodStatusApi] ?? 'Trạng thái kỳ thi đua'}
          >
            <SelectTrigger id="p-status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Active">Đang áp dụng</SelectItem>
              <SelectItem value="Closed">Đã kết thúc</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="p-scoring-config">Cấu hình điểm <span className="text-destructive">*</span></Label>
        <Select
          value={form.scoringConfigId}
          disabled={scoringLocked}
          onValueChange={(v) => setForm((f) => ({ ...f, scoringConfigId: v ?? '' }))}
          itemToStringLabel={(id) => scoringConfigs.find((config) => config.id === id)?.name ?? 'Cấu hình điểm'}
        >
          <SelectTrigger id="p-scoring-config" aria-describedby="p-scoring-config-help">
            <SelectValue placeholder="Chọn cấu hình điểm">
              {scoringLocked ? scoringConfigName || (form.scoringConfigId ? 'Cấu hình điểm đang dùng' : 'Chưa có cấu hình điểm') : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {scoringConfigs.map((config) => (
              <SelectItem key={config.id} value={config.id}>{config.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id="p-scoring-config-help" className="text-xs text-muted-foreground">
          {scoringLocked ? 'Chỉ có thể đổi cấu hình điểm khi kỳ thi đua còn ở trạng thái Nháp.' : 'Kỳ sẽ xếp loại kết quả theo các mức điểm của cấu hình này.'}
        </p>
      </div>
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="p-bonus-period">Thưởng tối đa/kỳ <span className="text-destructive">*</span></Label>
          <Input
            id="p-bonus-period"
            type="number"
            min="0"
            step="0.5"
            value={form.maxBonusPointPerPeriod}
            disabled={scoringLocked}
            aria-describedby="p-bonus-help"
            onChange={(e) => setForm((f) => ({ ...f, maxBonusPointPerPeriod: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-bonus-criteria">Thưởng tối đa/tiêu chí con <span className="text-destructive">*</span></Label>
          <Input
            id="p-bonus-criteria"
            type="number"
            min="0"
            step="0.5"
            value={form.maxBonusPointPerCriteria}
            disabled={scoringLocked}
            aria-describedby="p-bonus-help"
            onChange={(e) => setForm((f) => ({ ...f, maxBonusPointPerCriteria: e.target.value }))}
          />
        </div>
      </div>
      <p id="p-bonus-help" className="text-xs text-muted-foreground">
        {scoringLocked
          ? 'Cấu hình điểm thưởng chỉ chỉnh được khi kỳ thi đua còn ở trạng thái Nháp.'
          : 'Giới hạn tổng điểm thưởng một địa phương nhận được trong kỳ và điểm thưởng tối đa trên mỗi tiêu chí con.'}
      </p>
    </>
  );

  return (
    <div>
      {!embedded && <PageHeader
        title="Quản lý Kỳ thi đua"
        description="Khai báo các kỳ thi đua. Mỗi nhóm tiêu chí thuộc một kỳ — khi công bố kết quả sẽ chọn theo kỳ."
        className="pb-3 border-b-0"
      />}

      <DataTable
        data={periods}
        columns={columns}
        variant="list"
        stickyRightColumnId={canEditPeriod || canDeletePeriod ? 'actions' : undefined}
        className="[&_.grid[data-state=selected]]:bg-primary/15 [&_.grid[class~='bg-primary/10']]:shadow-[inset_3px_0_0_hsl(var(--primary))] [&_[role=columnheader]:last-child]:bg-primary [&_.grid>div:last-child]:bg-card [&_.grid[data-state=selected]>div:last-child]:bg-primary/15"
        columnVisibilityStorageKey="table:name|startYear|endYear|scoringConfigName|bonusLimits|status"
        getRowId={(row) => row.id}
        selectedRowId={selected?.id}
        loading={periodsQuery.isLoading}
        pageSize={10}
        onRowClick={periodMutationPending ? undefined : setSelected}
        onRowDoubleClick={periodMutationPending ? undefined : openEdit}
        toolbarLeading={
          <div className="relative w-full sm:w-[300px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <FilterTextInput
              type="search"
              value={search}
              onChange={setSearch}
              aria-label="Tìm tên kỳ thi đua"
              placeholder="Tìm tên kỳ thi đua…"
              className="h-9 w-full pl-9"
            />
          </div>
        }
        filters={
          <FilterSelect
            label="Trạng thái"
            value={statusFilter}
            onChange={setStatusFilter}
            options={Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))}
          />
        }
        onClearFilters={() => { setSearch(''); setStatusFilter(''); }}
        activeFilters={statusFilter ? [{ label: 'Trạng thái', value: STATUS_LABELS[statusFilter as PeriodStatusApi], onClear: () => setStatusFilter('') }] : undefined}
        emptyState={search.trim() || statusFilter
          ? { title: 'Không tìm thấy kỳ thi đua', description: 'Thử điều kiện lọc khác.' }
          : { title: 'Chưa có kỳ thi đua', description: 'Tạo kỳ đầu tiên để gắn nhóm tiêu chí.' }}
        toolbar={
          <Button
            variant="default"
            size="sm"
            className="h-9!"
            onClick={() => { setSelected(null); setForm(emptyForm); setCreateOpen(true); }}
            action="create"
          >
            <Plus className="size-4" /> Thêm kỳ
          </Button>
        }
      />

      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Thêm kỳ thi đua"
        onSubmit={handleCreate}
        submitLabel="Tạo kỳ"
        submitAction="create"
        submitVariant="default"
        submitDisabled={createMutation.isPending}
      >
        {periodForm}
      </FormDialog>

      <FormDialog
        open={editOpen}
        onOpenChange={(open) => { setEditOpen(open); if (!open) setSelected(null); }}
        title="Chỉnh sửa kỳ thi đua"
        description={selected?.name}
        onSubmit={handleEdit}
        submitLabel="Lưu"
        submitAction="edit"
        submitDisabled={!editChanged || periodMutationPending}
        size="max-w-lg sm:max-w-lg [&_[data-slot=dialog-footer]_button:disabled]:opacity-50"
      >
        {periodForm}
      </FormDialog>

      {/* ConfirmDialog giữ biểu tượng cảnh báo; chỉ đổi nút xác nhận ở hai hộp thoại của trang. */}
      <style>{`
        [data-slot="dialog-content"]:has([data-period-danger]) [data-slot="dialog-footer"] > :last-child > button {
          border-color: #C0352B;
          background: hsl(var(--background));
          color: #C0352B;
          box-shadow: none;
        }
        [data-slot="dialog-content"]:has([data-period-danger]) [data-slot="dialog-footer"] > :last-child > button:hover {
          background: color-mix(in srgb, #C0352B 5%, hsl(var(--background)));
        }
      `}</style>
      <ConfirmDialog
        open={statusAction !== null && Boolean(selected)}
        onOpenChange={(open) => { if (!open) setStatusAction(null); }}
        title={statusAction === 'Closed' ? 'Kết thúc kỳ thi đua?' : 'Mở lại kỳ thi đua?'}
        description={statusAction === 'Closed'
          ? <span data-period-danger>“{selected?.name}” sẽ chuyển sang Đã kết thúc và không còn dùng để áp dụng nhóm tiêu chí cho địa phương.</span>
          : `“${selected?.name ?? ''}” sẽ quay lại trạng thái Đang áp dụng và được dùng để áp dụng nhóm tiêu chí cho địa phương.`}
        confirmLabel={statusAction === 'Closed' ? 'Kết thúc kỳ' : 'Mở lại kỳ'}
        variant={statusAction === 'Closed' ? 'destructive' : 'default'}
        onConfirm={handleStatusChange}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Xóa kỳ thi đua?"
        description={<span data-period-danger>“{selected?.name}” sẽ bị xóa vĩnh viễn cùng các nhóm tiêu chí nháp bên trong (nếu có). Chỉ có thể xóa kỳ ở trạng thái Nháp.</span>}
        confirmLabel="Xóa kỳ"
        variant="destructive"
        onConfirm={() => {
          if (selected?.status === 'Draft' && can('delete') && !deleteMutation.isPending) deleteMutation.mutate(selected.id);
        }}
      />

    </div>
  );
}

export default function PeriodManagementPage({ embedded = false }: { embedded?: boolean }) {
  const currentRole = useAuthStore((s) => s.user?.role);
  const pathname = useLocation().pathname;
  // Giao diện và hành vi mới chỉ cho đúng ADMIN trên /thi-dua/admin; role khác (kể cả SPECIALIST) giữ baseline trước đợt Admin.
  const isAdminMockup = (pathname === '/thi-dua/admin' || pathname.startsWith('/thi-dua/admin/')) && currentRole === 'ADMIN';
  return isAdminMockup
    ? <AdminPeriodManagementPage embedded={embedded} />
    : <LegacyPeriodManagementPage embedded={embedded} />;
}

function LegacyPeriodManagementPage({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const { filters: { periodSearch: search }, setters: { periodSearch: setSearch } } = useQueryFilters({ periodSearch: '' });
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<PeriodApi | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  // Đổi trạng thái kỳ là thao tác riêng, có xác nhận nêu hệ quả (không đổi trong form).
  const [statusAction, setStatusAction] = useState<PeriodStatusApi | null>(null);

  const periodsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1PeriodsQueryKey(), { search: debouncedSearch, page: 1, pageSize: 100, sortBy: 'updatedAt', sortOrder: 'desc' }),
    queryFn: () => periodsApi.list({ search: debouncedSearch || undefined, page: 1, pageSize: 100, sortBy: 'updatedAt', sortOrder: 'desc' }),
  });

  const periods = periodsQuery.data?.items ?? [];

  // Danh sách cấu hình điểm cho select bắt buộc trong form kỳ.
  const scoringConfigsQuery = useQuery({
    queryKey: ['scoring-configs', 'options'],
    queryFn: scoringConfigsApi.listAll,
  });
  const scoringConfigs = scoringConfigsQuery.data ?? [];

  const invalidate = () => invalidateQueryResources(queryClient, [getGetApiV1PeriodsQueryKey(), getGetApiV1AuditLogsQueryKey()]);

  const buildPayload = (excludeId?: string): { startYear: number; endYear: number; name: string | null; status: PeriodStatusApi; scoringConfigId: string; maxBonusPointPerPeriod: number; maxBonusPointPerCriteria: number } | null => {
    const startYear = Number(form.startYear);
    const endYear = Number(form.endYear);
    if (!Number.isInteger(startYear) || !Number.isInteger(endYear) || startYear < 1900 || endYear > 2200) {
      toast.error('Năm bắt đầu/kết thúc không hợp lệ.');
      return null;
    }
    if (endYear < startYear) {
      toast.error('Năm kết thúc phải lớn hơn hoặc bằng năm bắt đầu.');
      return null;
    }
    if (!form.scoringConfigId) {
      toast.error('Vui lòng chọn cấu hình điểm cho kỳ thi đua.');
      return null;
    }
    const maxBonusPointPerPeriod = Number(form.maxBonusPointPerPeriod);
    const maxBonusPointPerCriteria = Number(form.maxBonusPointPerCriteria);
    if (!Number.isFinite(maxBonusPointPerPeriod) || maxBonusPointPerPeriod <= 0 || !Number.isFinite(maxBonusPointPerCriteria) || maxBonusPointPerCriteria <= 0) {
      toast.error('Điểm thưởng tối đa trong kỳ và trên tiêu chí con phải lớn hơn 0.');
      return null;
    }
    // Tên trống -> tự sinh theo năm (BE cũng vậy); check trùng trên tên đã resolve
    const name = form.name.trim();
    const resolvedName = name || `${startYear}-${endYear}`;
    if (periods.some((p) => p.id !== excludeId && p.name.trim().toLowerCase() === resolvedName.toLowerCase())) {
      toast.error('Tên kỳ thi đua đã tồn tại, vui lòng chọn tên khác.');
      return null;
    }
    return { startYear, endYear, name: name || null, status: form.status, scoringConfigId: form.scoringConfigId, maxBonusPointPerPeriod, maxBonusPointPerCriteria };
  };

  const createMutation = useMutation({
    mutationFn: (payload: ReturnType<typeof buildPayload> & object) => periodsApi.create(payload),
    onSuccess: async () => {
      toast.success('Đã tạo kỳ thi đua');
      setCreateOpen(false);
      await invalidate();
    },
    onError: (e) => toast.error(getPeriodApiError(e)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: ReturnType<typeof buildPayload> & object }) =>
      periodsApi.update(id, payload),
    onSuccess: async (updated) => {
      toast.success('Đã cập nhật kỳ thi đua');
      setSelected(updated);
      setEditOpen(false);
      await invalidate();
    },
    onError: (e) => toast.error(getPeriodApiError(e)),
  });

  const statusMutation = useMutation({
    mutationFn: ({ period, status }: { period: PeriodApi; status: PeriodStatusApi }) =>
      periodsApi.update(period.id, {
        startYear: period.startYear,
        endYear: period.endYear,
        name: period.name,
        status,
        scoringConfigId: period.scoringConfigId ?? '',
        maxBonusPointPerPeriod: period.maxBonusPointPerPeriod,
        maxBonusPointPerCriteria: period.maxBonusPointPerCriteria,
      }),
    onSuccess: async (updated) => {
      toast.success(updated.status === 'Closed' ? 'Đã kết thúc kỳ thi đua' : 'Đã mở lại kỳ thi đua');
      setSelected(updated);
      setStatusAction(null);
      await invalidate();
    },
    onError: (e) => toast.error(getPeriodApiError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => periodsApi.remove(id),
    onSuccess: async () => {
      toast.success('Đã xóa kỳ thi đua');
      setDeleteOpen(false);
      setSelected(null);
      await invalidate();
    },
    onError: (e) => toast.error(getPeriodApiError(e)),
  });

  const columns = useMemo<ColumnDef<PeriodApi>[]>(() => [
    {
      accessorKey: 'name',
      header: 'Tên kỳ',
      meta: { className: 'font-medium', list: { width: 'minmax(160px, 1fr)' } },
    },
    {
      accessorKey: 'startYear',
      header: 'Năm bắt đầu',
      enableSorting: true,
      sortDescFirst: false,
      meta: { align: 'center', sortable: true, list: { width: '160px' } },
    },
    {
      accessorKey: 'endYear',
      header: 'Năm kết thúc',
      enableSorting: true,
      sortDescFirst: false,
      meta: { align: 'center', sortable: true, list: { width: '160px' } },
    },
    {
      accessorKey: 'scoringConfigName',
      header: 'Cấu hình điểm',
      cell: ({ row }) => row.original.scoringConfigName || '—',
      meta: { list: { width: 'minmax(140px, 1fr)' } },
    },
    {
      id: 'bonusLimits',
      header: 'Điểm thưởng',
      cell: ({ row }) => `${row.original.maxBonusPointPerPeriod}/kỳ · ${row.original.maxBonusPointPerCriteria}/tiêu chí`,
      meta: { align: 'center', list: { width: '190px' } },
    },
    {
      accessorKey: 'status',
      header: 'Trạng thái',
      enableSorting: true,
      sortDescFirst: false,
      sortingFn: (rowA, rowB) => comparePeriodStatus(rowA.original.status, rowB.original.status),
      cell: ({ row }) => (
        <Badge className={STATUS_BADGE[row.original.status]}>{STATUS_LABELS[row.original.status]}</Badge>
      ),
      meta: { sortable: true, list: { width: '150px' } },
    },
  ], []);

  const openEdit = (period: PeriodApi) => {
    setSelected(period);
    setForm({
      startYear: String(period.startYear),
      endYear: String(period.endYear),
      name: period.name,
      status: period.status,
      scoringConfigId: period.scoringConfigId ?? '',
      maxBonusPointPerPeriod: String(period.maxBonusPointPerPeriod ?? 5),
      maxBonusPointPerCriteria: String(period.maxBonusPointPerCriteria ?? 1),
    });
    setEditOpen(true);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = buildPayload();
    if (payload) createMutation.mutate(payload);
  };

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const payload = buildPayload(selected?.id);
    if (payload) updateMutation.mutate({ id: selected.id, payload });
  };

  // Cấu hình điểm thưởng chỉ chỉnh được khi kỳ còn Nháp — khớp ràng buộc của BE.
  const bonusLimitsLocked = editOpen && selected?.status !== 'Draft';
  // Cấu hình điểm cũng chỉ đổi khi kỳ còn Nháp — khớp kiểm tra của BE.
  const configLocked = editOpen && selected?.status !== 'Draft';

  const periodForm = (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="p-start">Năm bắt đầu <span className="text-destructive">*</span></Label>
          <Input id="p-start" type="number" value={form.startYear} onChange={(e) => setForm((f) => ({ ...f, startYear: e.target.value }))} placeholder="VD: 2025" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-end">Năm kết thúc <span className="text-destructive">*</span></Label>
          <Input id="p-end" type="number" value={form.endYear} onChange={(e) => setForm((f) => ({ ...f, endYear: e.target.value }))} placeholder="VD: 2026" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="p-name">Tên kỳ <span className="text-xs font-normal text-muted-foreground">Để trống sẽ tự đặt theo năm, VD: 2025-2026</span></Label>
        <Input id="p-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="VD: Thi đua 2025-2026" maxLength={200} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="p-status">Trạng thái</Label>
        <Select
          value={form.status}
          disabled={editOpen}
          onValueChange={(v) => setForm((f) => ({ ...f, status: (v ?? f.status) as PeriodStatusApi }))}
          itemToStringLabel={(status) => STATUS_LABELS[status as PeriodStatusApi] ?? 'Trạng thái kỳ thi đua'}
        >
          <SelectTrigger id="p-status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="Active">Đang áp dụng</SelectItem>
            <SelectItem value="Closed">Đã kết thúc</SelectItem>
            {editOpen && <SelectItem value="Published">Đã công bố</SelectItem>}
          </SelectContent>
        </Select>
        {editOpen && <p className="text-xs text-muted-foreground">Đổi trạng thái bằng nút Kết thúc kỳ hoặc Mở lại trên thanh công cụ.</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="p-scoring-config">Cấu hình điểm <span className="text-destructive">*</span></Label>
        <Select
          value={form.scoringConfigId}
          disabled={configLocked}
          onValueChange={(v) => setForm((f) => ({ ...f, scoringConfigId: v ?? '' }))}
          itemToStringLabel={(id) => scoringConfigs.find((config) => config.id === id)?.name ?? 'Cấu hình điểm'}
        >
          <SelectTrigger id="p-scoring-config"><SelectValue placeholder="Chọn cấu hình điểm" /></SelectTrigger>
          <SelectContent>
            {scoringConfigs.map((config) => (
              <SelectItem key={config.id} value={config.id}>{config.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {configLocked
            ? 'Cấu hình điểm chỉ đổi được khi kỳ thi đua còn ở trạng thái Nháp.'
            : 'Kỳ sẽ xếp loại kết quả theo các mức điểm của cấu hình này.'}
        </p>
      </div>
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="p-bonus-period">Điểm thưởng tối đa trong kỳ <span className="text-destructive">*</span></Label>
          <Input
            id="p-bonus-period"
            type="number"
            min="0"
            step="0.5"
            value={form.maxBonusPointPerPeriod}
            disabled={bonusLimitsLocked}
            onChange={(e) => setForm((f) => ({ ...f, maxBonusPointPerPeriod: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-bonus-criteria">Điểm thưởng tối đa trên tiêu chí con <span className="text-destructive">*</span></Label>
          <Input
            id="p-bonus-criteria"
            type="number"
            min="0"
            step="0.5"
            value={form.maxBonusPointPerCriteria}
            disabled={bonusLimitsLocked}
            onChange={(e) => setForm((f) => ({ ...f, maxBonusPointPerCriteria: e.target.value }))}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {bonusLimitsLocked
          ? 'Cấu hình điểm thưởng chỉ chỉnh được khi kỳ thi đua còn ở trạng thái Nháp.'
          : 'Giới hạn tổng điểm thưởng một địa phương nhận được trong kỳ và điểm thưởng tối đa trên mỗi tiêu chí con.'}
      </p>
    </>
  );

  return (
    <div>
      {!embedded && <PageHeader
        title="Quản lý Kỳ thi đua"
        description="Khai báo các kỳ thi đua. Mỗi nhóm tiêu chí thuộc một kỳ — khi công bố kết quả sẽ chọn theo kỳ."
        className="pb-3 border-b-0"
      />}

      <DataTable
        data={periods}
        columns={columns}
        variant="list"
        getRowId={(row) => row.id}
        selectedRowId={selected?.id}
        loading={periodsQuery.isLoading}
        pageSize={10}
        onRowClick={setSelected}
        onRowDoubleClick={openEdit}
        filters={
          <FilterTextInput
            value={search}
            onChange={setSearch}
            placeholder="Tìm tên kỳ…"
            className="h-9 w-64"
          />
        }
        onClearFilters={() => setSearch('')}
        emptyState={search.trim()
          ? { title: 'Không tìm thấy kỳ thi đua', description: 'Thử từ khóa khác.' }
          : { title: 'Chưa có kỳ thi đua', description: 'Tạo kỳ đầu tiên để gắn nhóm tiêu chí.' }}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            {selected && !editOpen && !deleteOpen && !createOpen && (
              <>
                <Button variant="edit" size="sm" onClick={() => openEdit(selected)}>
                  Chỉnh sửa
                </Button>
                {selected.status === 'Active' && (
                  <Button variant="outline" size="sm" onClick={() => setStatusAction('Closed')}>Kết thúc kỳ</Button>
                )}
                {selected.status === 'Closed' && (
                  <Button variant="outline" size="sm" onClick={() => setStatusAction('Active')}>Mở lại kỳ</Button>
                )}
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={selected.status !== 'Draft'}
                  disabledReason={selected.status !== 'Draft' ? 'Chỉ có thể xóa kỳ thi đua ở trạng thái Nháp.' : undefined}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Xóa
                </Button>
              </>
            )}
            <Button size="sm" className="h-9!" onClick={() => { setSelected(null); setForm(emptyForm); setCreateOpen(true); }} action="create">
              <Plus className="h-4 w-4 ml-2" /> Thêm kỳ
            </Button>
          </div>
        }
      />

      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Thêm kỳ thi đua"
        onSubmit={handleCreate}
        submitLabel="Tạo kỳ"
        submitAction="create"
        submitDisabled={createMutation.isPending}
      >
        {periodForm}
      </FormDialog>

      <FormDialog
        open={editOpen}
        onOpenChange={(open) => { setEditOpen(open); if (!open) setSelected(null); }}
        title={`Chỉnh sửa kỳ: ${selected?.name ?? ''}`}
        onSubmit={handleEdit}
        submitLabel="Lưu thay đổi"
        submitAction="edit"
        submitDisabled={updateMutation.isPending}
      >
        {periodForm}
      </FormDialog>

      <ConfirmDialog
        open={statusAction !== null && Boolean(selected)}
        onOpenChange={(open) => { if (!open) setStatusAction(null); }}
        title={statusAction === 'Closed' ? 'Kết thúc kỳ thi đua?' : 'Mở lại kỳ thi đua?'}
        description={statusAction === 'Closed'
          ? `Kỳ ${selected?.name ?? ''} sẽ chuyển sang Đã kết thúc và không còn ở trạng thái Đang áp dụng. Hệ thống chỉ dùng kỳ Đang áp dụng để áp dụng nhóm tiêu chí cho địa phương.`
          : `Kỳ ${selected?.name ?? ''} sẽ quay lại trạng thái Đang áp dụng và được dùng để áp dụng nhóm tiêu chí cho địa phương.`}
        confirmLabel={statusAction === 'Closed' ? 'Kết thúc kỳ' : 'Mở lại kỳ'}
        variant={statusAction === 'Closed' ? 'destructive' : 'default'}
        onConfirm={() => { if (selected && statusAction) statusMutation.mutate({ period: selected, status: statusAction }); }}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Xóa kỳ thi đua?"
        description={`Xóa kỳ ${selected?.name ?? ''}? Kỳ ở trạng thái Nháp sẽ bị xóa vĩnh viễn cùng các nhóm tiêu chí nháp bên trong (nếu có).`}
        confirmLabel="Xóa kỳ"
        variant="destructive"
        onConfirm={() => selected && deleteMutation.mutate(selected.id)}
      />

    </div>
  );
}
