import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGetApiV1DepartmentsQueryKey, getGetApiV1DepartmentsIdMembersQueryKey } from '@/api/endpoints/departments';
import { getGetApiV1UsersQueryKey } from '@/api/endpoints/users';
import { getGetApiV1AuditLogsQueryKey } from '@/api/endpoints/audit-logs';
import { getGetApiV1CriteriaGroupsQueryKey } from '@/api/endpoints/criteria-groups';
import { getGetApiV1SubmissionsQueryKey } from '@/api/endpoints/submissions';
import { dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import { useCan } from '@/hooks/useAuth';
import { useAuthStore } from '@/store/authStore';
import { toast } from 'sonner';
import type { ColumnDef } from '@tanstack/react-table';
import { PageHeader, DataTable, Button, FilterTextInput, FormDialog, ConfirmDialog } from '@/components/core';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useDebounce } from '@/hooks/useDebounce';
import { useQueryFilters } from '@/hooks/useQueryFilters';
import {
  departmentsApi,
  getDepartmentApiError,
  type DepartmentApi,
  type DepartmentMemberApi,
} from '../api/departmentsApi';
import { getApiV1Users, putApiV1UsersId } from '@/api/endpoints/users';

interface ManagedUser {
  id: string;
  email: string;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  roles: string[];
  departmentId: string | null;
}

interface UsersEnvelope {
  success?: boolean;
  data?: { items?: ManagedUser[] | null } | null;
}

function roleLabel(raw: string): string {
  const map: Record<string, string> = {
    SPECIALIST: 'Chuyên viên phụ trách thi đua khen thưởng',
    LEADER: 'Lãnh đạo',
    SCORER: 'Chuyên viên cấp 2',
    REVIEWER: 'Lãnh đạo ban',
    LOCAL: 'Địa phương',
    COUNCIL: 'Hội đồng',
    COMMITTEE: 'Ủy ban',
    ADMIN: 'Quản trị',
  };
  return map[raw.trim().toUpperCase()] ?? 'Vai trò khác';
}

function userDisplayName(u: ManagedUser) {
  return u.fullName?.trim() || `${u.lastName ?? ''} ${u.firstName ?? ''}`.trim() || u.email;
}

export default function DepartmentManagementPage({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const currentRole = useAuthStore((s) => s.user?.role);
  const pathname = useLocation().pathname;
  // Giao diện/hành vi mới theo mockup Admin chỉ bật cho đúng ADMIN trên /thi-dua/admin;
  // role khác (kể cả SPECIALIST vào cùng route) giữ nguyên baseline trước đợt Admin (0264ba3).
  const isAdminMockup = (pathname === '/thi-dua/admin' || pathname.startsWith('/thi-dua/admin/')) && currentRole === 'ADMIN';
  const can = useCan();
  const canCreate = can('create');
  const canEdit = can('edit');
  // Quyền quản lý thành viên chỉ áp dụng tại màn Ban của ADMIN.
  const canAssign = isAdminMockup || can('assign');
  const canDelete = can('delete');
  const { filters: { departmentSearch: search }, setters: { departmentSearch: setSearch } } = useQueryFilters({ departmentSearch: '' });
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<DepartmentApi | null>(null);
  const [fName, setFName] = useState('');
  const [fDescription, setFDescription] = useState('');
  const [eName, setEName] = useState('');
  const [eDescription, setEDescription] = useState('');
  const [assignUserId, setAssignUserId] = useState('');
  const [memberToRemove, setMemberToRemove] = useState<{ departmentId: string; userId: string; label: string } | null>(null);
  const [discardEditOpen, setDiscardEditOpen] = useState(false);

  const departmentsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1DepartmentsQueryKey(), { search: debouncedSearch, page: 1, pageSize: 100 }),
    queryFn: () => departmentsApi.list({ search: debouncedSearch || undefined, page: 1, pageSize: 100 }),
  });
  const departments = departmentsQuery.data?.items ?? [];

  const membersQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1DepartmentsIdMembersQueryKey(selected?.id ?? '')),
    queryFn: () => departmentsApi.listMembers(selected!.id),
    enabled: Boolean(selected?.id) && editOpen,
  });

  const assignableUsersQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1UsersQueryKey(), { page: 1, pageSize: 200, view: 'department-assignable' }),
    queryFn: async () => {
      const raw = await getApiV1Users({ Page: 1, PageSize: 200 });
      return ((raw as unknown as UsersEnvelope)?.data?.items ?? []).filter(
        (u) => u.departmentId == null && u.roles?.some((r) => ['SCORER', 'REVIEWER'].includes(r.trim().toUpperCase())),
      );
    },
    enabled: editOpen,
  });

  const invalidateDepartments = (includeAssignedGroups = false) => invalidateQueryResources(queryClient, [
    getGetApiV1DepartmentsQueryKey(),
    getGetApiV1AuditLogsQueryKey(),
    ...(includeAssignedGroups ? [getGetApiV1CriteriaGroupsQueryKey(), getGetApiV1SubmissionsQueryKey()] : []),
  ]);
  const closeEditForm = () => {
    setEditOpen(false);
    setSelected(null);
    setMemberToRemove(null);
    setDiscardEditOpen(false);
  };
  const invalidateDepartmentMembership = (departmentId: string, includeAssignedGroups = false) => invalidateQueryResources(queryClient, [
    getGetApiV1DepartmentsQueryKey(),
    getGetApiV1UsersQueryKey(),
    ...(isAdminMockup ? [getGetApiV1DepartmentsIdMembersQueryKey(departmentId)] : []),
    getGetApiV1AuditLogsQueryKey(),
    ...(includeAssignedGroups ? [getGetApiV1CriteriaGroupsQueryKey(), getGetApiV1SubmissionsQueryKey()] : []),
  ]);

  const createMutation = useMutation({
    mutationFn: (payload: { name: string; description?: string | null }) => departmentsApi.create(payload),
    onSuccess: async () => {
      toast.success('Đã tạo ban');
      setCreateOpen(false);
      await invalidateDepartments();
    },
    onError: (e) => toast.error(getDepartmentApiError(e)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: { name: string; description?: string | null } }) => departmentsApi.update(id, payload),
    onSuccess: async () => {
      toast.success('Đã cập nhật ban');
      if (isAdminMockup) closeEditForm();
      await invalidateDepartments(true);
    },
    onError: (e) => toast.error(getDepartmentApiError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => departmentsApi.remove(id),
    onSuccess: async (_result, departmentId) => {
      toast.success('Đã xóa ban');
      setDeleteOpen(false);
      await invalidateDepartmentMembership(departmentId, true);
    },
    onError: (e) => toast.error(getDepartmentApiError(e)),
  });

  const assignMutation = useMutation({
    mutationFn: ({ userId, departmentId }: { userId: string; departmentId: string; undo?: boolean }) =>
      putApiV1UsersId(userId, { departmentId } as never),
    onSuccess: async (_updated, variables) => {
      toast.success(isAdminMockup && variables.undo ? 'Đã hoàn tác gỡ thành viên' : 'Đã thêm thành viên vào ban');
      if (!variables.undo) setAssignUserId('');
      await invalidateDepartmentMembership(variables.departmentId);
    },
    onError: (e) => toast.error(getDepartmentApiError(e)),
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({ departmentId, userId }: { departmentId: string; userId: string; label?: string }) => departmentsApi.removeMember(departmentId, userId),
    onSuccess: async (_result, variables) => {
      if (isAdminMockup) {
        toast.success('Đã gỡ thành viên khỏi ban', {
          duration: 10000,
          action: canAssign ? {
            label: 'Hoàn tác',
            onClick: () => {
              assignMutation.mutate({ userId: variables.userId, departmentId: variables.departmentId, undo: true });
            },
          } : undefined,
        });
      } else {
        toast.success('Đã gỡ thành viên khỏi ban');
      }
      await invalidateDepartmentMembership(variables.departmentId);
    },
    onError: (e) => toast.error(getDepartmentApiError(e)),
  });

  const members = useMemo(() => {
    if (!isAdminMockup) return membersQuery.data ?? [];
    const unique = new Map<string, DepartmentMemberApi>();
    for (const member of membersQuery.data ?? []) {
      const key = member.email.trim().toLowerCase() || member.id;
      if (!unique.has(key)) unique.set(key, member);
    }
    return [...unique.values()];
  }, [isAdminMockup, membersQuery.data]);
  const memberIds = useMemo(() => new Set(members.map((m) => m.id)), [members]);
  const memberEmails = useMemo(
    () => new Set(members.map((member) => member.email.trim().toLowerCase()).filter(Boolean)),
    [members],
  );
  const assignableUsers = useMemo(() => {
    if (!isAdminMockup) return (assignableUsersQuery.data ?? []).filter((u) => !memberIds.has(u.id));
    const unique = new Map<string, ManagedUser>();
    for (const user of assignableUsersQuery.data ?? []) {
      const email = user.email.trim().toLowerCase();
      if (!memberIds.has(user.id) && !memberEmails.has(email) && !unique.has(user.id)) unique.set(user.id, user);
    }
    return [...unique.values()];
  }, [assignableUsersQuery.data, isAdminMockup, memberEmails, memberIds]);
  const canAssignUser = canAssign && membersQuery.isSuccess && assignableUsersQuery.isSuccess
    && assignableUsers.some((user) => user.id === assignUserId);
  const editHasChanges = Boolean(selected && (
    eName.trim() !== selected.name.trim()
    || (eDescription.trim() || '') !== (selected.description?.trim() || '')
  ));
  const membershipPending = assignMutation.isPending || removeMemberMutation.isPending;

  const columns = useMemo<ColumnDef<DepartmentApi>[]>(() => [
    {
      accessorKey: 'name',
      header: 'Tên ban',
      meta: { className: 'font-medium', list: { width: 'minmax(200px, 1.4fr)' } },
    },
    {
      accessorKey: 'description',
      header: 'Mô tả',
      cell: ({ row }) => <span className={isAdminMockup ? 'line-clamp-2 whitespace-pre-line break-words text-sm text-muted-foreground' : 'line-clamp-2 text-sm text-muted-foreground'}>{row.original.description ?? '—'}</span>,
      meta: { list: { width: 'minmax(220px, 1.6fr)' } },
    },
    {
      accessorKey: 'memberCount',
      header: 'Thành viên',
      meta: { align: 'center', list: { width: '110px' } },
    },
    {
      accessorKey: 'criteriaGroupCount',
      header: 'Nhóm tiêu chí',
      meta: { align: 'center', list: { width: '120px' } },
    },
  ], [isAdminMockup]);

  const openEdit = (department: DepartmentApi) => {
    setSelected(department);
    setEName(department.name);
    setEDescription(department.description ?? '');
    setAssignUserId('');
    setEditOpen(true);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdminMockup && !canCreate) return;
    if (!fName.trim()) { toast.error('Vui lòng nhập tên ban.'); return; }
    createMutation.mutate({ name: fName.trim(), description: fDescription.trim() || null });
  };

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdminMockup && (!canEdit || updateMutation.isPending || !selected)) return;
    if (!selected || !eName.trim()) { toast.error('Vui lòng nhập tên ban.'); return; }
    updateMutation.mutate({ id: selected.id, payload: { name: eName.trim(), description: eDescription.trim() || null } });
  };

  const handleAssignUser = () => {
    if (!selected || !canAssignUser || membershipPending) return;
    const selectedUser = assignableUsers.find((user) => user.id === assignUserId);
    if (memberIds.has(assignUserId) || (selectedUser && memberEmails.has(selectedUser.email.trim().toLowerCase()))) {
      toast.error('Tài khoản này đã thuộc ban.');
      return;
    }
    assignMutation.mutate({ userId: assignUserId, departmentId: selected.id });
  };

  return (
    <div>
      {!embedded && <PageHeader
        title="Quản lý Ban"
        description="Tạo và quản lý các ban chuyên môn: chuyên viên xử lý và lãnh đạo ban."
        className="pb-3 border-b-0"
      />}

      <DataTable
        data={departments}
        columns={columns}
        variant="list"
        getRowId={(row) => row.id}
        loading={departmentsQuery.isLoading}
        pageSize={10}
        onRowClick={openEdit}
        filters={isAdminMockup ? undefined : (
          <FilterTextInput
            value={search}
            onChange={setSearch}
            placeholder="Tìm tên ban…"
            className="h-9 w-64"
          />
        )}
        inlineFilters={isAdminMockup ? (
          <FilterTextInput
            type="search"
            aria-label="Tìm tên ban"
            value={search}
            onChange={setSearch}
            placeholder="Tìm tên ban…"
            className="h-9 w-full max-w-[300px] flex-1"
          />
        ) : undefined}
        onClearFilters={isAdminMockup ? undefined : () => setSearch('')}
        emptyState={search.trim()
          ? { title: 'Không tìm thấy ban', description: 'Thử từ khóa khác.' }
          : { title: 'Chưa có ban', description: 'Tạo ban đầu tiên để bắt đầu phân công.' }}
        toolbar={
          <Button size="sm" className="h-9!" onClick={() => { setFName(''); setFDescription(''); setCreateOpen(true); }} action="create" disabled={isAdminMockup ? !canCreate : undefined}>
            <Plus className="h-4 w-4 ml-2" /> Thêm ban
          </Button>
        }
      />

      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Thêm ban mới"
        onSubmit={handleCreate}
        submitLabel="Tạo ban"
        submitAction="create"
        submitDisabled={createMutation.isPending}
      >
        <div className="space-y-1.5">
          <Label htmlFor="d-name">Tên ban <span className="text-destructive">*</span></Label>
          <Input id="d-name" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="VD: Ban Văn hóa - Xã hội" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="d-description">Mô tả</Label>
          {isAdminMockup ? (
            <Textarea
              id="d-description"
              value={fDescription}
              onChange={(e) => setFDescription(e.target.value)}
              placeholder="Mô tả ngắn về nhiệm vụ của ban"
              rows={4}
              className="min-h-24 resize-y overflow-y-auto"
            />
          ) : (
            <Input id="d-description" value={fDescription} onChange={(e) => setFDescription(e.target.value)} placeholder="Mô tả ngắn về nhiệm vụ của ban" />
          )}
        </div>
      </FormDialog>

      <FormDialog
        open={editOpen}
        onOpenChange={(open) => {
          if (!isAdminMockup) {
            setEditOpen(open);
            if (!open) setSelected(null);
            return;
          }
          if (open) {
            setEditOpen(true);
            return;
          }
          if (updateMutation.isPending || membershipPending) return;
          if (editHasChanges && canEdit) {
            setDiscardEditOpen(true);
            return;
          }
          closeEditForm();
        }}
        title={isAdminMockup
          ? `${canEdit ? 'Chỉnh sửa ban' : 'Thông tin ban'}${selected?.name ? `: ${selected.name}` : ''}`
          : `Chỉnh sửa ban: ${selected?.name ?? ''}`}
        onSubmit={handleEdit}
        cancelLabel={isAdminMockup && !canEdit ? 'Đóng' : undefined}
        submitLabel={isAdminMockup ? 'Lưu' : 'Lưu thay đổi'}
        submitAction="edit"
        submitDisabled={isAdminMockup
          ? (!canEdit || !editHasChanges || updateMutation.isPending || membershipPending)
          : updateMutation.isPending}
      >
        <div className="space-y-1.5">
          <Label htmlFor="e-d-name">Tên ban <span className="text-destructive">*</span></Label>
          <Input id="e-d-name" value={eName} onChange={(e) => setEName(e.target.value)} disabled={isAdminMockup ? !canEdit : undefined} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="e-d-description">Mô tả</Label>
          {isAdminMockup ? (
            <Textarea
              id="e-d-description"
              value={eDescription}
              onChange={(e) => setEDescription(e.target.value)}
              rows={4}
              disabled={!canEdit}
              className="min-h-24 resize-y overflow-y-auto"
            />
          ) : (
            <Input id="e-d-description" value={eDescription} onChange={(e) => setEDescription(e.target.value)} />
          )}
        </div>

        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-sm font-medium">Thành viên ban</p>
          {membersQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Đang tải thành viên…</p>
          ) : members.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có thành viên nào.</p>
          ) : (
            <ul className="space-y-1.5">
              {members.map((member: DepartmentMemberApi) => (
                <li key={member.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex flex-wrap items-center gap-1.5">
                    {member.fullName ?? member.email}
                    {member.roles.map((r) => <Badge key={r} variant="outline">{roleLabel(r)}</Badge>)}
                  </span>
                  {isAdminMockup ? (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      aria-label={`Gỡ ${member.fullName ?? member.email} khỏi ban`}
                      disabled={!canAssign || membershipPending}
                      onClick={() => selected && setMemberToRemove({
                        departmentId: selected.id,
                        userId: member.id,
                        label: member.fullName ? `${member.fullName} (${member.email})` : member.email,
                      })}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Gỡ
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive hover:bg-destructive/10"
                      disabled={removeMemberMutation.isPending}
                      onClick={() => selected && removeMemberMutation.mutate({ departmentId: selected.id, userId: member.id })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-end gap-2 pt-1">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="d-assign-user">Thêm thành viên</Label>
              <Select
                value={assignUserId}
                onValueChange={(v) => setAssignUserId(v ?? '')}
                disabled={isAdminMockup ? (!canAssign || membershipPending) : undefined}
                itemToStringLabel={(id) => {
                  const user = assignableUsers.find((u) => u.id === id);
                  return user ? `${userDisplayName(user)} (${user.email})` : 'Tài khoản';
                }}
              >
                <SelectTrigger id="d-assign-user"><SelectValue placeholder="Chọn tài khoản" /></SelectTrigger>
                <SelectContent>
                  {assignableUsers.map((u) => (
                    <SelectItem key={u.id} value={u.id}>{userDisplayName(u)} ({u.email})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              variant="success"
              size="sm"
              disabled={isAdminMockup
                ? (!canAssignUser || membershipPending)
                : (!assignUserId || assignMutation.isPending)}
              disabledReason={isAdminMockup
                ? (membershipPending ? 'Đang cập nhật thành viên.' : 'Chọn một tài khoản để thêm vào ban.')
                : undefined}
              onClick={isAdminMockup
                ? handleAssignUser
                : () => selected && assignUserId && assignMutation.mutate({ userId: assignUserId, departmentId: selected.id })}
            >
              <UserPlus className="h-4 w-4" /> Thêm
            </Button>
          </div>
        </div>

        {isAdminMockup && (
          <ConfirmDialog
            open={memberToRemove !== null}
            onOpenChange={(open) => { if (!open) setMemberToRemove(null); }}
            title="Gỡ thành viên khỏi ban?"
            description={`Gỡ ${memberToRemove?.label ?? ''} khỏi ban ${selected?.name ?? ''}? Thành viên sẽ được gỡ ngay sau khi xác nhận; bạn có thể bấm Hoàn tác trong thông báo trong 10 giây.`}
            confirmLabel="Gỡ thành viên"
            variant="destructive"
            onConfirm={() => {
              if (!memberToRemove || selected?.id !== memberToRemove.departmentId || membershipPending || !canAssign) return;
              removeMemberMutation.mutate(memberToRemove);
            }}
          />
        )}
      </FormDialog>

      {isAdminMockup && (
        <ConfirmDialog
          open={discardEditOpen}
          onOpenChange={setDiscardEditOpen}
          title="Hủy thay đổi?"
          description="Các thay đổi chưa lưu của ban sẽ bị bỏ qua."
          confirmLabel="Hủy thay đổi"
          onConfirm={closeEditForm}
        />
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Xóa ban?"
        description={`Xóa ban ${selected?.name ?? ''}? Chỉ có thể xóa ban không còn thành viên và nhóm tiêu chí. Hành động này không thể hoàn tác.`}
        confirmLabel="Xóa ban"
        variant="destructive"
        action={isAdminMockup ? 'delete' : undefined}
        onConfirm={() => selected && (isAdminMockup ? canDelete : true) && deleteMutation.mutate(selected.id)}
      />

      {selected && !editOpen && !deleteOpen && (
        <div className="mt-3 flex items-center gap-2">
          <Button variant="edit" size="sm" action={isAdminMockup ? 'edit' : undefined} onClick={() => selected && openEdit(selected)}>
            Chỉnh sửa
          </Button>
          <Button variant="destructive" size="sm" action={isAdminMockup ? 'delete' : undefined} onClick={() => setDeleteOpen(true)}>
            <Trash2 className="h-3.5 w-3.5" /> Xóa
          </Button>
        </div>
      )}
    </div>
  );
}
