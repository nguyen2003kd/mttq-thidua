import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGetApiV1UsersQueryKey } from '@/api/endpoints/users';
import { getGetApiV1AuditLogsQueryKey } from '@/api/endpoints/audit-logs';
import { getGetApiV1DepartmentsQueryKey, getGetApiV1DepartmentsAllQueryKey } from '@/api/endpoints/departments';
import { dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import axios from 'axios';
import { toast } from 'sonner';
import { AlertTriangle, Ellipsis, Eye, KeyRound, Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useDebounce } from '@/hooks/useDebounce';
import { useQueryFilters } from '@/hooks/useQueryFilters';
import type { ColumnDef } from '@tanstack/react-table';
import { PageHeader, DataTable, Button, FilterSelect, FormDialog, ConfirmDialog } from '@/components/core';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  getApiV1Users,
  postApiV1Users,
  putApiV1UsersId,
  deleteApiV1UsersId,
  postApiV1UsersIdResetPassword,
} from '@/api/endpoints/users';
import type { CreateUserRequest, UpdateUserRequest } from '@/api/models';
import { departmentsApi } from '../api/departmentsApi';
import { isValidVietnamesePhoneNumber as isValidPhoneNumber } from '../userValidation';
import { useAuthStore } from '@/store/authStore';
import { vnWards } from '@/data/vn-wards';

// Swagger gen chưa cập nhật fullName/departmentId — mở rộng local cho tới khi chạy lại gen:api.
type CreateUserBody = CreateUserRequest & { fullName?: string | null; departmentId?: string | null };
type UpdateUserBody = UpdateUserRequest & { fullName?: string | null; departmentId?: string | null };

interface ManagedUser {
  id: string;
  email: string;
  username: string | null;
  /** Họ tên người đại diện — tên hiển thị chính. */
  fullName: string | null;
  phone: string | null;
  wardCode: string | null;
  /** Ban (department) tài khoản thuộc về. */
  departmentId: string | null;
  departmentName: string | null;
  status: string;
  roles: string[];
  createdAt: string;
  updatedAt: string;
}

interface UsersEnvelope {
  success?: boolean;
  data?: { items?: ManagedUser[] | null; total?: number; page?: number; pageSize?: number } | null;
  errors?: Array<{ messages?: { vi?: string | null; en?: string | null } | null } | null> | null;
}

const STATUS_OPTIONS = [
  { value: 'Active', label: 'Hoạt động' },
  { value: 'Inactive', label: 'Ngừng hoạt động' },
  { value: 'Suspended', label: 'Tạm khóa' },
  { value: 'PendingVerification', label: 'Chờ xác thực' },
];

const ROLE_OPTIONS = [
  { value: 'local', label: 'Địa phương' },
  { value: 'specialist', label: 'Chuyên viên phụ trách thi đua khen thưởng' },
  { value: 'leader', label: 'Lãnh đạo' },
  { value: 'council', label: 'Hội đồng' },
  { value: 'committee', label: 'Ủy ban' },
  { value: 'admin', label: 'Quản trị' },
  { value: 'system_admin', label: 'Quản trị hệ thống' },
  { value: 'Scorer', label: 'Chuyên viên cấp 2' },
  { value: 'Reviewer', label: 'Lãnh đạo ban' },
];

const CREATE_ROLE_OPTIONS = [
  { value: 'Scorer', label: 'Chuyên viên cấp 2' },
  { value: 'Reviewer', label: 'Lãnh đạo ban' },
];

const statusLabels: Record<string, string> = Object.fromEntries(STATUS_OPTIONS.map((o) => [o.value, o.label]));
const roleLabels: Record<string, string> = Object.fromEntries(ROLE_OPTIONS.map((o) => [o.value, o.label]));
const USER_TABLE_COLUMN_STORAGE_KEY = 'admin-user-management';

/** Tra tên phường/xã theo mã — build map 1 lần (3321 entries). */
const wardNameByCode = new Map(vnWards.map((w) => [w.code, w.name]));

function roleLabel(raw: string, short = false): string {
  const normalized = raw.trim().toUpperCase().replace(/[-\s]/g, '_');
  const map: Record<string, string> = {
    LOCAL: 'Địa phương',
    LOCALITY: 'Địa phương',
    LOCAL_UNIT: 'Địa phương',
    LOCALUNIT: 'Địa phương',
    SPECIALIST: short ? 'Chuyên viên phụ trách TĐKT' : roleLabels.specialist,
    LEADER: 'Lãnh đạo',
    COUNCIL: 'Hội đồng',
    COMMITTEE: 'Ủy ban',
    ADMIN: 'Quản trị',
    SYSTEM_ADMIN: 'Quản trị hệ thống',
    SCORER: 'Chuyên viên cấp 2',
    REVIEWER: 'Lãnh đạo ban',
    USER: 'Người dùng',
  };
  return map[normalized] ?? 'Vai trò khác';
}

function legacyStatusVariant(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (status) {
    case 'Active': return 'default';
    case 'Suspended': return 'destructive';
    case 'PendingVerification': return 'secondary';
    default: return 'outline';
  }
}

function statusVariant(status: string): 'success' | 'secondary' | 'destructive' | 'outline' {
  switch (status) {
    case 'Active': return 'success';
    case 'Suspended': return 'destructive';
    case 'PendingVerification': return 'secondary';
    default: return 'outline';
  }
}

function statusBadgeClass(status: string): string | undefined {
  switch (status) {
    case 'Active': return 'border-transparent bg-[#E5F4EA] text-[#1E7B45]';
    case 'Suspended': return 'border-transparent bg-[#FDECEA] text-[#C0352B]';
    case 'PendingVerification': return 'border-transparent bg-[#FFF2DB] text-[#9A5B00]';
    default: return undefined;
  }
}

function extractErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as UsersEnvelope | undefined;
    return data?.errors?.[0]?.messages?.vi ?? 'Thao tác thất bại. Vui lòng thử lại.';
  }
  return error instanceof Error ? error.message : 'Thao tác thất bại. Vui lòng thử lại.';
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function maskPhone(phone: string | null): string {
  const digits = phone?.replace(/\D/g, '') ?? '';
  if (!digits) return '—';
  if (digits.length < 10) return '•••';
  return `${digits.slice(0, 4)}${'•'.repeat(digits.length - 7)}${digits.slice(-3)}`;
}

function userInitial(user: Pick<ManagedUser, 'fullName' | 'username' | 'email'> | undefined): string {
  const source = user?.fullName?.trim() || user?.username?.trim() || user?.email?.trim() || '';
  if (!source) return '?';
  const words = source.split(/\s+/);
  return (words[words.length - 1] || source).charAt(0).toUpperCase();
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-medium text-foreground">{value || '—'}</dd>
    </div>
  );
}

export default function UserManagementPage({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  // SPECIALIST được quản lý tài khoản chấm; chỉ ADMIN/SYSTEM_ADMIN được xóa tài khoản.
  const currentRole = useAuthStore((s) => s.user?.role);
  const location = useLocation();
  // Giao diện mockup M5/M7/M8 chỉ bật cho ADMIN trong route /thi-dua/admin; role khác giữ UI/hành vi nền 0264ba3.
  const isAdminMockup = currentRole === 'ADMIN' && location.pathname.startsWith('/thi-dua/admin');
  const canManageAccounts = ['ADMIN', 'SYSTEM_ADMIN'].includes(currentRole ?? '');
  const canCreateAccounts = canManageAccounts || currentRole === 'SPECIALIST';
  const canEditAccounts = canManageAccounts || currentRole === 'SPECIALIST';
  // Quyết định: ADMIN và SPECIALIST được đặt lại mật khẩu (khớp CanManageDepartments phía server).
  const canResetPassword = canManageAccounts || currentRole === 'SPECIALIST';
  // ADMIN/SYSTEM_ADMIN xem tài khoản của tất cả vai trò; SPECIALIST chỉ xem tài khoản chấm (như cũ).
  const showAllRoles = canManageAccounts;
  const {
    filters: { userSearch: search, userStatus: statusFilter, userRole: roleFilter },
    setters: { userSearch: setSearch, userStatus: setStatusFilter, userRole: setRoleFilter },
  } = useQueryFilters({ userSearch: '', userStatus: '', userRole: '' });
  const debouncedSearch = useDebounce(search, 350);

  const usersQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1UsersQueryKey(), { search: debouncedSearch.trim(), status: statusFilter, role: roleFilter }),
    queryFn: async () => {
      const params = {
        Search: debouncedSearch.trim() || undefined,
        Status: statusFilter || undefined,
        Role: roleFilter || undefined,
        PageSize: 100,
      };
      // Fetch hết các trang — tài khoản địa phương có thể nằm ngoài trang 1.
      const first = (await getApiV1Users({ ...params, Page: 1 })) as unknown as UsersEnvelope;
      const firstData = first?.data ?? { items: [], total: 0 };
      const pageCount = Math.ceil((firstData.total ?? 0) / 100);
      if (pageCount <= 1) return firstData;

      const rest = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, index) =>
          getApiV1Users({ ...params, Page: index + 2 })
            .then((raw) => ((raw as unknown as UsersEnvelope)?.data?.items ?? [])),
        ),
      );
      return { ...firstData, items: [...(firstData.items ?? []), ...rest.flat()] };
    },
  });

  // ADMIN xem tài khoản nội bộ mọi vai trò — tk Địa phương có tab riêng nên mặc định ẩn,
  // chỉ hiện khi chủ động lọc "Vai trò = Địa phương". Vai trò khác chỉ thấy tài khoản chấm điểm.
  const allUsers = usersQuery.data?.items ?? [];
  const users = showAllRoles
    ? (roleFilter ? allUsers : allUsers.filter((user) =>
        !(user.roles ?? []).some((role) => role.trim().toUpperCase() === 'LOCAL'),
      ))
    : allUsers.filter((user) =>
        (user.roles ?? []).some((role) => ['SCORER', 'REVIEWER'].includes(role.trim().toUpperCase())),
      );

  const departmentsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1DepartmentsAllQueryKey()),
    queryFn: () => departmentsApi.listAll(),
  });
  const departments = departmentsQuery.data ?? [];

  const invalidateAccounts = () => invalidateQueryResources(queryClient, [
    getGetApiV1UsersQueryKey(),
    getGetApiV1DepartmentsQueryKey(),
    getGetApiV1AuditLogsQueryKey(),
  ]);
  const createMutation = useMutation({ mutationFn: (body: CreateUserBody) => postApiV1Users(body), onSuccess: async () => { toast.success('Đã tạo tài khoản'); setCreateOpen(false); await invalidateAccounts(); } });
  const updateMutation = useMutation({ mutationFn: ({ id, body }: { id: string; body: UpdateUserBody }) => putApiV1UsersId(id, body), onSuccess: async () => { toast.success('Đã cập nhật tài khoản'); setEditOpen(false); setEditingUser(null); await invalidateAccounts(); } });
  const resetMutation = useMutation({ mutationFn: ({ id, password }: { id: string; password?: string }) => postApiV1UsersIdResetPassword(id, { password: password || undefined }), onSuccess: async () => { toast.success('Đã đặt lại mật khẩu', { description: 'Tài khoản bị đăng xuất khỏi mọi thiết bị.' }); setResetOpen(false); await invalidateQueryResources(queryClient, [getGetApiV1UsersQueryKey(), getGetApiV1AuditLogsQueryKey()]); } });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteApiV1UsersId(id),
    onSuccess: async (_result, id) => {
      toast.success('Đã xóa tài khoản', { description: 'Tài khoản bị đăng xuất khỏi mọi thiết bị.' });
      setDeleteOpen(false);
      if (isAdminMockup) setViewedUserId((current) => current === id ? null : current);
      await invalidateAccounts();
    },
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<ManagedUser | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [viewedUserId, setViewedUserId] = useState<string | null>(null);
  const viewedUser = users.find((user) => user.id === viewedUserId);
  const viewedUserName = viewedUser?.fullName?.trim() || viewedUser?.username || viewedUser?.email || 'tài khoản này';
  const viewedUserRoles = viewedUser?.roles?.map((role) => roleLabel(role)).join(', ') || 'Chưa xác định vai trò';
  const viewedUserDepartment = viewedUser?.departmentName?.trim()
    || departments.find((department) => department.id === viewedUser?.departmentId)?.name
    || 'Chưa xác định ban';
  const [userTableStorageKey] = useState(() => {
    if (!isAdminMockup) return USER_TABLE_COLUMN_STORAGE_KEY;
    const storageKey = `datatable-columns:${USER_TABLE_COLUMN_STORAGE_KEY}`;
    if (typeof window !== 'undefined') {
      try {
        const stored = window.localStorage.getItem(storageKey);
        const columnVisibility = stored ? JSON.parse(stored) as Record<string, boolean> : {};
        if (!Object.prototype.hasOwnProperty.call(columnVisibility, 'username')) {
          window.localStorage.setItem(storageKey, JSON.stringify({ ...columnVisibility, username: false }));
        }
      } catch {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify({ username: false }));
        } catch {
          // Local storage may be unavailable; DataTable still renders all columns.
        }
      }
    }
    return USER_TABLE_COLUMN_STORAGE_KEY;
  });

  const [fEmail, setFEmail] = useState('');
  const [fUsername, setFUsername] = useState('');
  const [fFullName, setFFullName] = useState('');
  const [fPhone, setFPhone] = useState('');
  const [fPhoneError, setFPhoneError] = useState('');
  const [fRole, setFRole] = useState('');
  const [fDepartment, setFDepartment] = useState('');

  const [eFullName, setEFullName] = useState('');
  const [ePhone, setEPhone] = useState('');
  const [ePhoneError, setEPhoneError] = useState('');
  const [eWardCode, setEWardCode] = useState('');
  const [eStatus, setEStatus] = useState('Active');
  const [eDepartment, setEDepartment] = useState('');

  const [resetPassword, setResetPassword] = useState('');

  const showWardField = Boolean(editingUser?.wardCode || editingUser?.roles?.some((role) =>
    ['LOCAL', 'LOCALITY', 'LOCAL_UNIT', 'LOCALUNIT'].includes(role.trim().toUpperCase().replace(/[-\s]/g, '_')),
  ));
  const hasEditChanges = Boolean(editingUser && (
    eFullName.trim() !== (editingUser.fullName?.trim() ?? '')
    || ePhone.trim() !== (editingUser.phone?.trim() ?? '')
    || eWardCode.trim() !== (editingUser.wardCode?.trim() ?? '')
    || eStatus !== (editingUser.status || 'Active')
    || eDepartment !== (editingUser.departmentId ?? '')
  ));

  const closeDetails = useCallback(() => {
    setViewedUserId(null);
    setResetOpen(false);
    setDeleteOpen(false);
    setResetPassword('');
  }, []);

  const openEdit = useCallback((user?: ManagedUser, presetStatus?: 'Suspended') => {
    const targetUser = isAdminMockup ? (user ?? viewedUser) : user;
    if (!targetUser || !canEditAccounts || updateMutation.isPending) return;
    setEFullName(targetUser.fullName ?? '');
    setEPhone(targetUser.phone ?? '');
    setEPhoneError('');
    setEWardCode(targetUser.wardCode ?? '');
    setEStatus(presetStatus ?? (targetUser.status || 'Active'));
    setEDepartment(targetUser.departmentId ?? '');
    if (isAdminMockup) {
      setEditingUser(targetUser);
      closeDetails();
    } else {
      setSelected(targetUser);
      setEditOpen(true);
    }
  }, [canEditAccounts, closeDetails, isAdminMockup, updateMutation.isPending, viewedUser]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fEmail.trim()) { toast.error('Vui lòng nhập email.'); return; }
    if (!fFullName.trim()) { toast.error('Vui lòng nhập họ tên người đại diện.'); return; }
    if (!fPhone.trim()) { setFPhoneError('Vui lòng nhập số điện thoại.'); return; }
    if (!isValidPhoneNumber(fPhone)) { setFPhoneError('Số điện thoại không hợp lệ'); return; }
    setFPhoneError('');
    if (!fRole) { toast.error('Vui lòng chọn vai trò.'); return; }
    if (!fDepartment) { toast.error('Vui lòng chọn ban.'); return; }
    createMutation.mutate({
      email: fEmail.trim(),
      username: fUsername.trim() || null,
      fullName: fFullName.trim() || null,
      phone: fPhone.trim() || null,
      role: fRole,
      departmentId: fDepartment,
    }, {
      onError: (err) => toast.error(extractErrorMessage(err)),
    });
  };

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const editTargetId = isAdminMockup ? editingUser?.id : selected?.id;
    if (!editTargetId) return;
    if (isAdminMockup && (!canEditAccounts || !hasEditChanges || updateMutation.isPending)) return;
    if (ePhone.trim() && !isValidPhoneNumber(ePhone)) { setEPhoneError('Số điện thoại không hợp lệ'); return; }
    setEPhoneError('');
    updateMutation.mutate({
      id: editTargetId,
      body: {
        fullName: eFullName.trim() || null,
        phone: ePhone.trim() || null,
        wardCode: eWardCode.trim() || null,
        departmentId: eDepartment || null,
        status: eStatus,
      },
    }, {
      onError: (err) => toast.error(extractErrorMessage(err)),
    });
  };

  const handleReset = (e?: React.FormEvent) => {
    e?.preventDefault();
    const resetTargetId = isAdminMockup ? viewedUser?.id : selected?.id;
    if (!resetTargetId) return;
    if (isAdminMockup && (!canResetPassword || resetMutation.isPending)) return;
    resetMutation.mutate({ id: resetTargetId, password: resetPassword.trim() || undefined }, {
      onError: (err) => toast.error(extractErrorMessage(err)),
    });
  };

  const handleDelete = () => {
    const deleteTargetId = isAdminMockup ? viewedUser?.id : selected?.id;
    if (!deleteTargetId) return;
    if (isAdminMockup && (!canManageAccounts || deleteMutation.isPending)) return;
    deleteMutation.mutate(deleteTargetId, {
      onError: (err) => toast.error(extractErrorMessage(err)),
    });
    if (!isAdminMockup) setDeleteOpen(false);
  };

  const columns = useMemo<ColumnDef<ManagedUser>[]>(() => {
    if (!isAdminMockup) {
      return [
        {
          id: 'fullName',
          header: 'Họ và tên',
          meta: { className: 'font-medium', list: { width: 'minmax(180px, 1.4fr)' } },
          cell: ({ row }) => row.original.fullName?.trim() || '—',
        },
        {
          accessorKey: 'email',
          header: 'Email',
          meta: { list: { width: 'minmax(200px, 1.6fr)' } },
        },
        {
          accessorKey: 'username',
          header: 'Tên đăng nhập',
          meta: { list: { width: 'minmax(120px, 1fr)' } },
          cell: ({ row }) => row.original.username ?? '—',
        },
        {
          id: 'roles',
          header: 'Vai trò',
          meta: { align: 'center', list: { width: '140px', valueClassName: 'min-w-0 whitespace-normal' } },
          cell: ({ row }) => (
            <div className="flex min-w-0 flex-wrap justify-center gap-1">
              {(row.original.roles ?? []).map((role) => (
                <Badge key={role} variant="outline" className="h-auto max-w-full whitespace-normal px-2 py-0.5 text-center leading-4">{roleLabel(role)}</Badge>
              ))}
            </div>
          ),
        },
        {
          id: 'department',
          header: 'Ban',
          meta: { list: { width: 'minmax(120px, 1fr)' } },
          cell: ({ row }) => row.original.departmentName ?? '—',
        },
        ...(showAllRoles ? [{
          id: 'locality',
          header: 'Địa phương',
          meta: { list: { width: 'minmax(140px, 1fr)' } },
          cell: ({ row }) => {
            const code = row.original.wardCode;
            return !code ? '—' : (wardNameByCode.get(code) ?? code);
          },
        } satisfies ColumnDef<ManagedUser>] : []),
        {
          accessorFn: (row) => statusLabels[row.status] ?? row.status,
          id: 'status',
          header: 'Trạng thái',
          meta: { align: 'center', sortable: true, list: { width: '130px' } },
          cell: ({ row }) => (
            <Badge variant={legacyStatusVariant(row.original.status)}>{statusLabels[row.original.status] ?? row.original.status}</Badge>
          ),
        },
        {
          accessorKey: 'createdAt',
          header: 'Ngày tạo',
          sortDescFirst: true,
          meta: { align: 'right', sortable: true, list: { width: '130px', valueClassName: 'text-xs' } },
          cell: ({ row }) => <span className="whitespace-nowrap tabular-nums text-muted-foreground">{formatDate(row.original.createdAt)}</span>,
        },
      ];
    }

    return [
      {
        id: 'identity',
        header: 'Người dùng',
        meta: { disableTooltip: true, list: { width: 'minmax(260px, 1.9fr)', valueClassName: 'w-full !overflow-visible !text-clip !whitespace-normal leading-tight' } },
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-3">
            {row.original.id === viewedUserId && <span data-viewed-account="true" aria-hidden="true" />}
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
              {userInitial(row.original)}
            </span>
            <div className="min-w-0">
              <span className="block break-words whitespace-normal text-sm font-semibold leading-5">{row.original.fullName?.trim() || '—'}</span>
              <span className="block break-all whitespace-normal text-xs leading-4 text-muted-foreground">{row.original.email?.trim() || '—'}</span>
            </div>
          </div>
        ),
      },
      {
        id: 'roles',
        header: 'Vai trò',
        meta: { align: 'left', disableTooltip: true, list: { width: 'minmax(180px, 1.35fr)', valueClassName: 'w-full !overflow-visible !whitespace-normal text-sm leading-snug' } },
        cell: ({ row }) => {
          const roles = row.original.roles ?? [];
          if (roles.length === 0) return <span className="text-muted-foreground">—</span>;
          return (
            <span className="block break-words" title={roles.map((role) => roleLabel(role)).join(' · ')}>
              {roles.map((role) => roleLabel(role, true)).join(', ')}
            </span>
          );
        },
      },
      {
        id: 'department',
        header: 'Ban',
        meta: { align: 'left', list: { width: 'minmax(150px, 1.15fr)', valueClassName: 'w-full !overflow-visible !whitespace-normal leading-snug' } },
        cell: ({ row }) => row.original.departmentName ?? '—',
      },
      ...(showAllRoles ? [{
        id: 'locality',
        header: 'Địa phương',
        meta: { align: 'center', list: { width: 'minmax(124px, 0.85fr)' } },
        cell: ({ row }) => {
          const code = row.original.wardCode;
          return !code ? '—' : (wardNameByCode.get(code) ?? code);
        },
      } satisfies ColumnDef<ManagedUser>] : []),
      {
        accessorFn: (row) => statusLabels[row.status] ?? row.status,
        id: 'status',
        header: 'Trạng thái',
        meta: { align: 'center', sortable: true, list: { width: '130px' } },
        cell: ({ row }) => (
          <Badge
            variant={statusVariant(row.original.status)}
            className={statusBadgeClass(row.original.status)}
          >
            {statusLabels[row.original.status] ?? row.original.status}
          </Badge>
        ),
      },
      {
        accessorKey: 'createdAt',
        header: 'Ngày tạo',
        sortDescFirst: true,
        meta: { align: 'left', sortable: true, list: { width: '120px', valueClassName: 'text-xs' } },
        cell: ({ row }) => <span className="whitespace-nowrap tabular-nums text-muted-foreground">{formatDate(row.original.createdAt)}</span>,
      },
      {
        id: 'actions',
        header: 'Thao tác',
        enableSorting: false,
        enableHiding: false,
        meta: { align: 'right', disableTooltip: true, list: { width: '148px' } },
        cell: ({ row }) => {
          const accountName = row.original.fullName?.trim() || row.original.email;
          return (
            <div
              className="flex items-center justify-end gap-0.5 whitespace-nowrap"
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:bg-primary/10 hover:text-primary"
                aria-label={`Xem tài khoản ${accountName}`}
                title="Xem tài khoản"
                onClick={() => setViewedUserId(row.original.id)}
              >
                <Eye className="size-4" aria-hidden="true" />
              </Button>
              {canEditAccounts && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:bg-primary/10 hover:text-primary"
                  aria-label={`Sửa thông tin tài khoản ${accountName}`}
                  title="Sửa thông tin tài khoản"
                  onClick={() => openEdit(row.original)}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                </Button>
              )}
              {(canResetPassword || canManageAccounts) && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={(
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:bg-primary/10 hover:text-primary"
                        aria-label={`Thao tác khác với tài khoản ${accountName}`}
                        title="Thao tác khác"
                      />
                    )}
                  >
                    <Ellipsis className="size-4" aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    {canResetPassword && (
                      <DropdownMenuItem
                        className="py-2"
                        onClick={() => {
                          setResetPassword('');
                          setViewedUserId(row.original.id);
                          setResetOpen(true);
                        }}
                      >
                        <KeyRound className="size-4" aria-hidden="true" /> Đặt lại mật khẩu…
                      </DropdownMenuItem>
                    )}
                    {canManageAccounts && (
                      <DropdownMenuItem
                        variant="destructive"
                        className="py-2"
                        onClick={() => {
                          setViewedUserId(row.original.id);
                          setDeleteOpen(true);
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden="true" /> Xóa tài khoản…
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          );
        },
      },
    ];
  }, [canEditAccounts, canManageAccounts, canResetPassword, isAdminMockup, openEdit, showAllRoles, viewedUserId]);

  return (
    <div>
      {!embedded && <PageHeader
        title="Quản lý tài khoản"
        description="Quản lý người dùng hệ thống: tạo mới, cập nhật, đặt lại mật khẩu và xóa tài khoản."
        className="pb-3 border-b-0"
      />}

      {!isAdminMockup && <p className="mb-2 text-xs text-muted-foreground">Bấm vào dòng để xem chi tiết. Tick ô vuông để chọn tài khoản và thao tác.</p>}
      <DataTable
        className={isAdminMockup ? 'admin-account-table' : undefined}
        data={users}
        columns={columns}
        variant="list"
        getRowId={(row) => row.id}
        loading={usersQuery.isLoading}
        pageSize={10}
        enableRowSelection={!isAdminMockup}
        onRowSelectionChange={isAdminMockup ? undefined : (rows) => setSelected(rows.length === 1 ? rows[0] : null)}
        onRowClick={isAdminMockup
          ? (user) => setViewedUserId(user.id)
          : (user) => { setSelected(user); setViewOpen(true); }}
        selectedRowId={isAdminMockup ? viewedUser?.id : selected?.id}
        stickyRightColumnId={isAdminMockup ? 'actions' : undefined}
        columnVisibilityStorageKey={isAdminMockup ? userTableStorageKey : undefined}
        filters={isAdminMockup ? undefined : (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm email / tên đăng nhập / họ tên / SĐT…"
              className="h-9 w-64"
            />
            <FilterSelect
              label="Trạng thái"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[{ value: '', label: 'Tất cả' }, ...STATUS_OPTIONS]}
            />
            <FilterSelect
              label="Vai trò"
              value={roleFilter}
              onChange={setRoleFilter}
              options={[{ value: '', label: 'Tất cả' }, ...(showAllRoles ? ROLE_OPTIONS : CREATE_ROLE_OPTIONS)]}
            />
          </div>
        )}
        activeFilters={isAdminMockup ? undefined : [
          ...(search.trim() ? [{ label: 'Tìm kiếm', value: search.trim(), onClear: () => setSearch('') }] : []),
          ...(statusFilter ? [{ label: 'Trạng thái', value: statusLabels[statusFilter] ?? statusFilter, onClear: () => setStatusFilter('') }] : []),
          ...(roleFilter ? [{ label: 'Vai trò', value: roleLabels[roleFilter] ?? roleFilter, onClear: () => setRoleFilter('') }] : []),
        ]}
        onClearFilters={isAdminMockup ? undefined : () => { setSearch(''); setStatusFilter(''); setRoleFilter(''); }}
        toolbarLeading={isAdminMockup ? (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Input
              type="search"
              aria-label="Tìm tài khoản theo họ tên, email, tên đăng nhập hoặc số điện thoại"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo họ tên, email, tên đăng nhập…"
              className="h-9 w-full sm:w-[380px]"
            />
            <FilterSelect
              label="Vai trò"
              value={roleFilter}
              onChange={setRoleFilter}
              options={[{ value: '', label: 'Tất cả' }, ...(showAllRoles ? ROLE_OPTIONS : CREATE_ROLE_OPTIONS)]}
              className="min-w-[150px]"
            />
            <FilterSelect
              label="Trạng thái"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[{ value: '', label: 'Tất cả' }, ...STATUS_OPTIONS]}
              className="min-w-[160px]"
            />
          </div>
        ) : undefined}
        emptyState={{
          title: 'Chưa có tài khoản',
          description: showAllRoles
            ? 'Chưa có tài khoản nào trong hệ thống. Thêm tài khoản đầu tiên để bắt đầu.'
            : 'Trang này chỉ hiển thị tài khoản Chuyên viên cấp 2 và Lãnh đạo ban. Thêm tài khoản đầu tiên để bắt đầu.',
        }}
        toolbar={
          canCreateAccounts ? (
            <Button size="sm" className="h-9!" action={isAdminMockup ? undefined : 'create'} onClick={() => { setFEmail(''); setFUsername(''); setFFullName(''); setFPhone(''); setFPhoneError(''); setFRole(''); setFDepartment(''); setCreateOpen(true); }}>
              <Plus className="h-4 w-4 ml-2" /> Thêm tài khoản
            </Button>
          ) : undefined
        }
      />
      {isAdminMockup && (
        <>
          <style>{`
            .admin-account-table { border-color: hsl(var(--border)) !important; border-radius: 10px !important; box-shadow: 0 1px 3px rgb(16 24 40 / 0.06) !important; }
            .admin-account-table .border-white\\/30,
            .admin-account-table .border-primary\\/15 { border-color: transparent !important; }
            .admin-account-table .border-border\\/40 { border-color: #edf0f2 !important; }
            .admin-account-table .grid > .h-11 { height: 56px; }
            .admin-account-table .grid:has([data-viewed-account])::before { position: absolute; inset-block: 0; inset-inline-start: 0; z-index: 20; width: 4px; background: hsl(var(--primary)); content: ""; pointer-events: none; }
          `}</style>
          <style>{'body:has([data-admin-account-sheet]) [data-slot="sheet-overlay"] { background-color: rgb(0 0 0 / 0.22); }'}</style>
          <Sheet open={Boolean(viewedUser)} onOpenChange={(open) => { if (!open) closeDetails(); }}>
        <SheetContent
          side="right"
          showCloseButton={false}
          data-admin-account-sheet="true"
          className="w-full gap-0 p-0 sm:max-w-md before:pointer-events-none before:absolute before:inset-0 before:z-20 before:hidden before:content-[''] data-[nested-dialog-open]:before:block data-[nested-dialog-open]:before:bg-black/50"
        >
          <SheetHeader className="relative shrink-0 border-b px-6 py-5 pr-16">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                {userInitial(viewedUser)}
              </span>
              <div className="min-w-0">
                <SheetTitle className="break-words text-lg font-semibold">{viewedUserName}</SheetTitle>
                <SheetDescription className="break-all">{viewedUser?.email || 'Chi tiết tài khoản'}</SheetDescription>
              </div>
            </div>
            <SheetClose render={<Button variant="ghost" size="icon-sm" aria-label="Đóng chi tiết tài khoản" className="absolute right-5 top-5" />}>
              <X aria-hidden="true" />
            </SheetClose>
          </SheetHeader>

          {viewedUser && (
            <>
              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
                <section className="space-y-4" aria-labelledby="admin-account-info">
                  <h3 id="admin-account-info" className="sr-only">Thông tin tài khoản</h3>
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
                    <InfoRow label="Vai trò" value={viewedUserRoles} />
                    <InfoRow label="Ban" value={viewedUserDepartment} />
                    <InfoRow label="Trạng thái" value={(
                      <Badge variant={statusVariant(viewedUser.status)} className={statusBadgeClass(viewedUser.status)}>
                        {statusLabels[viewedUser.status] ?? 'Trạng thái khác'}
                      </Badge>
                    )} />
                    <InfoRow label="Ngày tạo" value={formatDate(viewedUser.createdAt)} />
                    <InfoRow label="Số điện thoại" value={maskPhone(viewedUser.phone)} />
                    <InfoRow label="Tên đăng nhập" value={viewedUser.username} />
                    {viewedUser.wardCode && (
                      <InfoRow label="Địa phương" value={wardNameByCode.get(viewedUser.wardCode) ?? 'Chưa xác định địa phương'} />
                    )}
                  </dl>
                  {canEditAccounts && (
                    <Button variant="outline" className="w-full" onClick={() => openEdit()} disabled={updateMutation.isPending || deleteMutation.isPending}>
                      <Pencil className="size-4" aria-hidden="true" /> Sửa thông tin
                    </Button>
                  )}
                </section>

                {canResetPassword && (
                  <section className="space-y-3 border-t border-border pt-4" aria-labelledby="admin-account-security">
                    <h3 id="admin-account-security" className="text-sm font-semibold">Bảo mật</h3>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">Đặt lại mật khẩu</p>
                        <p className="text-xs text-muted-foreground">Tài khoản sẽ phải đăng nhập lại.</p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={resetMutation.isPending || deleteMutation.isPending}
                        onClick={() => { setResetPassword(''); setResetOpen(true); }}
                      >
                        <KeyRound className="size-3.5" aria-hidden="true" /> Đặt lại mật khẩu…
                      </Button>
                    </div>
                  </section>
                )}

                {canManageAccounts && (
                  <section className="space-y-3 rounded-lg border border-destructive/25 bg-destructive/5 p-3" aria-labelledby="admin-account-danger">
                    <h3 id="admin-account-danger" className="flex items-center gap-2 text-sm font-semibold text-destructive">
                      <AlertTriangle className="size-4" aria-hidden="true" /> Vùng nguy hiểm
                    </h3>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">Tạm khóa tài khoản</p>
                        <p className="text-xs text-muted-foreground">Người dùng không đăng nhập được cho tới khi mở lại.</p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label="Tạm khóa tài khoản"
                        disabled={updateMutation.isPending || deleteMutation.isPending}
                        onClick={() => openEdit(viewedUser, 'Suspended')}
                      >
                        <Lock className="size-3.5" aria-hidden="true" /> Khóa…
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">Xóa tài khoản</p>
                        <p className="text-xs text-muted-foreground">Tài khoản sẽ bị vô hiệu hóa. Không thể hoàn tác.</p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={deleteMutation.isPending || resetMutation.isPending}
                        onClick={() => setDeleteOpen(true)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" /> Xóa tài khoản…
                      </Button>
                    </div>
                  </section>
                )}
              </div>

              <SheetFooter className="shrink-0 border-t bg-muted/50 px-6 py-4 sm:flex-row sm:justify-end">
                <SheetClose render={<Button variant="outline" />}>Đóng</SheetClose>
              </SheetFooter>
            </>
          )}

          <FormDialog
            open={Boolean(viewedUser) && canResetPassword && resetOpen}
            onOpenChange={setResetOpen}
            title={`Đặt lại mật khẩu cho ${viewedUserName}?`}
            description="Xác nhận đúng tài khoản trước khi tiếp tục."
            onSubmit={(e) => { e.preventDefault(); handleReset(); }}
            submitLabel="Đặt lại mật khẩu"
            submitDisabled={resetMutation.isPending}
          >
            <p className="break-words text-sm text-muted-foreground">
              Tài khoản <strong className="font-semibold text-foreground">{viewedUser?.username || viewedUser?.email}</strong> ({viewedUserRoles} · {viewedUserDepartment}) sẽ bị đăng xuất khỏi mọi thiết bị và phải đăng nhập lại bằng mật khẩu mới. Thao tác được ghi vào Lịch sử.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="reset-password">Mật khẩu mới</Label>
              <Input id="reset-password" type="password" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} placeholder="Để trống dùng mật khẩu mặc định" autoComplete="new-password" />
            </div>
          </FormDialog>

          <ConfirmDialog
            open={Boolean(viewedUser) && canManageAccounts && deleteOpen}
            onOpenChange={setDeleteOpen}
            title={`Xóa tài khoản của ${viewedUserName}?`}
            description={<>Tài khoản <strong className="font-semibold text-foreground">{viewedUser?.email || viewedUser?.username}</strong> sẽ bị vô hiệu hóa và đăng xuất khỏi mọi thiết bị. Hành động này không thể hoàn tác.</>}
            confirmLabel="Xóa tài khoản"
            variant="destructive"
            onConfirm={handleDelete}
          />
        </SheetContent>
      </Sheet>
        </>
      )}

      {!isAdminMockup && (
        <>
          {/* Xem chi tiết (chỉ đọc) */}
          <FormDialog
            open={viewOpen}
            onOpenChange={setViewOpen}
            title="Chi tiết tài khoản"
            description="Thông tin tài khoản ở chế độ chỉ xem."
            onSubmit={(e) => e.preventDefault()}
            hideSubmit
            cancelLabel="Đóng"
          >
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground">Họ tên</dt><dd className="font-medium">{selected?.fullName || '—'}</dd>
              <dt className="text-muted-foreground">Email</dt><dd className="break-all">{selected?.email || '—'}</dd>
              <dt className="text-muted-foreground">Tên đăng nhập</dt><dd>{selected?.username || '—'}</dd>
              <dt className="text-muted-foreground">Số điện thoại</dt><dd>{selected?.phone || '—'}</dd>
              <dt className="text-muted-foreground">Vai trò</dt><dd>{selected?.roles?.map((r) => roleLabel(r)).join(', ') || '—'}</dd>
              <dt className="text-muted-foreground">Ban xử lý</dt><dd>{selected?.departmentName || '—'}</dd>
              <dt className="text-muted-foreground">Trạng thái</dt><dd>{selected && (statusLabels[selected.status] ?? 'Trạng thái khác')}</dd>
            </dl>
          </FormDialog>
        </>
      )}

      {/* Tạo tài khoản */}
      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Thêm tài khoản mới"
        onSubmit={handleCreate}
        submitLabel="Tạo tài khoản"
        submitAction={isAdminMockup ? undefined : 'create'}
        submitDisabled={createMutation.isPending}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="u-email">Email <span className="text-destructive">*</span></Label>
            <Input id="u-email" type="email" value={fEmail} onChange={(e) => setFEmail(e.target.value)} placeholder="nguyenvan@xa.gov.vn" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="u-username">Tên đăng nhập</Label>
            <Input id="u-username" value={fUsername} onChange={(e) => setFUsername(e.target.value)} placeholder="Bỏ trống tự sinh từ email" />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="u-full-name">Họ tên người đại diện <span className="text-destructive">*</span></Label>
          <Input id="u-full-name" value={fFullName} onChange={(e) => setFFullName(e.target.value)} placeholder="VD: Nguyễn Văn A — tên hiển thị chính" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="u-phone">Số điện thoại <span className="text-destructive">*</span></Label>
          <Input
            id="u-phone"
            type="tel"
            inputMode="numeric"
            maxLength={10}
            aria-invalid={Boolean(fPhoneError)}
            aria-describedby={fPhoneError ? 'u-phone-error' : undefined}
            value={fPhone}
            onChange={(e) => { setFPhone(e.target.value); setFPhoneError(''); }}
            placeholder="0901234567"
          />
          {fPhoneError && (
            <p id="u-phone-error" role="alert" className="flex items-center gap-1.5 text-xs font-medium text-destructive">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              {fPhoneError}
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="u-role">Vai trò <span className="text-destructive">*</span></Label>
            <Select
              value={fRole}
              onValueChange={(v) => setFRole(v ?? '')}
              itemToStringLabel={(role) => roleLabels[role] ?? 'Vai trò khác'}
            >
              <SelectTrigger id="u-role"><SelectValue placeholder="Chọn vai trò" /></SelectTrigger>
              <SelectContent>
                {CREATE_ROLE_OPTIONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="u-department">Ban <span className="text-destructive">*</span></Label>
            <Select
              value={fDepartment}
              onValueChange={(v) => setFDepartment(v ?? '')}
              itemToStringLabel={(id) => departments.find((department) => department.id === id)?.name ?? 'Ban'}
            >
              <SelectTrigger id="u-department"><SelectValue placeholder="Chọn ban" /></SelectTrigger>
              <SelectContent>
                {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Mật khẩu khởi tạo sẽ là <b>MTTQ@2026</b>.</p>
      </FormDialog>

      {/* Sửa tài khoản — nhánh ADMIN mockup */}
      {isAdminMockup && (
        <FormDialog
          open={Boolean(editingUser) && canEditAccounts}
          onOpenChange={(open) => { if (!open) setEditingUser(null); }}
          title="Chỉnh sửa tài khoản"
          onSubmit={handleEdit}
          submitDisabled={!hasEditChanges || updateMutation.isPending}
        >
          <dl className="grid grid-cols-2 gap-4 rounded-md border border-border bg-muted/25 p-3">
            <InfoRow label="Email" value={editingUser?.email} />
            <InfoRow label="Vai trò" value={editingUser?.roles?.map((role) => roleLabel(role)).join(', ')} />
          </dl>
          <div className="space-y-1.5">
            <Label htmlFor="e-full-name">Họ tên người đại diện</Label>
            <Input id="e-full-name" value={eFullName} onChange={(e) => setEFullName(e.target.value)} placeholder="Tên hiển thị chính trong hệ thống" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="e-phone">Số điện thoại</Label>
              <Input
                id="e-phone"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                aria-invalid={Boolean(ePhoneError)}
                aria-describedby={ePhoneError ? 'e-phone-error' : undefined}
                value={ePhone}
                onChange={(e) => { setEPhone(e.target.value); setEPhoneError(''); }}
              />
              {ePhoneError && (
                <p id="e-phone-error" role="alert" className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                  {ePhoneError}
                </p>
              )}
            </div>
            {showWardField && (
              <div className="space-y-1.5">
                <Label htmlFor="e-ward">Mã phường/xã</Label>
                <Input id="e-ward" value={eWardCode} onChange={(e) => setEWardCode(e.target.value)} placeholder="Nhập mã phường/xã" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="e-status">Trạng thái</Label>
            <Select
              value={eStatus}
              onValueChange={(v) => setEStatus(v ?? 'Active')}
              itemToStringLabel={(status) => statusLabels[status] ?? 'Trạng thái khác'}
            >
              <SelectTrigger id="e-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="e-department">Ban xử lý</Label>
            <Select
              value={eDepartment}
              onValueChange={(v) => setEDepartment(v ?? '')}
              itemToStringLabel={(id) => departments.find((department) => department.id === id)?.name ?? 'Ban xử lý'}
            >
              <SelectTrigger id="e-department"><SelectValue placeholder="Chọn ban (tùy chọn)" /></SelectTrigger>
              <SelectContent>
                {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </FormDialog>
      )}

      {/* Các dialog nền 0264ba3 cho role khác ADMIN */}
      {!isAdminMockup && (
        <>
          {/* Sửa tài khoản */}
          <FormDialog
            open={editOpen}
            onOpenChange={setEditOpen}
            title="Chỉnh sửa tài khoản"
            onSubmit={handleEdit}
            submitLabel="Lưu thay đổi"
            submitAction="edit"
            submitDisabled={updateMutation.isPending}
          >
            <div className="space-y-1.5">
              <Label htmlFor="e-full-name">Họ tên người đại diện</Label>
              <Input id="e-full-name" value={eFullName} onChange={(e) => setEFullName(e.target.value)} placeholder="Tên hiển thị chính trong hệ thống" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="e-phone">Số điện thoại</Label>
                <Input
                  id="e-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  aria-invalid={Boolean(ePhoneError)}
                  aria-describedby={ePhoneError ? 'e-phone-error' : undefined}
                  value={ePhone}
                  onChange={(e) => { setEPhone(e.target.value); setEPhoneError(''); }}
                />
                {ePhoneError && (
                  <p id="e-phone-error" role="alert" className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                    {ePhoneError}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-ward">Mã phường/xã</Label>
                <Input id="e-ward" value={eWardCode} onChange={(e) => setEWardCode(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="e-status">Trạng thái</Label>
              <Select
                value={eStatus}
                onValueChange={(v) => setEStatus(v ?? 'Active')}
                itemToStringLabel={(status) => statusLabels[status] ?? 'Trạng thái khác'}
              >
                <SelectTrigger id="e-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="e-department">Ban xử lý</Label>
              <Select
                value={eDepartment}
                onValueChange={(v) => setEDepartment(v ?? '')}
                itemToStringLabel={(id) => departments.find((department) => department.id === id)?.name ?? 'Ban xử lý'}
              >
                <SelectTrigger id="e-department"><SelectValue placeholder="Chọn ban (tùy chọn)" /></SelectTrigger>
                <SelectContent>
                  {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">Không thể đổi vai trò sau khi tạo. Email không thể thay đổi.</p>
          </FormDialog>

          {/* Reset mật khẩu */}
          <FormDialog
            open={resetOpen}
            onOpenChange={setResetOpen}
            title="Đặt lại mật khẩu"
            onSubmit={handleReset}
            submitLabel="Đặt lại mật khẩu"
            submitAction="edit"
            submitDisabled={resetMutation.isPending}
          >
            <p className="text-sm text-muted-foreground">
              Đặt lại mật khẩu cho <span className="font-semibold text-foreground">{selected?.email}</span>. Tài khoản sẽ bị đăng xuất khỏi mọi thiết bị.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="reset-password">Mật khẩu mới</Label>
              <Input id="reset-password" type="password" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} placeholder="Để trống dùng mật khẩu mặc định" autoComplete="new-password" />
            </div>
          </FormDialog>

          {/* Xóa tài khoản */}
          <ConfirmDialog
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            title="Xóa tài khoản?"
            description={`Xóa tài khoản ${selected?.email ?? ''}? Tài khoản sẽ bị vô hiệu hóa và đăng xuất khỏi mọi thiết bị. Hành động này không thể hoàn tác.`}
            confirmLabel="Xóa tài khoản"
            variant="destructive"
            onConfirm={handleDelete}
          />

          {/* Thanh thao tác theo lựa chọn: chỉ khi đúng 1 tài khoản được tick */}
          {selected && !deleteOpen && !resetOpen && !editOpen && !createOpen && !viewOpen && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
              <span className="mr-2 text-sm text-muted-foreground">Đã chọn: <span className="font-medium text-foreground">{selected.email}</span></span>
              <Button variant="outline" size="sm" onClick={() => openEdit(selected)}>Chỉnh sửa</Button>
              {canResetPassword && (
                <Button variant="warning" size="sm" onClick={() => { setResetPassword(''); setResetOpen(true); }}>
                  <KeyRound className="h-3.5 w-3.5" /> Đặt lại mật khẩu
                </Button>
              )}
              {canManageAccounts && (
                <div className="ml-auto">
                  <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
                    <Trash2 className="h-3.5 w-3.5" /> Xóa tài khoản
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
