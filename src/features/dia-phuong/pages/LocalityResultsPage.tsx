import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { getGetApiV1MySubmissionsQueryKey, getGetApiV1SubmissionsIdQueryKey } from '@/api/endpoints/submissions';
import { getGetApiV1CriteriaGroupsQueryKey, getGetApiV1CriteriaGroupsIdQueryKey } from '@/api/endpoints/criteria-groups';
import { getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey } from '@/api/endpoints/approval';
import { getGetApiV1PeriodsQueryKey } from '@/api/endpoints/periods';
import { getGetApiV1ResultPublicationsLocalQueryKey } from '@/api/endpoints/local-result-publications';
import { dataQueryKey } from '@/api/mutator/query-keys';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Download, Eye, FileText, ListTree, MessageSquareText, Search, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button, EmptyState, FilePreviewDialog, ListDialog, PageHeader, PageLoading, PeriodSelect, TruncatedText } from '@/components/core';
import { SortableTableHead } from '@/components/core/SortableTableHead';
import { TableSortSelect, type TableSortOption } from '@/components/core/TableSortSelect';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AuditTimeline } from '@/components/core';
import { localityApi, getLocalityApiError, mergeSubmissionCriteria, type ApprovalHistoryItem, type CriteriaApi, type SubmissionApi, type SubmissionResultFile, type SubmissionResultItem } from '@/features/dia-phuong/api/localityApi';
import { downloadFile } from '@/features/files/api/filesApi';
import { useAuthStore } from '@/store/authStore';
import { usePeriodStore } from '@/store/periodStore';
import { useQueryFilters } from '@/hooks/useQueryFilters';
import { useEmulationClassifications } from '@/hooks/useEmulationClassifications';
import { classifyByConfig, type EmulationClassificationConfig } from '@/lib/emulationClassification';
import { periodsApi } from '@/features/admin/api/periodsApi';
import { resultPublicationApi } from '@/features/duyet/api/resultPublicationApi';
import { sortTableRows, toggleTableSort, type TableSortState } from '@/lib/tableSorting';
import { cn, formatDate } from '@/lib/utils';
import type { AuditEntry } from '@/types/domain';
import type { ActionType, Role } from '@/types/rbac';

const PUBLISHED_SUBMISSION_STAGES = new Set(['ReviewerApproved', 'SpecialistApproved', 'CouncilApproved', 'CommitteeFinalized']);

const ACTION_MAP: Record<string, ActionType> = {
  approve: 'APPROVE',
  reject: 'REJECT',
  requestrevision: 'REJECT',
  submit: 'APPROVE',
  publish: 'PUBLISH',
  finalize: 'PUBLISH',
  score: 'SCORE',
  updatescore: 'SCORE',
  addsupplementarycriteria: 'EDIT',
  edit: 'EDIT',
};

// stageLevel = stage hồ sơ đang ở khi hành động diễn ra → suy ra cấp thao tác
const STAGE_ACTOR_MAP: Record<string, { role: Role; label: string }> = {
  Draft: { role: 'LOCAL', label: 'Địa phương' },
  RequiresRevision: { role: 'SPECIALIST', label: 'Chuyên viên phụ trách thi đua khen thưởng' },
  LocalSubmitted: { role: 'SPECIALIST', label: 'Chuyên viên phụ trách thi đua khen thưởng' },
  ScorerSubmitted: { role: 'REVIEWER', label: 'Lãnh đạo ban' },
  ScorerRevisionRequested: { role: 'SCORER', label: 'Chuyên viên cấp 2' },
  ReviewerRevisionRequested: { role: 'REVIEWER', label: 'Lãnh đạo ban' },
  ReviewerApproved: { role: 'SPECIALIST', label: 'Chuyên viên phụ trách thi đua khen thưởng' },
  SpecialistApproved: { role: 'LEADER', label: 'Lãnh đạo ban' },
  LeaderApproved: { role: 'COUNCIL', label: 'Hội đồng thi đua' },
  CouncilApproved: { role: 'COMMITTEE', label: 'Ban thường trực' },
  CommitteeFinalized: { role: 'COMMITTEE', label: 'Ban thường trực' },
};

// Ưu tiên role thật của người thao tác — các cấp trên đều nhận xét ở cùng stage
// SpecialistApproved nên không thể suy ra cấp chỉ từ stageLevel.
const ROLE_ACTOR_MAP: Record<string, { role: Role; label: string }> = {
  LEADER: { role: 'LEADER', label: 'Lãnh đạo ban' },
  COUNCIL: { role: 'COUNCIL', label: 'Hội đồng thi đua' },
  COMMITTEE: { role: 'COMMITTEE', label: 'Ban thường trực' },
  STANDING_COMMITTEE: { role: 'COMMITTEE', label: 'Ban thường trực' },
  SPECIALIST: { role: 'SPECIALIST', label: 'Chuyên viên phụ trách thi đua khen thưởng' },
  REVIEWER: { role: 'REVIEWER', label: 'Lãnh đạo ban' },
  SCORER: { role: 'SCORER', label: 'Chuyên viên cấp 2' },
  ADMIN: { role: 'ADMIN', label: 'Quản trị viên' },
  SYSTEM_ADMIN: { role: 'ADMIN', label: 'Quản trị viên' },
  LOCAL: { role: 'LOCAL', label: 'Địa phương' },
  LOCALITY: { role: 'LOCAL', label: 'Địa phương' },
  LOCAL_UNIT: { role: 'LOCAL', label: 'Địa phương' },
};

function hasActorRole(item: ApprovalHistoryItem, ...roles: string[]) {
  const actorRoles = (item.actorRole ?? '').split(',').map((role) => role.trim().toUpperCase());
  return roles.some((role) => actorRoles.includes(role));
}

function mapHistoryToAudit(item: ApprovalHistoryItem): AuditEntry {
  const actor = (item.actorRole ?? '')
    .split(',')
    .map((role) => ROLE_ACTOR_MAP[role.trim().toUpperCase()])
    .find(Boolean) ?? STAGE_ACTOR_MAP[item.stageLevel];
  return {
    id: item.id,
    timestamp: item.createdAt,
    actorName: item.actorName ?? actor?.label ?? 'Hệ thống',
    actorRole: actor?.role ?? 'LOCAL',
    action: ACTION_MAP[item.action?.toLowerCase()] ?? 'EDIT',
    fieldName: item.submissionId,
    oldValue: null,
    newValue: item.action,
    reason: item.reason,
  };
}

// Xếp loại theo cấu hình bảng emulation_classifications (fallback thang mặc định nếu chưa tải được)
function classificationLabel(score: number | null | undefined, classifications: readonly EmulationClassificationConfig[]) {
  return classifyByConfig(score, classifications)?.name ?? 'Chưa xếp loại';
}

function classificationBadgeClass(score: number | null | undefined, classifications: readonly EmulationClassificationConfig[]) {
  const index = classifications.findIndex((row) => row.code === classifyByConfig(score, classifications)?.code);
  if (index < 0) return 'bg-muted text-muted-foreground';
  if (index <= 1) return 'bg-success text-success-foreground';
  if (index === 2) return 'bg-warning text-foreground';
  return 'bg-muted text-muted-foreground';
}

function publicationStatusLabel(status: string) {
  if (PUBLISHED_SUBMISSION_STAGES.has(status)) return 'Đã công bố';
  if (status === 'RequiresRevision') return 'Yêu cầu chỉnh sửa';
  if (status === 'InProgress') return 'Đang xử lý';
  return 'Chưa nộp';
}

function publicationStatusBadge(status: string) {
  const label = publicationStatusLabel(status);
  if (PUBLISHED_SUBMISSION_STAGES.has(status))
    return <Badge className="border-primary bg-primary text-primary-foreground">{label}</Badge>;
  if (status === 'RequiresRevision')
    return <Badge className="border-destructive/25 bg-destructive/10 text-destructive">{label}</Badge>;
  if (status === 'InProgress')
    return <Badge className="border-primary/25 bg-primary/10 text-primary">{label}</Badge>;
  return <Badge className="border-primary/15 bg-primary/5 text-muted-foreground">{label}</Badge>;
}

interface ResultRow {
  submission: SubmissionApi | null;
  submissionId: string | null;
  criteriaGroupId: string;
  groupName: string;
  groupContent: string;
  status: string;
  currentPoint: number;
  maxPoint: number;
  proposedPoint: number | null;
  proposedBonus: number | null;
  officialPoint: number | null;
  officialBonus: number | null;
}

const RESULT_GROUP_SORT_OPTIONS: TableSortOption[] = [
  { value: 'maxPoint-desc', label: 'Điểm chuẩn cao nhất', sort: { column: 'maxPoint', direction: 'desc' } },
  { value: 'proposedPoint-desc', label: 'Điểm địa phương đề nghị cao nhất', sort: { column: 'proposedPoint', direction: 'desc' } },
  { value: 'proposedBonus-desc', label: 'Điểm thưởng địa phương cao nhất', sort: { column: 'proposedBonus', direction: 'desc' } },
  { value: 'officialPoint-desc', label: 'Điểm TP chấm cao nhất', sort: { column: 'officialPoint', direction: 'desc' } },
  { value: 'officialBonus-desc', label: 'Điểm thưởng TP cao nhất', sort: { column: 'officialBonus', direction: 'desc' } },
  { value: 'proposedTotal-desc', label: 'Tổng điểm địa phương cao nhất', sort: { column: 'proposedTotal', direction: 'desc' } },
  { value: 'currentPoint-desc', label: 'Tổng điểm TP cao nhất', sort: { column: 'currentPoint', direction: 'desc' } },
];

const RESULT_DETAIL_SORT_OPTIONS: TableSortOption[] = [
  { value: 'proposed-desc', label: 'Điểm đề xuất cao nhất', sort: { column: 'proposed', direction: 'desc' } },
  { value: 'actual-desc', label: 'Điểm thực tế cao nhất', sort: { column: 'actual', direction: 'desc' } },
];


function DetailItem({ label, value }: { label: string; value: ReactNode }) {
  return <div className={label === 'Nội dung' ? 'sm:col-span-2' : ''}><dt className="text-xs font-medium text-muted-foreground">{label}</dt><dd className="mt-1 whitespace-pre-wrap text-sm leading-6">{value}</dd></div>;
}

function childCriterionName(criterion: CriteriaApi, result: SubmissionResultItem | null) {
  return result?.criteriaContent && result.criteriaContent !== criterion.content ? result.criteriaContent : 'Tiêu chí con';
}

function ResultCards({ rows, page, onPageChange, onView }: { rows: ResultRow[]; page: number; onPageChange: (page: number) => void; onView: (row: ResultRow) => void }) {
  const pageCount = Math.max(1, Math.ceil(rows.length / 10));
  const safePage = Math.min(page, pageCount);
  const visibleRows = rows.slice((safePage - 1) * 10, safePage * 10);
  return <div className="space-y-3 md:hidden">
    {visibleRows.map((row, index) => <article key={row.criteriaGroupId} className="rounded-[10px] border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3"><div><p className="text-xs text-muted-foreground">STT {(safePage - 1) * 10 + index + 1}</p><h2 className="mt-1 text-sm font-semibold leading-5">{row.groupName}</h2></div>{publicationStatusBadge(row.status)}</div>
      <p className="mt-2 line-clamp-2 text-sm leading-5 text-muted-foreground">{row.groupContent || '—'}</p>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-y border-border py-3 text-sm"><span className="text-muted-foreground">Điểm đề xuất</span><span className="text-right font-semibold tabular-nums">{row.proposedPoint ?? '—'}</span><span className="text-muted-foreground">Điểm được chấm</span><span className="text-right font-semibold tabular-nums">{row.officialPoint ?? '—'}</span><span className="text-muted-foreground">Điểm thưởng được chấm</span><span className="text-right font-semibold tabular-nums">{row.officialBonus ?? '—'}</span><span className="text-muted-foreground">Điểm kết quả</span><span className="text-right font-semibold tabular-nums text-primary">{row.currentPoint}<span className="ml-1 text-xs font-medium text-muted-foreground">/ {row.maxPoint}</span></span></div>
      <Button type="button" variant="info" className="mt-3 w-full" onClick={() => onView(row)}><Eye className="size-4" />Xem chi tiết</Button>
    </article>)}
    {!rows.length && <EmptyState title="Chưa có kết quả phù hợp" description="Thử điều chỉnh điều kiện tìm kiếm." />}
    {rows.length > 10 && <nav aria-label="Phân trang kết quả" className="flex items-center justify-between border-t border-border pt-3"><p className="text-xs text-muted-foreground">Trang {safePage}/{pageCount}</p><div className="flex gap-2"><Button type="button" variant="outline" size="icon" aria-label="Trang trước" disabled={safePage === 1} onClick={() => onPageChange(safePage - 1)}><ChevronLeft className="size-4" /></Button><Button type="button" variant="outline" size="icon" aria-label="Trang sau" disabled={safePage === pageCount} onClick={() => onPageChange(safePage + 1)}><ChevronRight className="size-4" /></Button></div></nav>}
  </div>;
}

function ScorePair({ point, bonus, maxPoint, maxBonus }: { point: number; bonus: number; maxPoint: number; maxBonus: number }) {
  return <div className="grid grid-cols-2 gap-1.5"><div className="min-w-0 rounded-md border border-border bg-muted/30 px-2 py-1.5"><p className="whitespace-nowrap text-xs text-muted-foreground">Điểm</p><p className="mt-0.5 whitespace-nowrap text-sm font-semibold tabular-nums">{point}<span className="ml-1 text-xs font-medium text-success">/ {maxPoint}</span></p></div><div className="min-w-0 rounded-md border border-border bg-muted/30 px-2 py-1.5"><p className="whitespace-nowrap text-xs text-muted-foreground">Điểm thưởng</p><p className="mt-0.5 whitespace-nowrap text-sm font-semibold tabular-nums">{bonus}<span className="ml-1 text-xs font-medium text-success">/ {maxBonus}</span></p></div></div>;
}

function formatScore(value: number | null | undefined) {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value);
}

function ScoreValue({ value, strong = false }: { value: number | null | undefined; strong?: boolean }) {
  return <span className={cn('tabular-nums text-foreground', strong ? 'font-semibold' : 'font-medium')}>{formatScore(value)}</span>;
}

/** Dòng tiêu chí con trong bảng cây kết quả. */
function ChildResultRow({ criterion, result, groupMaxBonus }: { criterion: CriteriaApi; result?: SubmissionResultItem; groupMaxBonus?: number }) {
  const proposedScore = result?.point;
  const proposedBonus = result?.bonusPoint;
  const provinceScore = result ? result.officialPoint ?? result.point : null;
  const provinceBonus = result ? result.officialBonusPoint ?? result.bonusPoint : null;
  const proposedTotal = proposedScore === undefined || proposedBonus === undefined ? null : proposedScore + proposedBonus;
  const provinceTotal = provinceScore === null || provinceBonus === null ? null : provinceScore + provinceBonus;
  // Điểm thưởng tối đa: hồ sơ đã chấm dùng snapshot, chưa có result thì dùng cấu hình của kỳ.
  const maxBonus = result?.snapshotMaxBonusPoint ?? groupMaxBonus ?? 0;

  return <TableRow className="bg-muted/[0.18] hover:bg-muted/40">
    <TableCell className="border-r border-primary/10 px-4 py-3 pl-10 align-top"><div className="flex items-start gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/50" /><div><p className="whitespace-normal text-sm leading-5 text-foreground">{criterion.content}</p>{(criterion.status === 'Deleted' || result?.criteriaStatus === 'Deleted') && <Badge variant="secondary" className="mt-2">Vô hiệu</Badge>}</div></div></TableCell>
    <TableCell className="whitespace-normal border-r border-primary/10 px-4 py-3 align-top text-sm leading-5 text-muted-foreground">{result?.explanation || criterion.note || '—'}</TableCell>
    <TableCell className="border-r border-primary/10 px-4 py-3 text-center align-top"><ScoreValue value={criterion.maxPoint + maxBonus} /></TableCell>
    <TableCell className="border-r border-primary/10 px-4 py-3 text-center align-top"><ScoreValue value={proposedScore} /></TableCell>
    <TableCell className="border-r border-primary/10 px-4 py-3 text-center align-top"><ScoreValue value={proposedBonus} /></TableCell>
    <TableCell className="border-r border-primary/10 px-4 py-3 text-center align-top"><ScoreValue value={proposedTotal} /></TableCell>
    <TableCell className="border-r border-primary/10 px-4 py-3 text-center align-top"><ScoreValue value={provinceScore} /></TableCell>
    <TableCell className="border-r border-primary/10 px-4 py-3 text-center align-top"><ScoreValue value={provinceBonus} /></TableCell>
    <TableCell className="px-4 py-3 text-center align-top"><ScoreValue value={provinceTotal} /></TableCell>
  </TableRow>;
}

/** Nút nhận xét — bấm mở popup hiển thị nhận xét của một cấp xét duyệt. */
function CommentButton({ label, value }: { label: string; value?: string | null }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="info" size="sm" onClick={(event) => { event.stopPropagation(); setOpen(true); }}><MessageSquareText className="size-4" />Xem nhận xét</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        <p className="whitespace-pre-wrap text-sm leading-6">{value || '—'}</p>
      </DialogContent>
    </Dialog>
  </>;
}

/** Nút tệp đính kèm — bấm mở popup danh sách tệp đính kèm công bố. */
function AttachmentButton({ label, files, onPreview }: {
  label: string;
  files: { id: string; displayName?: string | null; originalName?: string | null }[];
  onPreview: (file: { id: string; displayName?: string | null; originalName?: string | null }) => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="info" size="sm" disabled={!files.length} disabledReason="Không có tệp đính kèm." onClick={(event) => { event.stopPropagation(); setOpen(true); }}><FileText className="size-4" />Xem hồ sơ quyết định công bố</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        <div className="min-w-0 space-y-2">
          {files.map((file) => <button key={file.id} type="button" onClick={() => { setOpen(false); onPreview(file); }} className="flex w-full min-w-0 items-start gap-2 rounded-md border border-info/30 px-3 py-2 text-left text-sm text-info-foreground transition-colors hover:bg-info/10 hover:text-info-foreground dark:text-info"><FileText className="mt-0.5 size-4 shrink-0 text-primary" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{file.displayName || file.originalName}</span></button>)}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

/** Kết quả thi đua của địa phương — chỉ hiển thị hồ sơ trong kỳ đã được công bố. */
export default function LocalityResultsPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const localityId = user?.localityId;
  const [selectedRow, setSelectedRow] = useState<ResultRow | null>(null);
  const [evidenceDialog, setEvidenceDialog] = useState<{ criterionName: string; files: SubmissionResultFile[] } | null>(null);
  const [criterionDialog, setCriterionDialog] = useState<{ criterion: CriteriaApi; result: SubmissionResultItem | null } | null>(null);
  const [publicationPreviewFile, setPublicationPreviewFile] = useState<{ id: string; displayName?: string | null; originalName?: string | null } | null>(null);
  const [mobilePage, setMobilePage] = useState(1);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(new Set());
  const [groupSort, setGroupSort] = useState<TableSortState>(null);
  const [detailSort, setDetailSort] = useState<TableSortState>(null);
  const { filters: { search }, setters: { search: setSearch } } = useQueryFilters({ search: '' });
  const [searchParams, setSearchParams] = useSearchParams();

  const periodsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1PeriodsQueryKey(), 'options'),
    queryFn: periodsApi.listAll,
  });
  const selectablePeriods = (periodsQuery.data ?? []).filter((period) => period.status !== 'Draft');
  const defaultPeriodId = selectablePeriods.find((period) => period.status === 'Active')?.id ?? selectablePeriods[0]?.id ?? '';
  const requestedPeriodId = searchParams.get('periodId') ?? '';
  const storedPeriodId = usePeriodStore((s) => s.selectedPeriodId);
  const setSelectedPeriod = usePeriodStore((s) => s.setSelectedPeriod);
  const periodId = selectablePeriods.some((period) => period.id === requestedPeriodId)
    ? requestedPeriodId
    : selectablePeriods.some((period) => period.id === storedPeriodId) ? storedPeriodId! : defaultPeriodId;
  // Thang xếp loại theo cấu hình điểm của kỳ đang chọn.
  const selectedPeriodScoringConfigId = selectablePeriods.find((period) => period.id === periodId)?.scoringConfigId ?? null;
  const { classifications } = useEmulationClassifications(selectedPeriodScoringConfigId);

  useEffect(() => {
    if (!periodsQuery.isLoading && periodId && searchParams.get('periodId') !== periodId) {
      setSearchParams((params) => {
        const next = new URLSearchParams(params);
        next.set('periodId', periodId);
        return next;
      }, { replace: true });
    }
  }, [periodId, periodsQuery.isLoading, searchParams, setSearchParams]);

  useEffect(() => {
    setSelectedRow(null);
    setExpandedGroupIds(new Set());
    setMobilePage(1);
  }, [periodId]);

  const submissionsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1MySubmissionsQueryKey(), { localityId, page: 1, pageSize: 100 }),
    queryFn: () => localityApi.listMySubmissions({ page: 1, pageSize: 100 }),
    enabled: !id && Boolean(localityId),
  });
  const groupsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsQueryKey(), { view: 'list', page: 1, pageSize: 100 }),
    queryFn: () => localityApi.listCriteriaGroups({ page: 1, pageSize: 100 }),
    enabled: !id && Boolean(localityId),
  });
  const publicationQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1ResultPublicationsLocalQueryKey(), { periodId, localityId }),
    queryFn: () => resultPublicationApi.getLocalResult(periodId),
    enabled: Boolean(periodId && localityId),
  });

  const submissions = useMemo(() => {
    if (!publicationQuery.data?.isPublished) return [];
    const periodGroupIds = new Set(publicationQuery.data.criteriaGroups.map((group) => group.criteriaGroupId));
    return (submissionsQuery.data?.items ?? []).filter((submission) => periodGroupIds.has(submission.criteriaGroupId));
  }, [publicationQuery.data, submissionsQuery.data]);
  const groupById = useMemo(
    () => new Map((groupsQuery.data?.items ?? []).filter((group) => group.periodId === periodId).map((group) => [group.id, group])),
    [groupsQuery.data, periodId],
  );
  const periodSelector = (
    <PeriodSelect
      value={periodId}
      onChange={(value) => {
        if (!value) return;
        setSelectedPeriod(value);
        setSearchParams((params) => {
          const next = new URLSearchParams(params);
          next.set('periodId', value);
          return next;
        });
      }}
      allLabel="Chọn kỳ thi đua"
      options={selectablePeriods.map((period) => ({ value: period.id, label: period.name }))}
    />
  );

  const detailQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsIdQueryKey(id ?? '')),
    queryFn: () => localityApi.getSubmission(id!),
    enabled: Boolean(id),
    retry: false,
  });
  const detailSubmission = detailQuery.data;
  const detailGroupQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(detailSubmission?.criteriaGroupId ?? '')),
    queryFn: () => localityApi.getCriteriaGroup(detailSubmission!.criteriaGroupId),
    enabled: Boolean(detailSubmission?.criteriaGroupId),
  });
  const historiesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey(id ?? ''), { page: 1, pageSize: 100 }),
    queryFn: () => localityApi.listApprovalHistories(id!, { page: 1, pageSize: 100 }),
    enabled: Boolean(id) && !detailQuery.isError,
  });

  // Nhận xét của Hội đồng / Ban thường trực — lấy từ approval_histories.reason.
  // Các cấp trên đều nhận xét ở cùng stage SpecialistApproved nên phân biệt bằng
  // actorRole; dữ liệu cũ (chưa có actorRole) fallback theo stageLevel.
  const commentHistoriesQueries = useQueries({
    queries: submissions.map((submission) => ({
      queryKey: dataQueryKey(getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey(submission.id), { page: 1, pageSize: 100 }),
      queryFn: () => localityApi.listApprovalHistories(submission.id, { page: 1, pageSize: 100 }),
      enabled: !id && Boolean(publicationQuery.data?.isPublished),
    })),
  });
  const commentsBySubmission = new Map(submissions.map((submission, index) => {
    // Cũ — match nhận xét theo stageLevel của cấp tiếp theo:
    //   council: item.stageLevel === 'LeaderApproved'
    //   committee: item.stageLevel === 'CouncilApproved'
    const histories = [...(commentHistoriesQueries[index].data?.items ?? [])].reverse();
    const council = histories.find((item) => item.reason && (hasActorRole(item, 'COUNCIL') || (!item.actorRole && item.stageLevel === 'LeaderApproved')))?.reason ?? null;
    const committee = histories.find((item) => item.reason && (hasActorRole(item, 'COMMITTEE', 'STANDING_COMMITTEE') || (!item.actorRole && item.stageLevel === 'CouncilApproved')))?.reason ?? null;
    return [submission.id, { council, committee }];
  }));

  const submissionById = useMemo(() => new Map(submissions.map((submission) => [submission.id, submission])), [submissions]);

  const rows = useMemo<ResultRow[]>(() => {
    if (!publicationQuery.data?.isPublished) return [];
    return publicationQuery.data.criteriaGroups.map((group) => {
      const submission = group.submissionId ? submissionById.get(group.submissionId) ?? null : null;
      const activeResults = (submission?.results ?? []).filter((result) => result.criteriaStatus !== 'Deleted');
      return {
        submission,
        submissionId: group.submissionId,
        criteriaGroupId: group.criteriaGroupId,
        groupName: group.name,
        groupContent: groupById.get(group.criteriaGroupId)?.content ?? '',
        status: group.status,
        currentPoint: group.currentPoint,
        maxPoint: group.maxPoint,
        // totalProposedPoint đã gồm bonus → phải tính riêng điểm tự chấm
        // từ results để không cộng thưởng 2 lần ở cột Tổng.
        proposedPoint: submission ? activeResults.reduce((total, result) => total + result.point, 0) : null,
        proposedBonus: submission ? activeResults.reduce((total, result) => total + result.bonusPoint, 0) : null,
        officialPoint: submission ? activeResults.reduce((total, result) => total + (result.officialPoint ?? result.point), 0) : null,
        officialBonus: submission ? activeResults.reduce((total, result) => total + (result.officialBonusPoint ?? result.bonusPoint), 0) : null,
      };
    });
  }, [groupById, publicationQuery.data, submissionById]);

  const filteredRows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return rows;
    return rows.filter((row) => row.groupName.toLowerCase().includes(keyword) || row.groupContent.toLowerCase().includes(keyword));
  }, [rows, search]);
  const groupSortAccessors = {
    maxPoint: (row: ResultRow) => row.maxPoint,
    proposedPoint: (row: ResultRow) => row.proposedPoint,
    proposedBonus: (row: ResultRow) => row.proposedBonus,
    officialPoint: (row: ResultRow) => row.officialPoint,
    officialBonus: (row: ResultRow) => row.officialBonus,
    proposedTotal: (row: ResultRow) => row.proposedPoint === null || row.proposedBonus === null ? null : row.proposedPoint + row.proposedBonus,
    currentPoint: (row: ResultRow) => row.currentPoint,
  };
  const sortedFilteredRows = sortTableRows(filteredRows, groupSort, groupSortAccessors);
  const sortedResultRows = sortTableRows(rows, groupSort, groupSortAccessors);

  const toggleGroup = (groupId: string) => setExpandedGroupIds((current) => {
    const next = new Set(current);
    if (next.has(groupId)) next.delete(groupId); else next.add(groupId);
    return next;
  });

  if (!localityId) return <EmptyState title="Chưa gán địa phương" description="Tài khoản hiện tại chưa được gán địa phương." />;

  // ── Danh sách kết quả đã công bố ────────────────────────────────────────────
  if (!id) {
    if (periodsQuery.isLoading || submissionsQuery.isLoading || groupsQuery.isLoading || publicationQuery.isLoading) return <PageLoading label="Đang tải kết quả thi đua…" />;
    if (periodsQuery.isError || submissionsQuery.isError || groupsQuery.isError || publicationQuery.isError) return <EmptyState variant="error" title="Không tải được kết quả" description={getLocalityApiError(periodsQuery.error ?? submissionsQuery.error ?? groupsQuery.error ?? publicationQuery.error)} />;
    if (!periodId) return <div className="space-y-5"><PageHeader title="Kết quả thi đua" description="Kết quả của địa phương theo từng kỳ thi đua đã được công bố." actions={periodSelector} /><EmptyState title="Chưa có kỳ thi đua" description="Chưa có kỳ thi đua đang hoạt động hoặc đã kết thúc để xem kết quả." /></div>;

    const selectedComments = selectedRow?.submissionId ? commentsBySubmission.get(selectedRow.submissionId) : null;
    const publication = publicationQuery.data;
    const totalCurrentPoint = rows.reduce((sum, row) => sum + row.currentPoint, 0);
    const totalOfficialBonus = rows.reduce((sum, row) => sum + (row.officialBonus ?? 0), 0);

    return <div className="space-y-5">
      <PageHeader title="Kết quả thi đua" description="Kết quả của địa phương theo từng kỳ thi đua đã được công bố." actions={periodSelector} />
      {publication?.isPublished && (
        <section className="overflow-hidden rounded-xl border border-primary/20 bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10"><Trophy className="size-4.5 text-primary" /></span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold">Kết quả kỳ {publication.periodName} đã được công bố</h2>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {[publication.localityName, publication.publishedAt ? `Công bố ngày ${formatDate(publication.publishedAt)}` : null].filter(Boolean).join(' · ')}
                </p>
              </div>
            </div>
            <Badge className="shrink-0 bg-foreground text-background">Đã công bố</Badge>
          </div>
          <div className="grid gap-4 border-b border-border px-5 py-5 lg:grid-cols-[1fr_auto] lg:items-center lg:gap-6">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4 lg:divide-x lg:divide-border">
              <div className="min-w-0 lg:px-4 lg:first:pl-0">
                <dt className="text-xs text-muted-foreground">Tổng điểm thực tế</dt>
                <dd className="mt-1 text-2xl font-bold leading-none tabular-nums text-primary">{totalCurrentPoint}</dd>
              </div>
              <div className="min-w-0 lg:px-4">
                <dt className="text-xs text-muted-foreground">Điểm thưởng thực tế</dt>
                <dd className="mt-1 text-2xl font-bold leading-none tabular-nums">{totalOfficialBonus}</dd>
              </div>
              <div className="min-w-0 lg:px-4">
                <dt className="text-xs text-muted-foreground">Kết quả xếp loại</dt>
                <dd className="mt-1"><Badge className={`max-w-full whitespace-normal px-3 py-1 text-left text-sm font-semibold leading-5 ${classificationBadgeClass(totalCurrentPoint, classifications)}`}>{classificationLabel(totalCurrentPoint, classifications)}</Badge></dd>
              </div>
              {/* Tạm ẩn Thứ hạng — giữ code để khôi phục khi cần.
              <div className="min-w-0 lg:px-4">
                <dt className="text-xs text-muted-foreground">Thứ hạng</dt>
                <dd className="mt-1 text-2xl font-bold leading-none tabular-nums">{publication.rank ?? '—'}{publication.rank ? <span className="ml-0.5 text-sm font-medium text-muted-foreground">/ {publication.rankTotal}</span> : null}</dd>
              </div>
              */}
            </dl>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1 rounded-lg border border-border bg-muted/30 px-4 py-3 sm:col-span-2">
                <p className="text-xs font-medium text-muted-foreground">Nhận xét chung</p>
                <p className="whitespace-pre-wrap text-sm leading-6">{publication.publicationNote?.trim() || 'Chưa có đánh giá.'}</p>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
                <p className="text-xs font-medium text-muted-foreground">Nhận xét Hội đồng thi đua</p>
                <CommentButton label="Nhận xét từ Hội đồng thi đua" value={selectedComments?.council} />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
                <p className="text-xs font-medium text-muted-foreground">Nhận xét Ban thường trực</p>
                <CommentButton label="Nhận xét từ Ban thường trực" value={selectedComments?.committee} />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3 sm:col-span-2">
                <p className="text-xs font-medium text-muted-foreground">Hồ sơ quyết định công bố</p>
                <AttachmentButton label="Hồ sơ quyết định công bố" files={publication.files} onPreview={setPublicationPreviewFile} />
              </div>
            </div>
          </div>
          <div className="border-t border-border bg-muted/30 px-5 py-3">
            <p className="text-xs text-muted-foreground">Nhóm chưa nộp hoặc đang yêu cầu chỉnh sửa được tính 0 điểm. Chọn một nhóm trong bảng bên dưới để xem chi tiết.</p>
          </div>
        </section>
      )}
      <FilePreviewDialog file={publicationPreviewFile} onOpenChange={(open) => { if (!open) setPublicationPreviewFile(null); }} />
      <section className="hidden overflow-hidden rounded-lg border border-border bg-card md:block" aria-label="Bảng chi tiết kết quả">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-3"><span className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary"><ListTree className="size-5" /></span><div><h2 className="text-base font-semibold text-foreground">Chi tiết điểm theo nhóm tiêu chí</h2><p className="mt-0.5 text-sm text-muted-foreground">Bấm vào một nhóm để xem các tiêu chí con.</p></div></div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên nhóm tiêu chí..." className="w-64 pl-9" /></div>
            <TableSortSelect sort={groupSort} options={RESULT_GROUP_SORT_OPTIONS} onChange={setGroupSort} />
            <Badge variant="secondary">{filteredRows.length} nhóm</Badge>
          </div>
        </div>
        <Table className="min-w-[760px] table-fixed" containerClassName="max-w-full"><colgroup><col className="w-[20%]" /><col className="w-[18%]" /><col className="w-[9%]" /><col className="w-[11%]" /><col className="w-[11%]" /><col className="w-[7%]" /><col className="w-[8%]" /><col className="w-[10%]" /><col className="w-[6%]" /></colgroup>
          <TableHeader><TableRow className="bg-primary hover:bg-primary"><TableHead className="whitespace-normal border-r border-white/30 px-4 py-3 text-center leading-5 text-primary-foreground">Tên tiêu chí</TableHead><TableHead className="whitespace-normal border-r border-white/30 px-4 py-3 text-center leading-5 text-primary-foreground">Nội dung</TableHead><SortableTableHead column="maxPoint" label="Điểm chuẩn" ariaLabel="Điểm chuẩn" sort={groupSort} onSort={() => setGroupSort((current) => toggleTableSort(current, 'maxPoint', 'desc'))} align="center" className="border-r border-white/30 bg-primary" /><SortableTableHead column="proposedPoint" label="Địa phương đề nghị" ariaLabel="Điểm địa phương đề nghị" sort={groupSort} onSort={() => setGroupSort((current) => toggleTableSort(current, 'proposedPoint', 'desc'))} align="center" className="border-r border-white/30 bg-primary" /><SortableTableHead column="proposedBonus" label="Điểm thưởng ĐP chấm" ariaLabel="Điểm thưởng địa phương" sort={groupSort} onSort={() => setGroupSort((current) => toggleTableSort(current, 'proposedBonus', 'desc'))} align="center" className="border-r border-white/30 bg-primary" /><SortableTableHead column="proposedTotal" label="Tổng ĐP" ariaLabel="Tổng điểm địa phương" sort={groupSort} onSort={() => setGroupSort((current) => toggleTableSort(current, 'proposedTotal', 'desc'))} align="center" className="border-r border-white/30 bg-primary" /><SortableTableHead column="officialPoint" label="TP chấm" ariaLabel="Điểm TP chấm" sort={groupSort} onSort={() => setGroupSort((current) => toggleTableSort(current, 'officialPoint', 'desc'))} align="center" className="border-r border-white/30 bg-primary" /><SortableTableHead column="officialBonus" label="Điểm thưởng TP chấm" ariaLabel="Điểm thưởng TP" sort={groupSort} onSort={() => setGroupSort((current) => toggleTableSort(current, 'officialBonus', 'desc'))} align="center" className="border-r border-white/30 bg-primary" /><SortableTableHead column="currentPoint" label="Tổng TP" ariaLabel="Tổng điểm TP" sort={groupSort} onSort={() => setGroupSort((current) => toggleTableSort(current, 'currentPoint', 'desc'))} align="center" className="bg-primary" /></TableRow></TableHeader>
          <TableBody>
            {sortedFilteredRows.flatMap((row) => {
              const expanded = expandedGroupIds.has(row.criteriaGroupId);
              const criteria = mergeSubmissionCriteria(groupById.get(row.criteriaGroupId)?.criteria, row.submission?.results, row.submission?.id);
              const resultsByCriteriaId = new Map((row.submission?.results ?? []).map((result) => [result.criteriaId, result]));
              const sortedCriteria = sortTableRows(criteria, groupSort, {
                maxPoint: (criterion) => criterion.maxPoint,
                proposedPoint: (criterion) => resultsByCriteriaId.get(criterion.id)?.point,
                proposedBonus: (criterion) => resultsByCriteriaId.get(criterion.id)?.bonusPoint,
                officialPoint: (criterion) => resultsByCriteriaId.get(criterion.id)?.officialPoint,
                officialBonus: (criterion) => resultsByCriteriaId.get(criterion.id)?.officialBonusPoint,
                proposedTotal: (criterion) => { const result = resultsByCriteriaId.get(criterion.id); return result ? result.point + result.bonusPoint : null; },
                currentPoint: (criterion) => { const result = resultsByCriteriaId.get(criterion.id); return result && (result.officialPoint !== null || result.officialBonusPoint !== null) ? (result.officialPoint ?? 0) + (result.officialBonusPoint ?? 0) : null; },
              });
              const proposedTotal = row.proposedPoint === null || row.proposedBonus === null ? null : row.proposedPoint + row.proposedBonus;
              return [
                <TableRow key={row.criteriaGroupId} className="cursor-pointer bg-primary/[0.035] hover:bg-primary/[0.07]" onClick={() => { toggleGroup(row.criteriaGroupId); setSelectedRow(row); }}>
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-4"><div className="flex items-start gap-2"><span className="mt-0.5 text-primary">{expanded ? <ChevronDown className="size-5" /> : <ChevronRight className="size-5" />}</span><div><p className="font-semibold leading-5 text-foreground">{row.groupName}</p><p className="mt-1 text-xs text-muted-foreground">{criteria.length} tiêu chí con</p></div></div></TableCell>
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-4 text-sm leading-5 text-muted-foreground">{row.groupContent || '—'}</TableCell>
                  <TableCell className="border-r border-primary/15 px-4 py-4 text-center"><ScoreValue value={row.maxPoint} strong /></TableCell>
                  <TableCell className="border-r border-primary/15 px-4 py-4 text-center"><ScoreValue value={row.proposedPoint} strong /></TableCell>
                  <TableCell className="border-r border-primary/15 px-4 py-4 text-center"><ScoreValue value={row.proposedBonus} strong /></TableCell>
                  <TableCell className="border-r border-primary/15 px-4 py-4 text-center"><ScoreValue value={proposedTotal} strong /></TableCell>
                  <TableCell className="border-r border-primary/15 px-4 py-4 text-center"><ScoreValue value={row.officialPoint} strong /></TableCell>
                  <TableCell className="border-r border-primary/15 px-4 py-4 text-center"><ScoreValue value={row.officialBonus} strong /></TableCell>
                  <TableCell className="px-4 py-4 text-center"><span className="font-semibold tabular-nums text-primary">{formatScore(row.currentPoint)}</span></TableCell>
                </TableRow>,
                ...(expanded ? sortedCriteria.map((criterion) => <ChildResultRow key={`${row.criteriaGroupId}-${criterion.id}`} criterion={criterion} result={resultsByCriteriaId.get(criterion.id)} groupMaxBonus={groupById.get(row.criteriaGroupId)?.maxBonusPointPerCriteria} />) : []),
              ];
            })}
            {!filteredRows.length && <TableRow><TableCell colSpan={9} className="h-24 text-center text-muted-foreground">Chưa có kết quả được công bố.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </section>
      <ResultCards rows={sortedResultRows} page={mobilePage} onPageChange={setMobilePage} onView={(row) => navigate(`/dia-phuong/ket-qua/${row.submissionId ?? row.criteriaGroupId}?periodId=${encodeURIComponent(periodId)}`)} />
    </div>;
  }

  // ── Chi tiết kết quả ────────────────────────────────────────────────────────
  if (periodsQuery.isLoading || detailQuery.isLoading || detailGroupQuery.isLoading || publicationQuery.isLoading || groupsQuery.isLoading) return <PageLoading label="Đang tải chi tiết kết quả…" />;
  if (!periodId) return <div className="space-y-5"><PageHeader title="Chi tiết kết quả thi đua" actions={periodSelector} /><EmptyState title="Chưa có kỳ thi đua" description="Chưa có kỳ thi đua đang hoạt động hoặc đã kết thúc để xem kết quả." /></div>;

  // `id` can be a criteria group id when the locality has no submission for that group
  const group = detailGroupQuery.data ?? (id ? groupById.get(id) : undefined);
  const detailPubGroup = group ? publicationQuery.data?.criteriaGroups.find((item) => item.criteriaGroupId === group.id) : undefined;
  if (detailQuery.isError && !group) return <EmptyState variant="error" title="Không tải được chi tiết kết quả" description={getLocalityApiError(detailQuery.error)} />;
  if (!publicationQuery.data?.isPublished || !group || !detailPubGroup || (detailSubmission && (!PUBLISHED_SUBMISSION_STAGES.has(detailSubmission.currentStage) || detailPubGroup.submissionId !== detailSubmission.id))) {
    return <EmptyState title="Kết quả chưa được công bố" description="Chi tiết chỉ hiển thị khi hồ sơ đã được công bố trong kỳ thi đua đã chọn." action={<Button variant="back" render={<Link to={`/dia-phuong/ket-qua?periodId=${encodeURIComponent(periodId)}`} />} nativeButton={false}><ArrowLeft className="size-4" />Quay lại</Button>} />;
  }
  const criteria = mergeSubmissionCriteria(group.criteria, detailSubmission?.results, detailSubmission?.id);
  const resultByCriterion = new Map((detailSubmission?.results ?? []).map((result) => [result.criteriaId, result]));
  const activeDetailResults = (detailSubmission?.results ?? []).filter((result) => result.criteriaStatus !== 'Deleted');
  const audits = (historiesQuery.data?.items ?? []).map(mapHistoryToAudit).sort((left, right) => +new Date(right.timestamp) - +new Date(left.timestamp));
  const detailProposedBonus = activeDetailResults.reduce((total, result) => total + result.bonusPoint, 0);
  const detailOfficialBonus = activeDetailResults.reduce((total, result) => total + (result.officialBonusPoint ?? result.bonusPoint), 0);
  const detailPublishedAt = detailSubmission?.updatedAt ?? publicationQuery.data.publishedAt;

  return <div className="space-y-5">
    <nav aria-label="Điều hướng" className="flex min-w-0 items-center gap-2 text-sm"><Link to={`/dia-phuong/ket-qua?periodId=${encodeURIComponent(periodId)}`} className="shrink-0 text-primary hover:underline">Kết quả tiêu chí thi đua</Link><span className="text-muted-foreground">/</span><span className="truncate text-muted-foreground">{group.name ?? detailSubmission?.criteriaGroupName ?? 'Chi tiết nhóm'}</span></nav>
    <PageHeader title="Chi tiết kết quả thi đua" description={group.name ?? detailSubmission?.criteriaGroupName ?? ''} actions={<div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2 lg:w-auto">{periodSelector}<Button variant="back" render={<Link to={`/dia-phuong/ket-qua?periodId=${encodeURIComponent(periodId)}`} />} nativeButton={false}><ArrowLeft className="size-4" />Quay lại</Button></div>} />

    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-6 p-5">
        <div className="min-w-0 flex-1 basis-72">
          <div className="flex items-center gap-2"><Trophy className="size-4 text-success" /><p className="text-sm text-muted-foreground">Trạng thái</p>{detailSubmission ? <Badge className="bg-foreground px-3 text-sm text-background">Đã công bố</Badge> : publicationStatusBadge(detailPubGroup?.status ?? 'NotSubmitted')}</div>
          <p className="mt-2 truncate font-semibold" title={group.name ?? detailSubmission?.criteriaGroupName ?? ''}>{group.name ?? detailSubmission?.criteriaGroupName}</p>
          {group.content && <TruncatedText as="p" value={group.content} maxLines={2} className="mt-1 text-sm text-muted-foreground" />}
          <p className="mt-2 text-xs text-muted-foreground">Ngày công bố {detailPublishedAt ? formatDate(detailPublishedAt) : '—'}</p>
        </div>
        <div className="grid min-w-0 flex-[2] basis-[380px] grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <div><p className="text-xs text-muted-foreground">Tổng điểm đề xuất</p><p className="mt-0.5 text-xl font-bold tabular-nums">{detailSubmission ? activeDetailResults.reduce((total, result) => total + result.point, 0) : '—'}</p></div>
          <div><p className="text-xs text-muted-foreground">Tổng điểm thưởng đề xuất</p><p className="mt-0.5 text-xl font-bold tabular-nums">{detailSubmission ? detailProposedBonus : '—'}</p></div>
          <div><p className="text-xs text-muted-foreground">Tổng điểm thực tế</p><p className="mt-0.5 text-xl font-bold tabular-nums text-primary">{detailSubmission?.totalFinalPoint ?? detailPubGroup?.currentPoint ?? 0}</p></div>
          <div><p className="text-xs text-muted-foreground">Tổng điểm thưởng thực tế</p><p className="mt-0.5 text-xl font-bold tabular-nums text-primary">{detailSubmission ? detailOfficialBonus : 0}</p></div>
        </div>
      </CardContent>
    </Card>

    <section className="overflow-clip rounded-lg border border-border border-t-2 border-t-primary bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
        <div><h2 className="flex items-center gap-2 text-base font-semibold"><FileText className="size-4 text-primary" />Chi tiết tiêu chí con</h2><p className="mt-1 text-sm text-muted-foreground">{detailSubmission ? 'Điểm chính thức đã được các cấp thẩm định và công bố.' : 'Địa phương chưa nộp hồ sơ cho nhóm này — điểm công bố được tính là 0.'}</p></div>
        <TableSortSelect sort={detailSort} options={RESULT_DETAIL_SORT_OPTIONS} onChange={setDetailSort} />
      </div>
      <div className="hidden overflow-x-auto md:block"><Table className="min-w-[900px] table-fixed">
        <colgroup><col className="w-[29%]" /><col className="w-[16%]" /><col className="w-[16%]" /><col className="w-[14%]" /><col className="w-[10%]" /><col className="w-[11%]" /><col className="w-[4%]" /></colgroup>
        <TableHeader><TableRow className="bg-primary hover:bg-primary"><TableHead className="border-r border-white/30 bg-primary px-4 py-3 text-primary-foreground">Tiêu chí con</TableHead><SortableTableHead column="proposed" label="Điểm đề xuất" ariaLabel="Điểm đề xuất" sort={detailSort} onSort={() => setDetailSort((current) => toggleTableSort(current, 'proposed', 'desc'))} align="right" className="border-r border-white/30 bg-primary text-right" /><SortableTableHead column="actual" label="Điểm thực tế" ariaLabel="Điểm thực tế" sort={detailSort} onSort={() => setDetailSort((current) => toggleTableSort(current, 'actual', 'desc'))} align="right" className="border-r border-white/30 bg-primary text-right" /><TableHead className="border-r border-white/30 bg-primary px-4 py-3 text-primary-foreground">Lý do</TableHead><TableHead className="border-r border-white/30 bg-primary px-4 py-3 text-primary-foreground">Bằng chứng</TableHead><TableHead className="border-r border-white/30 bg-primary px-4 py-3 text-primary-foreground">Ghi chú</TableHead><TableHead className="bg-primary px-3 py-3 text-center text-primary-foreground"><span className="sr-only">Xem chi tiết</span></TableHead></TableRow></TableHeader>
        <TableBody>
          {sortTableRows(criteria, detailSort, { proposed: (criterion) => resultByCriterion.get(criterion.id) ? (resultByCriterion.get(criterion.id)!.point + resultByCriterion.get(criterion.id)!.bonusPoint) : null, actual: (criterion) => { const result = resultByCriterion.get(criterion.id); return result ? (result.officialPoint ?? result.point) + (result.officialBonusPoint ?? result.bonusPoint) : null; } }).map((criterion) => {
            const result = resultByCriterion.get(criterion.id);
            const files = result?.files ?? [];
            return <TableRow key={criterion.id} className="cursor-pointer align-top" onClick={() => setCriterionDialog({ criterion, result: result ?? null })}>
              <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5"><TruncatedText as="p" value={criterion.content} maxLines={4} className="font-semibold leading-5" /><p className="mt-2 text-xs text-muted-foreground">{criterion.type === 'Supplementary' ? 'Tiêu chí bổ sung' : 'Tiêu chí chấm điểm'}{criterion.deadline ? ` · Hạn nộp ${formatDate(criterion.deadline)}` : ''}</p>{criterion.status === 'Deleted' && <Badge variant="secondary" className="mt-2">Vô hiệu</Badge>}</TableCell>
              <TableCell className="border-r border-primary/15 px-2 py-5">{result ? <ScorePair point={result.point} bonus={result.bonusPoint} maxPoint={result.snapshotMaxPoint} maxBonus={result.snapshotMaxBonusPoint} /> : <span className="block text-center text-sm text-muted-foreground">—</span>}</TableCell>
              <TableCell className="border-r border-primary/15 px-2 py-5">{result ? <ScorePair point={result.officialPoint ?? result.point} bonus={result.officialBonusPoint ?? result.bonusPoint} maxPoint={result.snapshotMaxPoint} maxBonus={result.snapshotMaxBonusPoint} /> : <span className="block text-center text-sm text-muted-foreground">—</span>}</TableCell>
              <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5 text-sm leading-6 text-muted-foreground"><TruncatedText value={result?.officialReason || '—'} maxLines={4} /></TableCell>
              <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5">{files.length ? <Button type="button" variant="info" size="sm" className="w-full justify-center" onClick={(event) => { event.stopPropagation(); setEvidenceDialog({ criterionName: criterion.content, files }); }}><FileText className="size-4" />Xem ({files.length})</Button> : <span className="text-xs text-muted-foreground">Chưa có</span>}</TableCell>
              <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5 text-sm leading-6 text-muted-foreground"><TruncatedText value={criterion.note || '—'} maxLines={4} /></TableCell>
              <TableCell className="px-3 py-5 text-center"><Button type="button" variant="ghost" size="icon" className="text-info-foreground hover:bg-info/10 hover:text-info-foreground dark:text-info" aria-label={`Xem chi tiết ${childCriterionName(criterion, result ?? null)}`} onClick={(event) => { event.stopPropagation(); setCriterionDialog({ criterion, result: result ?? null }); }}><Eye className="size-4" /></Button></TableCell>
            </TableRow>;
          })}
          {!criteria.length && <TableRow><TableCell colSpan={7} className="h-24 text-center text-muted-foreground">Chưa có tiêu chí con.</TableCell></TableRow>}
        </TableBody>
      </Table></div>
      <div className="space-y-3 p-4 md:hidden">{sortTableRows(criteria, detailSort, { proposed: (criterion) => resultByCriterion.get(criterion.id) ? (resultByCriterion.get(criterion.id)!.point + resultByCriterion.get(criterion.id)!.bonusPoint) : null, actual: (criterion) => { const result = resultByCriterion.get(criterion.id); return result ? (result.officialPoint ?? result.point) + (result.officialBonusPoint ?? result.bonusPoint) : null; } }).map((criterion) => {
        const result = resultByCriterion.get(criterion.id) ?? null;
        const files = result?.files ?? [];
        return <article key={criterion.id} className="rounded-lg border border-border p-3"><div className="flex items-start justify-between gap-3"><div><p className="text-xs text-muted-foreground">Tiêu chí con</p><p className="mt-1 text-sm font-semibold">{criterion.content}</p>{criterion.status === 'Deleted' && <Badge variant="secondary" className="mt-2">Vô hiệu</Badge>}</div><Button type="button" variant="ghost" size="icon" className="text-info-foreground hover:bg-info/10 hover:text-info-foreground dark:text-info" aria-label={`Xem chi tiết ${childCriterionName(criterion, result)}`} onClick={() => setCriterionDialog({ criterion, result })}><Eye className="size-4" /></Button></div><p className="mt-3 text-xs text-muted-foreground">Nội dung</p><p className="mt-1 text-sm leading-5">{criterion.content}</p><div className="mt-3 grid grid-cols-2 gap-3"><div><p className="text-xs text-muted-foreground">Điểm đề xuất</p><p className="mt-1 font-semibold tabular-nums">{result?.point ?? '—'}</p></div><div><p className="text-xs text-muted-foreground">Điểm thực tế</p><p className="mt-1 font-semibold tabular-nums text-primary">{result?.officialPoint ?? result?.point ?? '—'}</p></div></div><p className="mt-3 text-xs text-muted-foreground">Lý do</p><p className="mt-1 text-sm leading-5">{result?.officialReason || '—'}</p><div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3"><span className="text-xs text-muted-foreground">Ghi chú: {criterion.note || '—'}</span>{files.length ? <Button type="button" variant="info" size="sm" onClick={() => setEvidenceDialog({ criterionName: criterion.content, files })}><FileText className="size-4" />Xem ({files.length})</Button> : <span className="text-xs text-muted-foreground">Chưa có bằng chứng</span>}</div></article>;
      })}{!criteria.length && <p className="py-8 text-center text-sm text-muted-foreground">Chưa có tiêu chí con.</p>}</div>
    </section>

    {(group?.files ?? []).length > 0 && (
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="bg-primary px-4 py-3 text-primary-foreground"><p className="text-sm font-semibold">Quyết định đính kèm</p><p className="mt-0.5 text-xs text-white/75">File đính kèm của nhóm tiêu chí</p></div>
        <div className="p-3"><ul className="space-y-2">{(group?.files ?? []).map((file) => (
          <li key={file.id} className="overflow-hidden rounded-md border border-border border-l-[3px] border-l-primary bg-card">
            <div className="flex items-center gap-3 px-3 py-2.5"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10"><FileText className="h-4.5 w-4.5 text-primary" /></span><TruncatedText value={file.displayName || file.originalName} className="flex-1 text-[13px] font-semibold text-foreground" /></div>
            <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-1.5">
              <span className="truncate text-[11px] text-muted-foreground">{file.sizeBytes ? `${Math.ceil(file.sizeBytes / 1024)} KB` : ''} · {formatDate(file.createdAt)}</span>
              <button type="button" title="Tải file về máy" onClick={() => void downloadFile(file.id, file.displayName || file.originalName).catch(() => toast.error('Không thể tải file. Vui lòng thử lại.'))} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"><Download className="h-4 w-4" /></button>
            </div>
          </li>
        ))}</ul></div>
      </div>
    )}

    {detailSubmission && <Card><CardContent className="p-5"><p className="mb-3 text-base font-semibold">Lịch sử thay đổi</p><AuditTimeline entries={audits} /></CardContent></Card>}

    <Dialog open={Boolean(criterionDialog)} onOpenChange={(open) => { if (!open) setCriterionDialog(null); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Chi tiết tiêu chí con</DialogTitle>
          <DialogDescription>{detailSubmission?.criteriaGroupName ?? group?.name}</DialogDescription>
        </DialogHeader>
        {criterionDialog && (() => {
          const { criterion, result } = criterionDialog;
          const files = result?.files ?? [];
          // Điểm thưởng tối đa: snapshot của result, thiếu thì dùng cấu hình của kỳ.
          const maxBonus = result?.snapshotMaxBonusPoint ?? group?.maxBonusPointPerCriteria ?? 0;
          return <div className="space-y-4">
            <section aria-label="Thông tin nhóm tiêu chí" className="rounded-lg border border-border bg-muted/20 p-4">
              <h3 className="text-sm font-semibold">Thông tin nhóm tiêu chí</h3>
              <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">
                <DetailItem label="Tên nhóm tiêu chí" value={group?.name ?? detailSubmission?.criteriaGroupName ?? '—'} />
                <DetailItem label="Trạng thái" value={<Badge className="bg-success text-success-foreground">Đã công bố</Badge>} />
                <DetailItem label="Nội dung" value={group?.content ?? '—'} />
              </dl>
            </section>
            <div className="rounded-lg border border-border bg-muted/20 p-4">
              <p className="text-xs font-medium text-muted-foreground">Nội dung tiêu chí con</p>
              <p className="mt-1 whitespace-pre-wrap text-sm font-semibold leading-6">{criterion.content}</p>
              {criterion.status === 'Deleted' && <Badge variant="secondary" className="mt-2">Vô hiệu</Badge>}
              <p className="mt-2 text-xs text-muted-foreground">{criterion.type === 'Supplementary' ? 'Tiêu chí bổ sung' : 'Tiêu chí chấm điểm'} · Hạn nộp: {criterion.deadline ? formatDate(criterion.deadline) : '—'}</p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-border bg-muted/30 px-3 py-2"><p className="text-xs text-muted-foreground">Điểm đề xuất</p><p className="mt-0.5 text-sm font-semibold tabular-nums">{result?.point ?? 0}<span className="ml-1 text-xs font-medium text-success">/ {result?.snapshotMaxPoint ?? criterion.maxPoint}</span></p></div>
              <div className="rounded-md border border-border bg-muted/30 px-3 py-2"><p className="text-xs text-muted-foreground">Điểm thưởng ĐX</p><p className="mt-0.5 text-sm font-semibold tabular-nums">{result?.bonusPoint ?? 0}<span className="ml-1 text-xs font-medium text-success">/ {maxBonus}</span></p></div>
              <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2"><p className="text-xs text-muted-foreground">Điểm thực tế</p><p className="mt-0.5 text-sm font-semibold tabular-nums text-primary">{result?.officialPoint ?? result?.point ?? 0}<span className="ml-1 text-xs font-medium text-success">/ {result?.snapshotMaxPoint ?? criterion.maxPoint}</span></p></div>
              <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2"><p className="text-xs text-muted-foreground">Điểm thưởng TT</p><p className="mt-0.5 text-sm font-semibold tabular-nums text-primary">{result?.officialBonusPoint ?? result?.bonusPoint ?? 0}<span className="ml-1 text-xs font-medium text-success">/ {maxBonus}</span></p></div>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Nội dung diễn giải</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6">{result?.explanation?.trim() || '—'}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Lý do chấm điểm (Chuyên viên/Lãnh đạo)</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6">{result?.officialReason?.trim() || '—'}</p>
            </div>
            <div><p className="text-xs font-medium text-muted-foreground">Hạn nộp</p><p className="mt-1 text-sm leading-6">{criterion.deadline ? formatDate(criterion.deadline) : '—'}</p></div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Bằng chứng</p>
              {files.length ? <ul className="mt-2 space-y-2">{files.map((file) => (
                <li key={file.id} className="flex min-w-0 items-center gap-3 rounded-md border border-border px-3 py-2.5">
                  <FileText className="size-4 shrink-0 text-primary" />
                  <TruncatedText value={file.displayName || file.originalName} className="flex-1 text-sm font-medium" />
                  <span className="shrink-0 text-xs text-muted-foreground">{Math.ceil(file.sizeBytes / 1024)} KB</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => void downloadFile(file.id, file.displayName || file.originalName).catch(() => toast.error('Không thể tải file. Vui lòng thử lại.'))}><Download className="size-4" />Tải về</Button>
                </li>
              ))}</ul> : <p className="mt-1 text-sm text-muted-foreground">Chưa có minh chứng</p>}
            </div>
            {criterion.note && <div><p className="text-xs font-medium text-muted-foreground">Ghi chú</p><p className="mt-1 whitespace-pre-wrap text-sm leading-6">{criterion.note}</p></div>}
          </div>;
        })()}
      </DialogContent>
    </Dialog>

    <ListDialog open={Boolean(evidenceDialog)} onOpenChange={(open) => { if (!open) setEvidenceDialog(null); }} title="Minh chứng đã nộp" description={evidenceDialog?.criterionName} searchable={false} className="sm:max-w-xl" items={(evidenceDialog?.files ?? []).map((file) => ({ id: file.id, label: file.displayName || file.originalName, description: `${Math.ceil(file.sizeBytes / 1024)} KB` }))} emptyText="Tiêu chí này chưa có file minh chứng." renderItem={(item) => { const file = evidenceDialog?.files.find((candidate) => candidate.id === item.id); return <div key={item.id} className="flex min-w-0 items-center gap-3 rounded-md border border-border px-3 py-2.5"><FileText className="size-4 shrink-0 text-primary" /><TruncatedText value={item.label} className="flex-1 text-sm font-medium" /><Button type="button" variant="outline" size="sm" onClick={() => { if (file) void downloadFile(file.id, file.displayName || file.originalName).catch(() => toast.error('Không thể tải file. Vui lòng thử lại.')); }}><Download className="size-4" />Tải về</Button></div>; }} />
  </div>;
}
