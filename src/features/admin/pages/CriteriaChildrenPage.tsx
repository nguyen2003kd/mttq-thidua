import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGetApiV1CriteriaGroupsQueryKey, getGetApiV1CriteriaGroupsIdQueryKey } from '@/api/endpoints/criteria-groups';
import { getGetApiV1SubmissionsQueryKey } from '@/api/endpoints/submissions';
import { getGetApiV1FilesQueryKey } from '@/api/endpoints/files';
import { getGetApiV1AuditLogsQueryKey } from '@/api/endpoints/audit-logs';
import { apiQueryKey, dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangle, ArrowLeft, Eye, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, ConfirmDialog, DataTable, EmptyState, FileAttachmentList, FileUpload, FilterSelect, FormDialog, PageHeader, PageLoading, TruncatedText } from '@/components/core';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useFileUpload } from '@/hooks/useFileUpload';
import { useQueryFilters } from '@/hooks/useQueryFilters';

import { criteriaGroupsApi, getCriteriaApiError, type CriteriaApi } from '@/features/admin/api/criteriaGroupsApi';
import { useCanCriteria } from '@/hooks/useAuth';
import { validateCriteriaApplication } from '@/features/admin/criteriaValidation';
import type { CriteriaItem } from '@/types/domain';
import { formatVietnamDeadlineAmPm, parseVietnamDateTime, toVietnamDateTimeInput, toVietnamOffsetDateTime } from '@/lib/vietnamDateTime';

const toDateTimeInput = toVietnamDateTimeInput;
const getCurrentLocalDateTime = () => toVietnamDateTimeInput(Date.now());

const toItem = (criterion: CriteriaApi, order: number): CriteriaItem => ({
  id: criterion.id, name: criterion.content, maxScore: criterion.maxPoint,
  deadline: criterion.deadline ?? undefined, note: criterion.note ?? undefined, order,
  type: criterion.type === 'Supplementary' ? 'Supplementary' : criterion.type === 'LateAdded' ? 'LateAdded' : 'Standard', status: criterion.status,
});

interface EditorProps {
  open: boolean; onOpenChange: (open: boolean) => void; item: CriteriaItem | null; readonly?: boolean;
  parentDeadline?: string | null;
  groupApplied?: boolean;
  onSave: (value: Omit<CriteriaItem, 'id' | 'order' | 'updatedAt'>) => void; saving: boolean;
}

function CriteriaItemDialog({ open, onOpenChange, item, readonly = false, parentDeadline, groupApplied = false, onSave, saving }: EditorProps) {
  const [name, setName] = useState(''); const [score, setScore] = useState('');
  const [deadline, setDeadline] = useState(''); const [note, setNote] = useState(''); const [error, setError] = useState('');
  const parentDeadlineInput = toDateTimeInput(parentDeadline);
  useEffect(() => { if (!open) return; setName(item?.name ?? ''); setScore(item?.maxScore?.toString() ?? ''); setDeadline(toDateTimeInput(item?.deadline)); setNote(item?.note ?? ''); setError(''); }, [open, item]);
  const submit = (event: FormEvent) => {
    event.preventDefault(); if (readonly) return onOpenChange(false);
    const maxScore = Number(score);
    if (!name.trim()) return setError('Nội dung tiêu chí là bắt buộc.');
    if (!Number.isFinite(maxScore) || maxScore <= 0) return setError('Điểm chuẩn phải lớn hơn 0.');
    if (deadline && parseVietnamDateTime(deadline) < Date.now()) return setError('Hạn nộp không được ở thời gian quá khứ.');
    if (deadline && parentDeadline && parseVietnamDateTime(deadline) > parseVietnamDateTime(parentDeadline)) {
      return setError('Hạn nộp của tiêu chí con không được vượt quá hạn nộp của tiêu chí cha.');
    }
    onSave({ name: name.trim(), maxScore, deadline: deadline || undefined, note: note.trim() || undefined });
  };
  return <FormDialog open={open} onOpenChange={onOpenChange} title={readonly ? 'Xem tiêu chí con' : item ? 'Sửa tiêu chí con' : 'Thêm mới tiêu chí con'} description={groupApplied && item && !readonly ? 'Nhóm đã áp dụng: mọi thay đổi được ghi vào lịch sử và thông báo tới tất cả địa phương đang áp dụng.' : 'Nhập thông tin tiêu chí con.'} onSubmit={submit} submitLabel={readonly ? 'Đóng' : 'Lưu'} cancelLabel="Đóng" hideCancel={readonly} submitDisabled={saving} submitCriteriaAction={readonly ? undefined : item ? 'edit' : 'create'}>
    <div className="space-y-1.5"><Label htmlFor="child-name">Nội dung <span className="text-destructive">★</span></Label><Input id="child-name" value={name} onChange={(event) => setName(event.target.value)} disabled={readonly || saving} /></div>
    <div className="space-y-1.5"><Label htmlFor="child-score">Điểm chuẩn <span className="text-destructive">★</span></Label><Input id="child-score" type="number" min={0} step="any" value={score} onChange={(event) => setScore(event.target.value)} disabled={readonly || saving} /><p className="text-xs text-muted-foreground">Điểm thưởng tối đa trên mỗi tiêu chí con do kỳ thi đua quy định.</p></div>
    <div className="space-y-1.5"><Label htmlFor="child-deadline">Hạn nộp</Label><Input id="child-deadline" type="datetime-local" min={getCurrentLocalDateTime()} max={parentDeadlineInput || undefined} value={deadline} onChange={(event) => setDeadline(event.target.value)} disabled={readonly || saving} /><p className="text-xs text-muted-foreground">Không được quá hạn nộp của tiêu chí cha{parentDeadlineInput ? ` (${parentDeadlineInput.replace('T', ' ')})` : ''}.</p></div>
    <div className="space-y-1.5"><Label htmlFor="child-note">Ghi chú</Label><Textarea id="child-note" rows={3} value={note} onChange={(event) => setNote(event.target.value)} disabled={readonly || saving} /></div>
    {error && <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-destructive"><AlertTriangle className="size-4 shrink-0" />{error}</p>}
  </FormDialog>;
}

export default function CriteriaChildrenPage() {
  const { id } = useParams<{ id: string }>(); const queryClient = useQueryClient();
  const { filters: { search: initialSearch, sort }, setters: { sort: setSort } } = useQueryFilters({ search: '', sort: 'createdAt-asc' });
  const [search, setSearch] = useState(initialSearch);
  const [selected, setSelected] = useState<CriteriaItem | null>(null);
  const [editor, setEditor] = useState<{ item: CriteriaItem | null; readonly: boolean } | null>(null);
  const [applyOpen, setApplyOpen] = useState(false); const [saving, setSaving] = useState(false);
  const [applyFiles, setApplyFiles] = useState<File[]>([]); const [applyError, setApplyError] = useState('');
  const [applyValidationMessage, setApplyValidationMessage] = useState('');
  const { uploading, uploadProgress } = useFileUpload();
  const canCriteria = useCanCriteria();
  const { data: group, isLoading, error } = useQuery({ queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(id ?? '')), queryFn: () => criteriaGroupsApi.get(id!), enabled: Boolean(id) });
  const [sortBy, sortOrder] = sort.split('-') as ['createdAt' | 'content' | 'maxPoint' | 'deadline', 'asc' | 'desc'];
  const { data: criteriaPage, isLoading: isLoadingCriteria } = useQuery({
    queryKey: dataQueryKey([...getGetApiV1CriteriaGroupsIdQueryKey(id ?? ''), 'criteria'], { search, type: 'Standard', sortBy, sortOrder, page: 1, pageSize: 100 }),
    queryFn: () => criteriaGroupsApi.listCriteria(id!, { search: search || undefined, type: 'Standard', sortBy, sortOrder, page: 1, pageSize: 100 }),
    enabled: Boolean(id),
  });
  const canCreateCriteria = canCriteria('create');
  const canEditCriteria = canCriteria('edit');
  const canDeleteCriteria = canCriteria('delete');
  const canApplyCriteria = canCriteria('assign');
  const canManageChildren = canCriteria('manage-children');
  const canReorderCriteria = canCriteria('reorder');
  const invalidateCriteria = () => invalidateQueryResources(queryClient, [
    getGetApiV1CriteriaGroupsQueryKey(),
    apiQueryKey({}, { url: '/api/v1/criteria' }),
    getGetApiV1SubmissionsQueryKey(),
    apiQueryKey({}, { url: '/api/v1/submission-results' }),
    getGetApiV1AuditLogsQueryKey(),
  ]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteMutation = useMutation({
    mutationFn: (criteriaId: string) => criteriaGroupsApi.deleteCriteria(criteriaId),
    onSuccess: async (updatedGroup) => {
      await invalidateCriteria();
      setDeleteOpen(false);
      setSelected(null);
      toast.success(`Đã xóa tiêu chí. Tổng điểm tối đa của nhóm vẫn giữ nguyên ${updatedGroup.maxPoint} điểm.`);
    },
    onError: (apiError) => toast.error(getCriteriaApiError(apiError)),
  });
  const groupCriteria = useMemo(() => group?.criteria.filter((criterion) => (criterion.type === 'Standard' || criterion.type === 'LateAdded') && criterion.status !== 'Deleted').map(toItem) ?? [], [group]);
  const appliedCriteria = useMemo(() => groupCriteria.filter((item) => item.status === 'Applied'), [groupCriteria]);
  const criteriaMaxPointTotal = useMemo(() => groupCriteria.reduce((total, item) => total + item.maxScore, 0), [groupCriteria]);
  const criteria = useMemo(() => criteriaPage?.items.map(toItem) ?? [], [criteriaPage]);
  const hideChildStatus = group?.status === 'Draft';
  const reorderMutation = useMutation({
    mutationFn: ({ ids }: { ids: string[] }) => criteriaGroupsApi.reorderCriteria(id!, ids),
    onSuccess: async () => { await invalidateCriteria(); },
    onError: (apiError) => toast.error(getCriteriaApiError(apiError)),
  });
  const isCanonicalOrder = sortBy === 'createdAt' && !search;
  const canReorder = canManageChildren && canReorderCriteria && Boolean(group) && group!.status !== 'Published' && isCanonicalOrder && !reorderMutation.isPending;
  const handleReorder = (draggedId: string, targetId: string, position: 'before' | 'after') => {
    if (!canReorder || !canManageChildren) return;
    const ids = criteria.map((item) => item.id);
    const from = ids.indexOf(draggedId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    const reordered = [...ids];
    reordered.splice(from, 1);
    const insertAt = reordered.indexOf(targetId) + (position === 'after' ? 1 : 0);
    reordered.splice(insertAt, 0, draggedId);
    reorderMutation.mutate({ ids: reordered });
  };
  const columns = useMemo<ColumnDef<CriteriaItem>[]>(() => [
    {
      accessorKey: 'name',
      header: 'Nội dung tiêu chí con',
      cell: ({ row }) => <TruncatedText value={row.original.name} className="font-medium" />,
      meta: { list: { width: 'minmax(300px,2fr)' } },
    },
    {
      accessorKey: 'maxScore',
      header: 'Điểm chuẩn',
      meta: { align: 'center', sortable: true, list: { width: 'minmax(110px,0.7fr)' } },
    },
    {
      accessorKey: 'deadline',
      header: 'Hạn nộp',
      sortDescFirst: true,
      cell: ({ row }) => formatVietnamDeadlineAmPm(row.original.deadline),
      meta: { sortable: true, list: { width: 'minmax(195px,0.9fr)' } },
    },
    {
      accessorFn: (row) => hideChildStatus ? '' : row.status === 'Deleted' ? 'Vô hiệu' : row.status === 'Applied' ? 'Đã áp dụng' : 'Nháp',
      id: 'status',
      header: 'Trạng thái',
      cell: ({ row }) => hideChildStatus
        ? null
        : row.original.status === 'Deleted'
          ? <Badge variant="secondary">Vô hiệu</Badge>
          : row.original.status === 'Applied'
            ? <Badge variant="success">Đã áp dụng</Badge>
            : <Badge variant="secondary">Nháp</Badge>,
      meta: { align: 'center', sortable: true, list: { width: 'minmax(120px,0.75fr)' } },
    },
    {
      accessorKey: 'note',
      header: 'Ghi chú',
      cell: ({ row }) => <TruncatedText value={row.original.note} className="text-muted-foreground" />,
      meta: { list: { width: 'minmax(180px,1.1fr)' } },
    },
  ], [hideChildStatus]);
  if (isLoading) return <PageLoading label="Đang tải nhóm tiêu chí…" />;
  if (!group) return <EmptyState title="Không tìm thấy nhóm tiêu chí" description={error ? getCriteriaApiError(error) : 'Nhóm tiêu chí không tồn tại hoặc đã bị xóa.'} />;
  const pointValidation = validateCriteriaApplication(group.maxPoint, appliedCriteria.map((item) => item.maxScore));
  const canApply = group.status === 'Draft' && pointValidation.success;
  const openCreateEditor = () => {
    if (!canCreateCriteria || !canManageChildren || group.status === 'Published') return;
    if (Math.round(criteriaMaxPointTotal * 100) >= Math.round(group.maxPoint * 100)) {
      const message = criteriaMaxPointTotal > group.maxPoint
        ? `Tổng điểm tối đa của các tiêu chí con (${criteriaMaxPointTotal}) đã vượt quá ${group.maxPoint} điểm của nhóm tiêu chí.`
        : `Tổng điểm tối đa của các tiêu chí con đã đủ ${group.maxPoint} điểm, bằng điểm tối đa của nhóm tiêu chí. Không thể thêm tiêu chí mới.`;
      toast.warning(message);
      return;
    }
    setEditor({ item: null, readonly: false });
  };
  const saveItem = async (value: Omit<CriteriaItem, 'id' | 'order' | 'updatedAt'>) => {
    const current = editor?.item; const siblingTotal = groupCriteria.filter((item) => item.id !== current?.id).reduce((sum, item) => sum + item.maxScore, 0);
    if (!canManageChildren || group.status === 'Published' || current?.status === 'Deleted' || (current ? !canEditCriteria : !canCreateCriteria)) return;
    if (siblingTotal + value.maxScore > group.maxPoint) return toast.error(`Tổng điểm tiêu chí (${siblingTotal + value.maxScore}) không được vượt quá ${group.maxPoint} điểm của nhóm.`);
    setSaving(true);
    try {
      const payload = { content: value.name, maxPoint: value.maxScore, deadline: toVietnamOffsetDateTime(value.deadline), note: value.note };
      if (current) await criteriaGroupsApi.updateCriteria(current.id, { ...payload, changeReason: 'Cập nhật tiêu chí từ giao diện quản lý.' });
      else await criteriaGroupsApi.createBulk(group.id, [{ type: 'Standard', ...payload }]);
      await invalidateCriteria();
      toast.success(current ? 'Đã cập nhật tiêu chí.' : 'Đã thêm tiêu chí.'); setEditor(null); setSelected(null); setApplyValidationMessage('');
    } catch (apiError) { toast.error(getCriteriaApiError(apiError)); } finally { setSaving(false); }
  };
  const apply = async () => {
    if (!canApplyCriteria || group.status !== 'Draft') return;
    setSaving(true);
    try {
      const latestGroup = await queryClient.fetchQuery({
        queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(group.id)),
        queryFn: () => criteriaGroupsApi.get(group.id),
        staleTime: 0,
      });
      if (latestGroup.status !== 'Draft') {
        toast.error('Chỉ nhóm tiêu chí ở trạng thái Nháp mới có thể áp dụng.');
        return;
      }
      const validation = validateCriteriaApplication(
        latestGroup.maxPoint,
        latestGroup.criteria.filter((item) => item.status === 'Applied').map((item) => item.maxPoint),
      );
      if (!validation.success) {
        toast.error(validation.message);
        return;
      }
      await criteriaGroupsApi.apply(group.id, applyFiles);
      await invalidateQueryResources(queryClient, [
        getGetApiV1CriteriaGroupsQueryKey(),
        getGetApiV1SubmissionsQueryKey(),
        getGetApiV1FilesQueryKey(),
        getGetApiV1AuditLogsQueryKey(),
      ]);
      toast.success('Đã áp dụng nhóm tiêu chí cho các đơn vị địa phương.');
      setApplyOpen(false);
      setApplyFiles([]);
      setApplyError('');
    }
    catch (apiError) { toast.error(getCriteriaApiError(apiError)); } finally { setSaving(false); }
  };
  const openApplyDialog = () => {
    if (!canApplyCriteria || group.status !== 'Draft') return;
    const validation = validateCriteriaApplication(group.maxPoint, appliedCriteria.map((item) => item.maxScore));
    if (!validation.success) {
      setApplyValidationMessage(validation.message ?? 'Không thể áp dụng nhóm tiêu chí.');
      return;
    }
    setApplyValidationMessage('');
    setApplyFiles([]);
    setApplyError('');
    setApplyOpen(true);
  };
  return <div className="flex min-h-full flex-col gap-5">
    <div className="flex items-center gap-2 text-sm text-muted-foreground"><Link to="/chuyen-vien/tieu-chi" className="hover:text-primary">Quản lý tiêu chí</Link><span>/</span><span className="font-medium text-foreground">{group.name}</span></div>
    <PageHeader title="Danh sách tiêu chí con" description={`${group.name} · Tổng ${pointValidation.childTotal}/${group.maxPoint} điểm`} actions={<Button variant="back" render={<Link to="/chuyen-vien/tieu-chi" />} nativeButton={false}><ArrowLeft className="size-4" />Quay lại</Button>} />
    <div className="flex-1 space-y-4">
      {applyValidationMessage && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/30 bg-danger/[0.06] px-4 py-3 text-sm text-danger">
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Không thể áp dụng nhóm tiêu chí</p>
              <p className="mt-0.5 text-danger/90">{applyValidationMessage}</p>
            </div>
          </div>
          <Badge className="shrink-0 border border-danger/25 bg-background text-danger">{pointValidation.childTotal}/{group.maxPoint} điểm</Badge>
        </div>
      )}
      {group.status !== 'Draft' && <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">Nhóm đã {group.status === 'Applied' ? 'áp dụng' : group.status === 'Published' ? 'công bố — chỉ có thể xem tiêu chí, không thể chỉnh sửa' : 'đóng'}{group.status !== 'Published' ? ' — vẫn có thể sửa tiêu chí, mọi thay đổi được ghi nhận lịch sử' : ''}.</div>}
      <section className="overflow-hidden rounded-lg border border-primary bg-card shadow-[0_2px_12px_-4px_rgba(31,27,26,0.07)]">
        <div className="bg-primary px-4 py-3 text-primary-foreground">
          <p className="text-sm font-semibold">Quyết định</p>
          <p className="mt-0.5 text-xs text-white/75">File đính kèm khi áp dụng nhóm tiêu chí</p>
        </div>
        <div className="p-3">{/* canUpload addLabel="Thêm quyết định" uploadCategory="notice" — bật lại khi cần tải thêm quyết định */}<FileAttachmentList entityType="CriteriaGroup" entityId={group.id} emptyText="Chưa có quyết định nào" /></div>
      </section>
      <DataTable
        data={criteria}
        columns={columns}
        loading={isLoadingCriteria}
        variant="list"
        rowDragDrop={canReorder ? { onReorder: handleReorder } : undefined}
        getRowId={(item) => item.id}
        selectedRowId={selected?.id}
        searchable
        onSearchChange={setSearch}
        searchPlaceholder="Tìm nội dung hoặc ghi chú tiêu chí..."
        pageSize={10}
        onRowClick={setSelected}
        filters={(
          <>
            <FilterSelect label="Sắp xếp" value={sort} onChange={setSort} allLabel="Mới nhất" options={[{ value: 'content-asc', label: 'Nội dung A–Z' }, { value: 'maxPoint-desc', label: 'Điểm cao nhất' }, { value: 'deadline-asc', label: 'Hạn nộp gần nhất' }]} />
          </>
        )}
        activeFilters={[
          ...(sort !== 'createdAt-desc' ? [{ label: 'Sắp xếp', value: sort === 'content-asc' ? 'Nội dung A–Z' : sort === 'maxPoint-desc' ? 'Điểm cao nhất' : 'Hạn nộp gần nhất', onClear: () => setSort('createdAt-desc') }] : []),
        ]}
        onClearFilters={sort !== 'createdAt-desc' ? () => setSort('createdAt-desc') : undefined}
        toolbar={(
          <div className="flex flex-wrap items-center gap-2">
             <Button variant="info" criteriaAction="view" hideWhen={!selected} disabled={!selected} disabledReason="Chọn một tiêu chí con để xem." onClick={() => selected && setEditor({ item: selected, readonly: true })}><Eye className="size-4" />Xem</Button>
             <Button variant="edit" criteriaAction="edit" hideWhen={!selected} disabled={!selected || !canEditCriteria || !canManageChildren || selected.status === 'Deleted' || group.status === 'Published'} disabledReason={!selected ? 'Chọn một tiêu chí con để chỉnh sửa.' : !canEditCriteria || !canManageChildren ? 'Tài khoản không có quyền sửa tiêu chí con.' : selected.status === 'Deleted' ? 'Tiêu chí đã vô hiệu, không thể chỉnh sửa.' : group.status === 'Published' ? 'Nhóm tiêu chí đã công bố, không thể chỉnh sửa tiêu chí con.' : undefined} onClick={() => selected && selected.status !== 'Deleted' && group.status !== 'Published' && setEditor({ item: selected, readonly: false })}><Pencil className="size-4" />Sửa</Button>
            <Button
              variant="destructive"
              hideWhen={!selected}
               criteriaAction="delete"
               disabled={!selected || selected.status === 'Deleted' || !canDeleteCriteria || !canManageChildren || (group.status !== 'Draft' && group.status !== 'Applied') || groupCriteria.length <= 1 || deleteMutation.isPending}
               disabledReason={!selected ? 'Chọn một tiêu chí con để xóa.' : selected.status === 'Deleted' ? 'Tiêu chí đã vô hiệu.' : !canDeleteCriteria || !canManageChildren ? 'Tài khoản không có quyền xóa tiêu chí con.' : group.status !== 'Draft' && group.status !== 'Applied' ? 'Không thể xóa tiêu chí sau khi nhóm đã đóng hoặc công bố.' : groupCriteria.length <= 1 ? 'Nhóm cần còn ít nhất một tiêu chí con.' : deleteMutation.isPending ? 'Đang xóa tiêu chí.' : undefined}
               onClick={() => { if (selected && selected.status !== 'Deleted' && canDeleteCriteria && canManageChildren) setDeleteOpen(true); }}
            >
              <Trash2 className="size-4" />Xóa
            </Button>
             <Button
               variant="success"
               criteriaAction="create"
               disabled={!canCreateCriteria || !canManageChildren || group.status === 'Published'}
               disabledReason={!canCreateCriteria || !canManageChildren ? 'Tài khoản không có quyền thêm tiêu chí con.' : group.status === 'Published' ? 'Nhóm tiêu chí đã công bố, không thể thêm tiêu chí con mới.' : undefined}
              onClick={openCreateEditor}
            ><Plus className="size-4" />Thêm mới</Button>
            <Button
               criteriaAction="assign"
               disabled={!canApply || !canApplyCriteria}
               disabledReason={
                 !canApplyCriteria
                   ? 'Tài khoản không có quyền áp dụng.'
                   : group.status !== 'Draft'
                  ? 'Chỉ nhóm tiêu chí ở trạng thái Nháp mới có thể áp dụng.'
                  : pointValidation.message ?? undefined
              }
               onClick={() => { if (canApply && canApplyCriteria) openApplyDialog(); }}
            >
              <Send className="size-4" />Áp dụng tiêu chí cho địa phương
            </Button>
          </div>
        )}
        emptyState={search
          ? { title: 'Không tìm thấy tiêu chí con', description: 'Thử từ khóa khác.' }
          : { title: 'Chưa có tiêu chí con', description: 'Thêm tiêu chí con đầu tiên cho nhóm tiêu chí này.' }}
      />
    </div>
    <CriteriaItemDialog open={!!editor} onOpenChange={(open) => { if (!open) setEditor(null); }} item={editor?.item ?? null} readonly={editor?.readonly} parentDeadline={group.deadline} groupApplied={group.status === 'Applied'} onSave={saveItem} saving={saving} />
    <ConfirmDialog
      open={deleteOpen}
      onOpenChange={setDeleteOpen}
      title="Xóa tiêu chí con"
      description={selected ? (group.status === 'Draft'
        ? 'Bạn có chắc muốn xóa tiêu chí? Tiêu chí sẽ bị xóa hoàn toàn.'
        : `Bạn có chắc muốn xóa tiêu chí “${selected.name}” (${selected.maxScore} điểm)? Tiêu chí sẽ chuyển sang trạng thái Vô hiệu, dữ liệu điểm và lịch sử vẫn được giữ lại. Tổng điểm tối đa của nhóm vẫn giữ nguyên ${group.maxPoint} điểm.`)
        : 'Chọn tiêu chí cần xóa.'}
      confirmLabel={deleteMutation.isPending ? 'Đang xóa…' : 'Xóa tiêu chí'}
       cancelLabel="Hủy"
       variant="destructive"
       criteriaAction="delete"
       onConfirm={() => {
         if (
           selected
           && canDeleteCriteria
           && canManageChildren
           && !deleteMutation.isPending
           && selected.status !== 'Deleted'
           && (group.status === 'Draft' || group.status === 'Applied')
           && groupCriteria.length > 1
         ) {
           deleteMutation.mutate(selected.id);
         }
       }}
    />
    <FormDialog
      open={applyOpen}
      onOpenChange={(open) => { setApplyOpen(open); if (!open) { setApplyFiles([]); setApplyError(''); } }}
      title="Áp dụng tiêu chí cho địa phương"
      description={`Bảng “${group.name}” sẽ được gửi đến toàn bộ địa phương trong hệ thống.`}
      onSubmit={(event) => {
        event.preventDefault();
        if (applyFiles.some((file) => file.size > 20 * 1024 * 1024)) {
          setApplyError('File thông báo không được vượt quá 20MB.');
          return;
        }
        void apply();
      }}
      submitLabel="Áp dụng"
      cancelLabel="Đóng"
       submitCriteriaAction="assign"
      submitDisabled={saving || uploading}
      size="max-w-xl sm:max-w-xl"
    >
      <div className="rounded-md border border-primary/20 bg-primary/[0.04] p-3">
        <p className="font-medium">Địa phương <span className="text-destructive">★</span></p>
        <p className="mt-1 text-sm text-muted-foreground">Áp dụng cho toàn bộ địa phương trong hệ thống.</p>
      </div>
      <div className="space-y-1.5">
        <Label>Đính kèm file thông báo</Label>
        <FileUpload
          value={applyFiles}
          onChange={(files) => { setApplyFiles(files); setApplyError(''); }}
          uploading={uploading}
          uploadProgress={uploadProgress}
          maxSizeMb={20}
        />
      </div>
      {applyError && <p role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm font-medium text-danger"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{applyError}</p>}
    </FormDialog>
  </div>;
}
