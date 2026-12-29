import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGetApiV1CriteriaGroupsQueryKey, getGetApiV1CriteriaGroupsIdQueryKey } from '@/api/endpoints/criteria-groups';
import { getGetApiV1DepartmentsQueryKey, getGetApiV1DepartmentsAllQueryKey } from '@/api/endpoints/departments';
import { getGetApiV1PeriodsQueryKey } from '@/api/endpoints/periods';
import { getGetApiV1SubmissionsQueryKey } from '@/api/endpoints/submissions';
import { getGetApiV1FilesQueryKey } from '@/api/endpoints/files';
import { getGetApiV1AuditLogsQueryKey } from '@/api/endpoints/audit-logs';
import { dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import { useScoreStore } from '@/store/scoreStore';
import { useAuthStore } from '@/store/authStore';
import { EXCEL_WORKBOOK_ACCEPT, isExcelWorkbookFileName } from '@/lib/fileTypes';
import { useQueryFilters } from '@/hooks/useQueryFilters';
import {
  PageHeader,
  DataTable,
  ConfirmDialog,
  FilterDropdown,
  FilterSelect,
  FormDialog,
  FileUpload,
  TruncatedText,
} from '@/components/core';
import { Button } from '@/components/core';
import { Button as UiButton } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { LABELS } from '@/constants/labels';
import { CRITERIA_STATUS_LABELS } from '@/constants/enums';
import { ROUTES } from '@/constants/routes';
import { cn, formatDateTime } from '@/lib/utils';
import { toast } from 'sonner';
import { AlertTriangle, Plus, Eye, Pencil, Send, Calendar, CalendarClock, Info, MoreHorizontal, Trash2, Download, FileUp, Check, ChevronDown, Columns3, FileSpreadsheet, ListTree, Search, X } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import type { CriteriaTable } from '@/types/domain';
import { criteriaGroupsApi, getCriteriaApiError, type CriteriaGroupApi, type CriteriaGroupStatusApi } from '@/features/admin/api/criteriaGroupsApi';
import { departmentsApi } from '@/features/admin/api/departmentsApi';
import { periodsApi, type PeriodApi } from '@/features/admin/api/periodsApi';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useFileUpload } from '@/hooks/useFileUpload';
import { useCanCriteria } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { useTrustedTime } from '@/hooks/useTrustedTime';
import { formatVietnamDeadline, formatVietnamDeadlineAmPm, parseVietnamDateTime, toVietnamDateTimeInput, toVietnamOffsetDateTime } from '@/lib/vietnamDateTime';
import { validateCriteriaApplication, validateCriteriaDeadline } from '@/features/admin/criteriaValidation';
import { downloadCriteriaExcelTemplate, parseCriteriaExcelFile, type ParsedCriteriaItem } from '@/features/admin/criteriaExcel';
import { DeadlineExtensionManageDialog } from '@/features/admin/components/DeadlineExtensionManageDialog';

const toDateTimeInput = (value: string) => toVietnamDateTimeInput(value);
const toLocalDateTimeInput = toVietnamDateTimeInput;
const formatPeriodYears = ({ startYear, endYear }: PeriodApi) =>
  startYear === endYear ? `Năm ${startYear}` : `${startYear}–${endYear}`;
const onlyDraftCanApply = 'Chỉ nhóm tiêu chí ở trạng thái Nháp mới có thể áp dụng.';
const onlyDraftCanDelete = 'Chỉ có thể xóa nhóm tiêu chí ở trạng thái Nháp.';
const noOriginalDeadline = 'Nhóm tiêu chí chưa có hạn nộp gốc.';
const publishedCannotEdit = 'Nhóm tiêu chí đã công bố, không thể chỉnh sửa.';
const toTableStatus = (status: CriteriaGroupApi['status']): CriteriaTable['status'] => status === 'Applied' ? 'ACTIVE' : status === 'Published' ? 'PUBLISHED' : status === 'Closed' ? 'EXPIRED' : 'DRAFT';
const toCriteriaTable = (group: CriteriaGroupApi): CriteriaTable => ({
  id: group.id,
  name: group.name,
  totalScore: group.maxPoint,
  content: group.content ?? undefined,
  status: toTableStatus(group.status),
  departmentId: group.departmentId ?? undefined,
  departmentName: group.departmentName ?? undefined,
  periodId: group.periodId ?? undefined,
  periodName: group.periodName ?? undefined,
  criteria: group.criteria.filter((criterion) => criterion.status !== 'Deleted').map((criterion, index) => ({ id: criterion.id, name: criterion.content, maxScore: criterion.maxPoint, deadline: criterion.deadline ?? undefined, note: criterion.note ?? undefined, order: index + 1 })),
  assignedLocalityCount: group.status === 'Applied' || group.status === 'Published' ? 1 : 0,
  openDate: group.createdAt,
  closeDate: group.deadline ?? '',
  updatedAt: group.updatedAt ?? undefined,
});

function TrustedDeadlineInput({ value, onChange, trustedNowRef, disabled }: { value: string; onChange: (value: string) => void; trustedNowRef: { current: number | null }; disabled?: boolean }) {
  const { nowMs } = useTrustedTime();
  useEffect(() => { trustedNowRef.current = nowMs; }, [nowMs, trustedNowRef]);
  useEffect(() => () => { trustedNowRef.current = null; }, [trustedNowRef]);
  const min = nowMs === null ? undefined : toLocalDateTimeInput(Math.floor(nowMs / 60_000) * 60_000 + 60_000);

  return <Input id="close-date" type="datetime-local" min={min} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="h-11 bg-muted pl-9" />;
}

const ADMIN_CRITERIA_CSS = `
.admin-criteria-ui .admin-criteria-table > div:nth-child(2) { border: 0; border-radius: 0; box-shadow: none; }
.admin-criteria-ui .admin-criteria-table [role="columnheader"] { height: 46px; font-size: 13px; font-weight: 600; }
.admin-criteria-ui .admin-criteria-table [role="columnheader"] > button, .admin-criteria-ui .admin-criteria-table [role="columnheader"] > div { padding-left: 10px; padding-right: 10px; }
.admin-criteria-ui .admin-criteria-table [role="columnheader"]:first-child > * { padding-left: 12px; padding-right: 6px; }
.admin-criteria-ui .admin-criteria-table [role="columnheader"]:last-child > * { padding-right: 12px; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center > div { padding-left: 10px; padding-right: 10px; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center > div:first-child { padding-left: 12px; padding-right: 6px; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center > div:last-child { padding-right: 12px; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center { height: 54px; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center > div { height: 54px; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center > div > span.absolute.right-0.top-0 { display: none; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center[class~="bg-primary/10"] { background-color: #E8F3F8; }
.admin-criteria-ui .admin-criteria-table .relative.z-0.grid.items-center[class~="bg-primary/10"]:hover { background-color: #E1EFF6; }
.admin-criteria-ui .admin-criteria-table .sticky.right-0 { border-left-color: #E3E8EC; }
.admin-criteria-ui .admin-criteria-table > div:nth-child(2) > div[class~="py-1"][class~="border-t"] { padding-top: 12px; padding-bottom: 12px; border-top-color: #E3E8EC; }
.admin-criteria-ui .admin-criteria-table > div:nth-child(2) > div[class~="py-1"][class~="border-t"] > div:first-child > span:last-child::after { content: " bảng tiêu chí"; }
.admin-criteria-ui .criteria-filter-dropdown > div > button { height: 40px !important; gap: 8px !important; border-radius: 8px !important; border-color: #D9E2E8 !important; background: #fff !important; color: #1F1B1A !important; box-shadow: none !important; padding: 0 12px !important; font-size: 13px !important; font-weight: 400 !important; }
.admin-criteria-ui .criteria-filter-dropdown > div > button:hover { border-color: rgba(0,79,112,0.3) !important; background: rgba(0,79,112,0.05) !important; color: #004F70 !important; }
.admin-criteria-ui .criteria-filter-dropdown > div > button span.rounded-full { background: #E8F3F8 !important; color: #004F70 !important; }
`;

export default function CriteriaListPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isAdminListRoute = Boolean(useMatch({ path: ROUTES.ADMIN_CRITERIA_LIST, end: true }));
  const currentRole = useAuthStore((s) => s.user?.role);
  // Mockup M1 chỉ dành cho ADMIN trên tuyến /thi-dua/admin/bang-tieu-chi; mọi role khác giữ baseline 0264ba3.
  const isAdminUi = isAdminListRoute && currentRole === 'ADMIN';
  const canCriteria = useCanCriteria();
  const canEditGroup = canCriteria('edit');
  const canCreateGroup = canCriteria('create');
  const canAssignGroup = canCriteria('assign');
  const canDeleteGroup = canCriteria('delete');
  const canExtendGroup = canCriteria('extend-deadline');
  const canImportCriteria = canCriteria('import');
  const canSetSuggestedDeadline = currentRole === 'SPECIALIST';
  // Trang này dùng chung cho SPECIALIST — chỉ ADMIN mới ẩn cột Ghi chú và truncate nhiều dòng.
  const isAdminView = ['ADMIN', 'SYSTEM_ADMIN'].includes(currentRole ?? '');
  const localities = useScoreStore((s) => s.localities);
  const deadline = useScoreStore((s) => s.deadline);
  const setDeadline = useScoreStore((s) => s.setDeadline);
  const {
    filters: { search: initialSearch, statusFilter, sort, yearFilter, periodFilter },
    setters: {
      statusFilter: setStatusFilter,
      sort: setSort,
      yearFilter: setYearFilter,
      periodFilter: setPeriodFilter,
    },
    setFilters: setQueryFilters,
  } = useQueryFilters<{
    search: string;
    statusFilter: CriteriaGroupStatusApi | '';
    sort: string;
    yearFilter: string;
    periodFilter: string;
  }>({
    search: '',
    statusFilter: '',
    sort: 'createdAt-desc',
    yearFilter: '',
    periodFilter: '',
  });
  // "Đã kết thúc" vẫn hiển thị trên dữ liệu lịch sử, nhưng không là tùy chọn lọc tại trang này.
  // Xóa tham số cũ để bộ lọc trên URL và giao diện nhất quán.
  useEffect(() => {
    if (statusFilter === 'Closed') setStatusFilter('');
  }, [statusFilter, setStatusFilter]);

  const [specialistSearch, setSearch] = useState(initialSearch);
  const [adminSearchInput, setAdminSearchInput] = useState(initialSearch);
  const adminSearch = useDebounce(adminSearchInput.trim(), 300);
  const search = isAdminUi ? adminSearch : specialistSearch;
  const [sortBy, sortOrder] = sort.split('-') as ['createdAt' | 'name' | 'deadline' | 'maxPoint', 'asc' | 'desc'];
  const { data: groupPage, isLoading } = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsQueryKey(), { search, status: statusFilter, periodId: periodFilter, sortBy, sortOrder, page: 1, pageSize: 100 }),
    queryFn: () => criteriaGroupsApi.list({ search: search || undefined, status: statusFilter || undefined, periodId: periodFilter || undefined, sortBy, sortOrder, page: 1, pageSize: 100 }),
  });
  const criteriaTables = useMemo(() => (groupPage?.items ?? []).map(toCriteriaTable), [groupPage]);

  const availableYears = useMemo(
    () => Array.from(new Set(criteriaTables.map((t) => new Date(t.openDate).getFullYear().toString()))).sort().reverse(),
    [criteriaTables],
  );

  const departmentsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1DepartmentsAllQueryKey()),
    queryFn: () => departmentsApi.listAll(),
  });
  const departments = departmentsQuery.data ?? [];

  const periodsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1PeriodsQueryKey(), 'options'),
    queryFn: () => periodsApi.listAll(),
  });
  const periods = periodsQuery.data ?? [];
  const activePeriods = periods.filter((period) => period.status === 'Active');
  const selectedPeriod = periods.find((period) => period.id === periodFilter);
  const hasAdminPeriodFilter = isAdminUi && Boolean(periodFilter);

  const filteredTables = useMemo(() => {
    return criteriaTables.filter((t) => {
      const yearMatch =
        !yearFilter ||
        new Date(t.openDate).getFullYear().toString() === yearFilter ||
        new Date(t.closeDate).getFullYear().toString() === yearFilter;
      return yearMatch;
    });
  }, [criteriaTables, yearFilter]);

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [closeDate, setCloseDate] = useState('');
  const [totalScore, setTotalScore] = useState('');
  const [content, setContent] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [periodId, setPeriodId] = useState('');
  const [editingTable, setEditingTable] = useState<CriteriaTable | null>(null);
  const [viewingGroup, setViewingGroup] = useState(false);
  const readOnlyEditorReason = viewingGroup
    ? 'Đang ở chế độ xem; thông tin trong bảng này không thể chỉnh sửa.'
    : editingTable?.status === 'PUBLISHED'
      ? publishedCannotEdit
      : !canCriteria(editingTable ? 'edit' : 'create')
        ? 'Tài khoản chỉ có quyền xem.'
        : undefined;
  const readOnlyEditor = Boolean(readOnlyEditorReason);
  const trustedNowRef = useRef<number | null>(null);
  const isAppliedEdit = editingTable?.status === 'ACTIVE';
  const areGroupFieldsLocked = (status: CriteriaTable['status']) => status === 'ACTIVE' || (isAdminUi && status !== 'DRAFT');
  const groupFieldsLocked = editingTable !== null && areGroupFieldsLocked(editingTable.status);
  const [importedCriteria, setImportedCriteria] = useState<ParsedCriteriaItem[] | null>(null);
  // Giới hạn điểm thưởng của kỳ đang chọn — chỉ hiển thị; điểm thưởng tiêu chí con áp theo cấu hình kỳ.
  const importSelectedPeriod = importedCriteria ? periods.find((period) => period.id === periodId) : undefined;
  const importPeriodLimit = importSelectedPeriod?.maxBonusPointPerPeriod;
  const importCriteriaLimit = importSelectedPeriod?.maxBonusPointPerCriteria;
  const importBonusTotal = importedCriteria !== null && importCriteriaLimit != null
    ? importedCriteria.length * importCriteriaLimit
    : null;
  const excelFileInputRef = useRef<HTMLInputElement>(null);
  const [selectedTable, setSelectedTable] = useState<CriteriaTable | null>(null);
  const [hiddenAdminColumns, setHiddenAdminColumns] = useState<string[]>([]);
  const adminSelection = isAdminUi ? filteredTables.find((table) => table.id === selectedTable?.id) : undefined;
  const adminSelectedId = adminSelection?.id;
  const [applyTable, setApplyTable] = useState<CriteriaTable | null>(null);
  const [applyFiles, setApplyFiles] = useState<File[]>([]);
  const [applyError, setApplyError] = useState('');
  const [applyValidationError, setApplyValidationError] = useState<{
    groupId: string;
    groupName: string;
    childTotal: number;
    totalScore: number;
    message: string;
  } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deadlineOpen, setDeadlineOpen] = useState(false);
  const [extensionOpen, setExtensionOpen] = useState(false);
  const [deadlineValue, setDeadlineValue] = useState(toDateTimeInput(deadline));
  const { uploading: fileUploading, uploadProgress: fileProgress } = useFileUpload();
  const invalidateCriteria = () => invalidateQueryResources(queryClient, [
    getGetApiV1CriteriaGroupsQueryKey(),
    getGetApiV1SubmissionsQueryKey(),
    getGetApiV1DepartmentsQueryKey(),
    getGetApiV1AuditLogsQueryKey(),
  ]);
  const fetchLatestGroup = (groupId: string) => queryClient.fetchQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(groupId)),
    queryFn: () => criteriaGroupsApi.get(groupId),
    staleTime: 0,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => criteriaGroupsApi.delete(id),
    onSuccess: async () => {
      await invalidateCriteria();
      setSelectedTable(null);
      setDeleteOpen(false);
      toast.success('Đã xóa nhóm tiêu chí nháp.');
    },
    onError: (error) => toast.error(getCriteriaApiError(error)),
  });

  const nameMaxLines = isAdminView || isAdminUi ? 2 : undefined;
  const nameWrapClass = isAdminUi ? 'whitespace-normal break-words leading-5' : undefined;
  const columns = useMemo<ColumnDef<CriteriaTable>[]>(() => {
    const closeDateColumn: ColumnDef<CriteriaTable> = {
      accessorKey: 'closeDate',
      header: 'Hạn nộp',
      enableSorting: true,
      sortDescFirst: false,
      cell: ({ row }) => {
        const deadline = row.original.closeDate;
        if (!deadline) return isAdminUi ? <span className="text-[13px] text-muted-foreground">Chưa đặt</span> : '—';
        const formattedDeadline = isAdminUi ? formatVietnamDeadline(deadline) : formatVietnamDeadlineAmPm(deadline);

        return (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  tabIndex={0}
                  aria-label={`Hạn nộp: ${formattedDeadline}, giờ Việt Nam UTC+7`}
                  className={cn(
                    'block w-full min-w-0 max-w-full cursor-help truncate whitespace-nowrap tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                    isAdminUi ? 'text-[13px] text-muted-foreground' : 'font-medium',
                  )}
                />
              }
            >
              {formattedDeadline}
            </TooltipTrigger>
            <TooltipContent side="top" className="flex min-w-48 flex-col items-start gap-1 px-3 py-2.5 text-left">
              <span className="text-[11px] font-medium text-muted-foreground">Hạn nộp</span>
              <span className="text-sm font-semibold tabular-nums">{formattedDeadline}</span>
              <span className="text-[11px] text-muted-foreground">Giờ Việt Nam (UTC+7)</span>
            </TooltipContent>
          </Tooltip>
        );
      },
      meta: {
        sortable: true,
        disableTooltip: true,
        list: {
          label: 'Hạn nộp',
          width: isAdminUi ? 'minmax(150px, 0.72fr)' : 'minmax(195px, 1fr)',
          valueClassName: isAdminUi ? 'text-[13px] text-muted-foreground tabular-nums' : undefined,
        },
      },
    };
    const totalScoreColumn: ColumnDef<CriteriaTable> = {
      accessorKey: 'totalScore',
      header: LABELS.CRITERIA_TOTAL_SCORE,
      enableSorting: true,
      sortDescFirst: false,
      meta: {
        align: isAdminUi ? 'right' : undefined,
        headerClassName: isAdminUi ? 'text-[13px]' : undefined,
        headerButtonClassName: isAdminUi ? 'px-4' : undefined,
        sortable: true,
        list: {
          label: LABELS.CRITERIA_TOTAL_SCORE,
          width: isAdminUi ? 'minmax(116px, 0.8fr)' : '1fr',
          valueClassName: isAdminUi ? 'text-[13px] font-semibold text-foreground tabular-nums' : 'text-primary',
        },
      },
    };
    return [
      {
        accessorKey: 'name',
        header: LABELS.CRITERIA_TABLE_NAME,
        enableSorting: false,
        cell: ({ row }) => (
          <TruncatedText value={row.original.name} maxLines={nameMaxLines} className={cn('w-full max-w-full font-medium', isAdminUi ? 'whitespace-normal break-words text-[13px] leading-5' : nameWrapClass)} />
        ),
        meta: {
          className: 'font-medium',
          disableTooltip: true,
          sortable: false,
          list: {
            width: isAdminUi ? 'minmax(160px, 1.75fr)' : 'minmax(220px, 1.5fr)',
            valueClassName: isAdminUi ? 'whitespace-normal break-words text-[13px] leading-5' : nameWrapClass,
          },
        },
      },
      {
        id: 'departmentName',
        accessorFn: (row) => row.departmentName ?? '',
        header: 'Ban xử lý',
        enableSorting: false,
        cell: ({ row }) => (
          <TruncatedText value={row.original.departmentName} maxLines={isAdminUi ? 2 : nameMaxLines} className={cn('w-full max-w-full', isAdminUi ? 'whitespace-normal break-words text-[13px] leading-5 text-muted-foreground' : nameWrapClass)} />
        ),
        meta: {
          align: isAdminUi ? 'left' : undefined,
          disableTooltip: true,
          sortable: false,
          list: {
            label: 'Ban xử lý',
            width: isAdminUi ? 'minmax(136px, 1.55fr)' : 'minmax(140px, 1fr)',
            valueClassName: isAdminUi ? 'whitespace-normal break-words text-[13px] leading-5 text-muted-foreground' : nameWrapClass,
          },
        },
      },
      ...(!hasAdminPeriodFilter ? [{
        id: 'periodName',
        accessorFn: (row) => row.periodName ?? '',
        header: 'Kỳ',
        enableSorting: false,
        cell: ({ row }) => {
          const period = isAdminUi ? periodsQuery.data?.find((item) => item.id === row.original.periodId) : undefined;
          if (!period) return <TruncatedText value={row.original.periodName} className="w-full max-w-full" />;

          return (
            <Tooltip>
              <TooltipTrigger render={<span tabIndex={0} className="block w-full cursor-help truncate" />}>
                {formatPeriodYears(period)}
              </TooltipTrigger>
              <TooltipContent className="max-w-sm whitespace-normal break-words">{period.name}</TooltipContent>
            </Tooltip>
          );
        },
        meta: { disableTooltip: true, sortable: false, list: { label: 'Kỳ', width: isAdminUi ? 'minmax(102px, 0.6fr)' : '110px' } },
      } satisfies ColumnDef<CriteriaTable>] : []),
      ...(!isAdminUi ? [{
        id: 'content',
        accessorFn: (row) => row.content ?? row.criteria.map((criteria) => criteria.name).join(' '),
        header: 'Nội dung tiêu chí',
        enableSorting: false,
        cell: ({ row }) => (
          <TruncatedText value={row.original.content} maxLines={isAdminView ? 3 : undefined} className="w-full max-w-[280px] text-sm text-muted-foreground" />
        ),
        meta: { disableTooltip: true, sortable: false, list: { label: 'Nội dung tiêu chí', width: 'minmax(220px, 1.4fr)' } },
      } satisfies ColumnDef<CriteriaTable>] : []),
      ...(isAdminUi ? [totalScoreColumn, closeDateColumn] : [closeDateColumn, totalScoreColumn]),
      ...(!isAdminView && !isAdminUi ? [{
        accessorKey: 'note',
        header: 'Ghi chú',
        enableSorting: false,
        cell: ({ row }) => (
          <TruncatedText value={row.original.note} className="w-full max-w-[180px] text-sm text-muted-foreground" />
        ),
        meta: { disableTooltip: true, sortable: false, list: { label: 'Ghi chú', width: 'minmax(160px, 1fr)' } },
      } satisfies ColumnDef<CriteriaTable>] : []),
      {
        accessorKey: 'status',
        header: LABELS.CRITERIA_STATUS,
        enableSorting: true,
        sortDescFirst: false,
        sortingFn: (rowA, rowB) => CRITERIA_STATUS_LABELS[rowA.original.status].localeCompare(CRITERIA_STATUS_LABELS[rowB.original.status], 'vi'),
        cell: ({ row }) =>
          isAdminUi
            ? row.original.status === 'ACTIVE'
              ? <Badge className="h-6 gap-1 border-0 bg-success/15 px-2.5 text-[12px] font-semibold text-success"><Check className="size-3.5" aria-hidden="true" />Đã áp dụng</Badge>
              : row.original.status === 'PUBLISHED'
                ? <Badge className="h-6 gap-1 border-0 bg-success/15 px-2.5 text-[12px] font-semibold text-success"><Check className="size-3.5" aria-hidden="true" />Đã công bố</Badge>
                : row.original.status === 'EXPIRED'
                  ? <Badge className="h-6 border-0 bg-primary/5 px-2.5 text-[12px] font-medium text-muted-foreground">Đã kết thúc</Badge>
                  : <Badge className="h-6 border-0 bg-primary/5 px-2.5 text-[12px] font-medium text-muted-foreground">Nháp</Badge>
            : row.original.status === 'ACTIVE'
              ? <Badge className="bg-success/15 text-success">Đã áp dụng</Badge>
              : row.original.status === 'PUBLISHED'
                ? <Badge className="bg-success/15 text-success">Đã công bố</Badge>
              : row.original.status === 'EXPIRED'
                ? <Badge className="bg-primary/5 text-muted-foreground">Đã kết thúc</Badge>
                : <Badge className="bg-primary/5 text-muted-foreground">Nháp</Badge>,
        meta: {
          sortable: true,
          list: { label: LABELS.CRITERIA_STATUS, width: isAdminUi ? 'minmax(136px, 0.9fr)' : '1fr' },
        },
      },
      {
        accessorKey: 'updatedAt',
        header: 'Cập nhật lần cuối',
        enableSorting: true,
        sortDescFirst: false,
        cell: ({ row }) => (
          <TruncatedText
            value={row.original.updatedAt ? formatDateTime(row.original.updatedAt) : 'Chưa cập nhật'}
            className={cn('w-full max-w-full tabular-nums', isAdminUi ? 'text-[13px] text-muted-foreground' : 'text-muted-foreground')}
          />
        ),
        meta: {
          align: isAdminUi ? 'left' : undefined,
          headerClassName: isAdminUi ? 'text-[13px]' : undefined,
          disableTooltip: true,
          sortable: true,
          list: {
            label: 'Cập nhật lần cuối',
            width: isAdminUi ? 'minmax(160px, 1.15fr)' : 'minmax(168px, 1fr)',
            valueClassName: isAdminUi ? 'text-[13px] text-muted-foreground tabular-nums' : 'text-muted-foreground tabular-nums',
          },
        },
      },
    ];
  }, [hasAdminPeriodFilter, isAdminUi, isAdminView, nameMaxLines, nameWrapClass, periodsQuery.data]);

  const changePeriodFilter = (value: string) => {
    setPeriodFilter(value);
    setSelectedTable(null);
    setApplyValidationError(null);
  };

  const clearFilters = () => {
    setQueryFilters({
      statusFilter: '',
      yearFilter: '',
      sort: 'createdAt-desc',
      ...(hasAdminPeriodFilter ? { periodFilter: '' } : {}),
    });
    if (hasAdminPeriodFilter) {
      setSelectedTable(null);
      setApplyValidationError(null);
    }
  };

  const resetEditor = () => {
    setName('');
    setCloseDate('');
    setTotalScore('');
    setContent('');
    setDepartmentId('');
    setPeriodId('');
    setEditingTable(null);
    setViewingGroup(false);
    setImportedCriteria(null);
  };

  const openCreateDialog = () => {
    if (!canCreateGroup) return;
    resetEditor();
    if (activePeriods.some((period) => period.id === periodFilter)) setPeriodId(periodFilter);
    setOpen(true);
  };

  const openEditDialog = useCallback((table: CriteriaTable, view = false) => {
    if (!canCriteria(view ? 'view' : 'edit') || (!view && table.status === 'PUBLISHED')) return;
    setImportedCriteria(null);
    setViewingGroup(view);
    setEditingTable(table);
    setName(table.name);
    setCloseDate(toDateTimeInput(table.closeDate));
    setTotalScore(String(table.totalScore));
    setContent(table.content ?? (view ? table.criteria.map((criterion) => criterion.name).join('\n') : ''));
    setDepartmentId(table.departmentId ?? '');
    setPeriodId(table.periodId ?? '');
    setOpen(true);
  }, [canCriteria]);

  const selectTable = useCallback((table: CriteriaTable | null) => {
    setSelectedTable(table);
    setApplyValidationError(null);
  }, []);

  const openCriteriaChildren = useCallback((table: CriteriaTable) => {
    if (!canCriteria('manage-children')) return;
    navigate(`${ROUTES.SPECIALIST_CRITERIA}/${table.id}/con`);
  }, [canCriteria, navigate]);

  const openExtensionDialog = useCallback((table: CriteriaTable) => {
    if (!canExtendGroup || !table.closeDate) return;
    selectTable(table);
    setExtensionOpen(true);
  }, [canExtendGroup, selectTable]);

  const openDeleteDialog = useCallback((table: CriteriaTable) => {
    if (!canDeleteGroup || table.status !== 'DRAFT') return;
    selectTable(table);
    setDeleteOpen(true);
  }, [canDeleteGroup, selectTable]);

  const adminColumns = useMemo<ColumnDef<CriteriaTable>[]>(() => [
    {
      id: 'selection',
      header: () => <span className="sr-only">Chọn bảng</span>,
      enableHiding: false,
      cell: ({ row }) => (
        <span className="inline-flex" onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
          {row.id === adminSelectedId && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-primary" />}
          <Checkbox
            checked={row.id === adminSelectedId}
            onCheckedChange={(checked) => selectTable(checked ? row.original : null)}
            aria-label={`Chọn bảng ${row.original.name}`}
          />
        </span>
      ),
      meta: { align: 'center', disableTooltip: true, className: 'px-0', list: { width: 'minmax(44px, 44px)' } },
    },
    ...columns,
    {
      id: 'actions',
      header: 'Thao tác',
      enableHiding: false,
      cell: ({ row }) => {
        const table = row.original;
        const editReason = table.status === 'PUBLISHED' ? publishedCannotEdit : !canEditGroup ? 'Tài khoản chỉ có quyền xem.' : undefined;
        return (
          <span className="inline-flex items-center" onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
            <Button type="button" criteriaAction="view" variant="ghost" size="icon-xs" aria-label={`Xem ${table.name}`} title="Xem bảng tiêu chí" onClick={() => openEditDialog(table, true)}>
              <Eye />
            </Button>
            <Button type="button" criteriaAction="edit" variant="ghost" size="icon-xs" aria-label={`Sửa bảng tiêu chí ${table.name}`} title="Sửa bảng tiêu chí" disabled={Boolean(editReason)} disabledReason={editReason} className="disabled:opacity-50" onClick={() => openEditDialog(table)}>
              <Pencil />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<UiButton type="button" variant="ghost" size="icon-xs" aria-label={`Thao tác khác cho ${table.name}`} />}>
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem disabled={!canCriteria('manage-children')} onClick={() => openCriteriaChildren(table)}><Plus /> Tiêu chí con</DropdownMenuItem>
                <DropdownMenuItem disabled={!canExtendGroup || !table.closeDate} onClick={() => openExtensionDialog(table)}>
                  <CalendarClock /> <span>Gia hạn nộp{!table.closeDate && <span className="block text-xs">{noOriginalDeadline}</span>}</span>
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" disabled={!canDeleteGroup || table.status !== 'DRAFT' || deleteMutation.isPending} onClick={() => openDeleteDialog(table)}>
                  <Trash2 /> <span>Xóa{table.status !== 'DRAFT' && <span className="block text-xs">{onlyDraftCanDelete}</span>}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        );
      },
      meta: { align: 'right', disableTooltip: true, list: { width: 'minmax(120px, 120px)' } },
    },
  ], [adminSelectedId, canCriteria, canDeleteGroup, canEditGroup, canExtendGroup, columns, deleteMutation.isPending, openCriteriaChildren, openDeleteDialog, openEditDialog, openExtensionDialog, selectTable]);

  const adminColumnOptions = useMemo(
    () => adminColumns
      .filter((column) => column.id !== 'selection' && column.id !== 'actions')
      .map((column) => {
        const id = String(column.id ?? ('accessorKey' in column ? column.accessorKey : ''));
        const meta = column.meta as { list?: { label?: string } } | undefined;
        const header = typeof column.header === 'string' ? column.header : undefined;
        return { id, label: meta?.list?.label ?? header ?? id };
      }),
    [adminColumns],
  );
  const visibleAdminColumns = useMemo(
    () => adminColumns.filter((column) => {
      const id = String(column.id ?? ('accessorKey' in column ? column.accessorKey : ''));
      return id === 'selection' || id === 'actions' || !hiddenAdminColumns.includes(id);
    }),
    [adminColumns, hiddenAdminColumns],
  );
  const toggleAdminColumn = (columnId: string, visible: boolean) => {
    setHiddenAdminColumns((prev) => {
      if (visible) return prev.filter((id) => id !== columnId);
      const hiddenNext = prev.includes(columnId) ? prev : [...prev, columnId];
      const visibleCount = adminColumnOptions.filter((option) => !hiddenNext.includes(option.id)).length;
      return visibleCount === 0 ? prev : hiddenNext;
    });
  };

  const handleExcelFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!canCriteria('import')) return;
    if (!file) return;
    if (!isExcelWorkbookFileName(file.name)) {
      toast.error('Chỉ hỗ trợ tệp Excel .xlsx. Hãy lưu file .xls cũ sang .xlsx trước khi nhập.');
      return;
    }

    try {
      const parsed = await parseCriteriaExcelFile(file);
      resetEditor();
      // Kỳ thi đua đang hiển thị trên màn hình → chọn sẵn trong cửa sổ import.
      const effectivePeriodId = activePeriods.some((period) => period.id === periodFilter) ? periodFilter : '';
      if (effectivePeriodId) setPeriodId(effectivePeriodId);
      setName(parsed.name);
      setTotalScore(String(parsed.maxPoint));
      setContent(parsed.content);
      setCloseDate(toVietnamDateTimeInput(parsed.deadline));
      setImportedCriteria(parsed.criteria);
      setOpen(true);
      toast.success(`Đã đọc ${parsed.criteria.length} tiêu chí con. Vui lòng chọn kỳ thi đua và ban xử lý.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể đọc tệp Excel. Vui lòng kiểm tra lại tệp.');
    }
  };

  const openApplyDialog = async (table: CriteriaTable) => {
    if (!canAssignGroup || table.status !== 'DRAFT') return;
    setSaving(true);
    try {
      const latestGroup = await fetchLatestGroup(table.id);
      const latestTable = toCriteriaTable(latestGroup);
      const validation = validateCriteriaApplication(
        latestTable.totalScore,
        latestTable.criteria.map((item) => item.maxScore),
      );
      if (!validation.success) {
        setApplyValidationError({
          groupId: latestTable.id,
          groupName: latestTable.name,
          childTotal: validation.childTotal,
          totalScore: latestTable.totalScore,
          message: validation.message ?? 'Không thể áp dụng nhóm tiêu chí.',
        });
        return;
      }
      setApplyValidationError(null);
      setApplyFiles([]);
      setApplyError('');
      setApplyTable(latestTable);
    } catch (error) {
      toast.error(getCriteriaApiError(error));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyEditor || viewingGroup) return;
    if (editingTable && !canCriteria('edit')) return;
    if (!editingTable && importedCriteria && !canCriteria('import')) return;
    if (!editingTable && !importedCriteria && !canCriteria('create')) return;
    const lockedAdminEdit = isAdminUi && groupFieldsLocked && editingTable;
    const groupName = lockedAdminEdit ? lockedAdminEdit.name : name.trim();
    const parsedTotalScore = lockedAdminEdit ? lockedAdminEdit.totalScore : Number(totalScore);
    const isExcelImport = !editingTable && importedCriteria !== null;
    if (!groupName.trim() || (!isExcelImport && !content.trim()) || !Number.isFinite(parsedTotalScore) || parsedTotalScore <= 0) {
      toast.error(isExcelImport
        ? 'Vui lòng nhập tên nhóm tiêu chí và tổng điểm lớn hơn 0.'
        : 'Vui lòng nhập Nhóm tiêu chí, Tổng điểm lớn hơn 0 và Nội dung tiêu chí.');
      return;
    }

    if (isExcelImport && importedCriteria) {
      const childPointTotal = importedCriteria.reduce((sum, item) => sum + item.maxPoint, 0);
      if (Math.round(parsedTotalScore * 100) !== Math.round(childPointTotal * 100)) {
        toast.error(`Tổng điểm nhóm (${parsedTotalScore}) phải bằng tổng điểm các tiêu chí con (${childPointTotal}).`);
        return;
      }
    }

    if (!editingTable && !periodId) {
      toast.error('Vui lòng chọn kỳ thi đua cho nhóm tiêu chí.');
      return;
    }

    if (!departmentId) {
      toast.error('Vui lòng chọn ban xử lý cho nhóm tiêu chí.');
      return;
    }

    const deadlineError = validateCriteriaDeadline({
      deadline: closeDate,
      originalDeadline: editingTable ? toDateTimeInput(editingTable.closeDate) : '',
      isApplied: isAppliedEdit,
      trustedNowMs: trustedNowRef.current,
    });
    if (deadlineError) {
      toast.error(deadlineError);
      return;
    }

    // Hạn nộp của tiêu chí con (nhập từ Excel) không được vượt quá hạn nộp của nhóm.
    const groupDeadlineMs = closeDate ? parseVietnamDateTime(closeDate) : 0;
    if (groupDeadlineMs && importedCriteria) {
      const violating = importedCriteria.find(
        (item) => item.deadline && parseVietnamDateTime(item.deadline) > groupDeadlineMs,
      );
      if (violating) {
        toast.error(`Hạn nộp của tiêu chí con "${violating.content}" không được vượt quá hạn nộp của nhóm tiêu chí.`);
        return;
      }
    }

    setSaving(true);
    let createdGroupId: string | null = null;
    let importedChildrenCreated = false;
    try {
      const payload = { name: groupName, content: content.trim() || null, maxPoint: parsedTotalScore, deadline: toVietnamOffsetDateTime(closeDate), departmentId, periodId: periodId || undefined };
      if (editingTable) {
        const latestGroup = await fetchLatestGroup(editingTable.id);
        if (latestGroup.status === 'Published') {
          toast.error('Nhóm tiêu chí đã công bố, không thể chỉnh sửa.');
          return;
        }
        const latestStatus = toTableStatus(latestGroup.status);
        if (isAdminUi && areGroupFieldsLocked(latestStatus) && (latestStatus !== editingTable.status || groupName !== latestGroup.name || parsedTotalScore !== latestGroup.maxPoint)) {
          const latestTable = toCriteriaTable(latestGroup);
          setEditingTable(latestTable);
          setName(latestGroup.name);
          setTotalScore(String(latestGroup.maxPoint));
          if (latestGroup.status === 'Applied') {
            setDepartmentId(latestTable.departmentId ?? '');
            setPeriodId(latestTable.periodId ?? '');
          }
          toast.error('Nhóm tiêu chí đã thay đổi. Vui lòng kiểm tra thông tin hiện tại trước khi lưu lại.');
          return;
        }
        const childrenTotal = latestGroup.criteria.reduce((sum, criterion) => sum + criterion.maxPoint, 0);
        if (parsedTotalScore < childrenTotal) {
          toast.error(
            `Không thể giảm tổng điểm xuống ${parsedTotalScore}. Tổng điểm của các tiêu chí con hiện là ${childrenTotal}.`,
          );
          return;
        }
        // Hạn nộp mới của nhóm không được sớm hơn hạn nộp của tiêu chí con hiện có.
        if (closeDate) {
          const newDeadlineMs = parseVietnamDateTime(closeDate);
          const violating = latestGroup.criteria.find(
            (criterion) => criterion.deadline && parseVietnamDateTime(criterion.deadline) > newDeadlineMs,
          );
          if (violating) {
            toast.error(`Hạn nộp của tiêu chí con "${violating.content}" không được vượt quá hạn nộp mới của nhóm tiêu chí.`);
            return;
          }
        }
        await criteriaGroupsApi.update(editingTable.id, payload);
        toast.success('Đã cập nhật nhóm tiêu chí');
      } else {
        const createdGroup = await criteriaGroupsApi.create(payload);
        if (importedCriteria) {
          createdGroupId = createdGroup.id;
          await criteriaGroupsApi.createBulk(createdGroup.id, importedCriteria.map((item) => ({ ...item, deadline: toVietnamOffsetDateTime(item.deadline) })));
          importedChildrenCreated = true;
          toast.success(`Đã nhập nhóm tiêu chí và ${importedCriteria.length} tiêu chí con từ Excel.`);
        } else {
          toast.success('Đã tạo nhóm tiêu chí mới. Hãy thêm tiêu chí con trước khi áp dụng.');
        }
      }
      await invalidateCriteria();
      setSelectedTable(null);
      setOpen(false);
      resetEditor();
    } catch (error) {
      let cleanupFailed = false;
      if (createdGroupId && !importedChildrenCreated) {
        try {
          await criteriaGroupsApi.delete(createdGroupId);
        } catch {
          cleanupFailed = true;
          setOpen(false);
          resetEditor();
          await invalidateCriteria();
        }
      }
      toast.error(cleanupFailed
        ? `${getCriteriaApiError(error)} Nhóm nháp đã được tạo nhưng chưa nhập được tiêu chí con; vui lòng mở nhóm để hoàn tất.`
        : getCriteriaApiError(error));
    } finally { setSaving(false); }
  };

  const activeFilters = [
    ...(hasAdminPeriodFilter
      ? [{ label: 'Kỳ thi đua', value: selectedPeriod?.name ?? 'Kỳ đang lọc', onClear: () => changePeriodFilter('') }]
      : []),
    ...(statusFilter
      ? [{
          label: 'Trạng thái',
          value: statusFilter === 'Draft' ? CRITERIA_STATUS_LABELS.DRAFT : statusFilter === 'Applied' ? CRITERIA_STATUS_LABELS.ACTIVE : statusFilter === 'Published' ? CRITERIA_STATUS_LABELS.PUBLISHED : CRITERIA_STATUS_LABELS.EXPIRED,
          onClear: () => setStatusFilter(''),
        }]
      : []),
    ...(yearFilter
      ? [{ label: 'Năm', value: yearFilter, onClear: () => setYearFilter('') }]
      : []),
    ...(sort !== 'createdAt-desc'
      ? [{ label: 'Sắp xếp', value: sort === 'name-asc' ? 'Tên A–Z' : sort === 'name-desc' ? 'Tên Z–A' : sort === 'deadline-asc' ? 'Hạn nộp gần nhất' : 'Điểm cao nhất', onClear: () => setSort('createdAt-desc') }]
      : []),
  ];

  const filterControls = (
    <>
      <FilterSelect
        label="Trạng thái"
        value={statusFilter}
        onChange={(value) => setStatusFilter(value as CriteriaGroupStatusApi | '')}
        options={[
          { value: 'Draft', label: CRITERIA_STATUS_LABELS.DRAFT },
          { value: 'Applied', label: CRITERIA_STATUS_LABELS.ACTIVE },
          { value: 'Published', label: CRITERIA_STATUS_LABELS.PUBLISHED },
        ]}
      />
      <FilterSelect
        label="Sắp xếp"
        value={sort}
        onChange={setSort}
        allLabel="Mặc định"
        options={[
          { value: 'createdAt-desc', label: 'Mới nhất' },
          { value: 'name-asc', label: 'Tên A–Z' },
          { value: 'name-desc', label: 'Tên Z–A' },
          { value: 'deadline-asc', label: 'Hạn nộp gần nhất' },
          { value: 'maxPoint-desc', label: 'Điểm cao nhất' },
        ]}
      />
      <FilterSelect
        label="Năm"
        value={yearFilter}
        onChange={setYearFilter}
        options={availableYears.map((year) => ({ value: year, label: year }))}
      />
    </>
  );

  const adminEditDisabled = adminSelection
    ? (!canEditGroup ? 'Tài khoản chỉ có quyền xem.' : adminSelection.status === 'PUBLISHED' ? publishedCannotEdit : undefined)
    : 'Chọn một bảng để chỉnh sửa.';
  const adminApplyDisabled = adminSelection
    ? (!canAssignGroup ? 'Tài khoản không có quyền áp dụng.' : adminSelection.status !== 'DRAFT' ? onlyDraftCanApply : undefined)
    : 'Chọn một bảng để áp dụng.';
  const adminExtendDisabled = adminSelection
    ? (!canExtendGroup ? 'Tài khoản không có quyền gia hạn nộp.' : !adminSelection.closeDate ? noOriginalDeadline : undefined)
    : 'Chọn một bảng để gia hạn nộp.';
  const adminDeleteDisabled = adminSelection
    ? (!canDeleteGroup ? 'Tài khoản không có quyền xóa.' : adminSelection.status !== 'DRAFT' ? onlyDraftCanDelete : undefined)
    : 'Chọn một bảng để xóa.';

  const criteriaTableNode = (
    <DataTable
      data={filteredTables}
      loading={isLoading}
      columns={isAdminUi ? visibleAdminColumns : columns}
      stickyRightColumnId={isAdminUi ? 'actions' : undefined}
      className={isAdminUi ? 'admin-criteria-table' : undefined}
      variant="list"
      getRowId={(row) => row.id}
      selectedRowId={isAdminUi ? adminSelectedId : selectedTable?.id}
      searchable={!isAdminUi}
      onSearchChange={isAdminUi ? undefined : setSearch}
      searchPlaceholder="Tìm theo tên bảng tiêu chí, ban xử lý..."
      pageSize={10}
      sortingResetKey={sort}
      onRowClick={selectTable}
      onRowDoubleClick={(row) => isAdminUi ? openEditDialog(row, true) : openCriteriaChildren(row)}
      filters={isAdminUi ? undefined : filterControls}
      enableColumnVisibility={isAdminUi ? false : true}
      activeFilters={isAdminUi ? undefined : activeFilters}
      onClearFilters={isAdminUi ? undefined : (activeFilters.length > 0 ? clearFilters : undefined)}
      emptyState={{
        title: search ? 'Không tìm thấy bảng tiêu chí' : 'Chưa có bảng tiêu chí',
        description: search ? 'Thử từ khóa khác.' : 'Tạo bảng tiêu chí đầu tiên để bắt đầu.',
      }}
      toolbar={isAdminUi ? undefined : (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={excelFileInputRef}
            type="file"
            accept={EXCEL_WORKBOOK_ACCEPT}
            className="hidden"
            aria-label="Chọn tệp Excel nhóm tiêu chí"
            onChange={handleExcelFileChange}
          />
          <>
           <Button variant="info" criteriaAction="view" hideWhen={!selectedTable} disabled={!selectedTable} disabledReason="Chọn một nhóm tiêu chí để xem chi tiết." onClick={() => selectedTable && openCriteriaChildren(selectedTable)}>
              <Eye className="mr-1.5 h-4 w-4" /> Xem
            </Button>
             <Button variant="edit" criteriaAction="edit" hideWhen={!selectedTable} disabled={!selectedTable || !canEditGroup || selectedTable.status === 'PUBLISHED'} disabledReason={!selectedTable ? 'Chọn một nhóm tiêu chí để chỉnh sửa.' : !canEditGroup ? 'Tài khoản chỉ có quyền xem.' : selectedTable.status === 'PUBLISHED' ? 'Nhóm tiêu chí đã công bố, không thể chỉnh sửa.' : undefined} onClick={() => selectedTable && selectedTable.status !== 'PUBLISHED' && openEditDialog(selectedTable)}>
              <Pencil className="mr-1.5 h-4 w-4" /> Sửa
            </Button>
             <Button variant="info" criteriaAction="manage-children" hideWhen={!selectedTable} disabled={!selectedTable} disabledReason="Chọn một nhóm tiêu chí để quản lý tiêu chí con." onClick={() => selectedTable && openCriteriaChildren(selectedTable)}>
              <Plus className="mr-1.5 h-4 w-4" /> Tiêu chí con
            </Button>
            <Button
               criteriaAction="assign"
               disabled={!selectedTable || !canAssignGroup || selectedTable.status !== 'DRAFT'}
              disabledReason={
                !selectedTable
                  ? 'Chọn một nhóm tiêu chí để áp dụng.'
                   : !canAssignGroup
                     ? 'Tài khoản không có quyền áp dụng.'
                     : selectedTable.status !== 'DRAFT'
                    ? onlyDraftCanApply
                    : undefined
              }
              onClick={() => {
                if (selectedTable && selectedTable.status === 'DRAFT') {
                  void openApplyDialog(selectedTable);
                }
              }}
            >
              <Send className="mr-1.5 h-4 w-4" /> Áp dụng tiêu chí cho địa phương
            </Button>
            <Button
               variant="edit"
               criteriaAction="extend-deadline"
              hideWhen={!selectedTable}
              disabled={!selectedTable || !selectedTable.closeDate}
              disabledReason={
                !selectedTable
                  ? 'Chọn một nhóm tiêu chí để gia hạn nộp.'
                  : !selectedTable.closeDate
                    ? 'Nhóm tiêu chí chưa có hạn nộp gốc.'
                    : undefined
              }
              onClick={() => {
                 if (selectedTable) openExtensionDialog(selectedTable);
              }}
            >
              <CalendarClock className="mr-1.5 h-4 w-4" /> Gia hạn nộp
            </Button>
            <Button
              variant="destructive"
              hideWhen={!selectedTable}
               criteriaAction="delete"
               disabled={!selectedTable || !canDeleteGroup || selectedTable.status !== 'DRAFT' || deleteMutation.isPending}
              disabledReason={
                !selectedTable
                  ? 'Chọn một nhóm tiêu chí để xóa.'
                   : !canDeleteGroup
                     ? 'Tài khoản không có quyền xóa.'
                     : selectedTable.status !== 'DRAFT'
                    ? 'Chỉ có thể xóa nhóm tiêu chí ở trạng thái Nháp.'
                    : undefined
              }
              onClick={() => {
                if (selectedTable) openDeleteDialog(selectedTable);
              }}
            >
              <Trash2 className="mr-1.5 h-4 w-4" /> Xóa
            </Button>
          </>
           <Button variant="info" criteriaAction="export" onClick={() => { void downloadCriteriaExcelTemplate().catch(() => toast.error('Không thể xuất mẫu Excel.')); }}>
            <Download className="mr-1.5 h-4 w-4" /> Tải mẫu Excel
          </Button>
           <Button variant="success" criteriaAction="import" onClick={() => excelFileInputRef.current?.click()}>
            <FileUp className="mr-1.5 h-4 w-4" /> Nhập từ Excel
          </Button>
            {canSetSuggestedDeadline && <Button variant="edit" action="edit" onClick={() => { setDeadlineValue(toDateTimeInput(deadline)); setDeadlineOpen(true); }}>Đặt thời gian gợi ý công bố kết quả</Button>}
           <Button onClick={openCreateDialog} criteriaAction="create">
            <Plus className="mr-1.5 h-4 w-4" /> {LABELS.CREATE}
          </Button>
        </div>
      )}
    />
  );

  return (
    <div className={cn('space-y-6', isAdminUi && 'admin-criteria-ui space-y-4')}>
      {isAdminUi && <style>{ADMIN_CRITERIA_CSS}</style>}
      <PageHeader
        title={LABELS.CRITERIA_TABLE}
        description="Quản lý nhóm tiêu chí và tiêu chí chấm điểm thi đua khen thưởng."
        className={isAdminUi ? 'border-b-0 pb-0 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:tracking-normal [&_p]:text-[13px]' : undefined}
        actions={
          <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2 lg:w-auto">
            {isAdminUi ? (
              <Select
                value={periodFilter}
                onValueChange={(value) => changePeriodFilter(value ?? '')}
                itemToStringLabel={(id) => periods.find((period) => period.id === id)?.name ?? 'Tất cả kỳ thi đua'}
              >
                <SelectTrigger
                  aria-label={`Kỳ thi đua: ${selectedPeriod?.name ?? 'Tất cả kỳ thi đua'}`}
                  className="!h-10 !w-[327px] max-w-full cursor-pointer gap-2 rounded-xl border-border bg-card px-3 text-[13px] font-normal shadow-none hover:border-muted-foreground/35"
                >
                  <Calendar className="size-4 shrink-0 text-muted-foreground" />
                  <span className="shrink-0 text-muted-foreground">Kỳ thi đua</span>
                  <span className="min-w-0 flex-1 truncate text-left font-semibold text-foreground">{selectedPeriod ? selectedPeriod.name : 'Tất cả kỳ thi đua'}</span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="" className="text-[13px]">Tất cả kỳ thi đua</SelectItem>
                  {periods.map((period) => (
                    <SelectItem key={period.id} value={period.id} className="text-[13px]">{period.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <FilterSelect
                label="Kỳ thi đua"
                labelPosition="outside"
                value={periodFilter}
                onChange={changePeriodFilter}
                allLabel="Tất cả kỳ thi đua"
                options={periods.map((p) => ({ value: p.id, label: p.name }))}
              />
            )}
            {new Date(deadline).getTime() <= Date.now() && <Badge className="h-7 bg-accent/20 px-3 text-foreground">Đến hạn gợi ý công bố</Badge>}
          </div>
        }
      />

      {applyValidationError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-l-4 border-danger bg-destructive/5 px-4 py-3 text-sm text-danger">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Không thể áp dụng nhóm tiêu chí “{applyValidationError.groupName}”</p>
              <p className="mt-0.5 text-danger/90">{applyValidationError.message}</p>
            </div>
          </div>
          <div className="shrink-0 border-l border-danger/20 pl-4 text-right">
            <p className="text-xs text-muted-foreground">Tổng điểm tiêu chí con</p>
            <p className="mt-0.5 font-semibold tabular-nums text-danger">{applyValidationError.childTotal}/{applyValidationError.totalScore} điểm</p>
          </div>
        </div>
      )}

      {isAdminUi ? (
        <div className="overflow-hidden rounded-[10px] border border-[#E3E8EC] bg-card shadow-[0_2px_12px_-4px_rgba(31,27,26,0.07)]">
          <div className="flex min-h-[62px] flex-wrap items-center gap-2 rounded-t-[10px] border-b border-[#D3DCE2] bg-[#F2F8FB] px-4 py-2.5">
            {adminSelection ? (
              <>
                <Checkbox
                  checked
                  onCheckedChange={() => selectTable(null)}
                  aria-label="Bỏ chọn bảng đang chọn"
                  className="mr-1"
                />
                <span className="mr-1 whitespace-nowrap text-[13px] font-semibold text-foreground">Đã chọn 1 bảng</span>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Button type="button" criteriaAction="view" variant="outline" size="sm" className="h-9 gap-1.5 rounded-lg border-[#D9E2E8] bg-white px-3 text-[13px] font-medium text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary" onClick={() => openEditDialog(adminSelection, true)}>
                    <Eye className="size-4" /> Xem
                  </Button>
                  <Button type="button" criteriaAction="edit" variant="outline" size="sm" disabled={Boolean(adminEditDisabled)} disabledReason={adminEditDisabled} onClick={() => openEditDialog(adminSelection)} className="h-9 gap-1.5 rounded-lg border-[#D9E2E8] bg-white px-3 text-[13px] font-medium text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary">
                    <Pencil className="size-4" /> Sửa
                  </Button>
                  <Button type="button" criteriaAction="manage-children" variant="outline" size="sm" className="h-9 gap-1.5 rounded-lg border-[#D9E2E8] bg-white px-3 text-[13px] font-medium text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary" onClick={() => openCriteriaChildren(adminSelection)}>
                    <ListTree className="size-4" /> Tiêu chí con
                  </Button>
                  <Button type="button" criteriaAction="extend-deadline" variant="outline" size="sm" disabled={Boolean(adminExtendDisabled)} disabledReason={adminExtendDisabled} onClick={() => openExtensionDialog(adminSelection)} className="h-9 gap-1.5 rounded-lg border-[#D9E2E8] bg-white px-3 text-[13px] font-medium text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary">
                    <CalendarClock className="size-4" /> Gia hạn nộp
                  </Button>
                  <Button type="button" criteriaAction="assign" variant="default" size="sm" disabled={Boolean(adminApplyDisabled) || saving} disabledReason={adminApplyDisabled ?? undefined} onClick={() => { void openApplyDialog(adminSelection); }} className="h-9 gap-1.5 rounded-lg px-3.5 text-[13px] font-semibold shadow-none">
                    <Send className="size-4" /> Áp dụng cho địa phương
                  </Button>
                  <span className="mx-0.5 hidden h-7 w-px bg-[#D3DCE2] sm:inline-block" aria-hidden="true" />
                  <Button type="button" criteriaAction="delete" variant="outline" size="sm" disabled={Boolean(adminDeleteDisabled) || deleteMutation.isPending} disabledReason={adminDeleteDisabled ?? undefined} onClick={() => openDeleteDialog(adminSelection)} className="h-9 gap-1.5 rounded-lg border-danger/40 bg-white px-3 text-[13px] font-medium text-danger shadow-none hover:border-danger/60 hover:bg-danger/5 hover:text-danger">
                    <Trash2 className="size-4" /> Xóa
                  </Button>
                </div>
                <UiButton type="button" variant="ghost" size="sm" className="ml-auto h-9 shrink-0 gap-1.5 px-2 text-[13px] font-medium text-primary hover:bg-primary/10 hover:text-primary" onClick={() => selectTable(null)}>
                  <X className="size-4" /> Bỏ chọn
                </UiButton>
              </>
            ) : (
              <>
                <span className="text-[13px] text-muted-foreground">Chọn một bảng để xem hoặc thao tác</span>
                {canCreateGroup && (
                  <Button type="button" criteriaAction="create" size="sm" className="ml-auto h-9 gap-1.5" onClick={openCreateDialog}>
                    <Plus className="size-4" /> {LABELS.CREATE}
                  </Button>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-[#D3DCE2] bg-card px-4 py-2">
            <div className="relative w-full shrink-0 sm:w-[380px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="text"
                value={adminSearchInput}
                onChange={(event) => setAdminSearchInput(event.target.value)}
                placeholder="Tìm theo tên bảng tiêu chí, ban xử lý..."
                aria-label="Tìm theo tên bảng tiêu chí, ban xử lý"
                className="!h-10 w-full rounded-lg border-[#D9E2E8] bg-card pl-9 pr-9 text-[13px] placeholder:text-muted-foreground/80 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15"
              />
              {adminSearchInput && (
                <button
                  type="button"
                  onClick={() => setAdminSearchInput('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <div className="criteria-filter-dropdown">
              <FilterDropdown
                label="Bộ lọc"
                activeCount={activeFilters.length}
                activeFilters={activeFilters}
                onClear={activeFilters.length > 0 ? clearFilters : undefined}
                openBelow
                panelClassName="w-[min(92vw,32rem)]"
              >
                {filterControls}
              </FilterDropdown>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger render={<UiButton type="button" variant="outline" className="h-10 gap-2 rounded-lg border-[#D9E2E8] bg-card px-3 text-[13px] font-normal text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary" />}>
                <Columns3 className="size-4 text-muted-foreground" /> Cột hiển thị
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Chọn cột hiển thị</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {adminColumnOptions.map((option) => {
                    const visible = !hiddenAdminColumns.includes(option.id);
                    const onlyVisible = visible && adminColumnOptions.filter((item) => !hiddenAdminColumns.includes(item.id)).length === 1;
                    return (
                      <DropdownMenuCheckboxItem
                        key={option.id}
                        checked={visible}
                        disabled={onlyVisible}
                        onCheckedChange={(checked) => toggleAdminColumn(option.id, Boolean(checked))}
                      >
                        {option.label}
                      </DropdownMenuCheckboxItem>
                    );
                  })}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger render={<UiButton type="button" variant="outline" className="h-10 gap-1.5 rounded-lg border-[#D9E2E8] bg-card px-3 text-[13px] font-normal text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary" />}>
                  <FileSpreadsheet className="size-4 text-muted-foreground" /> Excel <ChevronDown className="size-3.5 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                    {canCriteria('export') && <DropdownMenuItem onClick={() => { void downloadCriteriaExcelTemplate().catch(() => toast.error('Không thể xuất mẫu Excel.')); }}>
                      <Download /> Tải mẫu Excel
                    </DropdownMenuItem>}
                  {canImportCriteria && (
                    <DropdownMenuItem onClick={() => { if (canImportCriteria) excelFileInputRef.current?.click(); }}>
                      <FileUp /> Nhập từ Excel
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger render={<UiButton type="button" variant="outline" className="h-10 gap-1.5 rounded-lg border-[#D9E2E8] bg-card px-3 text-[13px] font-normal text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary" />}>
                  <MoreHorizontal className="size-4 text-muted-foreground" /> Thao tác khác
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  {canSetSuggestedDeadline && (
                    <DropdownMenuItem onClick={() => { setDeadlineValue(toDateTimeInput(deadline)); setDeadlineOpen(true); }}>
                      <CalendarClock />
                      <span>Đặt thời gian gợi ý công bố</span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <input
                ref={excelFileInputRef}
                type="file"
                accept={EXCEL_WORKBOOK_ACCEPT}
                className="hidden"
                aria-label="Chọn tệp Excel nhóm tiêu chí"
                onChange={handleExcelFileChange}
              />
            </div>
          </div>

          {activeFilters.length > 0 && (
            <div className="flex min-h-[44px] flex-wrap items-center gap-2 border-b border-[#D3DCE2] bg-card px-4 py-2">
              {activeFilters.map((filter) => (
                <span
                  key={filter.label}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[#E8F3F8] pl-3 pr-1.5 text-xs font-medium text-[#004F70]"
                >
                  <span className="font-normal text-[#004F70]/80">{filter.label === 'Kỳ thi đua' ? 'Kỳ' : filter.label}:</span>
                  {filter.value}
                  <button
                    type="button"
                    onClick={filter.onClear}
                    aria-label={`Bỏ lọc ${filter.label}`}
                    className="flex size-4.5 items-center justify-center rounded-full text-[#004F70]/75 transition-colors hover:bg-[#004F70]/15 hover:text-[#004F70]"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {criteriaTableNode}
        </div>
      ) : criteriaTableNode}

              <FormDialog
        open={open}
        onOpenChange={(isOpen) => {
          setOpen(isOpen);
          if (!isOpen) resetEditor();
        }}
        title={viewingGroup ? 'Xem bảng tiêu chí' : editingTable ? 'Cập nhật bảng tiêu chí' : importedCriteria ? 'Nhập nhóm tiêu chí từ Excel' : 'Tạo bảng tiêu chí mới'}
        description={readOnlyEditor ? readOnlyEditorReason : editingTable ? 'Cập nhật thông tin nhóm tiêu chí.' : importedCriteria ? 'Kiểm tra thông tin đã đọc, sau đó chọn kỳ thi đua và ban xử lý.' : 'Khai báo thông tin nhóm tiêu chí trước khi áp dụng.'}
        onSubmit={handleSave}
        submitDisabled={saving || readOnlyEditor}
        submitLabel={editingTable ? 'Lưu thay đổi' : importedCriteria ? 'Nhập nhóm tiêu chí' : LABELS.CREATE}
        cancelLabel={LABELS.CANCEL}
        submitCriteriaAction={readOnlyEditor ? undefined : editingTable ? 'edit' : importedCriteria ? 'import' : 'create'}
        size="w-[calc(100vw-2rem)] sm:max-w-[900px] rounded-[20px]"
      >
        <div className="space-y-6">
          {importedCriteria && (
            <div className="rounded-md border border-primary/20 bg-primary/[0.04] px-3 py-2.5 text-sm">
              <p className="font-medium">Đã đọc {importedCriteria.length} tiêu chí con · Tổng điểm chuẩn: {totalScore} · Điểm thưởng áp theo cấu hình kỳ{importBonusTotal != null ? ` (tối đa ${importBonusTotal} điểm)` : ''}</p>
              <p className="mt-1 text-muted-foreground">Kỳ thi đua và ban xử lý không có trong tệp; vui lòng chọn bên dưới.</p>
            </div>
          )}
          {importedCriteria && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-[13.5px] font-semibold">Tổng điểm thưởng tối đa trong kỳ</p>
                <p className="flex h-11 items-center rounded-lg border border-input bg-muted px-3 text-sm font-medium tabular-nums text-muted-foreground">{importPeriodLimit != null ? `${importPeriodLimit} điểm` : '—'}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[13.5px] font-semibold">Điểm thưởng tối đa trên tiêu chí con</p>
                <p className="flex h-11 items-center rounded-lg border border-input bg-muted px-3 text-sm font-medium tabular-nums text-muted-foreground">{importCriteriaLimit != null ? `${importCriteriaLimit} điểm` : '—'}</p>
              </div>
            </div>
          )}
          {importedCriteria && !importSelectedPeriod && (
            <p className="text-xs text-muted-foreground">Chọn kỳ thi đua để xem giới hạn điểm thưởng áp dụng cho các tiêu chí con.</p>
          )}
          {isAppliedEdit && !isAdminUi && (
            <p id="criteria-total-score-hint" className="text-xs text-muted-foreground">Nhóm đã áp dụng: không sửa được tên nhóm và tổng điểm. Muốn đổi, phải tạo nhóm mới.</p>
          )}
          <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_200px]">
            <div className="space-y-1.5">
              <Label htmlFor="criteria-name" className="text-[13.5px] font-semibold">Nhóm tiêu chí <span className="text-destructive">*</span></Label>
              <Input id="criteria-name" value={name} disabled={readOnlyEditor || groupFieldsLocked} aria-describedby={readOnlyEditor ? 'criteria-readonly-fields' : isAdminUi && groupFieldsLocked ? 'criteria-locked-fields' : undefined} onChange={(e) => setName(e.target.value)} placeholder="Nhập tên nhóm tiêu chí" className="h-11 bg-muted" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="criteria-total-score" className="text-[13.5px] font-semibold">Tổng điểm <span className="text-destructive">*</span></Label>
              <div className="relative h-11 rounded-lg border border-input bg-muted focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                <Input
                  id="criteria-total-score"
                  type="text"
                  inputMode="decimal"
                  value={totalScore}
                  disabled={readOnlyEditor || groupFieldsLocked}
                  aria-describedby={readOnlyEditor ? 'criteria-readonly-fields' : isAdminUi && groupFieldsLocked ? 'criteria-locked-fields' : !isAdminUi && isAppliedEdit ? 'criteria-total-score-hint' : undefined}
                  readOnly={!!importedCriteria || (!isAdminUi && isAppliedEdit)}
                  onChange={(e) => setTotalScore(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder="VD: 100"
                  className="h-11 border-0 bg-transparent pr-14 text-right tabular-nums focus-visible:ring-0"
                />
                <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center border-l border-input bg-muted/60 px-3 text-xs font-medium text-muted-foreground">điểm</span>
              </div>
            </div>
          </div>
          {readOnlyEditor && (
            <p id="criteria-readonly-fields" role="note" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{readOnlyEditorReason}</p>
          )}
          {isAdminUi && groupFieldsLocked && !readOnlyEditor && (
            <p id="criteria-locked-fields" className="text-xs text-muted-foreground">Không thể sửa tên nhóm và tổng điểm ở trạng thái hiện tại. Nếu cần thay đổi, hãy tạo nhóm mới.</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="criteria-content" className="text-[13.5px] font-semibold">
              {importedCriteria ? 'Ghi chú nhóm' : <>Nội dung <span className="text-destructive">*</span></>}
            </Label>
            <Textarea
              id="criteria-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              disabled={readOnlyEditor}
              aria-describedby={readOnlyEditor ? 'criteria-readonly-fields' : undefined}
              placeholder={importedCriteria ? 'Nhập ghi chú của nhóm tiêu chí (không bắt buộc)' : 'Mô tả nội dung, phạm vi và yêu cầu của nhóm tiêu chí'}
              rows={3}
              className="min-h-[96px] resize-y bg-muted"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="close-date" className="text-[13.5px] font-semibold">Hạn nộp {isAppliedEdit ? <span className="text-destructive">*</span> : <span className="text-xs font-normal text-muted-foreground">Không bắt buộc</span>}</Label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <TrustedDeadlineInput value={closeDate} onChange={setCloseDate} trustedNowRef={trustedNowRef} disabled={readOnlyEditor} />
            </div>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Info className="size-3.5" />
              {isAppliedEdit ? 'Hạn nộp phải sau thời gian chuẩn hiện tại.' : 'Có thể để trống nếu chưa quy định hạn nộp.'}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="criteria-period" className="text-[13.5px] font-semibold">Kỳ thi đua <span className="text-destructive">*</span></Label>
            <Select
              value={periodId}
              disabled={readOnlyEditor || isAppliedEdit}
              onValueChange={(v) => setPeriodId(v ?? '')}
              itemToStringLabel={(id) => periods.find((period) => period.id === id)?.name ?? 'Kỳ thi đua'}
            >
              <SelectTrigger id="criteria-period" aria-describedby={readOnlyEditor ? 'criteria-readonly-fields' : isAdminUi && isAppliedEdit ? 'criteria-assignment-locked-fields' : undefined} className="h-11 bg-muted"><SelectValue placeholder="Chọn kỳ thi đua" /></SelectTrigger>
              <SelectContent>
                {activePeriods.map((period) => <SelectItem key={period.id} value={period.id}>{period.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="criteria-department" className="text-[13.5px] font-semibold">Ban xử lý <span className="text-destructive">*</span> <span className="text-xs font-normal text-muted-foreground">Chuyên viên và lãnh đạo ban sẽ xử lý hồ sơ của nhóm này</span></Label>
            <Select
              value={departmentId}
              disabled={readOnlyEditor || isAppliedEdit}
              onValueChange={(v) => setDepartmentId(v ?? '')}
              itemToStringLabel={(id) => departments.find((department) => department.id === id)?.name ?? 'Ban xử lý'}
            >
              <SelectTrigger id="criteria-department" aria-describedby={readOnlyEditor ? 'criteria-readonly-fields' : isAdminUi && isAppliedEdit ? 'criteria-assignment-locked-fields' : undefined} className="h-11 bg-muted"><SelectValue placeholder="Chọn ban phụ trách" /></SelectTrigger>
              <SelectContent>
                {departments.map((department) => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {isAdminUi && isAppliedEdit && !readOnlyEditor && (
            <p id="criteria-assignment-locked-fields" className="text-xs text-muted-foreground">Kỳ thi đua và ban xử lý không thể thay đổi sau khi nhóm tiêu chí đã được áp dụng.</p>
          )}
        </div>
      </FormDialog>

      <FormDialog
        open={!!applyTable}
        onOpenChange={(isOpen) => { if (!isOpen) setApplyTable(null); }}
        title="Áp dụng tiêu chí cho địa phương"
        description={`Bảng “${applyTable?.name ?? ''}” sẽ được gửi đến toàn bộ ${localities.length} địa phương trong hệ thống.`}
        submitLabel="Áp dụng"
        cancelLabel="Đóng"
         submitCriteriaAction="assign"
        submitDisabled={saving || fileUploading}
        size="max-w-xl sm:max-w-xl"
         onSubmit={async (event) => {
           event.preventDefault();
           if (!applyTable || !canAssignGroup || applyTable.status !== 'DRAFT') return;
           if (applyFiles.some((file) => file.size > 20 * 1024 * 1024)) {
             setApplyError('File thông báo không được vượt quá 20MB.');
             return;
          }
          setSaving(true);
          try {
            const latestGroup = await fetchLatestGroup(applyTable.id);
            if (latestGroup.status !== 'Draft') {
              setApplyError(onlyDraftCanApply);
              return;
            }
            const validation = validateCriteriaApplication(
              latestGroup.maxPoint,
              latestGroup.criteria.map((item) => item.maxPoint),
            );
            if (!validation.success) {
              setApplyError(validation.message ?? 'Không thể áp dụng nhóm tiêu chí.');
              return;
            }
            await criteriaGroupsApi.apply(applyTable.id, applyFiles);
            await invalidateQueryResources(queryClient, [
              getGetApiV1CriteriaGroupsQueryKey(),
              getGetApiV1SubmissionsQueryKey(),
              getGetApiV1FilesQueryKey(),
              getGetApiV1DepartmentsQueryKey(),
              getGetApiV1AuditLogsQueryKey(),
            ]);
            setSelectedTable(null);
            setApplyTable(null);
            toast.success('Đã áp dụng nhóm tiêu chí cho các địa phương.');
          } catch (error) {
            toast.error(getCriteriaApiError(error));
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className="rounded-md border border-primary/20 bg-primary/[0.04] p-3">
          <p className="font-medium">Địa phương <span className="text-destructive">★</span></p>
          <p className="mt-1 text-sm text-muted-foreground">Áp dụng toàn bộ {localities.length} địa phương</p>
        </div>
        <div className="space-y-1.5">
          <Label>Đính kèm file thông báo</Label>
          <FileUpload
            value={applyFiles}
            onChange={(files) => { setApplyFiles(files); setApplyError(''); }}
            uploading={fileUploading}
            uploadProgress={fileProgress}
            maxSizeMb={20}
          />
        </div>
        {applyError && <p role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm font-medium text-danger"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{applyError}</p>}
      </FormDialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Xóa nhóm tiêu chí"
        description={`Bạn có chắc muốn xóa nhóm “${selectedTable?.name ?? ''}” không? Nhóm, các tiêu chí con và dữ liệu liên quan sẽ bị xóa. Chỉ nhóm ở trạng thái Nháp mới được phép xóa.`}
        confirmLabel={deleteMutation.isPending ? 'Đang xóa...' : 'Xóa nhóm tiêu chí'}
         cancelLabel="Hủy"
         variant="destructive"
         criteriaAction="delete"
         onConfirm={() => {
           if (canDeleteGroup && selectedTable?.status === 'DRAFT' && !deleteMutation.isPending) deleteMutation.mutate(selectedTable.id);
         }}
      />

      <FormDialog
        open={deadlineOpen}
        onOpenChange={setDeadlineOpen}
        title="Đặt thời gian gợi ý công bố kết quả"
        description="Một mốc chung toàn hệ thống; chỉ hiển thị nhắc nhở cho Chuyên viên."
         onSubmit={(event) => { event.preventDefault(); if (!canSetSuggestedDeadline || !deadlineValue) { if (!deadlineValue) toast.error('Vui lòng chọn thời gian gợi ý công bố.'); return; } setDeadline(deadlineValue); setDeadlineOpen(false); toast.success('Đã lưu thời gian gợi ý công bố kết quả'); }}
         submitLabel="Lưu"
         cancelLabel="Đóng"
         submitAction="edit"
      >
        <div className="space-y-1.5"><Label htmlFor="suggested-publish-time">Thời gian gợi ý công bố <span className="text-destructive">★</span></Label><Input id="suggested-publish-time" type="datetime-local" value={deadlineValue} onChange={(event) => setDeadlineValue(event.target.value)} /></div>
      </FormDialog>

      <DeadlineExtensionManageDialog
        open={extensionOpen}
        onOpenChange={setExtensionOpen}
        group={selectedTable ? { id: selectedTable.id, name: selectedTable.name, deadline: selectedTable.closeDate || null } : null}
      />

    </div>
  );
}
