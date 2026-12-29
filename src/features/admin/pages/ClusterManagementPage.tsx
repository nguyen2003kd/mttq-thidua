import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGetApiV1AuditLogsQueryKey } from '@/api/endpoints/audit-logs';
import { apiQueryKey, dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import { Plus, Trash2, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import type { ColumnDef } from '@tanstack/react-table';
import { PageHeader, DataTable, Button, FilterTextInput, FormDialog, ConfirmDialog } from '@/components/core';
import { useQueryFilters } from '@/hooks/useQueryFilters';
import { useCan } from '@/hooks/useAuth';
import { useAuthStore } from '@/store/authStore';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  clustersApi,
  getClusterApiError,
  type ClusterApi,
  type ClusterWardApi,
} from '../api/clustersApi';

function getMeaningfulClusterNote(description: string | null) {
  const note = description?.trim() ?? '';
  return /^\d+\s*(?:đơn vị|phường\/xã)$/i.test(note) ? '' : note;
}

function AdminClusterManagementPage({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const can = useCan();
  const canCreate = can('create');
  const canEdit = can('edit');
  const canDelete = can('delete');
  const { filters: { clusterSearch: search }, setters: { clusterSearch: setSearch } } = useQueryFilters({ clusterSearch: '' });
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<ClusterApi | null>(null);
  const [fName, setFName] = useState('');
  const [fDescription, setFDescription] = useState('');
  const [eName, setEName] = useState('');
  const [eDescription, setEDescription] = useState('');
  const [assignWardCode, setAssignWardCode] = useState('');
  const [removeWardCodes, setRemoveWardCodes] = useState<string[]>([]);
  const [confirmedRemoveWardCodes, setConfirmedRemoveWardCodes] = useState<string[]>([]);
  const [failedRemoveWards, setFailedRemoveWards] = useState<ClusterWardApi[]>([]);
  const [pendingAddWardCodes, setPendingAddWardCodes] = useState<string[]>([]);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [fWardCodes, setFWardCodes] = useState<string[]>([]);
  const [fWardSearch, setFWardSearch] = useState('');

  const clustersQuery = useQuery({
    queryKey: dataQueryKey(apiQueryKey({}, { url: '/api/v1/clusters' })),
    queryFn: () => clustersApi.list(),
  });

  const clusters = useMemo(() => {
    const items = clustersQuery.data ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter((c) => c.name.toLowerCase().includes(term));
  }, [clustersQuery.data, search]);

  const availableWardsQuery = useQuery({
    queryKey: dataQueryKey(apiQueryKey({}, { url: '/api/v1/clusters/available-wards' })),
    queryFn: () => clustersApi.availableWards(),
    enabled: editOpen || createOpen,
  });

  const invalidateClusters = () => invalidateQueryResources(queryClient, [
    apiQueryKey({}, { url: '/api/v1/clusters' }),
    apiQueryKey({}, { url: '/api/v1/clusters/available-wards' }),
    getGetApiV1AuditLogsQueryKey(),
  ]);

  const createMutation = useMutation({
    mutationFn: async (payload: { name: string; description?: string | null; wardCodes: string[] }) => {
      const created = await clustersApi.create({ name: payload.name, description: payload.description });
      const failedWardCodes: string[] = [];
      for (const wardCode of payload.wardCodes) {
        try {
          await clustersApi.assignWard(created.id, wardCode);
        } catch {
          failedWardCodes.push(wardCode);
        }
      }
      return { created, failedWardCodes, requestedCount: payload.wardCodes.length };
    },
    onSuccess: async ({ created, failedWardCodes, requestedCount }) => {
      setCreateOpen(false);
      setFWardCodes([]);
      if (failedWardCodes.length > 0) {
        toast.warning(`Đã tạo cụm; ${failedWardCodes.length}/${requestedCount} yêu cầu gán chưa thành công. Từng yêu cầu được xử lý riêng, không lưu nguyên tử. Các mục này được giữ lại để thử lại.`);
        setSelected(created);
        setEName(created.name);
        setEDescription(getMeaningfulClusterNote(created.description));
        setRemoveWardCodes([]);
        setConfirmedRemoveWardCodes([]);
        setFailedRemoveWards([]);
        setPendingAddWardCodes(failedWardCodes);
        setEditOpen(true);
        try {
          const detail = await queryClient.fetchQuery({
            queryKey: dataQueryKey(apiQueryKey({}, { url: `/api/v1/clusters/${created.id}` })),
            queryFn: () => clustersApi.get(created.id),
            staleTime: 0,
          });
          const assignedCodes = new Set(detail.wards.map((ward) => ward.wardCode));
          setPendingAddWardCodes(failedWardCodes.filter((code) => !assignedCodes.has(code)));
          setSelected((current) => current?.id === created.id ? detail : current);
        } catch {
          // Giữ lại mã các yêu cầu gán chưa thành công trong form để thử lại.
        }
      } else {
        toast.success('Đã tạo cụm');
      }
      await invalidateClusters();
    },
    onError: (e) => toast.error(getClusterApiError(e)),
  });

  const saveMutation = useMutation({
    mutationFn: async ({
      clusterId,
      payload,
      removeWards,
      addCodes,
    }: {
      clusterId: string;
      payload: { name: string; description: string | null } | null;
      removeWards: ClusterWardApi[];
      addCodes: string[];
    }) => {
      type SaveRequest =
        | { kind: 'thông tin'; run: () => Promise<unknown> }
        | { kind: 'gỡ'; ward: ClusterWardApi; run: () => Promise<unknown> }
        | { kind: 'thêm'; wardCode: string; run: () => Promise<unknown> };
      const requests: SaveRequest[] = [];
      if (payload) {
        requests.push({ kind: 'thông tin', run: () => clustersApi.update(clusterId, payload) });
      }
      requests.push(...removeWards.map((ward) => ({
        kind: 'gỡ' as const,
        ward,
        run: () => clustersApi.removeWard(clusterId, ward.wardCode),
      })));
      requests.push(...addCodes.map((wardCode) => ({
        kind: 'thêm' as const,
        wardCode,
        run: () => clustersApi.assignWard(clusterId, wardCode),
      })));
      const results = [] as Array<
        | { request: SaveRequest; succeeded: true; value: unknown }
        | { request: SaveRequest; succeeded: false; error: unknown }
      >;
      for (const request of requests) {
        try {
          const value = await request.run();
          results.push({ request, succeeded: true, value });
        } catch (error) {
          results.push({ request, succeeded: false, error });
        }
      }
      return { clusterId, payload, results };
    },
    onSuccess: async ({ clusterId, payload, results }) => {
      const failed = results.filter((result) => !result.succeeded);
      const successfulRemoveCodes = results.flatMap((result) =>
        result.succeeded && result.request.kind === 'gỡ' ? [result.request.ward.wardCode] : [],
      );
      const failedRemoveWards = results.flatMap((result) =>
        !result.succeeded && result.request.kind === 'gỡ' ? [result.request.ward] : [],
      );
      const failedAddCodes = results.flatMap((result) =>
        !result.succeeded && result.request.kind === 'thêm' ? [result.request.wardCode] : [],
      );
      const successfulAddedWards = results.flatMap((result) => {
        if (!result.succeeded || result.request.kind !== 'thêm') return [];
        const wardCode = result.request.wardCode;
        const updated = result.value as ClusterApi;
        return updated.wards.filter((ward) => ward.wardCode === wardCode);
      });
      const detailsSaved = results.some((result) => result.succeeded && result.request.kind === 'thông tin');
      const successfulCount = results.length - failed.length;
      setSelected((current) => {
        if (current?.id !== clusterId) return current;
        const remainingWards = current.wards.filter((ward) => !successfulRemoveCodes.includes(ward.wardCode));
        const remainingCodes = new Set(remainingWards.map((ward) => ward.wardCode));
        const wards = [
          ...remainingWards,
          ...successfulAddedWards.filter((ward) => !remainingCodes.has(ward.wardCode)),
        ];
        return {
          ...current,
          ...(detailsSaved && payload ? { name: payload.name, description: payload.description } : {}),
          wards,
          wardCount: wards.length,
        };
      });
      setFailedRemoveWards(failedRemoveWards);
      setRemoveWardCodes(failedRemoveWards.map((ward) => ward.wardCode));
      setConfirmedRemoveWardCodes(failedRemoveWards.map((ward) => ward.wardCode));
      setPendingAddWardCodes(failedAddCodes);
      setAssignWardCode('');

      if (failed.length === 0) {
        toast.success('Đã lưu thay đổi cụm');
        setEditOpen(false);
        setSelected(null);
      } else if (successfulCount > 0) {
        toast.warning(`Đã lưu một phần: ${successfulCount} mục thành công, ${failed.length} mục chưa thành công. Các mục lỗi được giữ lại để thử lại; yêu cầu API từng mục, không lưu nguyên tử.`);
      } else {
        toast.error(`Chưa lưu được mục nào; ${failed.length} mục vẫn được giữ lại để thử lại.`);
      }

      await invalidateClusters();
      if (failed.length === 0) return;
      try {
        const detail = await queryClient.fetchQuery({
          queryKey: dataQueryKey(apiQueryKey({}, { url: `/api/v1/clusters/${clusterId}` })),
          queryFn: () => clustersApi.get(clusterId),
          staleTime: 0,
        });
        const refreshedCodes = new Set(detail.wards.map((ward) => ward.wardCode));
        const stillFailedRemovals = failedRemoveWards.filter((ward) => refreshedCodes.has(ward.wardCode));
        const stillFailedAdditions = failedAddCodes.filter((code) => refreshedCodes.has(code) === false);
        setSelected((current) => current?.id === clusterId ? detail : current);
        setFailedRemoveWards(stillFailedRemovals);
        setRemoveWardCodes(stillFailedRemovals.map((ward) => ward.wardCode));
        setConfirmedRemoveWardCodes(stillFailedRemovals.map((ward) => ward.wardCode));
        setPendingAddWardCodes(stillFailedAdditions);
      } catch {
        // Giữ các mục thất bại trên trạng thái hiện có khi tải lại chi tiết không thành công.
      }
    },
    onError: (error) => toast.error(getClusterApiError(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => clustersApi.remove(id),
    onSuccess: async () => {
      toast.success('Đã xóa cụm');
      setDeleteOpen(false);
      setSelected(null);
      await invalidateClusters();
    },
    onError: (e) => toast.error(getClusterApiError(e)),
  });

  const availableWards = availableWardsQuery.data ?? [];
  const clusterWards = selected?.wards ?? [];
  const clusterWardCodes = new Set(clusterWards.map((ward) => ward.wardCode));
  const assignableWards = availableWards.filter((ward) =>
    !clusterWardCodes.has(ward.code) && !pendingAddWardCodes.includes(ward.code),
  );
  const canAssignWard = availableWardsQuery.isSuccess && assignableWards.some((ward) => ward.code === assignWardCode);
  const pendingRemovalConfirmation = removeWardCodes.filter((code) => !confirmedRemoveWardCodes.includes(code));
  const hasDetailsChanges = Boolean(selected) && (
    eName.trim() !== selected?.name ||
    (getMeaningfulClusterNote(eDescription) || null) !== (getMeaningfulClusterNote(selected?.description ?? null) || null)
  );
  const hasChanges = hasDetailsChanges || confirmedRemoveWardCodes.length > 0 || pendingAddWardCodes.length > 0;
  const editPending = saveMutation.isPending;

  const columns = useMemo<ColumnDef<ClusterApi>[]>(() => [
    {
      accessorKey: 'name',
      header: 'Tên cụm',
      meta: { className: 'font-medium', list: { width: 'minmax(200px, 1.4fr)' } },
    },
    {
      accessorKey: 'description',
      header: 'Ghi chú',
      cell: ({ row }) => <span className="line-clamp-2 whitespace-pre-line break-words text-sm text-muted-foreground">{getMeaningfulClusterNote(row.original.description) || '—'}</span>,
      meta: { list: { width: 'minmax(220px, 1.6fr)' } },
    },
    {
      accessorKey: 'wardCount',
      header: 'Số đơn vị',
      cell: ({ row }) => row.original.wards.length,
      meta: { align: 'center', list: { width: '110px' } },
    },
  ], []);

  const openEdit = (cluster: ClusterApi) => {
    // Lấy lại detail mới nhất để có danh sách wards đầy đủ.
    setSelected(cluster);
    setEName(cluster.name);
    setEDescription(getMeaningfulClusterNote(cluster.description));
    setAssignWardCode('');
    setRemoveWardCodes([]);
    setConfirmedRemoveWardCodes([]);
    setFailedRemoveWards([]);
    setPendingAddWardCodes([]);
    setEditOpen(true);
    void queryClient.fetchQuery({
      queryKey: dataQueryKey(apiQueryKey({}, { url: `/api/v1/clusters/${cluster.id}` })),
      queryFn: () => clustersApi.get(cluster.id),
    }).then((detail) => setSelected((current) => current?.id === cluster.id ? detail : current)).catch(() => undefined);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) { toast.error('Vui lòng nhập tên cụm.'); return; }
    createMutation.mutate({
      name: fName.trim(),
      description: getMeaningfulClusterNote(fDescription) || null,
      wardCodes: fWardCodes,
    });
  };

  const toggleCreateWard = (code: string) => {
    setFWardCodes((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  const filteredAvailableWards = availableWards.filter((w) => {
    const term = fWardSearch.trim().toLowerCase();
    if (!term) return true;
    const label = (w.fullName ?? w.name ?? '').toLowerCase();
    return label.includes(term) || w.code.includes(term);
  });

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || editPending) return;
    if (!selected || !eName.trim()) { toast.error('Vui lòng nhập tên cụm.'); return; }
    if (!hasChanges) { toast.info('Chưa có thay đổi để lưu.'); return; }
    const description = getMeaningfulClusterNote(eDescription) || null;
    const confirmedWards = [
      ...failedRemoveWards,
      ...clusterWards.filter((ward) => confirmedRemoveWardCodes.includes(ward.wardCode)),
    ].filter((ward, index, wards) => wards.findIndex((candidate) => candidate.wardCode === ward.wardCode) === index);
    saveMutation.mutate({
      clusterId: selected.id,
      payload: hasDetailsChanges ? { name: eName.trim(), description } : null,
      removeWards: confirmedWards,
      addCodes: pendingAddWardCodes,
    });
  };

  const handleStageWard = () => {
    if (!selected || !canEdit || !canAssignWard || editPending) return;
    setPendingAddWardCodes((current) => [...new Set([...current, assignWardCode])]);
    setAssignWardCode('');
  };

  const toggleRemovalSelection = (wardCode: string, checked: boolean) => {
    if (!canEdit || editPending) return;
    setRemoveWardCodes((current) => checked
      ? [...new Set([...current, wardCode])]
      : current.filter((code) => code !== wardCode));
    setConfirmedRemoveWardCodes((current) => current.filter((code) => code !== wardCode));
    if (!checked) {
      setFailedRemoveWards((current) => current.filter((ward) => ward.wardCode !== wardCode));
    }
  };

  const handleConfirmRemoval = () => {
    if (!canEdit || pendingRemovalConfirmation.length === 0) return;
    setConfirmedRemoveWardCodes((current) => [...new Set([...current, ...pendingRemovalConfirmation])]);
    setRemoveConfirmOpen(false);
  };

  return (
    <div>
      {!embedded && <PageHeader
        title="Quản lý Cụm"
        description="Chia các phường/xã có tài khoản địa phương thành từng cụm để quản lý. Mỗi phường/xã chỉ thuộc một cụm."
        className="pb-3 border-b-0"
      />}

      <DataTable
        data={clusters}
        columns={columns}
        variant="list"
        getRowId={(row) => row.id}
        loading={clustersQuery.isLoading}
        pageSize={10}
        onRowClick={openEdit}
        inlineFilters={
          <FilterTextInput
            type="search"
            aria-label="Tìm tên cụm"
            value={search}
            onChange={setSearch}
            placeholder="Tìm tên cụm…"
            className="h-9 w-full max-w-[300px] flex-1"
          />
        }
        emptyState={search.trim()
          ? { title: 'Không tìm thấy cụm', description: 'Thử từ khóa khác.' }
          : { title: 'Chưa có cụm', description: 'Tạo cụm đầu tiên để bắt đầu nhóm phường/xã.' }}
        toolbar={canCreate ? (
          <Button size="sm" className="h-9!" onClick={() => { setFName(''); setFDescription(''); setFWardCodes([]); setFWardSearch(''); setCreateOpen(true); }} action="create">
            <Plus className="h-4 w-4 ml-2" /> Thêm cụm
          </Button>
        ) : null}
      />

      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Thêm cụm mới"
        onSubmit={handleCreate}
        submitLabel="Tạo cụm"
        submitAction="create"
        submitDisabled={createMutation.isPending}
      >
        <div className="space-y-1.5">
          <Label htmlFor="c-name">Tên cụm <span className="text-destructive">*</span></Label>
          <Input id="c-name" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="VD: Cụm số 1" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="c-description">Ghi chú</Label>
          <Textarea
            id="c-description"
            value={fDescription}
            onChange={(e) => setFDescription(e.target.value)}
            placeholder="Mô tả ngắn về cụm"
            className="max-h-20 overflow-y-auto"
          />
        </div>

        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-sm font-medium">
            Phường/xã trong cụm
            {fWardCodes.length > 0 && <span className="ml-1 text-muted-foreground">(đã chọn {fWardCodes.length})</span>}
          </p>
          <Input
            value={fWardSearch}
            onChange={(e) => setFWardSearch(e.target.value)}
            placeholder="Tìm phường/xã…"
            className="h-8"
          />
          {availableWardsQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Đang tải danh sách phường/xã…</p>
          ) : filteredAvailableWards.length === 0 ? (
            <p className="text-sm text-muted-foreground">Không còn phường/xã nào có tài khoản địa phương chưa gán cụm.</p>
          ) : (
            <ul className="max-h-48 space-y-1 overflow-y-auto pr-1">
              {filteredAvailableWards.map((w) => (
                <li key={w.code} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id={`cw-${w.code}`}
                    checked={fWardCodes.includes(w.code)}
                    onCheckedChange={() => toggleCreateWard(w.code)}
                  />
                  <Label htmlFor={`cw-${w.code}`} className="cursor-pointer font-normal">
                    {w.fullName ?? w.name ?? 'Phường/xã chưa có tên'}
                  </Label>
                </li>
              ))}
            </ul>
          )}
        </div>
      </FormDialog>

      <FormDialog
        open={editOpen}
        onOpenChange={(open) => {
          if (!open && editPending) return;
          setEditOpen(open);
          if (!open) {
            setSelected(null);
            setRemoveWardCodes([]);
            setConfirmedRemoveWardCodes([]);
            setFailedRemoveWards([]);
            setPendingAddWardCodes([]);
            setAssignWardCode('');
            setRemoveConfirmOpen(false);
          }
        }}
        title={`${canEdit ? 'Chỉnh sửa cụm' : 'Chi tiết cụm'}: ${selected?.name ?? ''}`}
        onSubmit={handleEdit}
        submitLabel="Lưu thay đổi"
        submitAction="edit"
        hideSubmit={!canEdit}
        submitDisabled={editPending || !hasChanges}
      >
        <div className="space-y-1.5">
          <Label htmlFor="e-c-name">Tên cụm <span className="text-destructive">*</span></Label>
          <Input id="e-c-name" value={eName} disabled={!canEdit} onChange={(e) => setEName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="e-c-description">Ghi chú</Label>
          <Textarea
            id="e-c-description"
            value={eDescription}
            disabled={!canEdit}
            onChange={(e) => setEDescription(e.target.value)}
            className="max-h-20 overflow-y-auto"
          />
        </div>

        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-sm font-medium">
            Phường/xã trong cụm
            {selected && <span className="ml-1 text-muted-foreground">({clusterWards.length} đơn vị)</span>}
          </p>
          {clusterWards.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có phường/xã nào trong cụm.</p>
          ) : (
            <ul className="space-y-1.5">
              {clusterWards.map((ward) => {
                const wardName = ward.wardFullName ?? ward.wardName ?? 'Phường/xã chưa có tên';
                const removalSelected = removeWardCodes.includes(ward.wardCode);
                const removalConfirmed = confirmedRemoveWardCodes.includes(ward.wardCode);
                return (
                  <li key={ward.wardCode} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id={`remove-cw-${ward.wardCode}`}
                      checked={removalSelected}
                      disabled={!canEdit || editPending}
                      aria-label={`Chọn ${wardName} để gỡ khỏi cụm`}
                      onCheckedChange={(checked) => toggleRemovalSelection(ward.wardCode, checked === true)}
                    />
                    <Label htmlFor={`remove-cw-${ward.wardCode}`} className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 font-normal">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{wardName}</span>
                    </Label>
                    {removalConfirmed && <span className="text-xs text-muted-foreground">Sẽ gỡ khi lưu</span>}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
            <p className="text-xs text-muted-foreground">Chọn nhiều phường/xã rồi xác nhận; yêu cầu chỉ gửi khi bấm Lưu.</p>
            {canEdit && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={pendingRemovalConfirmation.length === 0 || editPending}
                onClick={() => setRemoveConfirmOpen(true)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Gỡ khỏi cụm{pendingRemovalConfirmation.length > 0 ? ` (${pendingRemovalConfirmation.length})` : ''}
              </Button>
            )}
          </div>

          {pendingAddWardCodes.length > 0 && (
            <div className="space-y-1 border-t border-border pt-2">
              <p className="text-xs font-medium text-muted-foreground">Sắp thêm ({pendingAddWardCodes.length})</p>
              <ul className="space-y-1">
                {pendingAddWardCodes.map((code) => {
                  const ward = availableWards.find((item) => item.code === code);
                  const wardName = ward?.fullName ?? ward?.name ?? 'Phường/xã chưa thể gán';
                  return (
                    <li key={code} className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">{wardName}</span>
                      {canEdit && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={editPending}
                          onClick={() => setPendingAddWardCodes((current) => current.filter((item) => item !== code))}
                        >
                          Bỏ thêm
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex items-end gap-2 pt-1">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="c-assign-ward">Thêm phường/xã (đã có tài khoản địa phương)</Label>
              <Select
                value={assignWardCode}
                onValueChange={(v) => setAssignWardCode(v ?? '')}
                disabled={!canEdit || editPending}
                itemToStringLabel={(code) => {
                  const ward = assignableWards.find((item) => item.code === code);
                  return ward?.fullName ?? ward?.name ?? 'Phường/xã chưa có tên';
                }}
              >
                <SelectTrigger id="c-assign-ward"><SelectValue placeholder="Chọn phường/xã" /></SelectTrigger>
                <SelectContent>
                  {assignableWards.map((w) => (
                  <SelectItem key={w.code} value={w.code}>{w.fullName ?? w.name ?? 'Phường/xã chưa có tên'}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              variant="success"
              size="sm"
              disabled={!canEdit || !canAssignWard || editPending}
              disabledReason={!canEdit ? 'Bạn không có quyền chỉnh sửa cụm.' : editPending ? 'Đang lưu thay đổi cụm.' : 'Chọn một phường/xã để thêm vào cụm.'}
              onClick={handleStageWard}
            >
              <Plus className="h-4 w-4" /> Thêm
            </Button>
          </div>
        </div>

        <ConfirmDialog
          open={removeConfirmOpen}
          onOpenChange={(open) => { if (!open) setRemoveConfirmOpen(false); }}
          title="Xác nhận gỡ phường/xã?"
          description={`Gỡ ${pendingRemovalConfirmation.length} phường/xã khỏi cụm ${selected?.name ?? ''} khi bấm Lưu? Nếu hủy ở bước này, chưa có yêu cầu nào gửi đến hệ thống.`}
          confirmLabel="Xác nhận gỡ"
          variant="destructive"
          onConfirm={handleConfirmRemoval}
        />
      </FormDialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Xóa cụm?"
        description={`Xóa cụm ${selected?.name ?? ''}? Các phường/xã trong cụm sẽ được gỡ và trở về trạng thái chưa gán. Hành động này không thể hoàn tác.`}
        confirmLabel="Xóa cụm"
        variant="destructive"
        onConfirm={() => canDelete && selected && deleteMutation.mutate(selected.id)}
      />

      {selected && !editOpen && !deleteOpen && canEdit && (
        <div className="mt-3 flex items-center gap-2">
          <Button variant="edit" size="sm" onClick={() => openEdit(selected)}>
            Chỉnh sửa
          </Button>
          {canDelete && <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="h-3.5 w-3.5" /> Xóa
          </Button>}
        </div>
      )}
    </div>
  );
}

function LegacyClusterManagementPage({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const { filters: { clusterSearch: search }, setters: { clusterSearch: setSearch } } = useQueryFilters({ clusterSearch: '' });
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<ClusterApi | null>(null);
  const [fName, setFName] = useState('');
  const [fDescription, setFDescription] = useState('');
  const [eName, setEName] = useState('');
  const [eDescription, setEDescription] = useState('');
  const [assignWardCode, setAssignWardCode] = useState('');
  const [fWardCodes, setFWardCodes] = useState<string[]>([]);
  const [fWardSearch, setFWardSearch] = useState('');

  const clustersQuery = useQuery({
    queryKey: dataQueryKey(apiQueryKey({}, { url: '/api/v1/clusters' })),
    queryFn: () => clustersApi.list(),
  });

  const clusters = useMemo(() => {
    const items = clustersQuery.data ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter((c) => c.name.toLowerCase().includes(term));
  }, [clustersQuery.data, search]);

  const availableWardsQuery = useQuery({
    queryKey: dataQueryKey(apiQueryKey({}, { url: '/api/v1/clusters/available-wards' })),
    queryFn: () => clustersApi.availableWards(),
    enabled: editOpen || createOpen,
  });

  const invalidateClusters = () => invalidateQueryResources(queryClient, [
    apiQueryKey({}, { url: '/api/v1/clusters' }),
    getGetApiV1AuditLogsQueryKey(),
  ]);

  const createMutation = useMutation({
    mutationFn: async (payload: { name: string; description?: string | null; wardCodes: string[] }) => {
      const created = await clustersApi.create({ name: payload.name, description: payload.description });
      const results = await Promise.allSettled(
        payload.wardCodes.map((code) => clustersApi.assignWard(created.id, code)),
      );
      const failed = results.filter((r) => r.status === 'rejected').length;
      return { created, failed };
    },
    onSuccess: async ({ failed }) => {
      if (failed > 0) {
        toast.warning(`Đã tạo cụm, nhưng ${failed} phường/xã không gán được.`);
      } else {
        toast.success('Đã tạo cụm');
      }
      setCreateOpen(false);
      setFWardCodes([]);
      await invalidateClusters();
    },
    onError: (e) => toast.error(getClusterApiError(e)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: { name: string; description?: string | null } }) =>
      clustersApi.update(id, payload),
    onSuccess: async (updated) => {
      toast.success('Đã cập nhật cụm');
      setSelected(updated);
      await invalidateClusters();
    },
    onError: (e) => toast.error(getClusterApiError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => clustersApi.remove(id),
    onSuccess: async () => {
      toast.success('Đã xóa cụm');
      setDeleteOpen(false);
      setSelected(null);
      await invalidateClusters();
    },
    onError: (e) => toast.error(getClusterApiError(e)),
  });

  const assignMutation = useMutation({
    mutationFn: ({ clusterId, wardCode }: { clusterId: string; wardCode: string }) =>
      clustersApi.assignWard(clusterId, wardCode),
    onSuccess: async (updated) => {
      toast.success('Đã thêm phường/xã vào cụm');
      setSelected(updated);
      setAssignWardCode('');
      await invalidateClusters();
    },
    onError: (e) => toast.error(getClusterApiError(e)),
  });

  const removeWardMutation = useMutation({
    mutationFn: ({ clusterId, wardCode }: { clusterId: string; wardCode: string }) =>
      clustersApi.removeWard(clusterId, wardCode),
    onSuccess: async (_res, vars) => {
      toast.success('Đã gỡ phường/xã khỏi cụm');
      if (selected) {
        setSelected({
          ...selected,
          wardCount: selected.wards.filter((w) => w.wardCode !== vars.wardCode).length,
          wards: selected.wards.filter((w) => w.wardCode !== vars.wardCode),
        });
      }
      await invalidateClusters();
    },
    onError: (e) => toast.error(getClusterApiError(e)),
  });

  const availableWards = availableWardsQuery.data ?? [];
  const clusterWards = selected?.wards ?? [];

  const columns = useMemo<ColumnDef<ClusterApi>[]>(() => [
    {
      accessorKey: 'name',
      header: 'Tên cụm',
      meta: { className: 'font-medium', list: { width: 'minmax(200px, 1.4fr)' } },
    },
    {
      accessorKey: 'description',
      header: 'Mô tả',
      cell: ({ row }) => <span className="line-clamp-2 text-sm text-muted-foreground">{row.original.description ?? '—'}</span>,
      meta: { list: { width: 'minmax(220px, 1.6fr)' } },
    },
    {
      accessorKey: 'wardCount',
      header: 'Phường/xã',
      meta: { align: 'center', list: { width: '110px' } },
    },
  ], []);

  const openEdit = (cluster: ClusterApi) => {
    // Lấy lại detail mới nhất để có danh sách wards đầy đủ.
    setSelected(cluster);
    setEName(cluster.name);
    setEDescription(cluster.description ?? '');
    setAssignWardCode('');
    setEditOpen(true);
    void queryClient.fetchQuery({
      queryKey: dataQueryKey(apiQueryKey({}, { url: `/api/v1/clusters/${cluster.id}` })),
      queryFn: () => clustersApi.get(cluster.id),
    }).then((detail) => setSelected(detail)).catch(() => undefined);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) { toast.error('Vui lòng nhập tên cụm.'); return; }
    createMutation.mutate({ name: fName.trim(), description: fDescription.trim() || null, wardCodes: fWardCodes });
  };

  const toggleCreateWard = (code: string) => {
    setFWardCodes((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  const filteredAvailableWards = availableWards.filter((w) => {
    const term = fWardSearch.trim().toLowerCase();
    if (!term) return true;
    const label = (w.fullName ?? w.name ?? w.code).toLowerCase();
    return label.includes(term) || w.code.includes(term);
  });

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !eName.trim()) { toast.error('Vui lòng nhập tên cụm.'); return; }
    updateMutation.mutate({ id: selected.id, payload: { name: eName.trim(), description: eDescription.trim() || null } });
  };

  return (
    <div>
      {!embedded && <PageHeader
        title="Quản lý Cụm"
        description="Chia các phường/xã có tài khoản địa phương thành từng cụm để quản lý. Mỗi phường/xã chỉ thuộc một cụm."
        className="pb-3 border-b-0"
      />}

      <DataTable
        data={clusters}
        columns={columns}
        variant="list"
        getRowId={(row) => row.id}
        loading={clustersQuery.isLoading}
        pageSize={10}
        onRowClick={openEdit}
        filters={
          <FilterTextInput
            value={search}
            onChange={setSearch}
            placeholder="Tìm tên cụm…"
            className="h-9 w-64"
          />
        }
        onClearFilters={() => setSearch('')}
        emptyState={{ title: 'Chưa có cụm', description: 'Tạo cụm đầu tiên để bắt đầu nhóm phường/xã.' }}
        toolbar={
          <Button size="sm" className="h-9!" onClick={() => { setFName(''); setFDescription(''); setFWardCodes([]); setFWardSearch(''); setCreateOpen(true); }} action="create">
            <Plus className="h-4 w-4 ml-2" /> Thêm cụm
          </Button>
        }
      />

      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Thêm cụm mới"
        onSubmit={handleCreate}
        submitLabel="Tạo cụm"
        submitAction="create"
        submitDisabled={createMutation.isPending}
      >
        <div className="space-y-1.5">
          <Label htmlFor="c-name">Tên cụm <span className="text-destructive">*</span></Label>
          <Input id="c-name" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="VD: Cụm số 1" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="c-description">Mô tả</Label>
          <Input id="c-description" value={fDescription} onChange={(e) => setFDescription(e.target.value)} placeholder="Mô tả ngắn về cụm" />
        </div>

        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-sm font-medium">
            Phường/xã trong cụm
            {fWardCodes.length > 0 && <span className="ml-1 text-muted-foreground">(đã chọn {fWardCodes.length})</span>}
          </p>
          <Input
            value={fWardSearch}
            onChange={(e) => setFWardSearch(e.target.value)}
            placeholder="Tìm phường/xã…"
            className="h-8"
          />
          {availableWardsQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Đang tải danh sách phường/xã…</p>
          ) : filteredAvailableWards.length === 0 ? (
            <p className="text-sm text-muted-foreground">Không còn phường/xã nào có tài khoản địa phương chưa gán cụm.</p>
          ) : (
            <ul className="max-h-48 space-y-1 overflow-y-auto pr-1">
              {filteredAvailableWards.map((w) => (
                <li key={w.code} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id={`cw-${w.code}`}
                    checked={fWardCodes.includes(w.code)}
                    onCheckedChange={() => toggleCreateWard(w.code)}
                  />
                  <Label htmlFor={`cw-${w.code}`} className="cursor-pointer font-normal">
                    {w.fullName ?? w.name ?? w.code}
                  </Label>
                </li>
              ))}
            </ul>
          )}
        </div>
      </FormDialog>

      <FormDialog
        open={editOpen}
        onOpenChange={(open) => { setEditOpen(open); if (!open) setSelected(null); }}
        title={`Chỉnh sửa cụm: ${selected?.name ?? ''}`}
        onSubmit={handleEdit}
        submitLabel="Lưu thay đổi"
        submitAction="edit"
        submitDisabled={updateMutation.isPending}
      >
        <div className="space-y-1.5">
          <Label htmlFor="e-c-name">Tên cụm <span className="text-destructive">*</span></Label>
          <Input id="e-c-name" value={eName} onChange={(e) => setEName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="e-c-description">Mô tả</Label>
          <Input id="e-c-description" value={eDescription} onChange={(e) => setEDescription(e.target.value)} />
        </div>

        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-sm font-medium">Phường/xã trong cụm</p>
          {clusterWards.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có phường/xã nào trong cụm.</p>
          ) : (
            <ul className="space-y-1.5">
              {clusterWards.map((ward) => (
                <li key={ward.wardCode} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                    {ward.wardFullName ?? ward.wardName ?? ward.wardCode}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive hover:bg-destructive/10"
                    disabled={removeWardMutation.isPending}
                    onClick={() => selected && removeWardMutation.mutate({ clusterId: selected.id, wardCode: ward.wardCode })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-end gap-2 pt-1">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="c-assign-ward">Thêm phường/xã (đã có tài khoản địa phương)</Label>
              <Select value={assignWardCode} onValueChange={(v) => setAssignWardCode(v ?? '')}>
                <SelectTrigger id="c-assign-ward"><SelectValue placeholder="Chọn phường/xã" /></SelectTrigger>
                <SelectContent>
                  {availableWards.map((w) => (
                    <SelectItem key={w.code} value={w.code}>{w.fullName ?? w.name ?? w.code}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              variant="success"
              size="sm"
              disabled={!assignWardCode || assignMutation.isPending}
              disabledReason="Chọn một phường/xã để thêm vào cụm."
              onClick={() => selected && assignWardCode && assignMutation.mutate({ clusterId: selected.id, wardCode: assignWardCode })}
            >
              <Plus className="h-4 w-4" /> Thêm
            </Button>
          </div>
        </div>
      </FormDialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Xóa cụm?"
        description={`Xóa cụm ${selected?.name ?? ''}? Các phường/xã trong cụm sẽ được gỡ và trở về trạng thái chưa gán. Hành động này không thể hoàn tác.`}
        confirmLabel="Xóa cụm"
        variant="destructive"
        onConfirm={() => selected && deleteMutation.mutate(selected.id)}
      />

      {selected && !editOpen && !deleteOpen && (
        <div className="mt-3 flex items-center gap-2">
          <Button variant="edit" size="sm" onClick={() => selected && openEdit(selected)}>
            Chỉnh sửa
          </Button>
          <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="h-3.5 w-3.5" /> Xóa
          </Button>
        </div>
      )}
    </div>
  );
}

export default function ClusterManagementPage({ embedded = false }: { embedded?: boolean }) {
  const currentRole = useAuthStore((s) => s.user?.role);
  const pathname = useLocation().pathname;
  // Giao diện và hành vi mới chỉ cho đúng ADMIN trên /thi-dua/admin; role khác (kể cả SPECIALIST) giữ baseline trước đợt Admin.
  const isAdminMockup = (pathname === '/thi-dua/admin' || pathname.startsWith('/thi-dua/admin/')) && currentRole === 'ADMIN';
  return isAdminMockup
    ? <AdminClusterManagementPage embedded={embedded} />
    : <LegacyClusterManagementPage embedded={embedded} />;
}
