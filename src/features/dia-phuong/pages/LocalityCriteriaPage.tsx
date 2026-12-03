import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGetApiV1CriteriaGroupsQueryKey, getGetApiV1CriteriaGroupsIdQueryKey } from '@/api/endpoints/criteria-groups';
import { getGetApiV1MySubmissionsQueryKey, getGetApiV1SubmissionsQueryKey, getGetApiV1SubmissionsIdQueryKey } from '@/api/endpoints/submissions';
import { getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey } from '@/api/endpoints/approval';
import { getGetApiV1FilesQueryKey, getGetApiV1FilesBatchQueryKey } from '@/api/endpoints/files';
import { getGetApiV1PeriodsQueryKey } from '@/api/endpoints/periods';
import { apiQueryKey, dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import { ArrowDownToLine, ArrowLeft, Check, Eye, FileText, History, RotateCcw, Save, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, ConfirmDialog, DataTable, EmptyState, FilePreviewDialog, FilterSelect, FormDialog, PageHeader, PageLoading, PeriodSelect, ScoreStateBadge, TruncatedText } from '@/components/core';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EvidenceModal, LocalityScoreTable, type EvidenceFormValue, type LocalityScoreTableHandle } from '@/features/workflow/components';
import { isDeadlineBlockingLocalityEdit } from '@/features/workflow/deadlineRules';
import type { SpecialistRevisionFile } from '@/features/workflow/components/LocalityScoreTable';
import { LocalityCriteriaHistoryDialog } from '@/features/dia-phuong/components/LocalityCriteriaHistoryDialog';
import { formatDate } from '@/lib/utils';
import { formatVietnamDeadline, formatVietnamDeadlineAmPm } from '@/lib/vietnamDateTime';
import { submitAfterSuccessfulUploads } from '@/features/dia-phuong/submissionFlow';
import { useAuthStore } from '@/store/authStore';
import { usePeriodStore } from '@/store/periodStore';
import type { CriteriaItem, Evidence, ScoreEntry, ScoreRecord } from '@/types/domain';
import type { CriteriaTable } from '@/types/domain';
import type { ColumnDef } from '@tanstack/react-table';
import type { CriteriaGroupSortBy, SortOrder } from '@/features/admin/api/criteriaGroupsApi';
import {
  localityApi,
  mapCriteriaGroupToTable,
  mapSubmissionToRecord,
  mergeSubmissionCriteria,
  getLocalityApiError,
  type SubmissionApi,
  type SubmissionStage,
} from '@/features/dia-phuong/api/localityApi';
import { downloadFile, filesApi, getFilesApiError } from '@/features/files/api/filesApi';
import { useTrustedTime } from '@/hooks/useTrustedTime';
import { periodsApi } from '@/features/admin/api/periodsApi';

interface SelectedRow { entry: ScoreEntry; criterion?: CriteriaItem }

const SUBMISSION_STATUS_FILTER_OPTIONS = [
  { value: 'NOT_SUBMITTED', label: 'Chưa nộp' },
  { value: 'SUBMITTED', label: 'Đã nộp' },
  { value: 'REVISION', label: 'Yêu cầu chỉnh sửa' },
] as const;

type SubmissionStatusFilter = (typeof SUBMISSION_STATUS_FILTER_OPTIONS)[number]['value'] | '';

const GROUP_SORT_OPTIONS = [
  { value: 'createdAt-desc', label: 'Mới nhất' },
  { value: 'name-asc', label: 'Tên A–Z' },
  { value: 'name-desc', label: 'Tên Z–A' },
  { value: 'deadline-asc', label: 'Hạn nộp gần nhất' },
  { value: 'maxPoint-desc', label: 'Điểm cao nhất' },
] as const;

const DEFAULT_GROUP_SORT = 'createdAt-desc';

function CriterionDetailDialog({ open, onOpenChange, item, evidence, onPreview, maxBonusPoint }: { open: boolean; onOpenChange: (open: boolean) => void; item: SelectedRow | null; evidence: Evidence[]; onPreview: (file: Evidence) => void; maxBonusPoint?: number }) {
  if (!item) return null;
  const { entry, criterion } = item;
  const fields = [
    ['Loại tiêu chí', entry.isSupplementary ? 'Tiêu chí bổ sung' : 'Tiêu chí chấm điểm'],
    ['Hạn nộp', criterion?.deadline ? formatVietnamDeadline(criterion.deadline) : 'Chưa có hạn'],
    ['Điểm đề xuất', `${entry.proposedScore ?? entry.value ?? 0} / ${criterion?.maxScore ?? entry.supplementaryMaxScore ?? 0}`],
    ['Điểm thưởng đề xuất', `${entry.proposedBonusScore ?? 0} / ${entry.isSupplementary ? 0 : (maxBonusPoint ?? criterion?.bonusScore ?? 0)}`],
  ];

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[calc(100dvh-2rem)] max-w-3xl overflow-y-auto p-0 sm:max-w-3xl"><DialogHeader className="border-b border-border bg-muted/20 px-6 py-5 pr-12"><DialogTitle>Chi tiết tiêu chí con</DialogTitle><DialogDescription>Xem đầy đủ thông tin, điểm đề xuất và minh chứng đã nộp.</DialogDescription></DialogHeader><div className="space-y-5 px-6 py-5"><section><p className="text-xs font-medium text-muted-foreground">Nội dung tiêu chí</p><p className="mt-1.5 whitespace-pre-wrap text-sm font-semibold leading-6 text-foreground">{criterion?.name ?? entry.criteriaName}</p>{criterion?.status === 'Deleted' && <Badge variant="secondary" className="mt-2">Vô hiệu</Badge>}</section><div className="grid overflow-hidden rounded-lg border border-border sm:grid-cols-2">{fields.map(([label, value]) => <div key={label} className="border-b border-border px-4 py-3 last:border-b-0 sm:[&:nth-last-child(-n+2)]:border-b-0 sm:[&:nth-child(odd)]:border-r"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-sm font-semibold tabular-nums text-foreground">{value}</p></div>)}</div>{criterion?.note && <section><p className="text-xs font-medium text-muted-foreground">Ghi chú</p><p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-foreground">{criterion.note}</p></section>}<section><p className="text-xs font-medium text-muted-foreground">Nội dung diễn giải</p><p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-foreground">{entry.explanation || 'Chưa có diễn giải.'}</p></section>{entry.revisionRequest && <section className="rounded-md border border-warning/40 bg-warning/10 px-4 py-3"><p className="text-xs font-medium text-warning-foreground">Yêu cầu chỉnh sửa</p><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-foreground">{entry.revisionRequest}</p></section>}<section><div className="flex items-center justify-between gap-3"><p className="text-sm font-semibold text-foreground">Minh chứng đã nộp</p><span className="text-xs text-muted-foreground">{evidence.length} tệp</span></div>{evidence.length > 0 ? <div className="mt-3 space-y-2">{evidence.map((file) => <button key={file.id} type="button" onClick={() => onPreview(file)} className="flex w-full min-w-0 items-center gap-3 rounded-md border border-border px-3 py-2.5 text-left hover:bg-muted/50"><FileText className="size-4 shrink-0 text-primary" /><span className="min-w-0 flex-1 break-all text-sm font-medium">{file.fileName}</span><Eye className="size-4 shrink-0 text-muted-foreground" /></button>)}</div> : <p className="mt-2 text-sm text-muted-foreground">Chưa có minh chứng đính kèm.</p>}</section></div></DialogContent></Dialog>;
}

interface LocalityCriteriaListRow extends CriteriaTable {
  totalBonusScore: number;
  totalWithBonus: number;
  submissionStage: SubmissionStage | null;
}

/** Nhãn + màu badge trạng thái hồ sơ (1 nguồn duy nhất để label và màu không lệch nhau):
 *  xám = chưa nộp/nháp · xanh dương = đã nộp · cam = cần chỉnh sửa. */
type SubmissionStageBadge = { label: string; variant: 'outline' | 'success' | 'warning' };
function getSubmissionStageBadge(stage: SubmissionStage | null): SubmissionStageBadge {
  switch (stage) {
    case null:
    case 'Draft':
      return { label: 'Chưa nộp', variant: 'outline' };
    case 'LocalSubmitted':
    case 'ScorerRevisionRequested':
    case 'ReviewerRevisionRequested':
      return { label: 'Đã nộp', variant: 'success' };
    case 'RequiresRevision':
      return { label: 'Yêu cầu chỉnh sửa', variant: 'warning' };
    default:
      return { label: 'Đã nộp', variant: 'success' };
  }
}

function getSubmissionStageLabel(stage: SubmissionStage | null) {
  return getSubmissionStageBadge(stage).label;
}

function parseSubmissionResultIds(changedData?: string | null) {
  if (!changedData) return [] as string[];
  try {
    const parsed = JSON.parse(changedData) as { submissionResultIds?: unknown };
    return Array.isArray(parsed.submissionResultIds)
      ? parsed.submissionResultIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
  } catch {
    return [];
  }
}

function parseRevisionCriteriaIds(changedData?: string | null) {
  if (!changedData) return [] as string[];
  try {
    const parsed = JSON.parse(changedData) as { criteriaIds?: unknown };
    return Array.isArray(parsed.criteriaIds)
      ? parsed.criteriaIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
  } catch {
    return [];
  }
}

function extractRevisionReason(reason?: string | null) {
  if (!reason) return null;
  const lines = reason.split(/\r?\n/);
  let index = 0;
  while (index < lines.length && /^\s*\[[^\]]+\]/.test(lines[index])) index += 1;
  while (index < lines.length && lines[index].trim() === '') index += 1;
  const extracted = lines.slice(index).join('\n').trim();
  return extracted || reason.trim();
}

export default function LocalityCriteriaPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const localityId = user?.localityId;
  const { nowMs: trustedNowMs, isReady: isTrustedTimeReady } = useTrustedTime();

  const [selectedListTable, setSelectedListTable] = useState<LocalityCriteriaListRow | null>(null);
  const [groupSearch, setGroupSearch] = useState(() => searchParams.get('search') ?? '');
  const [statusFilter, setStatusFilter] = useState<SubmissionStatusFilter>(() => (
    SUBMISSION_STATUS_FILTER_OPTIONS.find((option) => option.value === searchParams.get('status'))?.value ?? ''
  ));
  const [sortFilter, setSortFilter] = useState<string>(() => (
    GROUP_SORT_OPTIONS.find((option) => option.value === searchParams.get('sort'))?.value ?? DEFAULT_GROUP_SORT
  ));
  const [yearFilter, setYearFilter] = useState(() => searchParams.get('year') ?? '');
  const [periodFilter, setPeriodFilter] = useState(() => searchParams.get('periodId') ?? usePeriodStore.getState().selectedPeriodId ?? '');
  const [sortBy, sortOrder] = sortFilter.split('-') as [CriteriaGroupSortBy, SortOrder];
  const updateSearchParam = useCallback((key: string, value: string) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const updateGroupSearch = useCallback((value: string) => {
    setGroupSearch(value);
    updateSearchParam('search', value);
  }, [updateSearchParam]);
  const updatePeriodFilter = useCallback((value: string) => {
    setPeriodFilter(value);
    usePeriodStore.getState().setSelectedPeriod(value || null);
    setSelectedListTable(null);
    updateSearchParam('periodId', value);
  }, [updateSearchParam]);
  const updateStatusFilter = useCallback((value: string) => {
    setStatusFilter(value as SubmissionStatusFilter);
    setSelectedListTable(null);
    updateSearchParam('status', value);
  }, [updateSearchParam]);
  const updateSortFilter = useCallback((value: string) => {
    setSortFilter(value);
    setSelectedListTable(null);
    updateSearchParam('sort', value === DEFAULT_GROUP_SORT ? '' : value);
  }, [updateSearchParam]);
  const updateYearFilter = useCallback((value: string) => {
    setYearFilter(value);
    setSelectedListTable(null);
    updateSearchParam('year', value);
  }, [updateSearchParam]);
  const clearFilters = useCallback(() => {
    setStatusFilter('');
    setSortFilter(DEFAULT_GROUP_SORT);
    setYearFilter('');
    setPeriodFilter('');
    setSelectedListTable(null);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      ['status', 'sort', 'year', 'periodId'].forEach((key) => next.delete(key));
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const [selected, setSelected] = useState<SelectedRow | null>(null);
  const [viewing, setViewing] = useState<SelectedRow | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Evidence | null>(null);
  const [previewFile, setPreviewFile] = useState<{ id: string; originalName: string; url?: string | null } | null>(null);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [draftResults, setDraftResults] = useState<Map<string, EvidenceFormValue>>(new Map());
  const [criteriaCompletion, setCriteriaCompletion] = useState<{ groupId: string | null; completeIds: ReadonlySet<string> }>({ groupId: null, completeIds: new Set() });
  const draftResultsRef = useRef<Map<string, EvidenceFormValue>>(draftResults);
  const scoreTableRef = useRef<LocalityScoreTableHandle>(null);
  const reportCriterionCompletion = useCallback((criteriaId: string, complete: boolean) => {
    if (!id) return;
    setCriteriaCompletion((current) => {
      const currentIds = current.groupId === id ? current.completeIds : new Set<string>();
      if (current.groupId === id && currentIds.has(criteriaId) === complete) return current;
      const completeIds = new Set(currentIds);
      if (complete) completeIds.add(criteriaId);
      else completeIds.delete(criteriaId);
      return { groupId: id, completeIds };
    });
  }, [id]);

  // Danh sách nhóm tiêu chí được giao (backend trả về tất cả, lọc theo submission của locality)
  const periodsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1PeriodsQueryKey(), 'options'),
    queryFn: () => periodsApi.listAll(),
  });
  const periods = useMemo(() => periodsQuery.data ?? [], [periodsQuery.data]);
  // Điểm thưởng tối đa theo cấu hình của kỳ — tra theo periodId.
  const periodById = useMemo(() => new Map(periods.map((period) => [period.id, period])), [periods]);

  const groupsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsQueryKey(), { view: 'list', localityId, search: groupSearch || undefined, periodId: periodFilter || undefined, sortBy, sortOrder, page: 1, pageSize: 100 }),
    queryFn: () => localityApi.listCriteriaGroups({
      search: groupSearch || undefined,
      periodId: periodFilter || undefined,
      sortBy,
      sortOrder,
      page: 1,
      pageSize: 100,
    }),
    enabled: Boolean(localityId),
  });

  // Detail: chi tiết group — cần trước để xác định kỳ tổng hợp điểm thưởng.
  const groupDetailQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(id ?? '')),
    queryFn: () => localityApi.getCriteriaGroup(id!),
    enabled: Boolean(id),
  });

  // Kỳ dùng để tổng hợp điểm thưởng: ưu tiên kỳ trên URL, thiếu thì lấy kỳ của nhóm tiêu chí đang mở.
  const effectivePeriodId = periodFilter || groupDetailQuery.data?.periodId || '';
  const effectivePeriodBonusLimit = periodById.get(effectivePeriodId)?.maxBonusPointPerPeriod ?? null;
  const mySubmissionsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1MySubmissionsQueryKey(), { localityId, periodId: effectivePeriodId || undefined, page: 1, pageSize: 100 }),
    queryFn: () => localityApi.listMySubmissions({ periodId: effectivePeriodId || undefined, page: 1, pageSize: 100 }),
    enabled: Boolean(localityId),
  });

  // Tổng điểm thưởng hiệu lực địa phương đã dùng trong kỳ (mọi hồ sơ) — khớp cách BE kiểm tra quota:
  // điểm chính thức nếu đã chấm, nếu chưa thì dùng điểm đề xuất.
  const periodBonusUsed = useMemo(
    () => (mySubmissionsQuery.data?.items ?? []).reduce(
      (sum, s) => sum + (s.results ?? [])
        .filter((r) => r.criteriaStatus !== 'Deleted')
        .reduce((rs, r) => rs + (r.officialBonusPoint ?? r.bonusPoint), 0),
      0,
    ),
    [mySubmissionsQuery.data],
  );

  // Map criteriaGroupId → submission
  const submissionByGroup = useMemo(() => {
    const map = new Map<string, SubmissionApi>();
    for (const s of mySubmissionsQuery.data?.items ?? []) {
      map.set(s.criteriaGroupId, s);
    }
    return map;
  }, [mySubmissionsQuery.data]);

  const assignedTables = useMemo(() => {
    const groups = groupsQuery.data?.items ?? [];
    // Địa phương được giao = có submission thuộc group, hoặc group đã Applied
    return groups
      .filter((g) => g.status === 'Applied' || submissionByGroup.has(g.id))
      .map((g) => mapCriteriaGroupToTable(g));
  }, [groupsQuery.data, submissionByGroup]);

  const localityListRows = useMemo<LocalityCriteriaListRow[]>(
    () => assignedTables.map((assignedTable) => {
      const submission = submissionByGroup.get(assignedTable.id);
      // Điểm chuẩn hiệu lực: điểm chính thức (scorer/reviewer đã chấm) nếu có, không thì lấy điểm đề xuất của địa phương.
      const activeResults = (submission?.results ?? []).filter((result) => result.criteriaStatus !== 'Deleted');
      const totalScore = activeResults.reduce((sum, result) => sum + (result.officialPoint ?? result.point), 0);
      const totalBonusScore = submission?.totalProposedBonusPoint ?? 0;
      return {
        ...assignedTable,
        totalScore,
        totalBonusScore,
        totalWithBonus: totalScore + totalBonusScore,
        submissionStage: submission?.currentStage ?? null,
      };
    }),
    [assignedTables, submissionByGroup],
  );

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const row of localityListRows) {
      for (const date of [row.openDate, row.closeDate]) {
        if (!date) continue;
        const timestamp = new Date(date).getTime();
        if (Number.isFinite(timestamp)) years.add(new Date(timestamp).getFullYear().toString());
      }
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [localityListRows]);

  const filteredLocalityListRows = useMemo(() => localityListRows.filter((row) => {
    const matchesYear = !yearFilter || [row.openDate, row.closeDate].some((date) => (
      Boolean(date) && new Date(date).getFullYear().toString() === yearFilter
    ));
    const selectedStatusLabel = SUBMISSION_STATUS_FILTER_OPTIONS.find((option) => option.value === statusFilter)?.label;
    const matchesStatus = !statusFilter || getSubmissionStageLabel(row.submissionStage) === selectedStatusLabel;
    return matchesYear && matchesStatus;
  }), [localityListRows, statusFilter, yearFilter]);

  const localityListColumns = useMemo<ColumnDef<LocalityCriteriaListRow>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Tên nhóm tiêu chí',
        meta: { className: 'font-medium', list: { width: 'minmax(220px, 1.35fr)' } },
      },
      {
        accessorKey: 'content',
        header: 'Nội dung',
        cell: ({ row }) => (
          <TruncatedText value={row.original.content} className="text-sm text-muted-foreground" />
        ),
        meta: { list: { label: 'Nội dung', width: 'minmax(260px, 1.7fr)' } },
      },
      {
        id: 'submissionStage',
        accessorFn: (row) => getSubmissionStageLabel(row.submissionStage),
        header: 'Trạng thái hồ sơ',
        enableSorting: true,
        sortDescFirst: false,
        cell: ({ row }) => {
          const badge = getSubmissionStageBadge(row.original.submissionStage);
          return (
            <Badge variant={badge.variant}>
              {badge.variant !== 'outline' && badge.variant !== 'warning' && <Check className="size-3" />}
              {badge.label}
            </Badge>
          );
        },
        meta: { sortable: true, list: { label: 'Trạng thái hồ sơ', width: 'minmax(170px, 1fr)' } },
      },
      {
        accessorKey: 'closeDate',
        header: 'Hạn nộp',
        enableSorting: true,
        sortDescFirst: false,
        cell: ({ row }) => formatVietnamDeadlineAmPm(row.original.closeDate),
        meta: { sortable: true, list: { label: 'Hạn nộp', width: 'minmax(195px, .9fr)' } },
      },
      {
        accessorKey: 'totalScore',
        header: 'Tổng điểm chuẩn',
        enableSorting: true,
        sortDescFirst: false,
        meta: { align: 'right', sortable: true, list: { label: 'Tổng điểm chuẩn', width: 'minmax(105px, .65fr)', valueClassName: 'font-semibold text-primary tabular-nums' } },
      },
      {
        accessorKey: 'totalBonusScore',
        header: 'Tổng điểm thưởng',
        enableSorting: true,
        sortDescFirst: false,
        meta: { align: 'right', sortable: true, list: { label: 'Tổng điểm thưởng', width: 'minmax(145px, .85fr)', valueClassName: 'font-semibold tabular-nums' } },
      },
      {
        accessorKey: 'totalWithBonus',
        header: 'Tổng điểm chuẩn + điểm thưởng',
        enableSorting: true,
        sortDescFirst: false,
        meta: { align: 'right', sortable: true, list: { label: 'Tổng điểm chuẩn + điểm thưởng', width: 'minmax(145px, .85fr)', valueClassName: 'font-semibold tabular-nums' } },
      },
    ],
    [],
  );

  const table = assignedTables.find((item) => item.id === id);
  const submission = id ? submissionByGroup.get(id) : undefined;

  const submissionDetailQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsIdQueryKey(submission?.id ?? '')),
    queryFn: () => localityApi.getSubmission(submission!.id),
    enabled: Boolean(submission?.id),
  });

  // File phải gắn theo từng SubmissionResult; BE không hỗ trợ entityType "submission".
  // 1 call batch cho toàn bộ result (tránh N+1), FE tự group theo entityId.
  const submissionResultIds = useMemo(
    () => (submissionDetailQuery.data?.results ?? []).map((result) => result.id),
    [submissionDetailQuery.data],
  );
  const evidenceFilesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1FilesBatchQueryKey(), { entityType: 'SubmissionResult', entityIds: submissionResultIds }),
    queryFn: () => filesApi.listByEntities('SubmissionResult', submissionResultIds),
    enabled: submissionResultIds.length > 0,
  });

  const detailCriteria = useMemo(() => {
    const group = groupDetailQuery.data;
    if (!group) return [];
    return mergeSubmissionCriteria(
      group.criteria,
      submissionDetailQuery.data?.results,
      submissionDetailQuery.data?.id,
    ).map((c, idx): CriteriaItem => ({
      id: c.id,
      type: c.type as 'Standard' | 'Supplementary' | 'LateAdded',
      name: c.content,
      maxScore: c.maxPoint,
      deadline: c.deadline ?? undefined,
      note: c.note ?? undefined,
      order: idx + 1,
      status: c.status,
      updatedAt: c.updatedAt ?? undefined,
    }));
  }, [groupDetailQuery.data, submissionDetailQuery.data]);

  const record: ScoreRecord = useMemo(() => {
    if (submissionDetailQuery.data) return mapSubmissionToRecord(submissionDetailQuery.data);
    // Khi chưa có submission, dựng record từ draft local
    const draftEntries: ScoreEntry[] = detailCriteria.map((c): ScoreEntry => {
      const draft = draftResults.get(c.id);
      return {
        id: `draft-${c.id}`,
        criteriaId: c.id,
        criteriaName: c.name,
        value: draft?.proposedScore ?? 0,
        state: 'DRAFT',
        scoredBy: '',
        scoredAt: '',
        evidenceCount: 0,
        proposedScore: draft?.proposedScore,
        proposedBonusScore: draft?.proposedBonusScore,
        explanation: draft?.explanation,
      };
    });
    const totalScore = draftEntries.reduce((sum, e) => sum + (e.proposedScore ?? 0) + (e.proposedBonusScore ?? 0), 0);
    return { state: 'DRAFT', entries: draftEntries, totalScore, submittedAt: null, publishedAt: null };
  }, [submissionDetailQuery.data, draftResults, detailCriteria]);

  const evidence: Evidence[] = useMemo(() => {
    const criteriaIdByResultId = new Map(
      (submissionDetailQuery.data?.results ?? []).map((result) => [result.id, result.criteriaId]),
    );
    return (evidenceFilesQuery.data ?? []).flatMap((file) => {
      // File đính kèm yêu cầu bổ sung của Chuyên viên và tệp đính kèm khi sửa điểm không phải minh chứng của địa phương — tách riêng.
      const category = file.category?.toLowerCase();
      if (category === 'supplementary' || category === 'score-update' || category === 'leaderscoring') return [];
      const criteriaId = file.entityId ? criteriaIdByResultId.get(file.entityId) : undefined;
      if (!criteriaId) return [];
      return [{
        id: file.id,
        criteriaId,
        localityId: localityId ?? '',
        fileName: file.displayName || file.originalName,
        fileUrl: file.url ?? '',
        uploadedAt: file.createdAt,
        fileSize: file.sizeBytes,
        description: file.description ?? undefined,
        kind: file.category?.toLowerCase() === 'bonus' ? 'BONUS' : 'STANDARD',
      }];
    });
  }, [evidenceFilesQuery.data, submissionDetailQuery.data, localityId]);

  // Lấy lịch sử yêu cầu chỉnh sửa để hiện phản hồi chung và theo từng tiêu chí.
  const currentSubmissionStage = submissionDetailQuery.data?.currentStage ?? submission?.currentStage;
  const isRevisionStage = currentSubmissionStage === 'RequiresRevision';
  const revisionHistoriesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey(submission?.id ?? ''), { page: 1, pageSize: 100, sortBy: 'createdAt', sortOrder: 'desc' }),
    queryFn: () => localityApi.listApprovalHistories(submission!.id, { page: 1, pageSize: 100, sortBy: 'createdAt', sortOrder: 'desc' }),
    enabled: Boolean(submission?.id),
  });

  // Sự kiện mở lại hồ sơ: yêu cầu chỉnh sửa hoặc thêm tiêu chí bổ sung — CẢ HAI có thể cùng
  // tồn tại trên một hồ sơ (không khóa lẫn nhau) → đọc cả hai loại, không chỉ sự kiện gần nhất.
  const latestRevisionRequest = useMemo(() => (
    (revisionHistoriesQuery.data?.items ?? []).find((item) => (
      item.action?.toLowerCase() === 'requestrevision'
    )) ?? null
  ), [revisionHistoriesQuery.data]);

  const latestRevisionReason = useMemo(
    () => extractRevisionReason(latestRevisionRequest?.reason),
    [latestRevisionRequest],
  );

  const specialistRevisionReason = useMemo(
    () => extractRevisionReason(latestRevisionRequest?.reason),
    [latestRevisionRequest],
  );

  const specialistRevisionCriteriaIds = useMemo(() => {
    if (!latestRevisionRequest) return null;
    const requestedCriteriaIds = parseRevisionCriteriaIds(latestRevisionRequest.changedData);
    if (requestedCriteriaIds.length > 0) return new Set(requestedCriteriaIds);
    const resultIds = parseSubmissionResultIds(latestRevisionRequest.changedData);
    if (resultIds.length === 0) return null;
    const resultIdSet = new Set(resultIds);
    const criteriaIds = new Set<string>();
    for (const result of submissionDetailQuery.data?.results ?? []) {
      if (resultIdSet.has(result.id)) criteriaIds.add(result.criteriaId);
    }
    return criteriaIds;
  }, [latestRevisionRequest, submissionDetailQuery.data]);

  // Tiêu chí bổ sung do Chuyên viên thêm cho riêng hồ sơ này.
  const supplementaryCriteriaIds = useMemo(() => {
    const submissionId = submissionDetailQuery.data?.id ?? submission?.id;
    if (!submissionId) return new Set<string>();
    return new Set(
      (groupDetailQuery.data?.criteria ?? [])
        .filter((criterion) => criterion.type === 'Supplementary' && criterion.targetSubmissionId === submissionId)
        .map((criterion) => criterion.id),
    );
  }, [groupDetailQuery.data, submissionDetailQuery.data, submission?.id]);

  // Kết quả đang chờ địa phương xử lý (RequiresRevision) — tách theo loại tiêu chí để
  // hiển thị ĐỒNG THỜI cả yêu cầu chỉnh sửa lẫn tiêu chí bổ sung, bất kể yêu cầu nào gần nhất.
  const pendingRevisionCriteriaIds = useMemo(() => new Set(
    (submissionDetailQuery.data?.results ?? [])
      .filter((result) => isRevisionStage && result.reviewStatus === 'RequiresRevision' && !supplementaryCriteriaIds.has(result.criteriaId))
      .map((result) => result.criteriaId),
  ), [submissionDetailQuery.data, supplementaryCriteriaIds, isRevisionStage]);

  const pendingSupplementaryCriteriaIds = useMemo(() => new Set(
    (submissionDetailQuery.data?.results ?? [])
      .filter((result) => isRevisionStage && result.reviewStatus === 'RequiresRevision' && supplementaryCriteriaIds.has(result.criteriaId))
      .map((result) => result.criteriaId),
  ), [submissionDetailQuery.data, supplementaryCriteriaIds, isRevisionStage]);

  // Khi hồ sơ ở RequiresRevision: cho sửa mọi tiêu chí đang RequiresRevision — gồm cả yêu cầu
  // chỉnh sửa lẫn tiêu chí bổ sung. Tiêu chí đã nộp lại (Pending/Accepted) vẫn khóa.
  const revisionEditableCriteriaIds = useMemo<ReadonlySet<string> | null>(() => {
    if (!isRevisionStage) return null;
    const editableIds = new Set<string>([...pendingRevisionCriteriaIds, ...pendingSupplementaryCriteriaIds]);
    // Không xác định được phạm vi (dữ liệu cũ) → giữ hành vi cũ (sửa tất cả).
    if (editableIds.size === 0) return null;
    return editableIds;
  }, [isRevisionStage, pendingRevisionCriteriaIds, pendingSupplementaryCriteriaIds]);

  const specialistRevisionReasons = useMemo(() => {
    const map = new Map<string, string>();
    // Chỉ hiển thị yêu cầu chỉnh sửa khi hồ sơ đang ở lượt địa phương xử lý —
    // yêu cầu trả về SCORER/REVIEWER (ScorerRevisionRequested...) không phải việc của địa phương.
    if (!specialistRevisionReason || !isRevisionStage) return map;
    if (specialistRevisionCriteriaIds) {
      specialistRevisionCriteriaIds.forEach((criteriaId) => map.set(criteriaId, specialistRevisionReason));
      return map;
    }
    detailCriteria.forEach((criterion) => map.set(criterion.id, specialistRevisionReason));
    return map;
  }, [specialistRevisionReason, specialistRevisionCriteriaIds, detailCriteria, isRevisionStage]);

  const specialistRevisionFiles = useMemo(() => {
    const map = new Map<string, SpecialistRevisionFile[]>();
    const files = latestRevisionRequest?.files ?? [];
    if (files.length === 0 || !isRevisionStage) return map;
    if (specialistRevisionCriteriaIds) {
      specialistRevisionCriteriaIds.forEach((criteriaId) => map.set(criteriaId, files));
    } else {
      detailCriteria.forEach((criterion) => map.set(criterion.id, files));
    }
    return map;
  }, [latestRevisionRequest, specialistRevisionCriteriaIds, detailCriteria, isRevisionStage]);

  // File đính kèm khi Chuyên viên thêm tiêu chí bổ sung (category = supplementary, gắn trên SubmissionResult).
  const supplementaryFiles = useMemo(() => {
    const criteriaIdByResultId = new Map(
      (submissionDetailQuery.data?.results ?? []).map((result) => [result.id, result.criteriaId]),
    );
    return (evidenceFilesQuery.data ?? [])
      .filter((file) => file.category?.toLowerCase() === 'supplementary')
      // Ưu tiên file của tiêu chí bổ sung đang chờ xử lý; không có thì giữ nguyên danh sách.
      .filter((file) => {
        if (pendingSupplementaryCriteriaIds.size === 0) return true;
        const criteriaId = criteriaIdByResultId.get(file.entityId ?? '');
        return criteriaId != null && pendingSupplementaryCriteriaIds.has(criteriaId);
      });
  }, [evidenceFilesQuery.data, submissionDetailQuery.data, pendingSupplementaryCriteriaIds]);

  // Lý do thêm tiêu chí bổ sung = ghi chú (note) của tiêu chí bổ sung đang chờ xử lý.
  const latestSupplementaryNote = useMemo(() => {
    const noteById = new Map(detailCriteria.map((criterion) => [criterion.id, criterion.note?.trim() ?? null]));
    const pendingId = [...pendingSupplementaryCriteriaIds][0] ?? null;
    return pendingId ? noteById.get(pendingId) ?? null : null;
  }, [pendingSupplementaryCriteriaIds, detailCriteria]);

  // Mutations
  const submitPointsMutation = useMutation({
    mutationFn: localityApi.submitPoints,
    onError: (e) => toast.error('Lỗi khi lưu', { description: getLocalityApiError(e) }),
  });

  const createSubmissionMutation = useMutation({
    mutationFn: localityApi.createSubmission,
    onError: (e) => toast.error('Lỗi khi nộp', { description: getLocalityApiError(e) }),
  });

  const refreshSubmissionData = () => invalidateQueryResources(queryClient, [
    getGetApiV1MySubmissionsQueryKey(),
    getGetApiV1SubmissionsQueryKey(),
    apiQueryKey({}, { url: '/api/v1/submission-results' }),
    getGetApiV1FilesQueryKey(),
  ]);

  const deleteFileMutation = useMutation({
    mutationFn: filesApi.remove,
    onSuccess: async () => {
      await refreshSubmissionData();
      toast.success('Đã xóa minh chứng');
      setDeleteTarget(null);
    },
    onError: (e) => toast.error('Lỗi xóa', { description: getFilesApiError(e) }),
  });

  if (!localityId) return <EmptyState title="Chưa gán địa phương" description="Tài khoản hiện tại chưa được gán địa phương." />;

  const periodSelector = (
    <PeriodSelect
      value={periodFilter}
      onChange={updatePeriodFilter}
      allLabel="Tất cả kỳ thi đua"
      options={periods.map((period) => ({ value: period.id, label: period.name }))}
    />
  );

  // ── List view ──────────────────────────────────────────────────────────────
  if (!id) {
    if ((groupsQuery.isError && !groupSearch) || mySubmissionsQuery.isError) {
      const loadError = groupsQuery.error ?? mySubmissionsQuery.error;
      return (
        <div className="space-y-5">
          <PageHeader title="Quản lý tiêu chí thi đua" description="COL.01.02 · Danh sách nhóm tiêu chí được giao" actions={periodSelector} />
          <section className="rounded-lg border border-border bg-card">
            <EmptyState
              variant="error"
              title="Không tải được dữ liệu"
              description="Hệ thống tạm thời gặp sự cố khi tải danh sách tiêu chí. Bạn vui lòng thử lại sau ít phút; nếu lỗi tiếp diễn, hãy liên hệ quản trị viên để được hỗ trợ."
              action={(
                <Button variant="outline" onClick={() => { groupsQuery.refetch(); mySubmissionsQuery.refetch(); }}>
                  <RotateCcw className="size-4" />Thử lại
                </Button>
              )}
            />
            <p className="pb-6 text-center text-xs text-muted-foreground/70">Chi tiết kỹ thuật: {getLocalityApiError(loadError)}</p>
          </section>
        </div>
      );
    }
    return (
      <div className="space-y-5">
        <PageHeader title="Quản lý tiêu chí thi đua" description="COL.01.02 · Danh sách nhóm tiêu chí được giao" actions={periodSelector} />
        {groupsQuery.isError && <p role="alert" className="text-sm text-destructive">Không tìm được nhóm tiêu chí. Vui lòng thử từ khóa khác.</p>}
        <DataTable
          data={filteredLocalityListRows}
          columns={localityListColumns}
          variant="list"
          loading={groupsQuery.isFetching || mySubmissionsQuery.isLoading}
          getRowId={(row) => row.id}
          selectedRowId={selectedListTable?.id}
          searchable
          searchPlaceholder="Tìm theo tên nhóm tiêu chí..."
          onSearchChange={updateGroupSearch}
          filters={(
            <>
              <FilterSelect
                label="Trạng thái"
                value={statusFilter}
                onChange={updateStatusFilter}
                options={SUBMISSION_STATUS_FILTER_OPTIONS.map((option) => ({ ...option }))}
              />
              <FilterSelect
                label="Sắp xếp"
                value={sortFilter}
                onChange={updateSortFilter}
                allLabel="Mặc định"
                options={GROUP_SORT_OPTIONS.map((option) => ({ ...option }))}
              />
              <FilterSelect
                label="Năm"
                value={yearFilter}
                onChange={updateYearFilter}
                options={availableYears.map((year) => ({ value: year, label: year }))}
              />
            </>
          )}
          activeFilters={[
            ...(statusFilter ? [{
              label: 'Trạng thái',
              value: SUBMISSION_STATUS_FILTER_OPTIONS.find((option) => option.value === statusFilter)?.label ?? statusFilter,
              onClear: () => updateStatusFilter(''),
            }] : []),
            ...(yearFilter ? [{ label: 'Năm', value: yearFilter, onClear: () => updateYearFilter('') }] : []),
            ...(periodFilter ? [{
              label: 'Kỳ',
              value: periods.find((period) => period.id === periodFilter)?.name ?? periodFilter,
              onClear: () => updatePeriodFilter(''),
            }] : []),
            ...(sortFilter !== DEFAULT_GROUP_SORT ? [{
              label: 'Sắp xếp',
              value: GROUP_SORT_OPTIONS.find((option) => option.value === sortFilter)?.label ?? sortFilter,
              onClear: () => updateSortFilter(DEFAULT_GROUP_SORT),
            }] : []),
          ]}
          onClearFilters={statusFilter || yearFilter || periodFilter || sortFilter !== DEFAULT_GROUP_SORT ? clearFilters : undefined}
          pageSize={10}
          onRowClick={setSelectedListTable}
          onRowDoubleClick={(row) => navigate(`/dia-phuong/tieu-chi/${row.id}?periodId=${encodeURIComponent(periodFilter)}`)}
          emptyState={{ title: groupSearch || statusFilter || yearFilter || periodFilter ? 'Không tìm thấy nhóm tiêu chí' : 'Chưa có nhóm tiêu chí được giao.' }}
          toolbar={
            <Button variant="info" hideWhen={!selectedListTable} disabled={!selectedListTable} onClick={() => selectedListTable && navigate(`/dia-phuong/tieu-chi/${selectedListTable.id}?periodId=${encodeURIComponent(periodFilter)}`)}>
              <Eye className="size-4" />Xem
            </Button>
          }
        />
      </div>
    );
  }

  // ── Detail view ────────────────────────────────────────────────────────────
  if (groupDetailQuery.isLoading) return <PageLoading label="Đang tải nhóm tiêu chí…" />;
  if (groupDetailQuery.isError && !groupDetailQuery.data) {
    return (
      <div className="space-y-5">
        <PageHeader title="Chi tiết nhóm tiêu chí" description="Không thể hiển thị nội dung nhóm tiêu chí này." />
        <section className="rounded-lg border border-border bg-card">
          <EmptyState
            variant="error"
            title="Không tải được nhóm tiêu chí"
            description="Hệ thống tạm thời gặp sự cố khi tải chi tiết nhóm tiêu chí. Bạn vui lòng thử lại sau ít phút; nếu lỗi tiếp diễn, hãy liên hệ quản trị viên để được hỗ trợ."
            action={(
              <Button variant="outline" onClick={() => { groupDetailQuery.refetch(); }}>
                <RotateCcw className="size-4" />Thử lại
              </Button>
            )}
          />
          <p className="pb-6 text-center text-xs text-muted-foreground/70">Chi tiết kỹ thuật: {getLocalityApiError(groupDetailQuery.error)}</p>
        </section>
      </div>
    );
  }

  const detailTable = groupDetailQuery.data ? mapCriteriaGroupToTable(groupDetailQuery.data, submissionDetailQuery.data?.id) : table;
  // Hạn gia hạn riêng của địa phương → hạn hiệu lực = max(hạn gốc, hạn gia hạn), áp cho cả nhóm lẫn từng tiêu chí.
  const extensionMs = Date.parse(groupDetailQuery.data?.extendedDeadline ?? '');
  if (detailTable && Number.isFinite(extensionMs)) {
    const extensionIso = groupDetailQuery.data!.extendedDeadline!;
    const extendValue = (value?: string) => {
      if (!value) return value;
      const ms = Date.parse(value);
      return !Number.isFinite(ms) || ms >= extensionMs ? value : extensionIso;
    };
    detailTable.closeDate = extendValue(detailTable.closeDate) ?? detailTable.closeDate;
    detailTable.criteria = detailTable.criteria.map((criterion) => ({ ...criterion, deadline: extendValue(criterion.deadline) }));
  }
  if (!detailTable) return <EmptyState title="Không tìm thấy nhóm tiêu chí" description="Nhóm tiêu chí không được giao cho địa phương này." />;

  const currentTimeMs = trustedNowMs ?? 0;
  const parentDeadlineMs = detailTable.closeDate ? Date.parse(detailTable.closeDate) : Number.NaN;
  const parentDeadlineExpired = isTrustedTimeReady && Number.isFinite(parentDeadlineMs) && parentDeadlineMs <= currentTimeMs;
  const parentDeadlineBlocksEdit = isDeadlineBlockingLocalityEdit(parentDeadlineExpired, isRevisionStage);
  // Địa phương được chỉnh sửa bản nháp hoặc hồ sơ bị yêu cầu chỉnh sửa.
  // Các giai đoạn đã chuyển tiếp khác chỉ cho phép xem và tải minh chứng đã có.
  const submissionAllowsEditing = !submission
    || currentSubmissionStage === 'Draft'
    || currentSubmissionStage === 'RequiresRevision';
  const submissionLockedReason = submission && !submissionAllowsEditing
    ? 'Hồ sơ đã được gửi xử lý, chỉ có thể xem hoặc tải tập tin.'
    : undefined;
  const editable = isTrustedTimeReady && submissionAllowsEditing && record.state === 'DRAFT' && !parentDeadlineBlocksEdit;
  const editDisabledReason = !isTrustedTimeReady
    ? 'Đang đồng bộ thời gian chuẩn.'
    : !submissionAllowsEditing
      ? 'Hồ sơ đã được gửi xử lý, chỉ có thể xem hoặc tải tập tin.'
      : parentDeadlineBlocksEdit
        ? 'Nhóm tiêu chí đã quá hạn nộp.'
        : record.state !== 'DRAFT'
          ? 'Hồ sơ hiện không cho phép chỉnh sửa.'
          : undefined;
  const filesFor = (criteriaId?: string) => evidence.filter((item) => item.criteriaId === criteriaId);
  const decisionFiles = groupDetailQuery.data?.files ?? [];
  const canSubmit = isTrustedTimeReady && submissionAllowsEditing && !parentDeadlineBlocksEdit;
  const allCriteriaComplete = detailTable.criteria.length > 0
    && criteriaCompletion.groupId === id
    && detailTable.criteria.every((criterion) => criteriaCompletion.completeIds.has(criterion.id));
  const submitDisabledReason = savingAll
    ? 'Đang lưu dữ liệu.'
    : !isTrustedTimeReady
      ? 'Đang đồng bộ thời gian chuẩn.'
      : submissionLockedReason ?? (parentDeadlineBlocksEdit
        ? 'Nhóm tiêu chí đã quá hạn nộp.'
        : !submissionAllowsEditing
          ? 'Hồ sơ đã được gửi xử lý, không thể gửi lại.'
          : !allCriteriaComplete
            ? detailTable.criteria.length === 0
              ? 'Nhóm tiêu chí chưa có tiêu chí con để gửi.'
              : 'Hoàn thiện điểm đề xuất, nội dung diễn giải và ít nhất một file minh chứng ở tất cả tiêu chí con trước khi gửi.'
            : undefined);

  const ensureParentDeadlineActive = () => {
    if (!isTrustedTimeReady) {
      toast.info('Đang đồng bộ thời gian chuẩn, vui lòng thử lại sau giây lát.');
      return false;
    }
    if (!parentDeadlineBlocksEdit) return true;
    toast.error('Nhóm tiêu chí đã hết hạn nộp. Không thể chỉnh sửa hoặc gửi hồ sơ.');
    return false;
  };

  const ensureSubmissionIsEditable = () => {
    if (!submissionAllowsEditing) {
      toast.error('Hồ sơ đã được chuyển xử lý. Bạn chỉ có thể xem hoặc tải tập tin.');
      return false;
    }
    return ensureParentDeadlineActive();
  };

  const uploadDraftFiles = async (result: SubmissionApi['results'][number], draft?: EvidenceFormValue) => {
    if (!result || !draft) return;
    const jobs: Promise<unknown>[] = [];
    if (draft.files.length > 0) {
      jobs.push(filesApi.uploadBulk(draft.files, { entityType: 'SubmissionResult', entityId: result.id, category: 'evidence' }));
    }
    if (draft.bonusFiles.length > 0) {
      jobs.push(filesApi.uploadBulk(draft.bonusFiles, { entityType: 'SubmissionResult', entityId: result.id, category: 'bonus' }));
    }
    const settled = await Promise.allSettled(jobs);
    const failedUpload = settled.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
    if (failedUpload) throw failedUpload.reason;
  };

  /** Gom file đang chọn của các dòng vào các bulk-upload job chạy song song. */
  const collectUploadJobs = (values: Map<string, EvidenceFormValue>) => {
    const results = submissionDetailQuery.data?.results ?? [];
    const jobs: Promise<unknown>[] = [];
    values.forEach((v, criteriaId) => {
      const r = results.find((item) => item.criteriaId === criteriaId);
      if (!r) return;
      if (v.files.length > 0) {
        jobs.push(filesApi.uploadBulk(v.files, { entityType: 'SubmissionResult', entityId: r.id, category: 'evidence' }));
      }
      if (v.bonusFiles.length > 0) {
        jobs.push(filesApi.uploadBulk(v.bonusFiles, { entityType: 'SubmissionResult', entityId: r.id, category: 'bonus' }));
      }
    });
    return jobs;
  };

  const clearLocalDrafts = () => {
    scoreTableRef.current?.markAllSaved();
    draftResultsRef.current = new Map();
    setDraftResults(new Map());
  };

  // Chặn lưu/gửi khi tổng điểm thưởng hiệu lực của kỳ vượt giới hạn — khớp rule BE
  // (điểm chính thức nếu đã chấm, không thì điểm đề xuất; hồ sơ đang lưu được loại trừ rồi tính lại).
  const ensurePeriodBonusWithinLimit = (collected: Map<string, EvidenceFormValue>, savedResults: SubmissionApi['results']) => {
    if (effectivePeriodBonusLimit == null) return true;
    const othersEffectiveBonus = (mySubmissionsQuery.data?.items ?? [])
      .filter((s) => s.id !== submission?.id)
      .reduce((sum, s) => sum + (s.results ?? [])
        .filter((r) => r.criteriaStatus !== 'Deleted')
        .reduce((rs, r) => rs + (r.officialBonusPoint ?? r.bonusPoint), 0), 0);
    const currentBonusAfterSave = detailTable.criteria
      .filter((c) => c.status !== 'Deleted')
      .reduce((sum, c) => {
        const saved = savedResults.find((r) => r.criteriaId === c.id);
        if (saved?.reviewStatus === 'Accepted') return sum + (saved.officialBonusPoint ?? saved.bonusPoint);
        const entry = collected.get(c.id);
        if (entry) return sum + (entry.proposedBonusScore ?? 0);
        return sum + (saved ? (saved.officialBonusPoint ?? saved.bonusPoint) : 0);
      }, 0);
    if (othersEffectiveBonus + currentBonusAfterSave > effectivePeriodBonusLimit) {
      toast.error(`Tổng điểm thưởng của địa phương trong kỳ thi đua không được vượt quá ${effectivePeriodBonusLimit} điểm (các hồ sơ khác đã dùng ${othersEffectiveBonus}, hồ sơ này dùng ${currentBonusAfterSave}). Hãy giảm điểm thưởng rồi lưu lại.`);
      return false;
    }
    return true;
  };

  const handleSubmitResults = async () => {
    if (!id || !user) return;
    if (!ensureSubmissionIsEditable()) return;
    let serverChanged = false;
    try {
      const collected = scoreTableRef.current?.collectAll() ?? new Map<string, EvidenceFormValue>();
      if (!submission) {
        // Gộp giá trị đang nhập vào draft local rồi tạo submission 1 lần
        const merged = new Map(draftResultsRef.current);
        collected.forEach((v, k) => merged.set(k, v));
        if (!ensurePeriodBonusWithinLimit(merged, [])) return;
        const items = detailTable.criteria.flatMap((c) => {
          if (c.status === 'Deleted') return [];
          const draft = merged.get(c.id);
          return [{
            criteriaId: c.id,
            point: draft?.proposedScore ?? 0,
            bonusPoint: draft?.proposedBonusScore ?? 0,
            explanation: draft?.explanation ?? '',
          }];
        });
        const result = await createSubmissionMutation.mutateAsync({ criteriaGroupId: id, isDraft: true, items });
        serverChanged = true;
        // Create a draft first to get result IDs; only submit after all evidence uploads succeed.
        const uploadJobs = detailTable.criteria.map((c) => {
          const resultItem = result.results.find((item) => item.criteriaId === c.id);
          return resultItem ? uploadDraftFiles(resultItem, merged.get(c.id)) : Promise.resolve();
        });
        const submitItems = result.results.flatMap((resultItem) => {
          const item = items.find((createdItem) => createdItem.criteriaId === resultItem.criteriaId);
          return item ? [{
            submissionResultId: resultItem.id,
            point: item.point,
            bonusPoint: item.bonusPoint,
            explanation: item.explanation,
          }] : [];
        });
        const submitResult = await submitAfterSuccessfulUploads(uploadJobs, () =>
          submitPointsMutation.mutateAsync({ submissionId: result.id, isDraft: false, items: submitItems }));
        if (!submitResult.ok) {
          await refreshSubmissionData();
          serverChanged = false;
          clearLocalDrafts();
          setSubmitOpen(false);
          toast.error('Có file minh chứng tải lên thất bại. Hồ sơ vẫn ở Nháp, chưa gửi lên Chuyên viên; hãy đính kèm lại file còn thiếu rồi gửi lại.');
          return;
        }
        serverChanged = true;
        scoreTableRef.current?.markAllSaved();
      } else {
        // Có bản nháp trên server: upload file bulk song song + submitPoints 1 lần
        const results = submissionDetailQuery.data?.results ?? [];
        if (!ensurePeriodBonusWithinLimit(collected, results)) return;
        const items = results.flatMap((r) => {
          const v = collected.get(r.criteriaId);
          return v ? [{
            submissionResultId: r.id,
            point: v.proposedScore,
            bonusPoint: v.proposedBonusScore,
            explanation: v.explanation,
          }] : [];
        });
        if (items.length === 0) {
          toast.error('Không có tiêu chí nào cần chỉnh sửa để gửi.');
          return;
        }
        const uploadJobs = collectUploadJobs(collected);
        serverChanged = uploadJobs.length > 0;
        const submitResult = await submitAfterSuccessfulUploads(uploadJobs, () =>
          submitPointsMutation.mutateAsync({ submissionId: submission.id, isDraft: false, items }));
        if (!submitResult.ok) {
          await refreshSubmissionData();
          serverChanged = false;
          scoreTableRef.current?.markAllSaved();
          setSubmitOpen(false);
          toast.error('Có file minh chứng tải lên thất bại. Hồ sơ chưa được gửi; hãy kiểm tra file đã lưu và đính kèm lại file còn thiếu rồi gửi lại.');
          return;
        }
        serverChanged = true;
        scoreTableRef.current?.markAllSaved();
      }
      await refreshSubmissionData();
      serverChanged = false;
      clearLocalDrafts();
      toast.success('Đã nộp kết quả lên Chuyên viên');
      setSubmitOpen(false);
    } catch (error) {
      if (serverChanged) {
        await refreshSubmissionData();
        toast.error('Chưa thể hoàn tất nộp hồ sơ.', { description: getFilesApiError(error) });
      }
    }
  };

  const requireSelection = (callback: () => void) => { if (!selected) { toast.info('Vui lòng chọn một dòng tiêu chí trước.'); return; } callback(); };
  const selectedCriterionDeadlineMs = selected?.criterion?.deadline ? Date.parse(selected.criterion.deadline) : Number.NaN;
  const selectedCriterionDeadlineExpired = isTrustedTimeReady && Number.isFinite(selectedCriterionDeadlineMs) && selectedCriterionDeadlineMs <= currentTimeMs;
  const selectedCriterionRevisionLocked = Boolean(
    isRevisionStage
    && revisionEditableCriteriaIds
    && selected?.criterion
    && !revisionEditableCriteriaIds.has(selected.criterion.id),
  );
  const selectedCriterionDeadlineBlocksEdit = isDeadlineBlockingLocalityEdit(
    selectedCriterionDeadlineExpired,
    isRevisionStage && !selectedCriterionRevisionLocked,
  );
  const activeScoreEntries = record.entries.filter((entry) => entry.criteriaStatus !== 'Deleted');
  const currentSelfScore = activeScoreEntries.reduce((sum, entry) => sum + (entry.proposedScore ?? entry.value ?? 0), 0);
  const currentBonusScore = activeScoreEntries.reduce((sum, entry) => sum + (entry.proposedBonusScore ?? 0), 0);
  const handleSaveAll = async () => {
    if (!scoreTableRef.current || !user) return;
    if (!ensureSubmissionIsEditable()) return;
    setSavingAll(true);
    let serverChanged = false;
    try {
      const collected = scoreTableRef.current.collectAll();
      if (!submission) {
        // Gộp giá trị đang nhập vào draft local
        const merged = new Map(draftResultsRef.current);
        collected.forEach((v, k) => merged.set(k, v));
        draftResultsRef.current = merged;
        setDraftResults(merged);
        if (!ensurePeriodBonusWithinLimit(merged, [])) return;
        // Chưa có submission trên server → tạo bản nháp (CurrentStage = Draft) từ dữ liệu local
        if (merged.size > 0) {
          const items = detailTable.criteria.flatMap((c) => {
            if (c.status === 'Deleted') return [];
            const draft = merged.get(c.id);
            return [{
              criteriaId: c.id,
              point: draft?.proposedScore ?? 0,
              bonusPoint: draft?.proposedBonusScore ?? 0,
              explanation: draft?.explanation ?? '',
            }];
          });
          const result = await createSubmissionMutation.mutateAsync({ criteriaGroupId: id!, isDraft: true, items });
          serverChanged = true;
          const uploads = await Promise.allSettled(detailTable.criteria.map((c) => {
            const resultItem = result.results.find((item) => item.criteriaId === c.id);
            return resultItem ? uploadDraftFiles(resultItem, merged.get(c.id)) : Promise.resolve([]);
          }));
          const failedUpload = uploads.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
          if (failedUpload) throw failedUpload.reason;
          await refreshSubmissionData();
          serverChanged = false;
          clearLocalDrafts();
        }
        toast.success('Đã lưu bản nháp. Bạn có thể tiếp tục hoàn thiện trước khi gửi yêu cầu.');
        return;
      }
      // Đã có submission: 1 call submitPoints cho toàn bộ tiêu chí + bulk upload song song
      const results = submissionDetailQuery.data?.results ?? [];
      if (!ensurePeriodBonusWithinLimit(collected, results)) return;
      const items = collected.size > 0
        ? results.flatMap((r) => {
            const v = collected.get(r.criteriaId);
            return v ? [{ submissionResultId: r.id, point: v.proposedScore, bonusPoint: v.proposedBonusScore, explanation: v.explanation }] : [];
          })
        : [];
      if (items.length > 0) {
        await submitPointsMutation.mutateAsync({ submissionId: submission.id, isDraft: true, items });
        serverChanged = true;
      }
      const uploadJobs = collectUploadJobs(collected);
      const settled = await Promise.allSettled(uploadJobs);
      serverChanged ||= uploadJobs.length > 0;
      const failedUploads = settled.filter((s) => s.status === 'rejected').length;
      if (serverChanged) await refreshSubmissionData();
      serverChanged = false;
      scoreTableRef.current.markAllSaved();
      if (failedUploads > 0) {
        toast.warning(`Đã lưu điểm — ${failedUploads} nhóm file tải lên thất bại.`);
      } else {
        toast.success('Đã lưu bản nháp. Bạn có thể tiếp tục hoàn thiện trước khi gửi yêu cầu.');
      }
    } catch (e) {
      if (serverChanged) await refreshSubmissionData();
      toast.error('Không thể lưu bản nháp. Vui lòng thử lại.', { description: getLocalityApiError(e) });
    } finally {
      setSavingAll(false);
    }
  };
  const openSubmitDialog = () => {
    if (!ensureSubmissionIsEditable()) return;
    if (!scoreTableRef.current?.validateAll()) {
      toast.error('Vui lòng hoàn thiện các trường bắt buộc trước khi gửi yêu cầu.');
      return;
    }
    setSubmitOpen(true);
  };

  return (
    <div className="space-y-5 pb-6">
      <PageHeader
        title="Tự đánh giá và gửi minh chứng"
        description={`${detailTable.name} · ${detailTable.closeDate ? `Hạn nộp ${formatVietnamDeadline(detailTable.closeDate)}` : 'Chưa có hạn nộp'}`}
        summary={<ScoreStateBadge state={record.state} size="lg" />}
        actions={<div className="flex flex-wrap items-center gap-2">{decisionFiles.length > 0 && <Button variant="info" onClick={() => { if (decisionFiles.length === 1) { setPreviewFile({ id: decisionFiles[0].id, originalName: decisionFiles[0].displayName || decisionFiles[0].originalName }); } else { setDecisionOpen(true); } }}><FileText className="size-4" />Xem quyết định{decisionFiles.length > 1 ? ` (${decisionFiles.length})` : ''}</Button>}<Button variant="info" onClick={() => setHistoryOpen(true)}><History className="size-4" />Lịch sử</Button><Button variant="back" render={<Link to={`/dia-phuong/tieu-chi?periodId=${encodeURIComponent(periodFilter)}`} />} nativeButton={false}><ArrowLeft className="size-4" />Quay lại</Button></div>}
      />
      {record.revisionRequestedAt && pendingRevisionCriteriaIds.size > 0 && (
        <div className="max-w-2xl space-y-2 rounded-md border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <p className="font-medium text-warning-foreground">Hồ sơ đã được mở lại. Vui lòng xử lý các phản hồi rồi nộp lại.</p>
          {latestRevisionReason && (
            <div className="text-sm">
              <span className="text-muted-foreground">Lý do yêu cầu chỉnh sửa: </span>
              <span className="italic">{latestRevisionReason}</span>
            </div>
          )}
          {(latestRevisionRequest?.files?.length ?? 0) > 0 && (
            <div className="space-y-1">
              <span className="text-muted-foreground">File đính kèm:</span>
              <div className="flex flex-wrap gap-2">
                {latestRevisionRequest!.files.map((file) => (
                  <button key={file.id} type="button" onClick={() => setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName, url: file.url })} className="inline-flex items-center gap-1.5 rounded-md border border-warning/30 bg-warning/5 px-2 py-1 text-xs text-warning-foreground hover:bg-warning/10">
                    <FileText className="h-3 w-3 text-muted-foreground" />
                    {file.displayName ?? file.originalName}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {record.revisionRequestedAt && pendingSupplementaryCriteriaIds.size > 0 && (
        <div className="max-w-2xl space-y-2 rounded-md border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          <p className="font-medium text-primary">Chuyên viên đã thêm tiêu chí bổ sung. Vui lòng nhập minh chứng cho tiêu chí rồi nộp lại.</p>
          {latestSupplementaryNote && (
            <div className="text-sm">
              <span className="text-muted-foreground">Lý do: </span>
              <span className="italic">{latestSupplementaryNote}</span>
            </div>
          )}
          {supplementaryFiles.length > 0 && (
            <div className="space-y-1">
              <span className="text-muted-foreground">File đính kèm tiêu chí mới:</span>
              <div className="flex flex-wrap gap-2">
                {supplementaryFiles.map((file) => (
                  <button key={file.id} type="button" onClick={() => setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName })} className="inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/5 px-2 py-1 text-xs text-primary hover:bg-primary/10">
                    <FileText className="h-3 w-3 text-muted-foreground" />
                    {file.displayName ?? file.originalName}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <LocalityScoreTable
        ref={scoreTableRef}
        criteria={detailTable.criteria}
        record={record}
        evidence={evidence}
        localityId={localityId}
        editable={editable}
        maxBonusPoint={groupDetailQuery.data?.maxBonusPointPerCriteria}
        allowRevisionAfterDeadline={isRevisionStage}
        editDisabledReason={editDisabledReason}
        nowMs={currentTimeMs}
        draftValues={draftResults}
        selectedCriterionId={selected?.criterion?.id}
        specialistRevisionReasons={specialistRevisionReasons}
        specialistRevisionFiles={specialistRevisionFiles}
        onPreviewRevisionFile={(file) => setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName, url: file.url })}
        editableCriteriaIds={revisionEditableCriteriaIds}
        // Tiêu chí bổ sung không có điểm → khóa luôn trường điểm, chỉ sửa diễn giải/minh chứng.
        scoreUnlockForNewCriteria={false}
        onCompletionChange={reportCriterionCompletion}
        uploading={savingAll}
        onSelect={(entry, criterion) => setSelected({ entry, criterion })}
        onDeleteEvidence={(evidenceId) => {
          if (!ensureSubmissionIsEditable()) return;
          const target = evidence.find((item) => item.id === evidenceId);
          if (target) setDeleteTarget(target);
        }}
        toolbarLeading={(
          <div className="flex items-center divide-x divide-border rounded-md border bg-muted/30 px-3 py-1.5">
            <div className="pr-3">
              <p className="text-xs text-muted-foreground">Điểm tự đánh giá hiện tại</p>
              <p className="text-sm font-semibold tabular-nums leading-5">
                {currentSelfScore}
                <span className="text-xs font-normal text-muted-foreground"> / {detailTable.totalScore}</span>
              </p>
            </div>
            <div className="pl-3">
              <p className="text-xs text-muted-foreground">Điểm thưởng đã nộp <span className="whitespace-nowrap">· tối đa {effectivePeriodBonusLimit ?? 5} điểm/kỳ thi đua</span></p>
              <p className="text-sm font-semibold tabular-nums leading-5">{effectivePeriodId ? `${periodBonusUsed} / ${effectivePeriodBonusLimit ?? '—'}` : currentBonusScore}</p>
            </div>
          </div>
        )}
        toolbar={(
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="info" hideWhen={!selected} disabled={!selected} disabledReason="Chọn một tiêu chí để xem chi tiết." onClick={() => setDetailOpen(true)}><Eye className="size-4" />Xem chi tiết</Button>
            <Button variant="info" hideWhen={!selected} disabled={!selected} disabledReason="Chọn một tiêu chí để xem minh chứng." onClick={() => selected && setViewing(selected)}><FileText className="size-4" />Xem minh chứng</Button>
            <Button variant="destructive" hideWhen={!selected} disabled={!editable || !selected || selectedCriterionRevisionLocked || selectedCriterionDeadlineBlocksEdit} disabledReason={!isTrustedTimeReady ? 'Đang đồng bộ thời gian chuẩn.' : submissionLockedReason ?? (selectedCriterionRevisionLocked ? 'Tiêu chí này không nằm trong yêu cầu chỉnh sửa của Chuyên viên.' : parentDeadlineBlocksEdit || selectedCriterionDeadlineBlocksEdit ? 'Đã quá hạn nộp, không thể xóa minh chứng.' : !selected ? 'Chọn một tiêu chí để xóa minh chứng.' : 'Hồ sơ hiện không cho phép chỉnh sửa.')} onClick={() => requireSelection(() => { const target = filesFor(selected?.entry.criteriaId)[0]; if (target) setDeleteTarget(target); else toast.info('Tiêu chí chưa có minh chứng để xóa.'); })}><Trash2 className="size-4" />Xóa minh chứng</Button>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button disabled={!editable || savingAll} disabledReason={savingAll ? 'Đang lưu dữ liệu.' : !isTrustedTimeReady ? 'Đang đồng bộ thời gian chuẩn.' : submissionLockedReason ?? (parentDeadlineBlocksEdit ? 'Đã quá hạn nộp.' : 'Hồ sơ hiện không cho phép chỉnh sửa.')} onClick={() => void handleSaveAll()}><Save className="size-4" />{savingAll ? 'Đang lưu' : 'Lưu nháp'}</Button>
              <Button disabled={savingAll || !canSubmit || !allCriteriaComplete} disabledReason={submitDisabledReason} onClick={openSubmitDialog}><Send className="size-4" />Gửi yêu cầu</Button>
            </div>
          </div>
        )}
      />

      <FormDialog open={decisionOpen} onOpenChange={setDecisionOpen} title="Quyết định" description="File đính kèm của nhóm tiêu chí" onSubmit={(event) => { event.preventDefault(); setDecisionOpen(false); }} submitLabel="Đóng" cancelLabel="Đóng" hideCancel size="max-w-md sm:max-w-md">
        <ul className="space-y-2">
          {decisionFiles.map((file) => (
            <li key={file.id} className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
              <FileText className="h-4 w-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <TruncatedText as="p" value={file.displayName || file.originalName} className="text-sm font-medium" />
                <p className="text-xs text-muted-foreground">{file.sizeBytes ? `${Math.ceil(file.sizeBytes / 1024)} KB` : 'Tệp đính kèm'} · {formatDate(file.createdAt)}</p>
              </div>
              <Button variant="ghost" size="icon-xs" className="text-info-foreground hover:bg-info/10 hover:text-info-foreground dark:text-info" title="Xem file" onClick={() => { setDecisionOpen(false); setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName }); }}>
                <Eye className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon-xs" title="Tải file về máy" onClick={() => void downloadFile(file.id, file.displayName || file.originalName)}>
                <ArrowDownToLine className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      </FormDialog>
      <LocalityCriteriaHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} submission={submissionDetailQuery.data ?? submission} groupName={detailTable.name} />
      <FilePreviewDialog file={previewFile} onOpenChange={(isOpen) => { if (!isOpen) setPreviewFile(null); }} />
      <CriterionDetailDialog open={detailOpen && Boolean(selected)} onOpenChange={(open) => setDetailOpen(open)} item={selected} evidence={filesFor(selected?.entry.criteriaId)} onPreview={(file) => setPreviewFile({ id: file.id, originalName: file.fileName })} maxBonusPoint={groupDetailQuery.data?.maxBonusPointPerCriteria} />
      <EvidenceModal open={!!viewing} onOpenChange={(open) => { if (!open) setViewing(null); }} criterion={viewing?.criterion} entry={viewing?.entry} evidence={filesFor(viewing?.entry.criteriaId)} readonly maxBonusPoint={groupDetailQuery.data?.maxBonusPointPerCriteria} />
      <ConfirmDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }} title="Xóa minh chứng" description={`Bạn có chắc muốn xóa “${deleteTarget?.fileName ?? ''}”?`} confirmLabel="Tiếp tục" cancelLabel="Đóng" variant="destructive" onConfirm={() => {
        if (!deleteTarget || !ensureSubmissionIsEditable()) return;
        deleteFileMutation.mutate(deleteTarget.id);
      }} />
      <ConfirmDialog open={submitOpen} onOpenChange={setSubmitOpen} title="Gửi yêu cầu" description="Gửi hồ sơ tự đánh giá này lên Chuyên viên cấp thành phố?" confirmLabel="Tiếp tục" cancelLabel="Đóng" action="submit" state="DRAFT" onConfirm={handleSubmitResults} />
    </div>
  );
}
