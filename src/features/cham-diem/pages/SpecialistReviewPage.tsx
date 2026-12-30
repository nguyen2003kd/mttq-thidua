import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient, useQueries } from '@tanstack/react-query';
import { getGetApiV1CriteriaGroupsQueryKey, getGetApiV1CriteriaGroupsIdQueryKey } from '@/api/endpoints/criteria-groups';
import { getGetApiV1SubmissionsQueryKey, getGetApiV1SubmissionsIdQueryKey, getGetApiV1CriteriaGroupsGroupIdSubmissionsQueryKey } from '@/api/endpoints/submissions';
import { getGetApiV1SubmissionResultsResultIdHistoriesQueryKey, getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey } from '@/api/endpoints/approval';
import { getGetApiV1FilesQueryKey } from '@/api/endpoints/files';
import { apiQueryKey, dataQueryKey, invalidateQueryResources } from '@/api/mutator/query-keys';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsUpDown,
  Columns3,
  Download,
  Edit3,
  Eye,
  FilePlus2,
  FileText,
  History,
  MapPin,
  Paperclip,
  Save,
  Search,
  Send,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button, EmptyState, FilePreviewDialog, FileUpload, FilterDropdown, FilterSelect, FormDialog, PageHeader, PageLoading, PeriodSelect, TableColumnVisibility, TruncatedText, ConfirmDialog } from '@/components/core';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SortableTableHead } from '@/components/core/SortableTableHead';
import { TableSortSelect, type TableSortOption } from '@/components/core/TableSortSelect';
import { sortTableRows, toggleTableSort, type TableSortState } from '@/lib/tableSorting';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { APPROVAL_TABS } from '@/components/layout/approvalTabs';
import { DeadlineExtensionDialog, ForwardingDocumentsDialog, ForwardSubmissionDialog, RevisionRequestDialog } from '@/features/workflow/components';
import { getSpecialistSubmissionPermissions, isRealSubmission, specialistApi, type ScoringRole, type SubmissionApi, type SubmissionResultFile, type SubmissionResultItem, type SubmissionStage } from '@/features/cham-diem/api/specialistApi';
import { getSpecialistGroupProgress } from '@/features/cham-diem/utils/specialistGroupProgress';
import {
  getLocalitySortDirection,
  LOCALITY_SORT_OPTIONS,
  LOCALITY_STATUS_LABELS,
  sortLocalityRows,
  toggleLocalitySort,
  type LocalityOverallStatus,
  type LocalitySortDirection,
  type LocalitySortValue,
} from '@/features/cham-diem/utils/localitySorting';
import { buildScoreEntryUrl, isScoreEntryView } from '@/features/cham-diem/utils/scoreEntryNavigation';
import { filterSubmissionsByStage } from '@/features/cham-diem/utils/submissionStageFilter';
import type { CriteriaGroupApi } from '@/features/admin/api/criteriaGroupsApi';
import { getRevisionNotes, leaderRevisionNotesForResult, resolveHistoryAction, revisionNoteForResult, translateLegacyReason, type RevisionNote, type RevisionRequestStage } from '../revisionNotes';
import { useAuthStore } from '@/store/authStore';
import { usePeriodStore } from '@/store/periodStore';
import { useUIStore } from '@/store/uiStore';
import { clustersApi } from '@/features/admin/api/clustersApi';
import { periodsApi } from '@/features/admin/api/periodsApi';
import {
  localityApi,
  mergeSubmissionCriteria,
  type ApprovalHistoryItem,
  type SubmissionHistoryItem,
  type FileSnapshotItem,
} from '@/features/dia-phuong/api/localityApi';
import { downloadFile, filesApi, getFileBlob, getFilesApiError } from '@/features/files/api/filesApi';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate, formatDateTime, cn } from '@/lib/utils';
import { useDebounce } from '@/hooks/useDebounce';
import { useQueryFilters } from '@/hooks/useQueryFilters';

interface EvidenceFile {
  id: string;
  fileName: string;
  fileSize: string;
  uploadedAt: string;
  fileId: string;
}

interface SpecialistCriteriaItem {
  id: string;
  code: string;
  title: string;
  evidenceFiles: EvidenceFile[];
  /** File đính kèm khi Chuyên viên thêm tiêu chí bổ sung (category = supplementary). */
  supplementaryFiles: EvidenceFile[];
  proposedScore: number;
  proposedBonusScore: number;
  maxProposedScore: number;
  maxProposedBonusScore: number;
  explanation: string;
  officialScore: number | null;
  officialBonusScore: number | null;
  rawOfficialBonusScore: number | null;
  scoreReason: string;
  isAddedBySpecialist?: boolean;
  isDisabled?: boolean;
}

interface SpecialistCriteriaGroup {
  id: string;
  code: string;
  groupName: string;
  description: string;
  periodId: string | null;
  periodName: string | null;
  deadline: string | null;
  createdAt: string;
  maxPoint: number;
  totalProposedScore: number;
  totalProposedBonusScore: number;
  status: 'CHUA_NOP' | 'CHO_CHAM' | 'CHO_DUYET' | 'DA_CHAM' | 'YEU_CAU_SUA';
  hasModificationRequest: boolean;
  modificationNote?: string;
  items: SpecialistCriteriaItem[];
}

function toSpecialistCriteriaGroup(group: CriteriaGroupApi, submission: SubmissionApi | undefined, scoringRole: ScoringRole): SpecialistCriteriaGroup {
  const items: SpecialistCriteriaItem[] = mergeSubmissionCriteria(group.criteria, submission?.results, submission?.id)
    .map((criterion, index) => {
      const result = submission?.results.find((item) => item.criteriaId === criterion.id);
      return {
        id: criterion.id,
        code: `TC_${String(index + 1).padStart(2, '0')}`,
        title: criterion.content,
        evidenceFiles: [],
        supplementaryFiles: [],
        proposedScore: result?.point ?? 0,
        proposedBonusScore: result?.bonusPoint ?? 0,
        maxProposedScore: criterion.maxPoint,
        // Giới hạn điểm thưởng theo kỳ: hồ sơ đã chấm dùng snapshot, hồ sơ mới dùng cấu hình của kỳ.
        maxProposedBonusScore: criterion.type === 'Supplementary' ? 0 : (result?.snapshotMaxBonusPoint ?? group.maxBonusPointPerCriteria),
        explanation: result?.explanation ?? '',
        officialScore: result?.officialPoint ?? result?.point ?? null,
        officialBonusScore: result?.officialBonusPoint ?? result?.bonusPoint ?? null,
        rawOfficialBonusScore: result?.officialBonusPoint ?? null,
        scoreReason: result?.officialReason ?? '',
        isAddedBySpecialist: criterion.type === 'Supplementary',
        isDisabled: criterion.status === 'Deleted' || result?.criteriaStatus === 'Deleted',
      };
    });
  const activeResults = submission?.results.filter((result) => result.criteriaStatus !== 'Deleted') ?? [];

  return {
    id: group.id,
    code: group.name,
    groupName: group.name,
    description: group.content ?? '',
    periodId: group.periodId,
    periodName: group.periodName,
    deadline: group.deadline,
    createdAt: group.createdAt,
    maxPoint: group.maxPoint,
    totalProposedScore: activeResults.reduce((sum, result) => sum + result.point, 0),
    totalProposedBonusScore: activeResults.reduce((sum, result) => sum + result.bonusPoint, 0),
    status: submission ? (STAGE_TO_GROUP_STATUS_BY_ROLE[scoringRole][submission.currentStage] ?? 'CHO_CHAM') : 'CHUA_NOP',
    hasModificationRequest: submission?.currentStage === 'RequiresRevision' || submission?.currentStage === 'ScorerRevisionRequested' || submission?.currentStage === 'ReviewerRevisionRequested',
    items,
  };
}

interface LocalityRow {
  localityId: string;
  localityName: string;
  completedGroupCount: number;
  completionRate: string;
  overallStatus: LocalityOverallStatus;
  hasNewSubmissions: boolean;
  hasNewUpdate: boolean;
  newSubmissionCount?: number;
  hasModificationRequest: boolean;
  submissionIds: string[];
}

interface SpecialistReviewEmbeddedDetail {
  groupNumber: number;
  closeDialog: () => void;
  leaveGuard: { current: ((leave: () => void) => void) | null };
  localityId: string;
  criteriaGroupId: string;
}

interface SpecialistReviewPageProps {
  basePath?: string;
  embeddedDetail?: SpecialistReviewEmbeddedDetail;
}

type SubmissionStageFilter = '' | SubmissionStage | string;
type GroupStatusFilter = '' | SpecialistCriteriaGroup['status'];
type AdminM2SortValue = LocalitySortValue | 'name-asc' | 'name-desc';

const QUICK_STAGE_FILTERS_BY_ROLE: Record<ScoringRole, Array<{ value: SubmissionStageFilter; label: string }>> = {
  SCORER: [
    { value: '', label: 'Tất cả' },
    { value: 'LocalSubmitted', label: 'Chờ chấm' },
    { value: 'ScorerRevisionRequested', label: 'Yêu cầu chỉnh sửa từ Lãnh đạo ban' },
    { value: 'RequiresRevision', label: 'Các yêu cầu ĐP chỉnh sửa' },
    { value: 'ScorerSubmitted,ReviewerApproved,SpecialistApproved', label: 'Đã gửi Lãnh đạo ban' },
  ],
  REVIEWER: [
    { value: '', label: 'Tất cả' },
    { value: 'ScorerSubmitted', label: 'Đang chờ duyệt' },
    { value: 'ReviewerRevisionRequested', label: 'Chờ Lãnh đạo ban chỉnh sửa' },
    { value: 'ReviewerApproved,SpecialistApproved', label: 'Đã duyệt' },
  ],
  SPECIALIST: [
    { value: '', label: 'Tất cả' },
    { value: 'LocalSubmitted', label: 'Chờ chấm' },
    { value: 'ScorerSubmitted', label: 'Đã gửi Lãnh đạo ban' },
    { value: 'ReviewerApproved', label: 'Chờ Chuyên viên phụ trách thi đua khen thưởng' },
    { value: 'RequiresRevision', label: 'Các yêu cầu ĐP chỉnh sửa' },
    { value: 'SpecialistApproved', label: 'Đã duyệt' },
  ],
};

const GROUP_STATUS_FILTER_OPTIONS: Array<{ value: Exclude<GroupStatusFilter, ''>; label: string }> = [
  { value: 'CHUA_NOP', label: 'Chưa nộp' },
  { value: 'CHO_CHAM', label: 'Chờ chấm' },
  { value: 'CHO_DUYET', label: 'Chờ duyệt' },
  { value: 'DA_CHAM', label: 'Đã chấm' },
  { value: 'YEU_CAU_SUA', label: 'Yêu cầu chỉnh sửa' },
];

const GROUP_SORT_OPTIONS = [
  { value: 'createdAt-desc', label: 'Mới nhất' },
  { value: 'name-asc', label: 'Tên A–Z' },
  { value: 'name-desc', label: 'Tên Z–A' },
  { value: 'deadline-asc', label: 'Hạn nộp gần nhất' },
  { value: 'maxPoint-desc', label: 'Điểm tối đa cao nhất' },
  { value: 'proposedScore-desc', label: 'Điểm đề xuất cao nhất' },
  { value: 'proposedScore-asc', label: 'Điểm đề xuất thấp nhất' },
  { value: 'proposedBonus-desc', label: 'Điểm thưởng cao nhất' },
  { value: 'proposedBonus-asc', label: 'Điểm thưởng thấp nhất' },
  { value: 'status-asc', label: 'Trạng thái A–Z' },
  { value: 'status-desc', label: 'Trạng thái Z–A' },
] as const;

const DEFAULT_GROUP_SORT = 'createdAt-desc';

const SPECIALIST_DETAIL_SORT_OPTIONS: TableSortOption[] = [
  { value: 'proposed-desc', label: 'Điểm đề xuất cao nhất', sort: { column: 'proposed', direction: 'desc' } },
  { value: 'official-desc', label: 'Điểm Chuyên viên cao nhất', sort: { column: 'official', direction: 'desc' } },
];

const SPECIALIST_GROUP_COLUMNS = [
  { id: 'group', label: 'Nhóm tiêu chí' },
  { id: 'content', label: 'Nội dung' },
  { id: 'proposed-score', label: 'Điểm đề xuất' },
  { id: 'bonus-score', label: 'Điểm thưởng' },
  { id: 'status', label: 'Trạng thái hồ sơ' },
];

/** Cột bảng danh sách địa phương phiên bản M2 cho ADMIN (khớp Hình 4). */
const ADMIN_M2_LOCALITY_COLUMNS = [
  { id: 'locality', label: 'Tên địa phương', width: '22%', sort: 'name', align: 'text-left' },
  { id: 'completion', label: 'Nhóm tiêu chí đã hoàn thành', width: '23%', sort: 'completion', align: 'text-left' },
  { id: 'status', label: 'Trạng thái hồ sơ', width: '15%', sort: 'status', align: 'text-center' },
  { id: 'new-submissions', label: 'Tiêu chí mới nộp', width: '15%', sort: null, align: 'text-center' },
  { id: 'updates', label: 'Cập nhật mới', width: '12%', sort: null, align: 'text-center' },
  { id: 'actions', label: 'Thao tác', width: '13%', sort: null, align: 'text-right' },
] as const;

type AdminM2ColumnId = (typeof ADMIN_M2_LOCALITY_COLUMNS)[number]['id'];
const ADMIN_M2_OPTIONAL_COLUMNS = ADMIN_M2_LOCALITY_COLUMNS.filter(({ id }) => id !== 'locality' && id !== 'actions');

const ADMIN_M2_SORT_OPTIONS = [
  { value: 'name-asc', label: 'Tên địa phương A → Z' },
  { value: 'name-desc', label: 'Tên địa phương Z → A' },
  ...LOCALITY_SORT_OPTIONS,
];

const ADMIN_M2_FILTERS: Array<{ value: SubmissionStageFilter; label: string }> = [
  { value: '', label: 'Tất cả' },
  { value: 'LocalSubmitted', label: 'Chờ chấm' },
  { value: 'ScorerRevisionRequested', label: 'Yêu cầu chỉnh sửa từ Lãnh đạo ban' },
  { value: 'RequiresRevision', label: 'ĐP yêu cầu chỉnh sửa' },
  { value: 'ScorerSubmitted,ReviewerApproved,SpecialistApproved', label: 'Đã gửi Lãnh đạo ban' },
];

const ADMIN_M2_PENDING_STAGE_FILTERS = new Set(['LocalSubmitted', 'ScorerRevisionRequested', 'RequiresRevision']);

const ADMIN_M2_STATUS_FILTER_OPTIONS: Array<{ value: LocalityOverallStatus; label: string }> = [
  { value: 'CHUA_NOP', label: LOCALITY_STATUS_LABELS.CHUA_NOP },
  { value: 'CHO_DUYET', label: LOCALITY_STATUS_LABELS.CHO_DUYET },
  { value: 'YEU_CAU_SUA', label: LOCALITY_STATUS_LABELS.YEU_CAU_SUA },
  { value: 'DA_DUYET', label: LOCALITY_STATUS_LABELS.DA_DUYET },
  { value: 'CHUA_DEN_LUOT', label: LOCALITY_STATUS_LABELS.CHUA_DEN_LUOT },
];

/** Stage đang chờ xử lý tại từng cấp trên luồng duyệt. */
const ADMIN_M2_FLOW_STAGE_BY_TAB: Record<(typeof APPROVAL_TABS)[number]['value'], SubmissionStage> = {
  'chuyen-vien-cap-2': 'LocalSubmitted',
  'lanh-dao-ban': 'ScorerSubmitted',
  'chuyen-vien-truong': 'ReviewerApproved',
  'lanh-dao': 'SpecialistApproved',
  'hoi-dong': 'LeaderApproved',
  'ban-thuong-truc': 'CouncilApproved',
};

/** Danh sách cột dạng nháp để FilterDropdown chỉ áp dụng sau khi bấm Xác nhận. */
function ColumnVisibilityDraftControl({
  value,
  onChange,
  columns,
}: {
  value: string;
  onChange: (value: string) => void;
  columns: typeof SPECIALIST_GROUP_COLUMNS;
}) {
  const visibleIds = new Set(value ? value.split(',') : []);
  return (
    <div className="border-t border-border pt-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">Cột hiển thị</p>
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
          {visibleIds.size}/{columns.length} cột
        </span>
      </div>
      <div className="flex flex-col gap-0.5">
        {columns.map(({ id, label }) => {
          const checked = visibleIds.has(id);
          return (
            <label key={id} className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-[13px] text-foreground transition-colors hover:bg-muted">
              <Checkbox
                checked={checked}
                disabled={checked && visibleIds.size === 1}
                onCheckedChange={(nextChecked) => {
                  const next = new Set(visibleIds);
                  if (nextChecked) next.add(id);
                  else next.delete(id);
                  onChange(Array.from(next).join(','));
                }}
              />
              <span className="min-w-0 flex-1 truncate">{label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function getGroupStatusFilterLabel(status: GroupStatusFilter) {
  return GROUP_STATUS_FILTER_OPTIONS.find((option) => option.value === status)?.label ?? '';
}

async function listEverySubmission(stage: SubmissionStageFilter, includeUnsubmitted: boolean, periodId?: string) {
  const firstPage = await specialistApi.listAllSubmissions({
    stage: stage || undefined,
    includeUnsubmitted: includeUnsubmitted || undefined,
    periodId: periodId || undefined,
    page: 1,
    pageSize: 100,
    sortBy: 'createdAt',
    sortOrder: 'desc',
  });
  const pageCount = Math.ceil(firstPage.total / firstPage.pageSize);
  if (pageCount <= 1) return firstPage;

  const remainingPages = await Promise.all(
    Array.from({ length: pageCount - 1 }, (_, index) => specialistApi.listAllSubmissions({
      stage: stage || undefined,
      includeUnsubmitted: includeUnsubmitted || undefined,
      periodId: periodId || undefined,
      page: index + 2,
      pageSize: 100,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    })),
  );

  return { ...firstPage, items: [firstPage.items, ...remainingPages.flatMap((page) => page.items)].flat() };
}

/** Trang chi tiết chỉ cần submissions của đúng nhóm tiêu chí, không tải toàn hệ thống. */
async function listEverySubmissionByGroup(groupId: string) {
  const firstPage = await specialistApi.listSubmissionsByGroup(groupId, {
    page: 1,
    pageSize: 100,
    sortBy: 'createdAt',
    sortOrder: 'desc',
  });
  const pageCount = Math.ceil(firstPage.total / firstPage.pageSize);
  if (pageCount <= 1) return firstPage;

  const remainingPages = await Promise.all(
    Array.from({ length: pageCount - 1 }, (_, index) => specialistApi.listSubmissionsByGroup(groupId, {
      page: index + 2,
      pageSize: 100,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    })),
  );
  return { ...firstPage, items: [firstPage.items, ...remainingPages.flatMap((page) => page.items)].flat() };
}

/** URL dùng mã số (vd. 26122), trong khi một số response trả `loc-26122`. */
function getSubmissionLocalityCode(submission: SubmissionApi) {
  const rawCode = submission.createdByWardCode ?? submission.createdBy ?? 'unknown';
  return rawCode.replace(/^loc-/i, '');
}

/** Stage → trạng thái hồ sơ, theo role — "đã duyệt" nghĩa là đã qua tay của role đó. */
const STAGE_TO_STATUS_BY_ROLE: Record<ScoringRole, Record<string, LocalityRow['overallStatus']>> = {
  SCORER: {
    LocalSubmitted: 'CHO_DUYET',
    ScorerSubmitted: 'DA_DUYET',
    ReviewerApproved: 'DA_DUYET',
    SpecialistApproved: 'DA_DUYET',
    LeaderApproved: 'DA_DUYET',
    CouncilApproved: 'DA_DUYET',
    CommitteeFinalized: 'DA_DUYET',
    RequiresRevision: 'YEU_CAU_SUA',
    ScorerRevisionRequested: 'YEU_CAU_SUA',
    ReviewerRevisionRequested: 'CHUA_DEN_LUOT',
  },
  REVIEWER: {
    LocalSubmitted: 'CHUA_DEN_LUOT',
    ScorerSubmitted: 'CHO_DUYET',
    ReviewerApproved: 'DA_DUYET',
    SpecialistApproved: 'DA_DUYET',
    LeaderApproved: 'DA_DUYET',
    CouncilApproved: 'DA_DUYET',
    CommitteeFinalized: 'DA_DUYET',
    RequiresRevision: 'YEU_CAU_SUA',
    ScorerRevisionRequested: 'YEU_CAU_SUA',
    ReviewerRevisionRequested: 'CHO_DUYET',
  },
  SPECIALIST: {
    LocalSubmitted: 'CHUA_DEN_LUOT',
    ScorerSubmitted: 'CHUA_DEN_LUOT',
    ReviewerApproved: 'CHO_DUYET',
    SpecialistApproved: 'DA_DUYET',
    LeaderApproved: 'DA_DUYET',
    CouncilApproved: 'DA_DUYET',
    CommitteeFinalized: 'DA_DUYET',
    RequiresRevision: 'YEU_CAU_SUA',
    ScorerRevisionRequested: 'CHUA_DEN_LUOT',
    ReviewerRevisionRequested: 'CHUA_DEN_LUOT',
  },
};

/** Stage → trạng thái nhóm tiêu chí, theo role — "đã chấm" nghĩa là đã qua bước xử lý của role đó. */
const STAGE_TO_GROUP_STATUS_BY_ROLE: Record<ScoringRole, Record<string, SpecialistCriteriaGroup['status']>> = {
  SCORER: {
    Draft: 'CHUA_NOP',
    LocalSubmitted: 'CHO_CHAM',
    ScorerSubmitted: 'DA_CHAM',
    ReviewerApproved: 'DA_CHAM',
    SpecialistApproved: 'DA_CHAM',
    LeaderApproved: 'DA_CHAM',
    CouncilApproved: 'DA_CHAM',
    CommitteeFinalized: 'DA_CHAM',
    RequiresRevision: 'YEU_CAU_SUA',
    ScorerRevisionRequested: 'YEU_CAU_SUA',
    ReviewerRevisionRequested: 'DA_CHAM',
  },
  REVIEWER: {
    Draft: 'CHUA_NOP',
    LocalSubmitted: 'CHO_CHAM',
    ScorerSubmitted: 'CHO_DUYET',
    ReviewerApproved: 'DA_CHAM',
    SpecialistApproved: 'DA_CHAM',
    LeaderApproved: 'DA_CHAM',
    CouncilApproved: 'DA_CHAM',
    CommitteeFinalized: 'DA_CHAM',
    RequiresRevision: 'YEU_CAU_SUA',
    ScorerRevisionRequested: 'YEU_CAU_SUA',
    ReviewerRevisionRequested: 'CHO_DUYET',
  },
  SPECIALIST: {
    Draft: 'CHUA_NOP',
    LocalSubmitted: 'CHO_CHAM',
    ScorerSubmitted: 'CHO_DUYET',
    ReviewerApproved: 'CHO_DUYET',
    SpecialistApproved: 'DA_CHAM',
    LeaderApproved: 'DA_CHAM',
    CouncilApproved: 'DA_CHAM',
    CommitteeFinalized: 'DA_CHAM',
    RequiresRevision: 'YEU_CAU_SUA',
    ScorerRevisionRequested: 'CHO_CHAM',
    ReviewerRevisionRequested: 'CHO_DUYET',
  },
};

const MAX_FILE_SIZE = 20 * 1024 * 1024;

const supplementarySchema = z.object({
  name: z.string().trim().min(1, 'Vui lòng nhập tên tiêu chí bổ sung.'),
  reason: z.string().trim().min(1, 'Vui lòng nhập lý do bổ sung.'),
  file: z.instanceof(File).nullable().refine((file) => !file || file.size <= MAX_FILE_SIZE, 'File đính kèm không được vượt quá 20MB.'),
});

type SupplementaryForm = z.infer<typeof supplementarySchema>;

const scoreEditSchema = z.object({
  score: z.coerce.number({ invalid_type_error: 'Vui lòng nhập điểm chấm.' }).min(0, 'Điểm chấm không được nhỏ hơn 0.'),
  // Giới hạn trên của điểm thưởng theo từng tiêu chí (từ cấu hình kỳ) được kiểm tra trong submit handler.
  bonusScore: z.coerce.number({ invalid_type_error: 'Vui lòng nhập điểm thưởng.' }).min(0, 'Điểm thưởng không được nhỏ hơn 0.'),
  reason: z.string().trim(),
});

type ScoreEditForm = z.infer<typeof scoreEditSchema>;

// function createScoreSchema(item: SpecialistCriteriaItem) {
//   return z.object({
//     score: z.coerce
//       .number({ invalid_type_error: 'Vui lòng nhập điểm chấm.' })
//       .min(0, 'Điểm chấm không được nhỏ hơn 0.')
//       .max(item.maxProposedScore, `Điểm chấm không được vượt quá ${item.maxProposedScore}.`),
//     bonusScore: z.coerce
//       .number({ invalid_type_error: 'Vui lòng nhập điểm thưởng.' })
//       .min(0, 'Điểm thưởng không được nhỏ hơn 0.')
//       .max(item.maxProposedBonusScore, `Điểm thưởng không được vượt quá ${item.maxProposedBonusScore}.`),
//     // scoreReason: z.string().trim(),
//   });
//   // }).superRefine((value, context) => {
//   //   const scoreChanged = value.score !== item.proposedScore || value.bonusScore !== item.proposedBonusScore;
//   //   if (scoreChanged && !value.scoreReason) {
//   //     context.addIssue({
//   //       code: z.ZodIssueCode.custom,
//   //       message: 'Vui lòng nhập lý do khi điểm chấm khác điểm địa phương đề xuất.',
//   //       path: ['scoreReason'],
//   //     });
//   //   }
//   // });
// }
//
// type ScoreForm = {
//   score: number;
//   bonusScore: number;
//   // scoreReason: string;
// };

function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const HISTORY_ACTION_LABELS: Record<string, string> = {
  RequestRevision: 'Yêu cầu chỉnh sửa',
  UpdateScore: 'Cập nhật điểm',
  Approve: 'Duyệt hồ sơ',
  ResubmitAfterRevision: 'Nộp lại sau chỉnh sửa',
  AddSupplementaryCriteria: 'Thêm tiêu chí bổ sung',
  Finalize: 'Công bố kết quả',
};

// stageLevel = stage hồ sơ đang ở khi hành động diễn ra → suy ra cấp thao tác
const STAGE_ACTOR_LABELS: Record<string, string> = {
  Draft: 'Địa phương',
  RequiresRevision: 'Chuyên viên phụ trách thi đua khen thưởng',
  LocalSubmitted: 'Chuyên viên phụ trách thi đua khen thưởng',
  ScorerSubmitted: 'Lãnh đạo ban',
  ReviewerApproved: 'Chuyên viên phụ trách thi đua khen thưởng',
  SpecialistApproved: 'Lãnh đạo ban',
  LeaderApproved: 'Hội đồng thi đua',
  CouncilApproved: 'Ban thường trực',
  CommitteeFinalized: 'Ban thường trực',
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  Pending: 'Chờ chấm',
  Accepted: 'Đã chấp nhận',
  RequiresRevision: 'Yêu cầu chỉnh sửa',
};

function formatReviewStatus(status: string | null) {
  if (!status) return '—';
  return REVIEW_STATUS_LABELS[status] ?? status;
}

/** Lấy yêu cầu chỉnh sửa mới nhất theo cấp xử lý của hồ sơ. */
function getLatestRevisionNote(histories: ApprovalHistoryItem[], stageLevel: RevisionRequestStage): RevisionNote | null {
  return getRevisionNotes(histories, [stageLevel])[0] ?? null;
}

/** Ghi chú yêu cầu chỉnh sửa kèm tệp đính kèm (nếu có). */
function RevisionNoteView({ note, reasonClassName = 'text-sm leading-5 text-muted-foreground', onPreview }: { note: RevisionNote | null; reasonClassName?: string; onPreview: (file: SubmissionResultFile) => void }) {
  return (
    <div className="space-y-1.5">
      <TruncatedText as="p" value={note?.reason ?? null} maxLines={3} className={reasonClassName} />
      {note && note.files.length > 0 && (
        <div className="flex flex-wrap justify-center gap-1.5">
          {note.files.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={(event) => { event.stopPropagation(); onPreview(file); }}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-info/30 bg-background px-1.5 py-0.5 text-xs text-info-foreground transition-colors hover:bg-info/10 hover:text-info-foreground dark:text-info"
              title={`Xem ${file.displayName ?? file.originalName}`}
            >
              <Eye className="h-3 w-3 shrink-0" />
              <span className="truncate">{file.displayName ?? file.originalName}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RevisionNotesView({ notes, reasonClassName = 'text-sm leading-5 text-muted-foreground', onPreview }: { notes: RevisionNote[]; reasonClassName?: string; onPreview: (file: SubmissionResultFile) => void }) {
  if (notes.length === 0) return <RevisionNoteView note={null} reasonClassName={reasonClassName} onPreview={onPreview} />;
  return (
    <div className="space-y-3">
      {notes.map((note, index) => <RevisionNoteView key={`${note.createdAt}-${index}`} note={note} reasonClassName={reasonClassName} onPreview={onPreview} />)}
    </div>
  );
}

function parseFileSnapshot(oldFiles: string | null): FileSnapshotItem[] {
  if (!oldFiles) return [];
  try {
    return JSON.parse(oldFiles) as FileSnapshotItem[];
  } catch {
    return [];
  }
}

function SnapshotField({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="min-w-0 px-3 py-2.5">
      <span className="block text-xs leading-5 text-muted-foreground">{label}</span>
      <span className="mt-0.5 block text-sm font-semibold tabular-nums text-foreground">{value ?? '—'}</span>
    </div>
  );
}

function SubmissionHistoryEntry({ item, currentPoint, currentBonusPoint, currentExplanation }: {
  item: SubmissionHistoryItem;
  currentPoint: number;
  currentBonusPoint: number;
  currentExplanation: string | null;
}) {
  const files = parseFileSnapshot(item.oldFiles);
  const resolvedAction = resolveHistoryAction(item.action, item.rejectReason);
  const actionLabel = HISTORY_ACTION_LABELS[resolvedAction] ?? item.action ?? 'Không xác định';
  const rejectReason = translateLegacyReason(item.rejectReason);
  const pointChanged = item.oldPoint !== currentPoint;
  const bonusChanged = item.oldBonusPoint !== currentBonusPoint;
  const explanationChanged = (item.oldExplanation ?? '') !== (currentExplanation ?? '');

  return (
    <article className="relative border-l-2 border-border pb-5 pl-5 last:pb-0">
      <span className={cn(
        'absolute -left-[7px] top-1.5 size-3 rounded-full border-2 border-background',
        resolvedAction === 'RequestRevision' && 'bg-warning',
        resolvedAction === 'UpdateScore' && 'bg-muted-foreground',
        resolvedAction === 'Approve' && 'bg-success',
        resolvedAction === 'ResubmitAfterRevision' && 'bg-info',
        resolvedAction === 'AddSupplementaryCriteria' && 'bg-primary',
        !resolvedAction && 'bg-muted-foreground',
      )} />
      <div className="space-y-3 rounded-md border border-border bg-muted/15 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
          <span className={cn(
            'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold',
            resolvedAction === 'RequestRevision' && 'bg-destructive/10 text-destructive',
            resolvedAction === 'UpdateScore' && 'bg-info/10 text-info',
            resolvedAction === 'Approve' && 'bg-success/10 text-success',
            resolvedAction === 'ResubmitAfterRevision' && 'bg-info/10 text-info',
            resolvedAction === 'AddSupplementaryCriteria' && 'bg-primary/10 text-primary',
            !resolvedAction && 'bg-muted text-muted-foreground',
          )}>
            {actionLabel}
          </span>
          <span className="text-sm font-medium text-muted-foreground">Lần {item.revisionRound}</span>
          </div>
          <time className="text-xs font-medium text-muted-foreground">{formatDateTime(item.createdAt)}</time>
        </div>

        {rejectReason && (
          <div className="rounded-md border-l-4 border-warning bg-warning/10 px-3 py-2 text-sm leading-6 text-foreground">
            <span className="font-semibold">Lý do: </span>{rejectReason}
          </div>
        )}

        <div className="grid overflow-hidden rounded-md border border-border bg-background sm:grid-cols-2 xl:grid-cols-5 [&>*]:border-b [&>*]:border-border sm:[&>*]:border-r xl:[&>*]:border-b-0">
          <SnapshotField label="Điểm tự đánh giá cũ" value={item.oldPoint} />
          <SnapshotField label="Điểm thưởng cũ" value={item.oldBonusPoint} />
          <SnapshotField label="Điểm chuyên viên cũ" value={item.oldOfficialPoint} />
          <SnapshotField label="Điểm thưởng CV cũ" value={item.oldOfficialBonusPoint} />
          <SnapshotField label="Trạng thái cũ" value={formatReviewStatus(item.oldReviewStatus)} />
        </div>

        {(pointChanged || bonusChanged || explanationChanged) && (
        <div className="flex flex-wrap gap-2 text-xs font-medium">
          {pointChanged && (
            <span className="rounded-md bg-warning/10 px-2 py-0.5 text-warning-foreground">
              Điểm: {item.oldPoint} → {currentPoint}
            </span>
          )}
          {bonusChanged && (
            <span className="rounded-md bg-warning/10 px-2 py-0.5 text-warning-foreground">
              Điểm thưởng: {item.oldBonusPoint} → {currentBonusPoint}
            </span>
          )}
          {explanationChanged && (
            <span className="rounded-md bg-info/10 px-2 py-0.5 text-info">
              Diễn giải đã thay đổi
            </span>
          )}
        </div>
        )}

        {item.oldExplanation && (
        <div className="text-sm leading-6">
          <span className="font-medium text-muted-foreground">Diễn giải trước đó: </span>
          <span className="text-foreground">{item.oldExplanation}</span>
        </div>
        )}

        {files.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Paperclip className="size-4 text-primary" />
            File đính kèm cũ ({files.length})
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-md border border-border bg-background">
            {files.map((f) => (
              <div key={f.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-medium">{f.displayName ?? f.originalName}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(f.sizeBytes)}</span>
              </div>
            ))}
          </div>
        </div>
        )}
      </div>
    </article>
  );
}

function CriterionHistoryPanel({
  resultId,
  currentPoint,
  currentBonusPoint,
  currentExplanation,
}: {
  resultId?: string;
  currentPoint: number;
  currentBonusPoint: number;
  currentExplanation: string | null;
}) {
  const historiesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionResultsResultIdHistoriesQueryKey(resultId ?? ''), { page: 1, pageSize: 100 }),
    queryFn: () => localityApi.listResultHistories(resultId!, { page: 1, pageSize: 100 }),
    enabled: Boolean(resultId),
  });
  const histories = historiesQuery.data?.items ?? [];

  if (!resultId) return null;

  return (
    <div className="rounded-md border border-border bg-background p-4 sm:p-5" onClick={(event) => event.stopPropagation()}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
            <History className="size-4" />
          </span>
          <div>
            <p className="text-sm font-semibold text-foreground">Lịch sử của tiêu chí này</p>
            <p className="text-xs text-muted-foreground">Mới nhất hiển thị trước</p>
          </div>
        </div>
        {!historiesQuery.isLoading && <Badge variant="secondary">{histories.length} lần cập nhật</Badge>}
      </div>
      {historiesQuery.isLoading ? (
        <div className="space-y-3" aria-label="Đang tải lịch sử tiêu chí">
          <div className="h-20 animate-pulse rounded-md bg-muted" />
          <div className="h-20 animate-pulse rounded-md bg-muted/70" />
        </div>
      ) : historiesQuery.isError ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          Không tải được lịch sử. Vui lòng đóng và mở lại để thử lại.
        </div>
      ) : histories.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm leading-6 text-muted-foreground">
          Tiêu chí này chưa có lần cập nhật hoặc yêu cầu chỉnh sửa nào.
        </div>
      ) : (
        <div className="space-y-3">
          {histories
            .slice()
            .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
            .map((history) => (
              <SubmissionHistoryEntry
                key={history.id}
                item={history}
                currentPoint={currentPoint}
                currentBonusPoint={currentBonusPoint}
                currentExplanation={currentExplanation}
              />
            ))}
        </div>
      )}
    </div>
  );
}

function OfficialScoreRevisionDialog({
  open,
  onOpenChange,
  result,
  criterionLabel,
  onPreviewFile,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  result: SubmissionResultItem | null;
  criterionLabel: string;
  onPreviewFile: (file: { id: string; originalName: string }) => void;
}) {
  const scoreUpdateFilesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1FilesQueryKey(), 'score-revisions', result?.id),
    queryFn: async () => {
      const [scoreUpdate, leaderScoring] = await Promise.all([
        filesApi.list({
          entityType: 'SubmissionResult',
          entityId: result!.id,
          category: 'score-update',
          page: 1,
          pageSize: 100,
        }),
        filesApi.list({
          entityType: 'SubmissionResult',
          entityId: result!.id,
          category: 'LeaderScoring',
          page: 1,
          pageSize: 100,
        }),
      ]);
      return { items: [...scoreUpdate.items, ...leaderScoring.items].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)) };
    },
    enabled: open && Boolean(result?.id),
  });

  if (!result) return null;

  const scoreUpdateFiles = scoreUpdateFilesQuery.data?.items ?? [];
  const formatOfficialScore = (value: number | null, maximum: number) => (
    <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
      {value ?? '—'}<span className="ml-1 text-sm font-normal text-muted-foreground">/ {maximum}</span>
    </p>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Điểm đã sửa</DialogTitle>
          <DialogDescription>Xem điểm, lý do và tệp đính kèm của lần điều chỉnh cho tiêu chí này.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <div className="rounded-md border border-border bg-muted/20 px-4 py-3">
            <p className="text-xs font-medium text-muted-foreground">Tiêu chí con</p>
            <p className="mt-1 text-sm font-semibold leading-6 text-foreground">{criterionLabel}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-border bg-background px-4 py-3">
              <p className="text-xs font-medium text-muted-foreground">Điểm chuyên viên chấm</p>
              {formatOfficialScore(result.officialPoint, result.snapshotMaxPoint)}
            </div>
            <div className="rounded-md border border-border bg-background px-4 py-3">
              <p className="text-xs font-medium text-muted-foreground">Điểm thưởng chuyên viên</p>
              {formatOfficialScore(result.officialBonusPoint, result.snapshotMaxBonusPoint)}
            </div>
          </div>

          <div>
            <p className="text-sm font-medium text-foreground">Lý do sửa điểm</p>
            <p className="mt-2 whitespace-pre-wrap rounded-md border-l-2 border-primary bg-muted/20 px-3 py-2.5 text-sm leading-6 text-foreground">{result.officialReason}</p>
          </div>

          <div>
            <p className="text-sm font-medium text-foreground">Tệp đính kèm</p>
            <p className="mt-1 text-xs text-muted-foreground">Chỉ hiển thị tệp đính kèm khi sửa điểm.</p>
            {scoreUpdateFilesQuery.isLoading ? (
              <div className="mt-3 h-16 animate-pulse rounded-md bg-muted" />
            ) : scoreUpdateFilesQuery.isError ? (
              <p className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                Không tải được tệp đính kèm. Vui lòng thử lại.
              </p>
            ) : scoreUpdateFiles.length === 0 ? (
              <p className="mt-3 rounded-md border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
                Không có tệp đính kèm cho lần sửa điểm này.
              </p>
            ) : (
              <div className="mt-3 divide-y rounded-md border border-border">
                {scoreUpdateFiles.map((file) => {
                  const fileName = file.displayName || file.originalName;
                  return (
                    <div key={file.id} className="flex items-center gap-3 px-3 py-2.5">
                      <FileText className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="min-w-0 flex-1 break-all text-sm font-medium text-foreground">{fileName}</span>
                      <Button type="button" variant="outline" size="sm" onClick={() => onPreviewFile({ id: file.id, originalName: fileName })}>
                        <Eye className="size-4" />
                        Xem
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => { void downloadFile(file.id, fileName); }}>
                        <Download className="size-4" />
                        Tải về
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Đóng</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RevisionHistorySection({
  submissionId,
  results,
}: {
  submissionId: string;
  results: Array<{ id: string; criteriaId: string; criteriaContent: string | null; point: number; bonusPoint: number; explanation: string | null }>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [previewFile, setPreviewFile] = useState<{ id: string; originalName: string } | null>(null);
  const approvalHistoriesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey(submissionId), { page: 1, pageSize: 100 }),
    queryFn: () => localityApi.listApprovalHistories(submissionId, { page: 1, pageSize: 100 }),
    enabled: Boolean(submissionId),
  });
  const approvalHistories = approvalHistoriesQuery.data?.items ?? [];
  const resultHistoriesQueries = useQueries({
    queries: results.map((result) => ({
      queryKey: dataQueryKey(getGetApiV1SubmissionResultsResultIdHistoriesQueryKey(result.id), { page: 1, pageSize: 100 }),
      queryFn: () => localityApi.listResultHistories(result.id, { page: 1, pageSize: 100 }),
      enabled: expanded,
    })),
  });

  return (
    <Card className="overflow-hidden border-border border-t-2 border-t-primary shadow-none">
      <CardContent className="p-0">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="flex w-full items-center justify-between gap-4 px-4 py-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
        >
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <History className="size-5" />
            </span>
            <div>
              <h3 className="text-base font-semibold">Lịch sử các lần nộp</h3>
              <p className="mt-0.5 text-sm text-muted-foreground">Theo dõi các lần gửi và xử lý hồ sơ.</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="secondary">{approvalHistories.length} sự kiện</Badge>
            {expanded ? <ChevronDown className="size-5 text-muted-foreground" /> : <ChevronRight className="size-5 text-muted-foreground" />}
          </div>
        </button>

        {expanded && (
          <div className="border-t border-border px-4 py-5 sm:px-5">
            <div className="mb-3">
              <h4 className="text-sm font-semibold text-foreground">Quá trình xử lý hồ sơ</h4>
              <p className="mt-1 text-sm text-muted-foreground">Các thao tác chung của hồ sơ theo thứ tự mới nhất.</p>
            </div>
            {approvalHistoriesQuery.isLoading ? (
              <p className="text-sm text-muted-foreground">Đang tải lịch sử hồ sơ…</p>
            ) : approvalHistories.length === 0 ? (
              <p className="text-sm text-muted-foreground">Hồ sơ này chưa có hoạt động xử lý nào.</p>
            ) : (
              <div className="space-y-2">
                {approvalHistories
                  .slice()
                  .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
                  .map((history: ApprovalHistoryItem) => {
                    const action = resolveHistoryAction(history.action, history.reason);
                    const reason = translateLegacyReason(history.reason);
                    return (
                      <div key={history.id} className="flex flex-col gap-2 border-l-2 border-border py-1 pl-4 text-sm sm:flex-row sm:items-start">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-foreground">{STAGE_ACTOR_LABELS[history.stageLevel] ?? 'Người dùng'} đã {HISTORY_ACTION_LABELS[action] ?? history.action ?? 'thực hiện thao tác'}</p>
                          {reason && <p className="mt-1 leading-6 text-muted-foreground">Lý do: {reason}</p>}
                          {(history.files ?? []).length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {history.files.map((file) => (
                                <button
                                  key={file.id}
                                  type="button"
                                  onClick={() => setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName })}
                                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-info/30 bg-background px-1.5 py-0.5 text-xs text-info-foreground transition-colors hover:bg-info/10 hover:text-info-foreground dark:text-info"
                                >
                                  <FileText className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{file.displayName ?? file.originalName}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <time className="shrink-0 text-xs font-medium text-muted-foreground">{formatDateTime(history.createdAt)}</time>
                      </div>
                    );
                  })}
              </div>
            )}

            <div className="mt-6 border-t border-border pt-5">
              <h4 className="text-sm font-semibold text-foreground">Chi tiết theo từng tiêu chí</h4>
              <p className="mt-1 text-sm text-muted-foreground">Mỗi mục cho biết đầy đủ các lần điểm, diễn giải hoặc minh chứng được cập nhật.</p>
              <div className="mt-4 divide-y divide-border border-y border-border">
                {results.map((result, index) => {
                  const histories = resultHistoriesQueries[index]?.data?.items ?? [];
                  return (
                    <section key={result.id} className="py-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="max-w-4xl text-sm font-semibold leading-6 text-foreground">{result.criteriaContent ?? result.criteriaId}</p>
                        {!resultHistoriesQueries[index]?.isLoading && <Badge variant="secondary">{histories.length} lần</Badge>}
                      </div>
                      {resultHistoriesQueries[index]?.isLoading ? (
                        <p className="mt-2 text-sm text-muted-foreground">Đang tải lịch sử tiêu chí…</p>
                      ) : histories.length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">Chưa có lần cập nhật nào.</p>
                      ) : (
                        <div className="mt-4 space-y-3">
                          {histories
                            .slice()
                            .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
                            .map((history) => (
                              <SubmissionHistoryEntry
                                key={history.id}
                                item={history}
                                currentPoint={result.point}
                                currentBonusPoint={result.bonusPoint}
                                currentExplanation={result.explanation}
                              />
                            ))}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardContent>
      <FilePreviewDialog file={previewFile} onOpenChange={(open) => { if (!open) setPreviewFile(null); }} />
    </Card>
  );
}

function toEvidenceFiles(files: SubmissionResultFile[] | undefined, category?: 'evidence' | 'supplementary'): EvidenceFile[] {
  return (files ?? [])
    .filter((file) => !category || file.category?.toLowerCase() === category)
    .map((file) => ({
    id: file.id,
    fileName: file.displayName || file.originalName,
    fileSize: formatFileSize(file.sizeBytes),
    uploadedAt: file.createdAt,
    fileId: file.id,
  }));
}

function SupplementaryDialog({
  open,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (value: SupplementaryForm) => Promise<boolean>;
}) {
  const form = useForm<SupplementaryForm>({
    resolver: zodResolver(supplementarySchema),
    defaultValues: { name: '', reason: '', file: null },
  });
  const selectedFile = form.watch('file');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) form.reset({ name: '', reason: '', file: null });
  }, [form, open]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Thêm tiêu chí bổ sung"
      description="Bổ sung tiêu chí phát sinh trong quá trình thẩm định hồ sơ."
      onSubmit={form.handleSubmit(async (value) => {
        setSaving(true);
        try {
          if (await onSave(value)) onOpenChange(false);
        } finally {
          setSaving(false);
        }
      })}
      submitLabel={saving ? 'Đang lưu…' : 'Lưu'}
      submitDisabled={saving}
      cancelLabel="Đóng"
      size="max-w-3xl sm:max-w-3xl"
    >
      <div className="space-y-1.5">
        <Label htmlFor="supplementary-name">Tên tiêu chí bổ sung <span className="text-destructive">★</span></Label>
        <Input id="supplementary-name" {...form.register('name')} placeholder="Nhập tên tiêu chí bổ sung" />
        {form.formState.errors.name && <p role="alert" className="text-xs font-medium text-destructive">{form.formState.errors.name.message}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="supplementary-reason">Lý do bổ sung <span className="text-destructive">★</span></Label>
        <Textarea id="supplementary-reason" rows={3} {...form.register('reason')} placeholder="Nhập lý do cần bổ sung tiêu chí" />
        {form.formState.errors.reason && <p className="text-xs text-destructive">{form.formState.errors.reason.message}</p>}
      </div>
      <div className="space-y-1.5">
        <Label>File đính kèm</Label>
        <FileUpload
          value={selectedFile ? [selectedFile] : []}
          onChange={(files) => form.setValue('file', files[0] ?? null, { shouldValidate: true })}
          multiple={false}
          maxSizeMb={20}
          error={form.formState.errors.file?.message}
        />
      </div>
    </FormDialog>
  );
}

// function ScoreDialog({
//   item,
//   open,
//   onOpenChange,
//   onSave,
// }: {
//   item: SpecialistCriteriaItem | undefined;
//   open: boolean;
//   onOpenChange: (open: boolean) => void;
//   onSave: (values: ScoreForm) => void;
// }) {
//   const schema = useMemo(() => createScoreSchema(item ?? {
//     id: '', code: '', title: '', evidenceFiles: [], proposedScore: 0, proposedBonusScore: 0,
//     maxProposedScore: 0, maxProposedBonusScore: 0, explanation: '', officialScore: null,
//     officialBonusScore: null, scoreReason: '',
//   }), [item]);
//   const form = useForm<ScoreForm>({
//     resolver: zodResolver(schema),
//     defaultValues: { score: 0, bonusScore: 0 /*, scoreReason: '' */ },
//   });
//
//   useEffect(() => {
//     if (!open || !item) return;
//     form.reset({
//       score: item.officialScore ?? item.proposedScore,
//       bonusScore: item.officialBonusScore ?? item.proposedBonusScore,
//       // scoreReason: item.scoreReason,
//     });
//   }, [form, item, open]);
//
//   if (!item) return null;
//
//   const isEditing = item.officialScore !== null || item.officialBonusScore !== null;
//
//   return (
//     <FormDialog
//       open={open}
//       onOpenChange={onOpenChange}
//       title={isEditing ? 'Sửa điểm chấm' : 'Chấm điểm'}
//       description={item.title}
//       onSubmit={form.handleSubmit((values) => {
//         onSave(values);
//         onOpenChange(false);
//       })}
//       submitLabel="Lưu điểm"
//       cancelLabel="Đóng"
//     >
//       <div className="rounded-md border border-border bg-muted/40 p-4 text-sm">
//         <p className="text-xs font-medium text-muted-foreground">Địa phương đề xuất</p>
//         <div className="mt-2 grid grid-cols-2 gap-3">
//           <div><span className="text-xs text-muted-foreground">Điểm</span><p className="mt-0.5 font-semibold tabular-nums">{item.proposedScore} <span className="font-normal text-muted-foreground">/ {item.maxProposedScore}</span></p></div>
//           <div><span className="text-xs text-muted-foreground">Điểm thưởng</span><p className="mt-0.5 font-semibold tabular-nums">{item.proposedBonusScore} <span className="font-normal text-muted-foreground">/ {item.maxProposedBonusScore}</span></p></div>
//         </div>
//       </div>
//       <div className="grid gap-5 sm:grid-cols-2">
//         <div className="space-y-1.5">
//           <Label htmlFor="specialist-score">Điểm <span className="text-destructive">★</span></Label>
//           <Input id="specialist-score" type="number" min={0} max={item.maxProposedScore} step="0.25" className="text-right tabular-nums" {...form.register('score', { valueAsNumber: true })} />
//           {form.formState.errors.score && <p className="text-xs text-destructive">{form.formState.errors.score.message}</p>}
//         </div>
//         <div className="space-y-1.5">
//           <Label htmlFor="specialist-bonus-score">Điểm thưởng <span className="text-destructive">★</span></Label>
//           <Input id="specialist-bonus-score" type="number" min={0} max={item.maxProposedBonusScore} step="0.25" className="text-right tabular-nums" {...form.register('bonusScore', { valueAsNumber: true })} />
//           {form.formState.errors.bonusScore && <p className="text-xs text-destructive">{form.formState.errors.bonusScore.message}</p>}
//         </div>
//       </div>
//       {/* <div className="space-y-1.5">
//         <Label htmlFor="specialist-score-reason">Lý do sửa điểm <span className="text-muted-foreground">(bắt buộc nếu khác điểm đề xuất)</span></Label>
//         <Textarea id="specialist-score-reason" rows={3} className="resize-y" placeholder="Ví dụ: Đối chiếu minh chứng thực tế, điều chỉnh điểm phù hợp." {...form.register('scoreReason')} />
//         {form.formState.errors.scoreReason && <p className="text-xs text-destructive">{form.formState.errors.scoreReason.message}</p>}
//       </div> */}
//     </FormDialog>
//   );
// }

function OverallStatusBadge({ status }: { status: LocalityRow['overallStatus'] }) {
  if (status === 'CHUA_NOP' || status === 'CHUA_DEN_LUOT') return <Badge variant="outline" className="text-muted-foreground">{LOCALITY_STATUS_LABELS[status]}</Badge>;
  if (status === 'DA_DUYET') return <Badge variant="success">{LOCALITY_STATUS_LABELS[status]}</Badge>;
  if (status === 'YEU_CAU_SUA') return <Badge variant="warning">{LOCALITY_STATUS_LABELS[status]}</Badge>;
  return <Badge className="border border-accent/40 bg-accent/20 text-foreground">{LOCALITY_STATUS_LABELS[status]}</Badge>;
}

function LocalitySortIcon({ direction }: { direction: LocalitySortDirection | undefined }) {
  if (direction === 'asc') return <ChevronUp aria-hidden="true" className="size-3.5 shrink-0" />;
  if (direction === 'desc') return <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />;
  return <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-primary-foreground/60" />;
}

function getGroupStatusLabel(status: SpecialistCriteriaGroup['status'], role: ScoringRole, stage?: SubmissionStage | null) {
  if (role === 'SPECIALIST' && stage === 'LocalSubmitted') return 'Chờ Chuyên viên cấp 2';
  if ((role === 'REVIEWER' || role === 'SPECIALIST') && stage === 'ScorerSubmitted') return 'Chờ Lãnh đạo ban';
  if ((role === 'REVIEWER' || role === 'SPECIALIST') && stage === 'ReviewerRevisionRequested') return 'Yêu cầu chỉnh sửa';
  if (role === 'SPECIALIST' && stage === 'ReviewerApproved') return 'Chờ duyệt';
  if (status === 'DA_CHAM') return 'Đã chấm';
  if (status === 'CHO_DUYET') return 'Chờ duyệt';
  if (status === 'CHO_CHAM') return 'Chờ chấm';
  if (status === 'YEU_CAU_SUA') return 'Yêu cầu chỉnh sửa';
  return 'Chưa nộp';
}

function GroupStatusBadge({ status, role, stage }: { status: SpecialistCriteriaGroup['status']; role: ScoringRole; stage?: SubmissionStage | null }) {
  const label = getGroupStatusLabel(status, role, stage);
  if (role === 'SPECIALIST' && stage === 'LocalSubmitted') return <Badge className="border border-accent/40 bg-accent/20 text-foreground">{label}</Badge>;
  if ((role === 'REVIEWER' || role === 'SPECIALIST') && stage === 'ScorerSubmitted') return <Badge variant="warning">{label}</Badge>;
  if ((role === 'REVIEWER' || role === 'SPECIALIST') && stage === 'ReviewerRevisionRequested') return <Badge variant="warning">{label}</Badge>;
  if (role === 'SPECIALIST' && stage === 'ReviewerApproved') return <Badge variant="warning">{label}</Badge>;
  if (status === 'DA_CHAM') return <Badge variant="success"><CheckCircle2 className="size-3" />{label}</Badge>;
  if (status === 'CHO_DUYET') return <Badge variant="warning">{label}</Badge>;
  if (status === 'CHO_CHAM') return <Badge className="border border-accent/40 bg-accent/20 text-foreground">{label}</Badge>;
  if (status === 'YEU_CAU_SUA') return <Badge variant="warning">{label}</Badge>;
  return <Badge variant="secondary">{label}</Badge>;
}

function TableSectionHeader({ title, countLabel, actions }: { title: string; countLabel: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-4 py-4 sm:px-5">
      <div className="flex items-baseline gap-2">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        <span className="rounded-full border border-primary/15 bg-primary/5 px-2.5 py-1 text-xs font-medium tabular-nums text-primary">{countLabel}</span>
      </div>
      {actions}
    </div>
  );
}

function EvidenceInlineList({ files, onPreview, countLabel = 'file minh chứng', emptyText = 'Chưa có minh chứng' }: { files: EvidenceFile[]; onPreview: (file: EvidenceFile) => void; countLabel?: string; emptyText?: string }) {
  if (files.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyText}</p>;
  }

  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">{files.length} {countLabel}</p>
      <ul className="space-y-1.5">
        {files.map((file) => (
          <li key={file.id} className="flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1.5 transition-colors hover:bg-muted/40">
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-2 rounded-l-md px-2 py-1.5 text-left text-info-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring hover:text-info-foreground dark:text-info"
              title={file.fileName}
              aria-label={`Xem ${file.fileName}`}
              onClick={(event) => {
                event.stopPropagation();
                onPreview(file);
              }}
            >
              <FileText className="size-3.5 shrink-0 text-info-foreground dark:text-info" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium leading-4 text-foreground">{file.fileName}</span>
                <span className="block text-[11px] leading-4 text-muted-foreground">
                  {[file.fileSize, file.uploadedAt ? formatDate(file.uploadedAt) : null].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6 shrink-0"
              title={`Xem ${file.fileName}`}
              aria-label={`Xem ${file.fileName}`}
              onClick={(event) => {
                event.stopPropagation();
                onPreview(file);
              }}
            >
              <Eye className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6 shrink-0"
              title={`Tải xuống ${file.fileName}`}
              aria-label={`Tải xuống ${file.fileName}`}
              onClick={(event) => {
                event.stopPropagation();
                void downloadFile(file.fileId, file.fileName).catch(() => toast.error('Không tải được file'));
              }}
            >
              <Download className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProposedScoreSummary({ item }: { item: SpecialistCriteriaItem }) {
  if (item.isAddedBySpecialist) {
    return <p className="text-sm text-muted-foreground">—</p>;
  }
  return (
    <div className="grid grid-cols-2 gap-2" aria-label="Điểm địa phương đề xuất">
      <div className="rounded-md border border-border bg-muted/40 px-3 py-2.5">
        <p className="min-h-8 text-xs leading-4 text-muted-foreground">Điểm</p>
        <p className="mt-1 font-semibold tabular-nums text-foreground">
          {item.proposedScore}
          <span className="ml-1 text-xs font-normal text-muted-foreground">/ {item.maxProposedScore}</span>
        </p>
      </div>
      <div className="rounded-md border border-border bg-muted/40 px-3 py-2.5">
        <p className="min-h-8 text-xs leading-4 text-muted-foreground">Điểm thưởng</p>
        <p className="mt-1 font-semibold tabular-nums text-foreground">
          {item.proposedBonusScore}
          <span className="ml-1 text-xs font-normal text-muted-foreground">/ {item.maxProposedBonusScore}</span>
        </p>
      </div>
    </div>
  );
}

function SpecialistScoreInput({
  label,
  value,
  maximum,
  disabled = false,
  onFocus,
  onChange,
}: {
  label: string;
  value: number | null;
  maximum: number;
  disabled?: boolean;
  onFocus: () => void;
  onChange: (value: number | null) => void;
}) {
  return (
    <div className="min-w-0 max-w-[132px] space-y-1.5">
      <Label className="block truncate text-[11px] font-medium leading-none text-muted-foreground">{label}</Label>
      <div className="group relative flex h-9 min-w-[104px] items-center rounded-md border border-border bg-background transition-[border-color,box-shadow,background-color] duration-200 hover:border-primary/30 focus-within:border-primary focus-within:bg-primary/[0.02] focus-within:ring-2 focus-within:ring-primary/10">
        <Input
          aria-label={`${label}, tối đa ${maximum} điểm`}
          type="number"
          min={0}
          max={maximum}
          step="0.25"
          disabled={disabled}
          className="h-full min-w-0 flex-1 appearance-none rounded-md border-0 bg-transparent py-0 pl-2.5 pr-14 text-right text-sm font-semibold tabular-nums text-foreground shadow-none focus-visible:ring-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          value={value ?? ''}
          placeholder="—"
          onFocus={onFocus}
          onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
        />
        <span className="pointer-events-none absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center rounded-[4px] bg-success/10 px-1.5 py-1 text-[11px] font-semibold leading-none tabular-nums text-success transition-colors group-focus-within:bg-success/15">
          /{maximum}
        </span>
      </div>
    </div>
  );
}

function CriterionDetailDialog({
  item,
  open,
  onOpenChange,
  onPreviewEvidence,
  onEdit,
  editDisabled = false,
  editDisabledReason,
}: {
  item: SpecialistCriteriaItem | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPreviewEvidence: (file: EvidenceFile) => void;
  onEdit: (item: SpecialistCriteriaItem) => void;
  editDisabled?: boolean;
  editDisabledReason?: string;
}) {
  if (!item) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto p-0 sm:max-w-2xl">
        <DialogHeader className="border-b border-border bg-muted/25 px-6 py-5 pr-12">
          <DialogTitle>Chi tiết tiêu chí con</DialogTitle>
          <DialogDescription>{item.code}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 px-6 py-5">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Nội dung tiêu chí</p>
            <p className="mt-1.5 text-sm font-semibold leading-6 text-foreground">{item.title}</p>
            {item.isDisabled && <Badge variant="secondary" className="mt-2">Vô hiệu</Badge>}
          </div>
          <div className="grid grid-cols-2 divide-x divide-border overflow-hidden rounded-lg border border-border sm:grid-cols-4">
            <SnapshotField label="Địa phương đề xuất" value={`${item.proposedScore} / ${item.maxProposedScore}`} />
            <SnapshotField label="Điểm thưởng đề xuất" value={`${item.proposedBonusScore} / ${item.maxProposedBonusScore}`} />
            <SnapshotField label="Chuyên viên chấm" value={item.officialScore === null ? 'Chưa chấm' : `${item.officialScore} / ${item.maxProposedScore}`} />
            <SnapshotField label="Điểm thưởng chấm" value={item.officialBonusScore === null ? 'Chưa chấm' : `${item.officialBonusScore} / ${item.maxProposedBonusScore}`} />
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Nội dung diễn giải</p>
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-foreground">{item.explanation || 'Chưa có diễn giải.'}</p>
          </div>
          {item.scoreReason && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Lý do sửa điểm</p>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-foreground">{item.scoreReason}</p>
            </div>
          )}
          <div className="space-y-2 rounded-lg border border-border bg-muted/20 px-4 py-3">
            <p className="text-sm font-medium text-foreground">Minh chứng đã nộp</p>
            <EvidenceInlineList files={item.evidenceFiles} onPreview={onPreviewEvidence} />
          </div>
          {item.supplementaryFiles.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/20 px-4 py-3">
              <p className="text-sm font-medium text-foreground">Tệp đính kèm từ chuyên viên</p>
              <EvidenceInlineList files={item.supplementaryFiles} onPreview={onPreviewEvidence} countLabel="tệp đính kèm" />
            </div>
          )}
        </div>
        <DialogFooter className="mx-0 mb-0 border-t border-border px-6 py-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Đóng</Button>
          {!item.isAddedBySpecialist && (
            <Button type="button" variant="edit" disabled={editDisabled} disabledReason={editDisabledReason} onClick={() => onEdit(item)}><Edit3 className="size-4" />Sửa điểm</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ScoreEditDialog({
  item,
  open,
  onOpenChange,
  onSave,
  initialAttachment = null,
  periodBonusUsed = null,
  periodBonusLimit = null,
}: {
  item: SpecialistCriteriaItem | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: ScoreEditForm, attachment: File | null, attachmentChanged: boolean) => void;
  initialAttachment?: File | null;
  periodBonusUsed?: number | null;
  periodBonusLimit?: number | null;
}) {
  const form = useForm<ScoreEditForm>({
    resolver: zodResolver(scoreEditSchema),
    defaultValues: { score: 0, bonusScore: 0, reason: '' },
  });
  const [attachment, setAttachment] = useState<File | null>(null);
  const [attachmentChanged, setAttachmentChanged] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const initializedItem = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedItem.current = null;
      return;
    }
    if (item && initializedItem.current !== item.id) {
      initializedItem.current = item.id;
      form.reset({
        score: item.officialScore ?? item.proposedScore,
        bonusScore: item.officialBonusScore ?? item.proposedBonusScore,
        reason: item.scoreReason,
      });
      setAttachment(initialAttachment);
      setAttachmentChanged(false);
      setAttachmentError(null);
    }
  }, [form, initialAttachment, item, open]);

  if (!item) return null;

  const currentBonus = item.rawOfficialBonusScore ?? 0;
  const maxBonusScore = periodBonusUsed != null && periodBonusLimit != null
    ? Math.min(item.maxProposedBonusScore, Math.max(0, periodBonusLimit - (periodBonusUsed - currentBonus)))
    : item.maxProposedBonusScore;

  const submit = (values: ScoreEditForm) => {
    const scoreChanged = values.score !== item.proposedScore || values.bonusScore !== item.proposedBonusScore;
    if (scoreChanged && !values.reason.trim()) {
      form.setError('reason', { message: 'Vui lòng nhập lý do khi điểm chấm khác điểm địa phương đề xuất.' });
      return;
    }
    if (values.score > item.maxProposedScore) {
      form.setError('score', { message: `Điểm chấm không được vượt quá ${item.maxProposedScore}.` });
      return;
    }
    if (values.bonusScore > item.maxProposedBonusScore) {
      form.setError('bonusScore', { message: `Điểm thưởng không được vượt quá ${item.maxProposedBonusScore} điểm.` });
      return;
    }
    // Cảnh báo quota: tổng điểm thưởng chính thức của địa phương trong kỳ không được vượt quá giới hạn của kỳ.
    if (periodBonusUsed != null && periodBonusLimit != null) {
      const projected = periodBonusUsed - currentBonus + values.bonusScore;
      if (projected > periodBonusLimit && projected >= periodBonusUsed) {
        form.setError('bonusScore', { message: `Tổng điểm thưởng của địa phương trong kỳ sẽ là ${projected}/${periodBonusLimit} — vượt quá giới hạn ${periodBonusLimit} điểm/kỳ.` });
        return;
      }
    }
    if (attachmentError) return;
    onSave(values, attachment, attachmentChanged);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 border-b border-border bg-muted/25 px-6 py-5 pr-12">
          <DialogTitle>Sửa điểm chuyên viên</DialogTitle>
          <DialogDescription className="line-clamp-2">{item.code} · {item.title}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="grid grid-cols-2 divide-x divide-border overflow-hidden rounded-lg border border-border">
              <SnapshotField label="Địa phương đề xuất" value={`${item.proposedScore} / ${item.maxProposedScore}`} />
              <SnapshotField label="Điểm thưởng đề xuất" value={`${item.proposedBonusScore} / ${item.maxProposedBonusScore}`} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="specialist-score">Điểm chuyên viên <span className="text-destructive">★</span></Label>
                <Input id="specialist-score" type="number" min={0} max={item.maxProposedScore} step="0.25" {...form.register('score')} />
                <p className="text-xs text-muted-foreground">Tối đa {item.maxProposedScore} điểm</p>
                {form.formState.errors.score && <p role="alert" className="text-xs font-semibold text-destructive">{form.formState.errors.score.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="specialist-bonus-score">Điểm thưởng <span className="text-destructive">★</span></Label>
                <Input
                  id="specialist-bonus-score"
                  type="number"
                  min={0}
                  max={maxBonusScore}
                  step="0.25"
                  {...form.register('bonusScore', {
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                      const raw = event.target.value;
                      if (raw === '') return;
                      const num = Number(raw);
                      if (!Number.isFinite(num)) return;
                      if (num > maxBonusScore) {
                        event.target.value = String(maxBonusScore);
                        form.setValue('bonusScore', maxBonusScore, { shouldValidate: true });
                      } else if (num < 0) {
                        event.target.value = '0';
                        form.setValue('bonusScore', 0, { shouldValidate: true });
                      }
                    },
                  })}
                />
                <p className="text-xs text-muted-foreground">Tối đa {maxBonusScore} điểm</p>
                {form.formState.errors.bonusScore && <p role="alert" className="text-xs font-semibold text-destructive">{form.formState.errors.bonusScore.message}</p>}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="specialist-score-reason">Lý do sửa điểm <span className="text-muted-foreground">(bắt buộc nếu khác đề xuất)</span></Label>
              <Textarea id="specialist-score-reason" rows={3} placeholder="Nhập lý do điều chỉnh điểm..." {...form.register('reason')} />
              {form.formState.errors.reason && <p role="alert" className="text-xs font-semibold text-destructive">{form.formState.errors.reason.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Tệp đính kèm <span className="font-normal text-muted-foreground">(không bắt buộc)</span></Label>
              <FileUpload
                value={attachment ? [attachment] : []}
                onChange={(files) => {
                  const file = files[0] ?? null;
                  setAttachment(file);
                  setAttachmentChanged(true);
                  setAttachmentError(file && file.size > MAX_FILE_SIZE ? 'Tệp đính kèm không được vượt quá 20MB.' : null);
                }}
                multiple={false}
                maxSizeMb={20}
                error={attachmentError}
              />
              <p className="text-xs text-muted-foreground">Bạn có thể bỏ qua nếu không cần bổ sung minh chứng cho việc sửa điểm.</p>
            </div>
          </div>
          <DialogFooter className="mx-0 mb-0 shrink-0 rounded-b-lg border-t border-border px-6 py-4">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Đóng</Button>
            <Button type="submit"><Save className="size-4" />Áp dụng điểm</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function formatPoint(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return '—';
  return value.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

function ClampedText({ text }: { text: string | null | undefined }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return <>—</>;
  const isLong = text.length > 160 || text.split('\n').length > 4;
  return (
    <div className="min-w-0">
      <p className={cn('whitespace-pre-wrap', isLong && !expanded && 'line-clamp-4')}>{text}</p>
      {isLong && (
        <button
          type="button"
          className="mt-1 text-xs font-medium text-primary hover:underline"
          onClick={(event) => { event.stopPropagation(); setExpanded((v) => !v); }}
        >
          {expanded ? 'Thu gọn' : 'Xem thêm'}
        </button>
      )}
    </div>
  );
}

export default function SpecialistReviewPage({ basePath = '/chuyen-vien/duyet', embeddedDetail }: SpecialistReviewPageProps) {
  const routeParams = useParams<{ diaPhuongId?: string; nhomTieuChiId?: string }>();
  const diaPhuongId = embeddedDetail?.localityId ?? routeParams.diaPhuongId;
  const nhomTieuChiId = embeddedDetail?.criteriaGroupId ?? routeParams.nhomTieuChiId;
  const localityCode = diaPhuongId?.replace(/^loc-/i, '');
  const isEmbedded = Boolean(embeddedDetail);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const userRole = useAuthStore((s) => s.user?.role);
  const adminDetail = userRole === 'ADMIN' ? embeddedDetail : undefined;
  const isAdminDetail = Boolean(adminDetail);
  const [searchParams] = useSearchParams();
  // ADMIN xem trang theo đúng vai trò của từng tab Duyệt: ?as=scorer|reviewer|specialist.
  // /thi-dua/cham-diem vốn là bàn làm việc người chấm → mặc định SCORER khi thiếu `as`.
  const asParam = searchParams.get('as')?.toLowerCase();
  const adminViewRole: ScoringRole | undefined =
    asParam === 'scorer' ? 'SCORER'
    : asParam === 'reviewer' ? 'REVIEWER'
    : asParam === 'specialist' ? 'SPECIALIST'
    : undefined;
  const scoringRole: ScoringRole =
    userRole === 'SCORER' || userRole === 'REVIEWER'
      ? userRole
      : userRole === 'ADMIN'
        ? adminViewRole ?? (basePath === '/thi-dua/cham-diem' ? 'SCORER' : 'SPECIALIST')
        : 'SPECIALIST';
  // M2 chỉ áp dụng cho ADMIN tại đúng tuyến danh sách Duyệt (Chuyên viên cấp 2),
  // không áp dụng cho detail, route lồng, vai trò mô phỏng (`as`) hay user không phải ADMIN.
  const isAdminM2List =
    userRole === 'ADMIN' &&
    !isEmbedded &&
    !diaPhuongId &&
    !nhomTieuChiId &&
    basePath === '/thi-dua/cham-diem' &&
    location.pathname.replace(/\/+$/, '') === '/thi-dua/cham-diem' &&
    isScoreEntryView(searchParams) &&
    !searchParams.has('as');
  const {
    filters: { localitySearch, submissionStageFilter, groupSearch, groupStatusFilter, groupSortFilter, groupYearFilter, groupPeriodFilter },
    setters: {
      localitySearch: setLocalitySearch,
      submissionStageFilter: setSubmissionStageFilter,
      groupSearch: setGroupSearch,
      groupStatusFilter: setGroupStatusFilter,
      groupSortFilter: setGroupSortFilter,
      groupYearFilter: setGroupYearFilter,
      groupPeriodFilter: setGroupPeriodFilter,
    },
    setFilters: setQueryFilters,
  } = useQueryFilters<{
    localitySearch: string;
    submissionStageFilter: SubmissionStageFilter;
    groupSearch: string;
    groupStatusFilter: GroupStatusFilter;
    groupSortFilter: string;
    groupYearFilter: string;
    groupPeriodFilter: string;
  }>({
    localitySearch: '',
    submissionStageFilter: '',
    groupSearch: '',
    groupStatusFilter: '',
    groupSortFilter: DEFAULT_GROUP_SORT,
    groupYearFilter: '',
    groupPeriodFilter: usePeriodStore.getState().selectedPeriodId ?? '',
  });
  const withGroupPeriodFilter = (path: string) => {
    const asQuery = asParam ? `as=${encodeURIComponent(asParam)}` : '';
    if (!groupPeriodFilter) return asQuery ? `${path}?${asQuery}` : path;
    const url = basePath === '/thi-dua/cham-diem'
      ? buildScoreEntryUrl(path, groupPeriodFilter)
      : `${path}?groupPeriodFilter=${encodeURIComponent(groupPeriodFilter)}`;
    return asQuery ? `${url}&${asQuery}` : url;
  };
  const [groupColumnVisibility, setGroupColumnVisibility] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      return JSON.parse(window.localStorage.getItem('table-columns:specialist-criteria-groups') ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  });
  const [supplementaryOpen, setSupplementaryOpen] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [extensionOpen, setExtensionOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [selectedLocalityId, setSelectedLocalityId] = useState<string | null>(null);
  const [localitySort, setLocalitySort] = useState<AdminM2SortValue>('');
  const [adminM2StatusFilter, setAdminM2StatusFilter] = useState<LocalityOverallStatus | ''>('');
  const [hiddenAdminM2Columns, setHiddenAdminM2Columns] = useState<Partial<Record<AdminM2ColumnId, boolean>>>({});
  const [criterionSearch, setCriterionSearch] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  const pendingLeave = useRef<(() => void) | null>(null);
  const [criterionSort, setCriterionSort] = useState<TableSortState>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedCriterionId, setSelectedCriterionId] = useState<string | null>(null);
  const defaultSelectedCriteriaIds = useMemo(() => (selectedCriterionId ? [selectedCriterionId] : []), [selectedCriterionId]);
  const [criterionDetailOpen, setCriterionDetailOpen] = useState(false);
  const [scoreEditOpen, setScoreEditOpen] = useState(false);
  const [expandedCriterionHistoryId, setExpandedCriterionHistoryId] = useState<string | null>(null);
  const [scoreRevisionResult, setScoreRevisionResult] = useState<SubmissionResultItem | null>(null);
  const [previewFile, setPreviewFile] = useState<{ id: string; originalName: string; url?: string | null } | null>(null);
  const tableHeaderInnerRef = useRef<HTMLDivElement>(null);
  const openEvidencePreview = (file: EvidenceFile) =>
    setPreviewFile({ id: file.fileId, originalName: file.fileName });
  const openRevisionFilePreview = (file: SubmissionResultFile) =>
    setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName, url: file.url });
  const debouncedLocalitySearch = useDebounce(localitySearch, 300);
  const debouncedGroupSearch = useDebounce(groupSearch.trim(), 300);
  const visibleGroupColumnIds = SPECIALIST_GROUP_COLUMNS
    .filter((column) => groupColumnVisibility[column.id] !== false)
    .map((column) => column.id);
  const visibleGroupColumnValue = visibleGroupColumnIds.join(',');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem('table-columns:specialist-criteria-groups', JSON.stringify(groupColumnVisibility));
  }, [groupColumnVisibility]);

  // DataTable của màn chọn kỳ có thể để lại stickyTitle trong store sau khi điều hướng.
  useEffect(() => {
    if (!isAdminM2List) return;
    const { setStickyTitle, setStickyDescription } = useUIStore.getState();
    setStickyTitle(null);
    setStickyDescription(null);
  }, [isAdminM2List]);

  const hiddenGroupColumnRules = useMemo(() => SPECIALIST_GROUP_COLUMNS
    .map((column, index) => groupColumnVisibility[column.id] === false
      ? `[data-column-visibility-table="specialist-criteria-groups"] colgroup > :nth-child(${index + 1}) { display: none; width: 0 !important; }\n[data-column-visibility-table="specialist-criteria-groups"] tr > :nth-child(${index + 1}) { display: none; }`
      : '')
    .filter(Boolean)
    .join('\n'), [groupColumnVisibility]);
  // Lọc stage chỉ áp dụng cho danh sách. Khi vào drill-down phải luôn tải đủ
  // hồ sơ của địa phương để không thiếu nhóm tiêu chí ngoài trạng thái vừa lọc.
  const activeSubmissionStage = diaPhuongId ? '' : submissionStageFilter;
  // Kỳ thi đua cũng chỉ lọc danh sách địa phương; vào drill-down phải tải đủ hồ sơ mọi kỳ.
  const activeLocalityPeriod = diaPhuongId ? '' : groupPeriodFilter;

  // ── Data fetching ───────────────────────────────────────────────────────────
  const isDetailRoute = Boolean(nhomTieuChiId);
  // Tab "Tất cả" cần cả row tổng hợp hasSubmission=false để địa phương chưa nộp
  // vẫn xuất hiện. Trang chi tiết chỉ tải submissions thuộc nhóm đang xem.
  // M2 dùng đủ dữ liệu của kỳ để số đếm và tiến độ không đổi khi lọc theo tab.
  const listQueryStage = isAdminM2List ? '' : activeSubmissionStage;
  const includeUnsubmitted = isAdminM2List ? true : !submissionStageFilter;
  const allSubmissionsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsQueryKey(), { view: 'all', stage: listQueryStage || undefined, includeUnsubmitted: includeUnsubmitted || undefined, period: activeLocalityPeriod || undefined, sortBy: 'createdAt', sortOrder: 'desc' }),
    queryFn: () => listEverySubmission(listQueryStage, includeUnsubmitted, activeLocalityPeriod),
    enabled: !isDetailRoute,
  });
  const detailGroupSubmissionsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsGroupIdSubmissionsQueryKey(nhomTieuChiId ?? ''), 'all'),
    queryFn: () => listEverySubmissionByGroup(nhomTieuChiId!),
    enabled: isDetailRoute,
  });
  const visibleSubmissionItems = useMemo(() => {
    const items = isDetailRoute
      ? (detailGroupSubmissionsQuery.data?.items ?? [])
      : (allSubmissionsQuery.data?.items ?? []);
    return !isDetailRoute && !diaPhuongId && !isAdminM2List
      ? filterSubmissionsByStage(items, submissionStageFilter)
      : items;
  }, [allSubmissionsQuery.data?.items, detailGroupSubmissionsQuery.data?.items, diaPhuongId, isAdminM2List, isDetailRoute, submissionStageFilter]);
  const groupsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsQueryKey(), { view: 'list', page: 1, pageSize: 100 }),
    queryFn: () => specialistApi.listCriteriaGroups({ page: 1, pageSize: 100 }),
  });
  const searchedGroupsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsQueryKey(), { view: 'list', search: debouncedGroupSearch, page: 1, pageSize: 100 }),
    queryFn: () => specialistApi.listCriteriaGroups({ search: debouncedGroupSearch, page: 1, pageSize: 100 }),
    enabled: Boolean(diaPhuongId && !nhomTieuChiId && debouncedGroupSearch),
  });

  // Danh sách địa phương = nhóm submissions theo locality (wardCode)
  const totalAppliedGroups = useMemo(
    () => (groupsQuery.data?.items ?? [])
      .filter((group) => (group.status === 'Applied' || group.status === 'Published') && (!activeLocalityPeriod || group.periodId === activeLocalityPeriod))
      .length,
    [groupsQuery.data, activeLocalityPeriod],
  );

  const localityRows: LocalityRow[] = useMemo(() => {
    // Tổng hợp tiến độ theo địa phương; stage đang chờ xử lý được lọc theo role hiện tại.
    const items = visibleSubmissionItems;
    const byLocality = new Map<string, SubmissionApi[]>();
    for (const s of items) {
      const key = getSubmissionLocalityCode(s);
      if (!byLocality.has(key)) byLocality.set(key, []);
      byLocality.get(key)!.push(s);
    }
    return Array.from(byLocality.entries()).map(([wardCode, subs]) => {
      // Row hasSubmission=false là phường/xã chưa nộp bài do BE tổng hợp;
      // submission Draft (địa phương soạn nhưng chưa nộp) cũng tính là chưa nộp.
      const realSubs = subs.filter(isRealSubmission).filter((s) => s.currentStage !== 'Draft');
      const unsubmitted = realSubs.length === 0;
      const statuses = realSubs.map((s) => STAGE_TO_STATUS_BY_ROLE[scoringRole][s.currentStage] ?? 'CHO_DUYET');
      const overallStatus: LocalityRow['overallStatus'] = unsubmitted
        ? 'CHUA_NOP'
        : statuses.includes('YEU_CAU_SUA')
          ? 'YEU_CAU_SUA'
          : statuses.includes('CHO_DUYET')
            ? 'CHO_DUYET'
            : statuses.includes('CHUA_DEN_LUOT')
              ? 'CHUA_DEN_LUOT'
              : 'DA_DUYET';
      const completedGroupCount = realSubs.filter((s) => STAGE_TO_GROUP_STATUS_BY_ROLE[scoringRole][s.currentStage] === 'DA_CHAM').length;
      // "Cập nhật mới" chỉ dựa vào tín hiệu thật: hồ sơ có updatedAt sau createdAt.
      const hasNewUpdate = realSubs.some((s) => {
        if (!s.updatedAt) return false;
        const updated = Date.parse(s.updatedAt);
        const created = Date.parse(s.createdAt);
        return Number.isFinite(updated) && Number.isFinite(created) && updated > created;
      });
      return {
        localityId: wardCode,
        localityName: subs[0]?.localityFullName ?? subs[0]?.createdByUsername ?? wardCode,
        completedGroupCount,
        completionRate: `${completedGroupCount}/${totalAppliedGroups}`,
        overallStatus,
        hasNewSubmissions: statuses.includes('CHO_DUYET'),
        hasNewUpdate,
        newSubmissionCount: isAdminM2List
          ? new Set(realSubs.filter((submission) => submission.currentStage === 'LocalSubmitted').map((submission) => submission.criteriaGroupId)).size
          : undefined,
        hasModificationRequest: statuses.includes('YEU_CAU_SUA'),
        submissionIds: realSubs.map((s) => s.id),
      };
    });
  }, [isAdminM2List, scoringRole, totalAppliedGroups, visibleSubmissionItems]);

  // Submissions của địa phương đang chọn (bỏ qua row tổng hợp chưa nộp và submission Draft).
  const localitySubmissions = useMemo(
    () => visibleSubmissionItems
      .filter(isRealSubmission)
      .filter((submission) => getSubmissionLocalityCode(submission) === localityCode && submission.currentStage !== 'Draft'),
    [visibleSubmissionItems, localityCode],
  );

  const submissionByGroup = useMemo(() => {
    const map = new Map<string, SubmissionApi>();
    for (const s of localitySubmissions) map.set(s.criteriaGroupId, s);
    return map;
  }, [localitySubmissions]);

  // Nhóm tiêu chí của địa phương đang chọn (chỉ hiện group Applied hoặc đã có submission)
  const localityGroups: SpecialistCriteriaGroup[] = useMemo(() => {
    return (groupsQuery.data?.items ?? [])
      .filter((group) => group.status === 'Applied' || group.status === 'Published' || submissionByGroup.has(group.id))
      .map((group) => toSpecialistCriteriaGroup(group, submissionByGroup.get(group.id), scoringRole));
  }, [groupsQuery.data, scoringRole, submissionByGroup]);

  const district: LocalityRow | undefined = useMemo(
    () => localityRows.find((row) => row.localityId === localityCode),
    [localityRows, localityCode],
  );

  // Chi tiết submission đang chọn
  const selectedSubmission = useMemo(
    () => localitySubmissions.find((s) => s.criteriaGroupId === nhomTieuChiId),
    [localitySubmissions, nhomTieuChiId],
  );

  const selectedGroupDetailQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(nhomTieuChiId ?? '')),
    queryFn: () => specialistApi.getCriteriaGroup(nhomTieuChiId!),
    enabled: Boolean(nhomTieuChiId),
  });

  const selectedSubmissionDetailQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsIdQueryKey(selectedSubmission?.id ?? '')),
    queryFn: () => specialistApi.getSubmission(selectedSubmission!.id),
    enabled: Boolean(selectedSubmission?.id),
  });
  const deadlineExtensionsQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(nhomTieuChiId ?? ''), 'deadline-extensions'),
    queryFn: () => specialistApi.listDeadlineExtensions(nhomTieuChiId!),
    enabled: Boolean(nhomTieuChiId) && scoringRole === 'SPECIALIST',
  });
  const currentExtension = (deadlineExtensionsQuery.data ?? []).find((ext) => ext.wardCode === localityCode) ?? null;
  const refreshDeadlineExtensions = () => queryClient.invalidateQueries({ queryKey: dataQueryKey(getGetApiV1CriteriaGroupsIdQueryKey(nhomTieuChiId ?? ''), 'deadline-extensions') });
  const selectedForwardingHistoriesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey(selectedSubmission?.id ?? ''), { action: 'Approve', page: 1, pageSize: 100 }),
    queryFn: () => specialistApi.listApprovalHistories(selectedSubmission!.id, { action: 'Approve', page: 1, pageSize: 100 }),
    enabled: Boolean(selectedSubmission?.id),
  });
  const selectedRevisionHistoriesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1SubmissionsSubmissionIdApprovalHistoriesQueryKey(selectedSubmission?.id ?? ''), { action: 'RequestRevision', page: 1, pageSize: 100, sortBy: 'createdAt', sortOrder: 'desc' }),
    queryFn: () => localityApi.listApprovalHistories(selectedSubmission!.id, {
      action: 'RequestRevision',
      page: 1,
      pageSize: 100,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    }),
    enabled: Boolean(selectedSubmission?.id),
  });
  const legacySpecialistForwardingFilesQuery = useQuery({
    queryKey: dataQueryKey(getGetApiV1FilesQueryKey(), { entityType: 'Submission', entityId: selectedSubmission?.id, category: 'SpecialistForwarding', page: 1, pageSize: 50 }),
    queryFn: () => filesApi.list({ entityType: 'Submission', entityId: selectedSubmission!.id, category: 'SpecialistForwarding', page: 1, pageSize: 50 }),
    enabled: Boolean(selectedSubmission?.id) && selectedForwardingHistoriesQuery.isSuccess
      && !selectedForwardingHistoriesQuery.data?.items.find((history) => history.stageLevel === 'LocalSubmitted')?.files?.length,
  });

  const selectedGroup: SpecialistCriteriaGroup | undefined = useMemo(() => {
    if (!nhomTieuChiId) return undefined;
    const group = selectedGroupDetailQuery.data;
    if (!group) return undefined;
    const submission = selectedSubmissionDetailQuery.data;
    const items: SpecialistCriteriaItem[] = mergeSubmissionCriteria(group.criteria, submission?.results, submission?.id)
      .map((c, idx) => {
      const result = submission?.results.find((r) => r.criteriaId === c.id);
      return {
        id: c.id,
        code: `TC_${String(idx + 1).padStart(2, '0')}`,
        title: c.content,
        evidenceFiles: toEvidenceFiles(result?.files, 'evidence'),
        supplementaryFiles: toEvidenceFiles(result?.files, 'supplementary'),
        proposedScore: result?.point ?? 0,
        proposedBonusScore: result?.bonusPoint ?? 0,
        maxProposedScore: c.maxPoint,
        // Giới hạn điểm thưởng theo kỳ: hồ sơ đã chấm dùng snapshot, hồ sơ mới dùng cấu hình của kỳ.
        maxProposedBonusScore: c.type === 'Supplementary' ? 0 : (result?.snapshotMaxBonusPoint ?? group.maxBonusPointPerCriteria),
        explanation: result?.explanation ?? '',
        officialScore: result?.officialPoint ?? result?.point ?? null,
        officialBonusScore: result?.officialBonusPoint ?? result?.bonusPoint ?? null,
        rawOfficialBonusScore: result?.officialBonusPoint ?? null,
        scoreReason: result?.officialReason ?? '',
        isAddedBySpecialist: c.type === 'Supplementary',
        isDisabled: c.status === 'Deleted' || result?.criteriaStatus === 'Deleted',
      };
      });
    const activeResults = submission?.results.filter((result) => result.criteriaStatus !== 'Deleted') ?? [];
    return {
      id: group.id,
      code: group.name,
      groupName: group.name,
      description: group.content ?? '',
      periodId: group.periodId,
      periodName: group.periodName,
      deadline: group.deadline,
      createdAt: group.createdAt,
      maxPoint: group.maxPoint,
      totalProposedScore: activeResults.reduce((sum, r) => sum + r.point, 0),
      totalProposedBonusScore: activeResults.reduce((sum, r) => sum + r.bonusPoint, 0),
      status: submission ? (STAGE_TO_GROUP_STATUS_BY_ROLE[scoringRole][submission.currentStage] ?? 'CHO_CHAM') : 'CHUA_NOP',
      hasModificationRequest: submission?.currentStage === 'RequiresRevision' || submission?.currentStage === 'ScorerRevisionRequested' || submission?.currentStage === 'ReviewerRevisionRequested',
      items,
    };
  }, [nhomTieuChiId, scoringRole, selectedGroupDetailQuery.data, selectedSubmissionDetailQuery.data]);

  const selectedRevisionNotes = useMemo(() => {
    const histories = selectedRevisionHistoriesQuery.data?.items ?? [];
    return {
      all: getRevisionNotes(histories),
      specialist: getLatestRevisionNote(histories, 'ReviewerApproved'),
      reviewer: getRevisionNotes(histories, ['ScorerSubmitted', 'ReviewerRevisionRequested'])[0] ?? null,
      scorerRequest: getRevisionNotes(histories, ['ScorerRevisionRequested']),
      leaderRequest: getRevisionNotes(histories, ['ScorerSubmitted']),
    };
  }, [selectedRevisionHistoriesQuery.data]);

  const applicableRevisionNotes = useMemo(() => {
    if (!selectedCriterionId) return [];
    const result = selectedSubmissionDetailQuery.data?.results.find((item) => item.criteriaId === selectedCriterionId);
    return leaderRevisionNotesForResult(selectedRevisionNotes.all, result?.id, result?.criteriaId);
  }, [selectedCriterionId, selectedSubmissionDetailQuery.data?.results, selectedRevisionNotes]);
  const selectedRevisionNote = applicableRevisionNotes[0] ?? null;
  const inheritedRevisionFile = applicableRevisionNotes.find((note) => note.files.length > 0)?.files[0] ?? null;

  // Local state cho điểm chuyên viên chấm (đè lên dữ liệu API)
  const [scoreOverrides, setScoreOverrides] = useState<Map<string, Partial<SpecialistCriteriaItem>>>(new Map());
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const hasUnsavedScores = scoreOverrides.size > 0;
  const leaveGuard = adminDetail?.leaveGuard;
  useEffect(() => {
    if (!leaveGuard || !hasUnsavedScores) return;
    leaveGuard.current = (leave) => {
      pendingLeave.current = leave;
      setLeaveConfirmOpen(true);
    };
    return () => { leaveGuard.current = null; };
  }, [hasUnsavedScores, leaveGuard]);
  useEffect(() => {
    if (!hasUnsavedScores) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedScores]);
  const [pendingScoreAttachments, setPendingScoreAttachments] = useState<Map<string, File>>(new Map());

  useEffect(() => {
    setPendingScoreAttachments(new Map());
  }, [nhomTieuChiId, selectedSubmission?.id]);

  const applyOverrides = (group: SpecialistCriteriaGroup): SpecialistCriteriaGroup => ({
    ...group,
    items: group.items.map((item) => {
      const override = scoreOverrides.get(item.id);
      return override ? { ...item, ...override } : item;
    }),
  });

  const updateCriterion = (criterionId: string, values: Partial<SpecialistCriteriaItem>) => {
    setScoreOverrides((prev) => new Map(prev).set(criterionId, { ...prev.get(criterionId), ...values }));
  };

  const groupYearOptions = useMemo(() => {
    const years = new Set<string>();
    for (const group of localityGroups) {
      for (const date of [group.createdAt, group.deadline]) {
        if (!date) continue;
        const timestamp = Date.parse(date);
        if (Number.isFinite(timestamp)) years.add(String(new Date(timestamp).getFullYear()));
      }
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a)).map((year) => ({ value: year, label: year }));
  }, [localityGroups]);

  // Mặc định chọn kỳ Active (lần đầu vào trang, khi chưa chọn kỳ ở trang nào).
  const periodsQuery = useQuery({ queryKey: ['publication-periods'], queryFn: periodsApi.listAll });
  // Danh sách kỳ dùng chung cho bộ chọn kỳ ở mọi màn của trang — lấy tất cả kỳ (trừ Draft)
  // như các trang Địa phương, để màn trong cũng chọn được đủ kỳ thay vì chỉ kỳ của địa phương đang mở.
  const groupPeriodOptions = useMemo(() => (periodsQuery.data ?? [])
    .filter((period) => period.status !== 'Draft')
    .map((period) => ({ value: period.id, label: period.name?.trim() || 'Kỳ thi đua chưa đặt tên' }))
    .sort((a, b) => a.label.localeCompare(b.label, 'vi')), [periodsQuery.data]);
  const periodAutoSelected = useRef(false);
  useEffect(() => {
    if (periodAutoSelected.current || periodsQuery.isLoading || groupPeriodFilter) return;
    const periods = periodsQuery.data ?? [];
    const activeId = periods.find((period) => period.status === 'Active')?.id ?? periods[0]?.id;
    if (activeId && !usePeriodStore.getState().selectedPeriodId) {
      periodAutoSelected.current = true;
      setGroupPeriodFilter(activeId);
      usePeriodStore.getState().setSelectedPeriod(activeId);
    }
  }, [periodsQuery.data, periodsQuery.isLoading, groupPeriodFilter, setGroupPeriodFilter]);

  const filteredGroups = useMemo(() => {
    const groups = debouncedGroupSearch
      ? (searchedGroupsQuery.data?.items ?? [])
        .filter((group) => group.status === 'Applied' || group.status === 'Published' || submissionByGroup.has(group.id))
        .map((group) => toSpecialistCriteriaGroup(group, submissionByGroup.get(group.id), scoringRole))
      : localityGroups;
    const filtered = groups.filter((group) => {
      const matchesStatus = !groupStatusFilter || group.status === groupStatusFilter;
      const matchesPeriod = !groupPeriodFilter || group.periodId === groupPeriodFilter;
      const matchesYear = !groupYearFilter || [group.createdAt, group.deadline].some((date) => (
        Boolean(date) && String(new Date(date!).getFullYear()) === groupYearFilter
      ));
      return matchesStatus && matchesPeriod && matchesYear;
    });
    const [sortBy, sortOrder] = groupSortFilter.split('-') as ['createdAt' | 'name' | 'deadline' | 'maxPoint' | 'proposedScore' | 'proposedBonus' | 'status', 'asc' | 'desc'];
    return filtered.sort((a, b) => {
      if (sortBy === 'name') return a.groupName.localeCompare(b.groupName, 'vi') * (sortOrder === 'asc' ? 1 : -1);
      if (sortBy === 'maxPoint') return (b.maxPoint - a.maxPoint) * (sortOrder === 'asc' ? -1 : 1);
      if (sortBy === 'proposedScore') return (a.totalProposedScore - b.totalProposedScore) * (sortOrder === 'asc' ? 1 : -1);
      if (sortBy === 'proposedBonus') return (a.totalProposedBonusScore - b.totalProposedBonusScore) * (sortOrder === 'asc' ? 1 : -1);
      if (sortBy === 'status') {
        const leftStage = submissionByGroup.get(a.id)?.currentStage;
        const rightStage = submissionByGroup.get(b.id)?.currentStage;
        return getGroupStatusLabel(a.status, scoringRole, leftStage).localeCompare(getGroupStatusLabel(b.status, scoringRole, rightStage), 'vi') * (sortOrder === 'asc' ? 1 : -1);
      }
      const aTime = Date.parse(sortBy === 'deadline' ? a.deadline ?? '' : a.createdAt);
      const bTime = Date.parse(sortBy === 'deadline' ? b.deadline ?? '' : b.createdAt);
      const safeATime = Number.isFinite(aTime) ? aTime : (sortBy === 'deadline' ? Number.POSITIVE_INFINITY : 0);
      const safeBTime = Number.isFinite(bTime) ? bTime : (sortBy === 'deadline' ? Number.POSITIVE_INFINITY : 0);
      return (safeATime - safeBTime) * (sortOrder === 'asc' ? 1 : -1);
    });
  }, [debouncedGroupSearch, groupPeriodFilter, groupSortFilter, groupStatusFilter, groupYearFilter, localityGroups, scoringRole, searchedGroupsQuery.data, submissionByGroup]);

  const periodScopedGroupProgress = useMemo(
    () => getSpecialistGroupProgress(localityGroups, groupPeriodFilter),
    [groupPeriodFilter, localityGroups],
  );

  const adminM2TabLocalityIds = useMemo(() => {
    if (!isAdminM2List || !allSubmissionsQuery.isSuccess) return null;
    const items = allSubmissionsQuery.data.items;
    return new Map(ADMIN_M2_FILTERS.map(({ value }) => [
      value,
      new Set(filterSubmissionsByStage(items, value).map(getSubmissionLocalityCode)),
    ]));
  }, [allSubmissionsQuery.data, allSubmissionsQuery.isSuccess, isAdminM2List]);
  const adminM2FlowCounts = useMemo(() => {
    if (!isAdminM2List || !allSubmissionsQuery.isSuccess) return null;
    const idsByStage = new Map<SubmissionStage, Set<string>>();
    for (const submission of allSubmissionsQuery.data.items) {
      if (!isRealSubmission(submission) || !submission.id) continue;
      const ids = idsByStage.get(submission.currentStage) ?? new Set<string>();
      ids.add(submission.id);
      idsByStage.set(submission.currentStage, ids);
    }
    return new Map(APPROVAL_TABS.map(({ value }) => [value, idsByStage.get(ADMIN_M2_FLOW_STAGE_BY_TAB[value])?.size ?? 0]));
  }, [allSubmissionsQuery.data, allSubmissionsQuery.isSuccess, isAdminM2List]);

  const filteredLocalityRows = useMemo(() => {
    const stripMarks = (value: string) => value.toLocaleLowerCase('vi').replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const keyword = stripMarks(debouncedLocalitySearch.trim());
    const stageLocalityIds = adminM2TabLocalityIds?.get(submissionStageFilter);
    return localityRows.filter((row) => {
      const matchesSearch = !keyword || stripMarks(`${row.localityId} ${row.localityName}`).includes(keyword);
      return matchesSearch
        && (!stageLocalityIds || stageLocalityIds.has(row.localityId))
        && (!isAdminM2List || !adminM2StatusFilter || row.overallStatus === adminM2StatusFilter);
    });
  }, [adminM2StatusFilter, adminM2TabLocalityIds, debouncedLocalitySearch, isAdminM2List, localityRows, submissionStageFilter]);
  const sortedLocalityRows = useMemo(() => {
    if (localitySort === 'name-asc' || localitySort === 'name-desc') {
      const factor = localitySort === 'name-asc' ? 1 : -1;
      return [...filteredLocalityRows].sort((left, right) => left.localityName.localeCompare(right.localityName, 'vi') * factor);
    }
    return sortLocalityRows(filteredLocalityRows, localitySort);
  }, [filteredLocalityRows, localitySort]);

  // Danh sách cụm thi đua — group địa phương theo cụm ở màn danh sách.
  const clustersQuery = useQuery({
    queryKey: dataQueryKey(apiQueryKey({}, { url: '/api/v1/clusters' })),
    queryFn: () => clustersApi.list(),
    enabled: !diaPhuongId,
  });
  const [clusterCollapse, setClusterCollapse] = useState<Record<string, boolean>>({});
  const clusterCollapseKey = (key: string) => isAdminM2List ? `admin-m2:${key}` : key;
  const isClusterCollapsed = (key: string, index: number) =>
    clusterCollapse[clusterCollapseKey(key)] ?? (
      isAdminM2List && index > 0 && !localitySearch.trim() && !submissionStageFilter && !adminM2StatusFilter
    );
  const toggleClusterCollapse = (key: string, isCollapsed: boolean) =>
    setClusterCollapse((previous) => ({ ...previous, [clusterCollapseKey(key)]: !isCollapsed }));

  // Gom các địa phương theo cụm (giữ nguyên thứ tự sort bên trong từng cụm).
  // Chưa cấu hình cụm nào / không tải được cụm → một section phẳng không header.
  const clusterSections = useMemo(() => {
    const clusters = clustersQuery.data ?? [];
    if (clusters.length === 0) {
      return [{ key: '__all__', name: '', rows: sortedLocalityRows }];
    }
    const wardToCluster = new Map<string, string>();
    for (const cluster of clusters) {
      for (const ward of cluster.wards) wardToCluster.set(ward.wardCode, cluster.id);
    }
    const NO_CLUSTER = '__none__';
    const rowsByCluster = new Map<string, LocalityRow[]>();
    for (const row of sortedLocalityRows) {
      const clusterId = wardToCluster.get(row.localityId) ?? NO_CLUSTER;
      const list = rowsByCluster.get(clusterId);
      if (list) list.push(row);
      else rowsByCluster.set(clusterId, [row]);
    }
    const sections = clusters
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }))
      .filter((cluster) => rowsByCluster.has(cluster.id))
      .map((cluster) => ({ key: cluster.id, name: cluster.name, rows: rowsByCluster.get(cluster.id)! }));
    const unclustered = rowsByCluster.get(NO_CLUSTER);
    if (unclustered?.length) sections.push({ key: NO_CLUSTER, name: 'Chưa phân cụm', rows: unclustered });
    return sections;
  }, [clustersQuery.data, sortedLocalityRows]);

  if (!diaPhuongId) {
    const visibleRows = filteredLocalityRows;
    const sortedRows = sortedLocalityRows;
    const selectedLocality = visibleRows.find((row) => row.localityId === selectedLocalityId);
    const completionSortDirection = getLocalitySortDirection(localitySort as LocalitySortValue, 'completion');
    const statusSortDirection = getLocalitySortDirection(localitySort as LocalitySortValue, 'status');
    const nameSortDirection: LocalitySortDirection | undefined = localitySort === 'name-asc' ? 'asc' : localitySort === 'name-desc' ? 'desc' : undefined;
    if (allSubmissionsQuery.isLoading || groupsQuery.isLoading) {
      return <div className="space-y-6"><PageHeader title="Danh sách địa phương" description="COL.01.05 · Theo dõi tiến độ và trạng thái hồ sơ" /><PageLoading label="Đang tải danh sách địa phương…" /></div>;
    }
    if (allSubmissionsQuery.isError || groupsQuery.isError) {
      return <EmptyState title="Không tải được dữ liệu" description={getFilesApiError(allSubmissionsQuery.error ?? groupsQuery.error)} />;
    }

    const renderLocalityTableRow = (row: LocalityRow, indented = false) => {
      const newGroups = row.hasNewSubmissions ? 1 : 0;
      const [completedCount, totalCount] = row.completionRate.split('/').map((part) => Number(part.trim()) || 0);
      const completionPercent = totalCount > 0 ? Math.min(100, Math.round((completedCount / totalCount) * 100)) : 0;

      return (
        <TableRow
          key={row.localityId}
          aria-selected={selectedLocalityId === row.localityId}
          className={cn(
            'animate-in fade-in duration-200 motion-reduce:animate-none',
            selectedLocalityId === row.localityId
              ? 'cursor-pointer bg-primary/10 hover:bg-primary/10'
              : row.overallStatus === 'CHO_DUYET' || row.overallStatus === 'YEU_CAU_SUA'
                ? 'cursor-pointer bg-warning/15 hover:bg-warning/25'
                : 'cursor-pointer transition-colors hover:bg-muted/70',
          )}
          onClick={() => setSelectedLocalityId(row.localityId)}
          onDoubleClick={() => navigate(withGroupPeriodFilter(`${basePath}/${row.localityId}`))}
        >
          <TableCell className={cn('whitespace-normal px-4 py-3.5', indented && 'border-l-[3px] border-l-primary/15 pl-9')}>
            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><MapPin className="size-4" /></span>
              <div className="min-w-0">
                <p className="font-semibold leading-5 text-foreground">{row.localityName}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{row.localityId}</p>
              </div>
            </div>
          </TableCell>
          <TableCell className="px-4 py-3.5 text-center">
            <div className="flex flex-col items-center gap-1.5">
              <span className="whitespace-nowrap leading-none"><span className="font-semibold tabular-nums">{row.completionRate}</span><span className="ml-1 text-xs text-muted-foreground">nhóm</span></span>
              <span
                role="progressbar"
                aria-valuenow={completionPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-1 w-14 overflow-hidden rounded-full bg-muted"
              >
                <span className="block h-full rounded-full bg-primary/70 transition-all duration-300" style={{ width: `${completionPercent}%` }} />
              </span>
            </div>
          </TableCell>
          <TableCell className="px-4 py-3.5 text-center"><OverallStatusBadge status={row.overallStatus} /></TableCell>
          <TableCell className="px-4 py-3.5 text-center">{newGroups > 0 ? <Badge variant="secondary">{newGroups} nhóm</Badge> : <span className="text-muted-foreground/70">—</span>}</TableCell>
          <TableCell className="px-4 py-3.5 text-center">{row.hasModificationRequest ? <Badge variant="warning">Có</Badge> : <span className="text-muted-foreground/70">Không</span>}</TableCell>
          <TableCell className="px-4 py-3.5 text-center">{row.hasNewSubmissions ? <Badge variant="secondary">Có</Badge> : <span className="text-muted-foreground/70">Không</span>}</TableCell>
        </TableRow>
      );
    };

    const renderLocalityCard = (row: LocalityRow) => (
        <article
          key={row.localityId}
          className={cn(
            'rounded-lg border p-4 sm:p-5',
            row.overallStatus === 'CHO_DUYET' || row.overallStatus === 'YEU_CAU_SUA'
              ? 'border-warning/50 bg-warning/15'
              : 'border-border bg-card',
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><MapPin className="size-5" /></span>
              <div className="min-w-0">
                <h3 className="font-semibold leading-5 text-foreground">{row.localityName}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{row.localityId}</p>
              </div>
            </div>
            <OverallStatusBadge status={row.overallStatus} />
          </div>
          <dl className="mt-4 grid grid-cols-2 overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4">
            <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Đã hoàn thành</dt><dd className="mt-1 font-semibold tabular-nums">{row.completionRate} nhóm</dd></div>
            <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Tiêu chí mới</dt><dd className="mt-1 font-semibold tabular-nums">{row.hasNewSubmissions ? '1 nhóm' : '0 nhóm'}</dd></div>
            <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Yêu cầu sửa</dt><dd className="mt-1 font-medium">{row.hasModificationRequest ? 'Có' : 'Không'}</dd></div>
            <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Cập nhật mới</dt><dd className="mt-1 font-medium">{row.hasNewSubmissions ? 'Có' : 'Không'}</dd></div>
          </dl>
          <Button variant="info" className="mt-4 w-full sm:w-auto" onClick={() => navigate(withGroupPeriodFilter(`${basePath}/${row.localityId}`))}><Eye className="size-4" />Xem hồ sơ</Button>
        </article>
    );

    if (isAdminM2List) {
      const periodLabel = groupPeriodOptions.find((option) => option.value === groupPeriodFilter)?.label ?? '';
      const totalLocalityCount = localityRows.length;
      const descriptionParts = [
        ...periodLabel.split('·').map((part) => part.trim()),
        'Cấp xã, phường',
        `${totalLocalityCount} địa phương`,
        'Theo dõi tiến độ và trạng thái hồ sơ',
      ].filter(Boolean);
      const adminM2Description = descriptionParts
        .filter((part, index) => descriptionParts.findIndex((item) => item.toLowerCase() === part.toLowerCase()) === index)
        .join(' · ');
      const visibleAdminColumns = ADMIN_M2_LOCALITY_COLUMNS.filter((column) => column.id === 'locality' || column.id === 'actions' || !hiddenAdminM2Columns[column.id]);
      const visibleCardFields = visibleAdminColumns.flatMap(({ id, label }) =>
        id === 'completion' || id === 'new-submissions' || id === 'updates' ? [{ id, label }] : [],
      );
      const onAdminM2PeriodChange = (value: string) => {
        setGroupPeriodFilter(value);
        usePeriodStore.getState().setSelectedPeriod(value || null);
        setSelectedLocalityId(null);
      };
      const openAdminM2Locality = (localityId: string) => navigate(withGroupPeriodFilter(`${basePath}/${localityId}`));
      const renderAdminM2Row = (row: LocalityRow, indented = false) => {
        const [completedCount, totalCount] = row.completionRate.split('/').map((part) => Number(part.trim()) || 0);
        const completionPercent = totalCount > 0 ? Math.min(100, Math.round((completedCount / totalCount) * 100)) : 0;
        const newSubmissionCount = row.newSubmissionCount ?? 0;
        const cells: Record<AdminM2ColumnId, ReactNode> = {
          locality: (
            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><MapPin className="size-4" /></span>
              <div className="min-w-0">
                <p className="font-semibold leading-5 text-foreground">{row.localityName}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">Mã {row.localityId}</p>
              </div>
            </div>
          ),
          completion: (
            <div className="flex items-center gap-3">
              <span className="shrink-0 whitespace-nowrap font-semibold leading-none tabular-nums text-foreground">{row.completionRate}</span>
              <span
                role="progressbar"
                aria-valuenow={completionPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-1.5 min-w-0 max-w-[160px] flex-1 overflow-hidden rounded-full bg-muted"
              >
                <span className="block h-full rounded-full bg-success transition-all duration-300" style={{ width: `${completionPercent}%` }} />
              </span>
            </div>
          ),
          status: <OverallStatusBadge status={row.overallStatus} />,
          'new-submissions': newSubmissionCount > 0 ? <Badge variant="secondary">{newSubmissionCount} nhóm</Badge> : <span className="text-muted-foreground/70">—</span>,
          updates: row.hasNewUpdate ? <Badge variant="info">Có cập nhật</Badge> : <span className="text-muted-foreground/70">—</span>,
          actions: (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1 rounded-md border-border bg-card px-2.5 text-xs font-medium"
              onClick={(event) => { event.stopPropagation(); openAdminM2Locality(row.localityId); }}
            >
              Mở hồ sơ<ChevronRight className="size-3.5" />
            </Button>
          ),
        };
        return (
          <TableRow
            key={row.localityId}
            className="transition-colors hover:bg-muted/70"
            onDoubleClick={() => openAdminM2Locality(row.localityId)}
          >
            {visibleAdminColumns.map((column) => (
              <TableCell
                key={column.id}
                className={cn(
                  'px-4 py-3.5 align-middle',
                  column.align === 'text-center' && 'text-center',
                  column.align === 'text-right' && 'text-right',
                  column.id === 'locality' && indented && 'border-l-[3px] border-l-primary/15 pl-9',
                )}
              >
                {cells[column.id]}
              </TableCell>
            ))}
          </TableRow>
        );
      };

      return (
        <div className="space-y-4">
          <PageHeader
            title="Danh sách địa phương"
            description={adminM2Description}
            className="!border-b-0 !pb-0"
            actions={<PeriodSelect value={groupPeriodFilter} onChange={onAdminM2PeriodChange} options={groupPeriodOptions} className="w-[380px] max-w-full" />}
          />

          <div className="overflow-hidden rounded-lg border border-border bg-card shadow-[0_2px_12px_-4px_rgba(0,32,96,0.07)]">
            <div className="border-b border-border px-4 py-3 sm:px-5">
              <div className="flex flex-nowrap items-center gap-x-2 overflow-x-auto rounded-lg border border-border bg-muted/20 px-3 py-2 text-[13px]">
                <span className="shrink-0 font-medium text-muted-foreground">Luồng duyệt</span>
                {APPROVAL_TABS.map((tab, index) => {
                  const count = adminM2FlowCounts?.get(tab.value);
                  return (
                    <Fragment key={tab.value}>
                      {index > 0 && <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />}
                      <span className={cn(
                        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-1',
                        index === 0 ? 'border-accent/60 bg-accent/15 font-semibold text-foreground' : 'border-transparent text-muted-foreground',
                      )}>
                        <span>{index + 1}. {tab.label}</span>
                        {count !== undefined && count > 0 && index < 2 && <span className="rounded-full bg-primary/10 px-1.5 text-xs font-semibold tabular-nums text-primary">{count}</span>}
                      </span>
                    </Fragment>
                  );
                })}
              </div>
            </div>

            <div className="border-b border-border px-4 py-3 sm:px-5">
              <Tabs value={submissionStageFilter || 'ALL'} onValueChange={(value) => setSubmissionStageFilter(value === 'ALL' ? '' : value as SubmissionStageFilter)}>
                <TabsList variant="line" className="h-auto w-full flex-wrap justify-start gap-1 pb-1">
                  {ADMIN_M2_FILTERS.map((filter) => {
                    const count = adminM2TabLocalityIds?.get(filter.value)?.size;
                    const hasPending = Boolean(filter.value && count && count > 0 && ADMIN_M2_PENDING_STAGE_FILTERS.has(filter.value));
                    return (
                      <TabsTrigger
                        key={filter.value || 'ALL'}
                        value={filter.value || 'ALL'}
                        className={cn('!flex-none h-9 gap-1.5 rounded-md px-3 after:bg-primary', hasPending && 'text-foreground')}
                      >
                        <span>{filter.label}</span>
                        {count !== undefined && (
                          <span className={cn('rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums', hasPending ? 'bg-[#F2B233] text-[#1F1B1A]' : 'bg-muted text-muted-foreground')}>
                            {count}
                          </span>
                        )}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
              </Tabs>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-4 sm:px-5">
              <div className="relative h-10 w-[380px] max-w-full shrink-0">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="Tìm kiếm địa phương"
                  value={localitySearch}
                  onChange={(event) => setLocalitySearch(event.target.value)}
                  placeholder="Tìm theo tên hoặc mã địa phương..."
                  className="h-10 pl-9"
                />
              </div>
              <FilterDropdown
                activeCount={(adminM2StatusFilter ? 1 : 0) + (localitySort ? 1 : 0)}
                activeFilters={adminM2StatusFilter ? [{ label: 'Trạng thái', value: LOCALITY_STATUS_LABELS[adminM2StatusFilter], onClear: () => setAdminM2StatusFilter('') }] : undefined}
                onClear={() => { setAdminM2StatusFilter(''); setLocalitySort(''); }}
                openBelow
                className="[&>span>button]:!border-border [&>span>button]:!bg-card [&>span>button]:!text-foreground [&>span>button]:!shadow-none [&>span>button]:hover:!bg-muted [&>span>button>span]:!bg-[#E8B923] [&>span>button>span]:!text-[#1F1B1A]"
              >
                <FilterSelect
                  label="Trạng thái hồ sơ"
                  value={adminM2StatusFilter}
                  onChange={(value) => setAdminM2StatusFilter(value as LocalityOverallStatus | '')}
                  options={ADMIN_M2_STATUS_FILTER_OPTIONS}
                />
                <FilterSelect
                  label="Sắp xếp"
                  value={localitySort}
                  onChange={(value) => setLocalitySort(value as AdminM2SortValue)}
                  options={ADMIN_M2_SORT_OPTIONS}
                  allLabel="Mặc định"
                />
              </FilterDropdown>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 rounded-lg px-3 text-[13px] font-normal">
                      <Columns3 className="size-4" />Cột hiển thị
                    </Button>
                  }
                />
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Cột hiển thị</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {ADMIN_M2_OPTIONAL_COLUMNS.map((column) => (
                      <DropdownMenuCheckboxItem
                        key={column.id}
                        checked={!hiddenAdminM2Columns[column.id]}
                        onCheckedChange={(checked) => setHiddenAdminM2Columns((previous) => ({ ...previous, [column.id]: !checked }))}
                      >
                        {column.label}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <p className="ml-auto text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{visibleRows.length}</span> kết quả
              </p>
            </div>

            <div className="hidden xl:block">
              <Table className="w-full min-w-[1120px] table-fixed">
                <colgroup>
                  {visibleAdminColumns.map((column) => <col key={column.id} style={{ width: column.width }} />)}
                </colgroup>
                <TableHeader>
                  <TableRow className="bg-primary hover:bg-primary">
                    {visibleAdminColumns.map((column, index) => {
                      const sortDirection = column.sort === 'name'
                        ? nameSortDirection
                        : column.sort === 'completion'
                          ? completionSortDirection
                          : column.sort === 'status'
                            ? statusSortDirection
                            : undefined;
                      const alignClass = column.align === 'text-center' ? 'text-center' : column.align === 'text-right' ? 'text-right' : 'text-left';
                      const separatorClass = index < visibleAdminColumns.length - 1 ? 'border-r border-white/30' : '';
                      const toggleSort = () => setLocalitySort((current) => {
                        if (column.sort === 'name') {
                          return current === 'name-asc' ? 'name-desc' : current === 'name-desc' ? '' : 'name-asc';
                        }
                        return toggleLocalitySort(current as LocalitySortValue, column.sort as 'completion' | 'status');
                      });
                      return (
                        <TableHead
                          key={column.id}
                          aria-sort={sortDirection === 'asc' ? 'ascending' : sortDirection === 'desc' ? 'descending' : undefined}
                          className={cn('bg-primary px-4 py-3 text-[13px] leading-5 text-primary-foreground', alignClass, separatorClass, column.sort && 'p-0')}
                        >
                          {column.sort ? (
                            <button
                              type="button"
                              aria-label={`Sắp xếp theo ${column.label}${sortDirection ? (sortDirection === 'asc' ? ' tăng dần' : ' giảm dần') : ''}`}
                              onClick={toggleSort}
                              className={cn('flex w-full cursor-pointer items-center gap-1 px-4 py-3 leading-5 transition-colors hover:text-primary-foreground/75', alignClass === 'text-center' ? 'justify-center' : 'justify-start')}
                            >
                              <span>{column.label}</span>
                              <LocalitySortIcon direction={sortDirection} />
                            </button>
                          ) : column.label}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {clusterSections.map((section, index) => {
                    const isCollapsed = isClusterCollapsed(section.key, index);
                    return (
                      <Fragment key={section.key}>
                        {section.name ? (
                          <TableRow className={cn('transition-colors', isCollapsed ? 'bg-muted/40 hover:bg-muted/70' : 'bg-primary/[0.07] hover:bg-primary/10')}>
                            <TableCell colSpan={visibleAdminColumns.length} className={cn('border-l-[3px] p-0', isCollapsed ? 'border-l-transparent' : 'border-l-primary')}>
                              <button
                                type="button"
                                aria-expanded={!isCollapsed}
                                onClick={() => toggleClusterCollapse(section.key, isCollapsed)}
                                className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-4 py-2 text-left outline-none transition-colors focus-visible:bg-primary/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
                              >
                                <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none', !isCollapsed && 'rotate-90 text-primary')} />
                                <span className={cn('text-sm font-semibold', isCollapsed ? 'text-foreground' : 'text-primary')}>{section.name}</span>
                                <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{section.rows.length} địa phương</span>
                              </button>
                            </TableCell>
                          </TableRow>
                        ) : null}
                        {isCollapsed ? null : section.rows.map((row) => renderAdminM2Row(row, Boolean(section.name)))}
                      </Fragment>
                    );
                  })}
                  {visibleRows.length === 0 && <TableRow><TableCell colSpan={visibleAdminColumns.length} className="h-28 text-center text-muted-foreground">Không có địa phương phù hợp.</TableCell></TableRow>}
                </TableBody>
              </Table>
            </div>

            <div className="space-y-4 px-4 py-4 sm:px-5 xl:hidden">
              {sortedRows.length > 0 ? clusterSections.map((section, index) => {
                const isCollapsed = isClusterCollapsed(section.key, index);
                return (
                  <div key={section.key} className="space-y-3">
                    {section.name ? (
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleClusterCollapse(section.key, isCollapsed)}
                        className={cn(
                          'flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
                          isCollapsed ? 'border-border bg-muted/40' : 'border-primary/20 border-l-[3px] border-l-primary bg-primary/[0.07]',
                        )}
                      >
                        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none', !isCollapsed && 'rotate-90 text-primary')} />
                        <span className={cn('text-sm font-semibold', isCollapsed ? 'text-foreground' : 'text-primary')}>{section.name}</span>
                        <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{section.rows.length} địa phương</span>
                      </button>
                    ) : null}
                    {isCollapsed ? null : (
                      <div className={cn('space-y-3', section.name && 'ml-1 border-l-2 border-primary/15 pl-3')}>
                        {section.rows.map((row) => {
                          const cardValues = {
                            completion: `${row.completionRate} nhóm`,
                            'new-submissions': row.newSubmissionCount ?? 0,
                            updates: row.hasNewUpdate ? 'Có cập nhật' : '—',
                          };
                          return (
                            <article key={row.localityId} className="rounded-lg border border-border bg-card p-4">
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex min-w-0 items-start gap-3">
                                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><MapPin className="size-5" /></span>
                                  <div className="min-w-0">
                                    <h3 className="font-semibold leading-5 text-foreground">{row.localityName}</h3>
                                    <p className="mt-1 text-xs text-muted-foreground">Mã {row.localityId}</p>
                                  </div>
                                </div>
                                {!hiddenAdminM2Columns.status && <OverallStatusBadge status={row.overallStatus} />}
                              </div>
                              {visibleCardFields.length > 0 && (
                                <dl
                                  className="mt-4 grid overflow-hidden rounded-md border border-border bg-border"
                                  style={{ gridTemplateColumns: `repeat(${visibleCardFields.length}, minmax(0, 1fr))` }}
                                >
                                  {visibleCardFields.map(({ id, label }) => (
                                    <div key={id} className="bg-card p-3">
                                      <dt className="text-xs text-muted-foreground">{id === 'completion' ? 'Đã hoàn thành' : label}</dt>
                                      <dd className={cn('mt-1', id === 'completion' ? 'font-semibold' : 'font-medium', id !== 'updates' && 'tabular-nums')}>
                                        {cardValues[id]}
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                              )}
                              <Button type="button" variant="outline" size="sm" className="mt-4 h-8 gap-1 rounded-md px-2.5 text-xs font-medium" onClick={() => openAdminM2Locality(row.localityId)}>Mở hồ sơ<ChevronRight className="size-3.5" /></Button>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }) : (
                <p className="px-4 py-12 text-center text-sm text-muted-foreground">Không có địa phương phù hợp.</p>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <PageHeader title="Danh sách địa phương" description="COL.01.05 · Theo dõi tiến độ và trạng thái hồ sơ" />
        <div className="overflow-hidden rounded-lg border border-primary bg-card shadow-[0_2px_12px_-4px_rgba(0,32,96,0.07)]">
          <TableSectionHeader title="Hồ sơ địa phương" countLabel={`${visibleRows.length} địa phương`} />
          <div className="border-b border-border bg-[linear-gradient(135deg,rgba(0,32,96,0.035),transparent_42%)] px-4 py-3 sm:px-5">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <Tabs value={submissionStageFilter || 'ALL'} onValueChange={(value) => setSubmissionStageFilter(value === 'ALL' ? '' : value as SubmissionStageFilter)}>
                <TabsList variant="line" className="h-auto w-full flex-wrap justify-start gap-1 pb-1">
                  {QUICK_STAGE_FILTERS_BY_ROLE[scoringRole].map((filter) => (
                    <TabsTrigger
                      key={filter.value || 'ALL'}
                      value={filter.value || 'ALL'}
                      className="!flex-none h-9 rounded-md px-3 after:bg-primary"
                    >
                      {filter.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
          </div>
          <div className="flex flex-col gap-3 border-b border-border bg-card px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="relative w-full max-w-xl sm:flex-1">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Tìm kiếm địa phương"
                value={localitySearch}
                onChange={(event) => setLocalitySearch(event.target.value)}
                placeholder="Tìm kiếm tên hoặc mã địa phương"
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <PeriodSelect
                value={groupPeriodFilter}
                onChange={(value) => {
                  setGroupPeriodFilter(value);
                  usePeriodStore.getState().setSelectedPeriod(value || null);
                  setSelectedLocalityId(null);
                }}
                options={groupPeriodOptions}
              />
              <div className="xl:hidden">
                <FilterSelect
                  label="Sắp xếp"
                  value={localitySort}
                  onChange={(value) => setLocalitySort(value as LocalitySortValue)}
                  options={LOCALITY_SORT_OPTIONS}
                  allLabel="Mặc định"
                />
              </div>
              <TableColumnVisibility
                storageKey="specialist-localities"
                columns={[
                  { id: 'locality', label: 'Tên địa phương' },
                  { id: 'completion', label: 'Nhóm tiêu chí đã hoàn thành' },
                  { id: 'status', label: 'Trạng thái hồ sơ' },
                  { id: 'new-submissions', label: 'Tiêu chí mới được nộp' },
                  { id: 'revision', label: 'Yêu cầu chỉnh sửa' },
                  { id: 'updates', label: 'Cập nhật thông tin mới' },
                ]}
              />
              <Button
                variant="info"
                hideWhen={!selectedLocality}
                disabled={!selectedLocality}
                disabledReason="Chọn một địa phương trong bảng để xem hồ sơ."
                onClick={() => selectedLocality && navigate(withGroupPeriodFilter(`${basePath}/${selectedLocality.localityId}`))}
              >
                <Eye className="size-4" />Xem hồ sơ
              </Button>
              <p className="hidden text-xs text-muted-foreground sm:block">
                <span className="font-medium text-foreground">{visibleRows.length}</span> kết quả phù hợp
              </p>
            </div>
          </div>

          <div className="hidden xl:block">
            <Table data-column-visibility-table="specialist-localities" className="w-full min-w-[1120px] table-fixed">
              <colgroup>
                <col className="w-[25%]" />
                <col className="w-[16%]" />
                <col className="w-[17%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
              </colgroup>
              <TableHeader>
                <TableRow className="bg-primary hover:bg-primary">
                  <TableHead className="whitespace-normal border-r border-white/30 bg-primary px-4 py-3 leading-5 text-primary-foreground">Tên địa phương</TableHead>
                  <TableHead
                    aria-sort={completionSortDirection === 'asc' ? 'ascending' : completionSortDirection === 'desc' ? 'descending' : undefined}
                    className="whitespace-normal border-r border-white/30 bg-primary p-0 text-center leading-5 text-primary-foreground"
                  >
                    <button
                      type="button"
                      aria-label={`Sắp xếp theo Nhóm tiêu chí đã hoàn thành${completionSortDirection ? (completionSortDirection === 'asc' ? ' tăng dần' : ' giảm dần') : ''}`}
                      onClick={() => setLocalitySort((current) => toggleLocalitySort(current as LocalitySortValue, 'completion'))}
                      className="flex w-full cursor-pointer items-center justify-center gap-1 px-4 py-3 text-center leading-5 transition-colors hover:text-primary-foreground/75"
                    >
                      <span>Nhóm tiêu chí đã hoàn thành</span>
                      <LocalitySortIcon direction={completionSortDirection} />
                    </button>
                  </TableHead>
                  <TableHead
                    aria-sort={statusSortDirection === 'asc' ? 'ascending' : statusSortDirection === 'desc' ? 'descending' : undefined}
                    className="whitespace-normal border-r border-white/30 bg-primary p-0 text-center leading-5 text-primary-foreground"
                  >
                    <button
                      type="button"
                      aria-label={`Sắp xếp theo Trạng thái hồ sơ${statusSortDirection ? (statusSortDirection === 'asc' ? ' tăng dần' : ' giảm dần') : ''}`}
                      onClick={() => setLocalitySort((current) => toggleLocalitySort(current as LocalitySortValue, 'status'))}
                      className="flex w-full cursor-pointer items-center justify-center gap-1 px-4 py-3 text-center leading-5 transition-colors hover:text-primary-foreground/75"
                    >
                      <span>Trạng thái hồ sơ</span>
                      <LocalitySortIcon direction={statusSortDirection} />
                    </button>
                  </TableHead>
                  <TableHead className="whitespace-normal border-r border-white/30 bg-primary px-4 py-3 text-center leading-5 text-primary-foreground">Tiêu chí mới được nộp</TableHead>
                  <TableHead className="whitespace-normal border-r border-white/30 bg-primary px-4 py-3 text-center leading-5 text-primary-foreground">Yêu cầu chỉnh sửa</TableHead>
                  <TableHead className="whitespace-normal bg-primary px-4 py-3 text-center leading-5 text-primary-foreground">Cập nhật thông tin mới</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {clusterSections.map((section, index) => {
                  const isCollapsed = isClusterCollapsed(section.key, index);
                  return (
                    <Fragment key={section.key}>
                      {section.name ? (
                        <TableRow
                          className={cn(
                            'transition-colors',
                            isCollapsed
                              ? 'bg-muted/40 hover:bg-muted/70'
                              : 'bg-primary/[0.07] hover:bg-primary/10',
                          )}
                        >
                          <TableCell colSpan={6} className={cn('border-l-[3px] p-0 transition-colors', isCollapsed ? 'border-l-transparent' : 'border-l-primary')}>
                            <button
                              type="button"
                              aria-expanded={!isCollapsed}
                              onClick={() => toggleClusterCollapse(section.key, isCollapsed)}
                              className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-4 py-2 text-left outline-none transition-colors focus-visible:bg-primary/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
                            >
                              <ChevronRight
                                className={cn(
                                  'size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
                                  !isCollapsed && 'rotate-90 text-primary',
                                )}
                              />
                              <span className={cn('text-sm font-semibold', isCollapsed ? 'text-foreground' : 'text-primary')}>{section.name}</span>
                              <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{section.rows.length} địa phương</span>
                            </button>
                          </TableCell>
                        </TableRow>
                      ) : null}
                      {isCollapsed ? null : section.rows.map((row) => renderLocalityTableRow(row, Boolean(section.name)))}
                    </Fragment>
                  );
                })}
                {visibleRows.length === 0 && <TableRow><TableCell colSpan={6} className="h-28 text-center text-muted-foreground">Không có địa phương phù hợp.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>

          <div className="space-y-4 px-4 py-4 sm:px-5 xl:hidden">
            {sortedRows.length > 0 ? clusterSections.map((section, index) => {
              const isCollapsed = isClusterCollapsed(section.key, index);
              return (
                <div key={section.key} className="space-y-3">
                  {section.name ? (
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleClusterCollapse(section.key, isCollapsed)}
                      className={cn(
                        'flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
                        isCollapsed
                          ? 'border-border bg-muted/40 hover:bg-muted/70'
                          : 'border-primary/20 border-l-[3px] border-l-primary bg-primary/[0.07] hover:bg-primary/10',
                      )}
                    >
                      <ChevronRight
                        className={cn(
                          'size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
                          !isCollapsed && 'rotate-90 text-primary',
                        )}
                      />
                      <span className={cn('text-sm font-semibold', isCollapsed ? 'text-foreground' : 'text-primary')}>{section.name}</span>
                      <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{section.rows.length} địa phương</span>
                    </button>
                  ) : null}
                  {isCollapsed ? null : (
                    <div className={cn('space-y-3', section.name && 'ml-1 border-l-2 border-primary/15 pl-3')}>
                      {section.rows.map((row) => renderLocalityCard(row))}
                    </div>
                  )}
                </div>
              );
            }) : (
              <p className="px-4 py-12 text-center text-sm text-muted-foreground">Không có địa phương phù hợp.</p>
            )}
          </div>
          <div className="border-t border-border bg-muted/20 px-4 py-2 text-center text-xs text-muted-foreground">{visibleRows.length} kết quả · 10 dòng/trang</div>
        </div>
      </div>
    );
  }

  const drillDownSubmissionsQuery = isDetailRoute ? detailGroupSubmissionsQuery : allSubmissionsQuery;

  if (drillDownSubmissionsQuery.isLoading || groupsQuery.isLoading) {
    return <PageLoading label={isDetailRoute ? 'Đang tải chi tiết chấm điểm…' : 'Đang tải nhóm tiêu chí…'} />;
  }

  if (drillDownSubmissionsQuery.isError || groupsQuery.isError) {
    return <EmptyState title="Không tải được dữ liệu" description={getFilesApiError(drillDownSubmissionsQuery.error ?? groupsQuery.error)} />;
  }

  if (!district) {
    return <EmptyState title="Địa phương chưa nộp hồ sơ" description="Địa phương này chưa nộp hồ sơ nên chưa có dữ liệu chấm điểm để xem chi tiết." />;
  }

  if (!nhomTieuChiId) {
    const { completedGroups, pendingGroups, revisionGroups, unsubmittedGroups, totalCount } = periodScopedGroupProgress;
    const completionPercent = totalCount > 0 ? Math.min(100, Math.round((completedGroups / totalCount) * 100)) : 0;
    const incompleteGroups = totalCount - completedGroups;
    const progressStatusBadge = totalCount === 0
      ? <Badge variant="outline" className="text-muted-foreground">Chưa có nhóm tiêu chí</Badge>
      : incompleteGroups > 0
        ? <Badge variant="secondary">Còn {incompleteGroups}/{totalCount} nhóm chưa hoàn thành</Badge>
        : <Badge variant="success">Đã hoàn thành {totalCount}/{totalCount} nhóm</Badge>;
    const selectedGroupRow = filteredGroups.find((group) => group.id === selectedGroupId);
    const [groupSortBy, groupSortOrder] = groupSortFilter.split('-') as [string, 'asc' | 'desc'];
    const groupTableSort: TableSortState = ['proposedScore', 'proposedBonus', 'status'].includes(groupSortBy)
      ? { column: groupSortBy, direction: groupSortOrder }
      : null;
    const sortGroupTable = (column: string, firstDirection: 'asc' | 'desc') => {
      const next = toggleTableSort(groupTableSort, column, firstDirection);
      setGroupSortFilter(next ? `${next.column}-${next.direction}` : DEFAULT_GROUP_SORT);
    };
    const activeGroupFilters = [
      ...(groupStatusFilter ? [{ label: 'Trạng thái', value: getGroupStatusFilterLabel(groupStatusFilter), onClear: () => setGroupStatusFilter('') }] : []),
      ...(groupSortFilter !== DEFAULT_GROUP_SORT ? [{ label: 'Sắp xếp', value: GROUP_SORT_OPTIONS.find((option) => option.value === groupSortFilter)?.label ?? 'Tùy chọn', onClear: () => setGroupSortFilter(DEFAULT_GROUP_SORT) }] : []),
      ...(groupYearFilter ? [{ label: 'Năm', value: groupYearFilter, onClear: () => setGroupYearFilter('') }] : []),
    ];

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Link className="hover:text-primary" to={withGroupPeriodFilter(basePath)}>Danh sách địa phương</Link>
          <span>/</span>
          <span className="font-medium text-foreground">{district.localityName}</span>
        </div>
        <PageHeader
          title={`Nhóm tiêu chí của ${district.localityName}`}
          description="Xem tiến độ và thực hiện chấm điểm từng nhóm tiêu chí"
          actions={
            <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2 lg:w-auto">
              <PeriodSelect
                value={groupPeriodFilter}
                onChange={(value) => {
                  setGroupPeriodFilter(value);
                  usePeriodStore.getState().setSelectedPeriod(value || null);
                  setSelectedGroupId(null);
                }}
                options={groupPeriodOptions}
              />
              <Button
                variant="back"
                render={<Link to={withGroupPeriodFilter(basePath)} />}
                nativeButton={false}
              >
                <ArrowLeft className="size-4" />Quay về
              </Button>
            </div>
          }
        />

        <section className="grid gap-5 rounded-lg border border-border border-l-[3px] border-l-primary bg-card p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,440px)] lg:items-center" aria-label="Tổng quan địa phương">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><MapPin className="size-5" /></span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-foreground">{district.localityName}</h2>
                {progressStatusBadge}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">Thống kê theo bộ lọc kỳ thi đua</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <span><strong className="font-semibold text-success">{completedGroups}</strong> nhóm đã chấm</span>
                <span><strong className="font-semibold text-warning-foreground">{pendingGroups}</strong> nhóm đang chờ xử lý</span>
                <span><strong className="font-semibold text-warning-foreground">{revisionGroups}</strong> nhóm yêu cầu chỉnh sửa</span>
                <span><strong className="font-semibold text-muted-foreground">{unsubmittedGroups}</strong> nhóm chưa nộp</span>
              </div>
            </div>
          </div>
          <div>
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-xs text-muted-foreground">Tiến độ nhóm đã chấm</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{completedGroups}/{totalCount}</p>
              </div>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Tiến độ hoàn thành nhóm tiêu chí" aria-valuemin={0} aria-valuemax={100} aria-valuenow={completionPercent}>
              <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${completionPercent}%` }} />
            </div>
          </div>
        </section>

        <div className="overflow-visible rounded-lg border border-primary bg-card shadow-[0_2px_12px_-4px_rgba(31,27,26,0.07)]">
          <TableSectionHeader title="Nhóm tiêu chí thi đua" countLabel={`${filteredGroups.length} nhóm tiêu chí`} />
          <div className="sticky top-[-16px] z-20 flex flex-col gap-3 border-b border-border bg-card/95 px-4 py-4 shadow-[0_6px_16px_-12px_rgba(31,27,26,0.28)] backdrop-blur sm:top-[-24px] sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="relative w-full max-w-xl sm:flex-1">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Tìm kiếm nhóm tiêu chí"
                value={groupSearch}
                onChange={(event) => setGroupSearch(event.target.value)}
                className="pl-9"
                placeholder="Tìm kiếm nhóm tiêu chí"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FilterDropdown
                activeCount={activeGroupFilters.length}
                activeFilters={activeGroupFilters}
                openBelow
                onClear={() => {
                  setQueryFilters({ groupStatusFilter: '', groupSortFilter: DEFAULT_GROUP_SORT, groupYearFilter: '' });
                  setGroupColumnVisibility({});
                  setSelectedGroupId(null);
                }}
              >
                <FilterSelect
                  label="Trạng thái"
                  value={groupStatusFilter}
                  onChange={(value) => setGroupStatusFilter(value as GroupStatusFilter)}
                  options={GROUP_STATUS_FILTER_OPTIONS}
                />
                <FilterSelect
                  label="Sắp xếp"
                  value={groupSortFilter}
                  onChange={setGroupSortFilter}
                  options={[...GROUP_SORT_OPTIONS]}
                />
                <FilterSelect
                  label="Năm"
                  value={groupYearFilter}
                  onChange={setGroupYearFilter}
                  options={groupYearOptions}
                />
                <ColumnVisibilityDraftControl
                  value={visibleGroupColumnValue}
                  onChange={(value) => {
                    const visibleIds = new Set(value ? value.split(',') : []);
                    const nextVisibility = Object.fromEntries(SPECIALIST_GROUP_COLUMNS.map(({ id }) => [id, visibleIds.has(id)]));
                    setGroupColumnVisibility(SPECIALIST_GROUP_COLUMNS.every(({ id }) => visibleIds.has(id)) ? {} : nextVisibility);
                  }}
                  columns={SPECIALIST_GROUP_COLUMNS}
                />
              </FilterDropdown>
              <Button
                variant={selectedGroupRow?.status === 'CHO_CHAM' || selectedGroupRow?.status === 'YEU_CAU_SUA' ? 'default' : 'info'}
                hideWhen={!selectedGroupRow}
                disabled={!selectedGroupRow}
                disabledReason="Chọn một nhóm tiêu chí trong bảng để xem hoặc chấm điểm."
                onClick={() => selectedGroupRow && navigate(withGroupPeriodFilter(`${basePath}/${district.localityId}/${selectedGroupRow.id}`))}
              >
                {selectedGroupRow?.status === 'CHO_CHAM' || selectedGroupRow?.status === 'YEU_CAU_SUA' ? <Edit3 className="size-4" /> : <Eye className="size-4" />}
                {selectedGroupRow?.status === 'CHO_CHAM' || selectedGroupRow?.status === 'YEU_CAU_SUA' ? 'Chấm điểm' : 'Xem chi tiết'}
              </Button>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span><strong className="font-semibold text-success">{completedGroups}</strong> đã chấm</span>
                <span className="h-3 w-px bg-border" />
                <span><strong className="font-semibold text-warning-foreground">{revisionGroups}</strong> cần chỉnh sửa</span>
              </div>
            </div>
          </div>

          <div className="overflow-clip rounded-b-lg">
          <div className="hidden xl:block [&>[data-slot=table-container]]:contents">
            <style>{hiddenGroupColumnRules}</style>
            <Table data-column-visibility-table="specialist-criteria-groups" className="w-full min-w-[1180px] table-fixed">
              <colgroup>
                <col className="w-[25%]" />
                <col className="w-[34%]" />
                <col className="w-[13%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
              </colgroup>
              <TableHeader>
                <TableRow className="sticky top-[57px] z-10 bg-primary shadow-[0_6px_12px_-10px_rgba(31,27,26,0.35)] hover:bg-primary sm:top-[49px]">
                  <TableHead className="whitespace-normal border-r border-white/30 bg-primary px-4 py-3 leading-5 text-primary-foreground">Nhóm tiêu chí</TableHead>
                  <TableHead className="whitespace-normal border-r border-white/30 bg-primary px-4 py-3 leading-5 text-primary-foreground">Nội dung</TableHead>
                  <SortableTableHead column="proposedScore" label="Điểm đề xuất" ariaLabel="Điểm đề xuất" sort={groupTableSort} onSort={() => sortGroupTable('proposedScore', 'desc')} align="center" className="border-r border-white/30 bg-primary text-center" />
                  <SortableTableHead column="proposedBonus" label="Điểm thưởng" ariaLabel="Điểm thưởng" sort={groupTableSort} onSort={() => sortGroupTable('proposedBonus', 'desc')} align="center" className="border-r border-white/30 bg-primary text-center" />
                  <SortableTableHead column="status" label="Trạng thái" ariaLabel="Trạng thái" sort={groupTableSort} onSort={() => sortGroupTable('status', 'asc')} className="bg-primary text-center" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredGroups.map((group) => (
                  <TableRow
                    key={group.id}
                    aria-selected={selectedGroupId === group.id}
                    className={selectedGroupId === group.id ? 'cursor-pointer bg-primary/10 hover:bg-primary/10' : 'cursor-pointer hover:bg-muted'}
                    onClick={() => setSelectedGroupId(group.id)}
                    onDoubleClick={() => navigate(withGroupPeriodFilter(`${basePath}/${district.localityId}/${group.id}`))}
                  >
                    <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-4 align-top"><p className="font-semibold leading-5 text-foreground">{group.groupName}</p></TableCell>
                    <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-4 align-top text-sm leading-5 text-muted-foreground">{group.description}</TableCell>
                    <TableCell className="border-r border-primary/15 px-4 py-4 text-center align-top font-semibold tabular-nums">{group.totalProposedScore}</TableCell>
                    <TableCell className="border-r border-primary/15 px-4 py-4 text-center align-top tabular-nums">{group.totalProposedBonusScore}</TableCell>
                    <TableCell className="px-4 py-4 text-center align-top"><GroupStatusBadge status={group.status} role={scoringRole} stage={submissionByGroup.get(group.id)?.currentStage} /></TableCell>
                  </TableRow>
                ))}
                {filteredGroups.length === 0 && <TableRow><TableCell colSpan={5} className="h-28 text-center text-muted-foreground">{searchedGroupsQuery.isError ? 'Không tìm được nhóm tiêu chí. Vui lòng thử lại.' : searchedGroupsQuery.isFetching ? 'Đang tìm kiếm nhóm tiêu chí…' : 'Không có nhóm tiêu chí phù hợp.'}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>

          <div className="divide-y divide-border xl:hidden">
            {filteredGroups.map((group) => (
              <article key={group.id} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-primary">{group.code}</p>
                    <h3 className="mt-1 font-semibold leading-5 text-foreground">{group.groupName}</h3>
                  </div>
                  <GroupStatusBadge status={group.status} role={scoringRole} stage={submissionByGroup.get(group.id)?.currentStage} />
                </div>
                {/* <p className="mt-3 text-sm leading-6 text-muted-foreground">{group.description}</p> */}
                <dl className="mt-4 grid grid-cols-3 overflow-hidden rounded-md border border-border bg-border">
                  <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Điểm đề xuất</dt><dd className="mt-1 font-semibold tabular-nums">{group.totalProposedScore}</dd></div>
                  <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Điểm thưởng</dt><dd className="mt-1 font-semibold tabular-nums">{group.totalProposedBonusScore}</dd></div>
                  <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Yêu cầu sửa</dt><dd className="mt-1 font-medium">{group.hasModificationRequest ? 'Có' : 'Không'}</dd></div>
                </dl>
                <Button className="mt-4 w-full sm:w-auto" variant={group.status === 'CHO_CHAM' || group.status === 'YEU_CAU_SUA' ? 'default' : 'info'} onClick={() => navigate(withGroupPeriodFilter(`${basePath}/${district.localityId}/${group.id}`))}>
                  {group.status === 'CHO_CHAM' || group.status === 'YEU_CAU_SUA' ? <Edit3 className="size-4" /> : <Eye className="size-4" />}
                  {group.status === 'CHO_CHAM' || group.status === 'YEU_CAU_SUA' ? 'Chấm điểm' : 'Xem chi tiết'}
                </Button>
              </article>
            ))}
            {filteredGroups.length === 0 && <p className="px-4 py-12 text-center text-sm text-muted-foreground">{searchedGroupsQuery.isError ? 'Không tìm được nhóm tiêu chí. Vui lòng thử lại.' : searchedGroupsQuery.isFetching ? 'Đang tìm kiếm nhóm tiêu chí…' : 'Không có nhóm tiêu chí phù hợp.'}</p>}
          </div>
          </div>
        </div>
      </div>
    );
  }

  if (selectedGroupDetailQuery.isLoading || selectedSubmissionDetailQuery.isLoading) {
    return <PageLoading label="Đang tải chi tiết chấm điểm…" />;
  }

  if (!selectedGroup) {
    return <EmptyState title="Không tìm thấy nhóm tiêu chí" description="Mã nhóm tiêu chí không tồn tại trong dữ liệu." />;
  }

  const selectedSubmissionStage = selectedSubmissionDetailQuery.data?.currentStage ?? selectedSubmission?.currentStage;
  const specialistForwarding = (selectedForwardingHistoriesQuery.data?.items ?? []).find((history) => history.stageLevel === 'LocalSubmitted');
  const specialistForwardingFiles = specialistForwarding?.files?.length ? specialistForwarding.files : (legacySpecialistForwardingFilesQuery.data?.items ?? []);
  const specialistPermissions = getSpecialistSubmissionPermissions(selectedSubmissionStage, scoringRole);
  const isScorerRevisionStage = scoringRole === 'SCORER' && selectedSubmissionStage === 'ScorerRevisionRequested';
  const isReviewerRevisionStage = scoringRole === 'REVIEWER' && selectedSubmissionStage === 'ReviewerRevisionRequested';
  const isRevisionScopeStage = isScorerRevisionStage || isReviewerRevisionStage;
  const scorerRevisionScopeLoading = isRevisionScopeStage && !selectedRevisionHistoriesQuery.isSuccess;
  const specialistActionsLocked = !specialistPermissions.canEdit || scorerRevisionScopeLoading;
  const specialistApproveLocked = !specialistPermissions.canApprove || scorerRevisionScopeLoading;
  const specialistRevisionLocked = !specialistPermissions.canRequestRevision;
  const supplementaryAddLocked = !specialistPermissions.canAddSupplementary || scorerRevisionScopeLoading;
  const specialistLockReason = scorerRevisionScopeLoading
    ? 'Đang tải danh sách tiêu chí cần chỉnh sửa.'
    : specialistPermissions.disabledReason;
  // Yêu cầu chỉnh sửa đi theo bậc thang: SCORER → địa phương, REVIEWER → người chấm, SPECIALIST → lãnh đạo ban.
  const revisionTargetLabel = scoringRole === 'SCORER' ? 'địa phương' : scoringRole === 'REVIEWER' ? 'người chấm' : 'lãnh đạo ban';
  const displayGroup = applyOverrides(selectedGroup);
  const resultByCriteriaId = new Map(
    (selectedSubmissionDetailQuery.data?.results ?? []).map((result) => [result.criteriaId, result]),
  );
  const sortedDetailItems = sortTableRows(displayGroup.items, criterionSort, {
    proposed: (item) => item.isAddedBySpecialist ? null : item.proposedScore + item.proposedBonusScore,
    official: (item) => item.isAddedBySpecialist || (item.officialScore === null && item.officialBonusScore === null)
      ? null
      : (item.officialScore ?? 0) + (item.officialBonusScore ?? 0),
  });
  const revisionScopeNote = isScorerRevisionStage
    ? selectedRevisionNotes.reviewer
    : isReviewerRevisionStage
      ? selectedRevisionNotes.specialist
      : null;
  const isScoringCriterionEditable = (item: SpecialistCriteriaItem) => {
    if (item.isDisabled) return false;
    if (!isRevisionScopeStage) return true;
    if (!selectedRevisionHistoriesQuery.isSuccess || !revisionScopeNote) return false;
    if (revisionScopeNote.criteriaIds !== null) return revisionScopeNote.criteriaIds.includes(item.id);
    if (revisionScopeNote.resultIds === null) return true;
    const resultId = resultByCriteriaId.get(item.id)?.id;
    return Boolean(resultId && revisionScopeNote.resultIds.includes(resultId));
  };
  const selectedCriterion = selectedCriterionId
    ? displayGroup.items.find((item) => item.id === selectedCriterionId)
    : undefined;
  const selectedCriterionRevisionLocked = Boolean(selectedCriterion && !isScoringCriterionEditable(selectedCriterion));
  const selectedCriterionLockReason = specialistActionsLocked
    ? specialistLockReason
    : selectedCriterion?.isDisabled
      ? 'Tiêu chí đã bị vô hiệu, chỉ có thể xem dữ liệu đã nộp.'
      : selectedCriterionRevisionLocked
        ? 'Tiêu chí này không nằm trong yêu cầu chỉnh sửa của reviewer.'
        : selectedCriterion?.isAddedBySpecialist
          ? 'Tiêu chí bổ sung không có điểm để chỉnh sửa.'
          : 'Chọn một tiêu chí để sửa điểm.';
  const scoredItems = displayGroup.items.filter((item) => !item.isAddedBySpecialist && !item.isDisabled);
  const scoredCount = scoredItems.filter((item) => item.officialScore !== null && item.officialBonusScore !== null).length;
  const hasMissingApprovalScore = scoredItems.some((item) => item.officialScore === null || item.officialBonusScore === null);
  const approvalDisabledReason = specialistApproveLocked
    ? specialistLockReason
    : scoredItems.length === 0
      ? 'Nhóm tiêu chí không còn tiêu chí đang hiệu lực để duyệt.'
      : hasMissingApprovalScore
        ? 'Vui lòng chấm đủ điểm và điểm thưởng cho tất cả tiêu chí con trước khi duyệt.'
        : undefined;
  const maximumScore = scoredItems.reduce((sum, item) => sum + item.maxProposedScore, 0);
  const specialistScore = scoredItems.reduce((sum, item) => sum + (item.officialScore ?? 0), 0);
  const periodBonusUsed = selectedSubmissionDetailQuery.data?.periodBonusUsed;
  const periodBonusLimit = selectedSubmissionDetailQuery.data?.periodBonusLimit
    ?? selectedGroupDetailQuery.data?.maxBonusPointPerPeriod;
  const revisionCriteria = displayGroup.items.filter((item) => !item.isAddedBySpecialist && !item.isDisabled && resultByCriteriaId.has(item.id));
  const scoreRevisionCriterionLabel = scoreRevisionResult?.criteriaContent
    ?? displayGroup.items.find((item) => item.id === scoreRevisionResult?.criteriaId)?.title
    ?? 'Tiêu chí con';

  const copyProposedScores = () => {
    if (specialistActionsLocked) {
      toast.info(specialistLockReason);
      return;
    }
    // Chỉ điền điểm đề xuất cho các tiêu chí CHƯA có điểm chuyên viên —
    // giữ nguyên tiêu chí đã được chấm/sửa thủ công trước đó.
    const editableItems = displayGroup.items.filter((item) => !item.isAddedBySpecialist && !item.isDisabled && isScoringCriterionEditable(item) && item.officialScore === null);
    if (editableItems.length === 0) {
      toast.info('Tất cả tiêu chí đã có điểm chuyên viên chấm — không ghi đè điểm đã sửa.');
      return;
    }
    const newOverrides = new Map(scoreOverrides);
    for (const item of editableItems) {
      newOverrides.set(item.id, {
        ...newOverrides.get(item.id),
        officialScore: item.proposedScore,
        officialBonusScore: item.proposedBonusScore,
        // scoreReason: item.isAddedBySpecialist ? item.scoreReason : '',
      });
    }
    setScoreOverrides(newOverrides);
    toast.success(isRevisionScopeStage
      ? `Đã sao chép điểm đề xuất cho ${editableItems.length} tiêu chí được yêu cầu chỉnh sửa.`
      : `Đã sao chép điểm đề xuất cho ${editableItems.length} tiêu chí chưa có điểm chuyên viên chấm.`);
  };

  const openForwardDialog = () => {
    if (specialistApproveLocked) {
      toast.info(specialistLockReason);
      return;
    }
    if (scoredItems.length === 0) {
      toast.error('Nhóm tiêu chí không còn tiêu chí đang hiệu lực để gửi duyệt.');
      return;
    }
    const missingScore = scoredItems.some((item) => item.officialScore === null || item.officialBonusScore === null);
    if (missingScore) {
      toast.error('Vui lòng chấm đủ điểm và điểm thưởng cho tất cả tiêu chí.');
      return;
    }
    // const missingReason = displayGroup.items.some((item) => {
    //   const changed = item.officialScore !== item.proposedScore || item.officialBonusScore !== item.proposedBonusScore;
    //   return changed && !item.scoreReason.trim();
    // });
    // if (missingReason) {
    //   toast.error('Vui lòng nhập lý do cho các tiêu chí có điểm chấm khác điểm đề xuất.');
    //   return;
    // }
    if (!specialistPermissions.usesForwardingDialog) {
      setApproving(true);
      void confirmForward({ explanation: '', files: [], onProgress: () => {} })
        .catch(() => undefined)
        .finally(() => setApproving(false));
      return;
    }
    setForwardOpen(true);
  };

  const openSupplementaryDialog = () => {
    if (supplementaryAddLocked) {
      toast.info(specialistLockReason);
      return;
    }
    const submission = submissionByGroup.get(selectedGroup.id);
    if (!submission) {
      toast.error('Nhóm này chưa có hồ sơ để bổ sung tiêu chí.');
      return;
    }
    setSupplementaryOpen(true);
  };

  const buildScoreItems = () => {
    const results = selectedSubmissionDetailQuery.data?.results ?? [];
    return displayGroup.items
      .filter((item) => !item.isAddedBySpecialist && !item.isDisabled && isScoringCriterionEditable(item) && item.officialScore !== null && item.officialBonusScore !== null)
      .map((item) => {
        const result = results.find((r) => r.criteriaId === item.id);
        if (!result) return null;
        return {
          submissionResultId: result.id,
          point: item.officialScore!,
          bonusPoint: item.officialBonusScore!,
          // Chuyên viên so sánh và điều chỉnh trên điểm Địa phương đề xuất.
          // Lưu lý do theo từng tiêu chí để cấp Lãnh đạo kế thừa được đầy đủ lịch sử.
          reason: item.scoreReason.trim() || null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  };

  const uploadPendingScoreAttachments = async () => {
    if (pendingScoreAttachments.size === 0) return;

    const results = selectedSubmissionDetailQuery.data?.results ?? [];
    const uploadedCriteriaIds: string[] = [];
    const skippedCriteriaIds: string[] = [];
    const failedFiles: string[] = [];

    for (const [criteriaId, file] of pendingScoreAttachments) {
      const criterion = displayGroup.items.find((item) => item.id === criteriaId);
      if (isRevisionScopeStage && (!criterion || !isScoringCriterionEditable(criterion))) {
        skippedCriteriaIds.push(criteriaId);
        continue;
      }
      const result = results.find((item) => item.criteriaId === criteriaId);
      if (!result) {
        failedFiles.push(file.name);
        continue;
      }

      try {
        await filesApi.upload(file, {
          displayName: file.name,
          entityType: 'SubmissionResult',
          entityId: result.id,
          category: 'score-update',
        });
        uploadedCriteriaIds.push(criteriaId);
      } catch {
        failedFiles.push(file.name);
      }
    }

    const clearedCriteriaIds = [...uploadedCriteriaIds, ...skippedCriteriaIds];
    if (clearedCriteriaIds.length > 0) {
      setPendingScoreAttachments((current) => {
        const next = new Map(current);
        clearedCriteriaIds.forEach((criteriaId) => next.delete(criteriaId));
        return next;
      });
    }
    if (failedFiles.length > 0) {
      toast.warning(`Điểm đã được lưu nhưng ${failedFiles.length} tệp đính kèm chưa tải lên được.`);
    }
  };

  const refreshSubmissionData = (criteriaChanged = false) => invalidateQueryResources(queryClient, [
    getGetApiV1SubmissionsQueryKey(),
    apiQueryKey({}, { url: '/api/v1/submission-results' }),
    getGetApiV1FilesQueryKey(),
    ...(criteriaChanged ? [getGetApiV1CriteriaGroupsQueryKey()] : []),
  ]);

  const saveDraftScores = async () => {
    if (specialistActionsLocked) {
      toast.info(specialistLockReason);
      return;
    }
    const submission = submissionByGroup.get(selectedGroup.id);
    if (!submission) {
      toast.error('Nhóm này chưa có hồ sơ để chấm điểm.');
      return;
    }
    const items = buildScoreItems();
    if (items.length === 0) {
      toast.info('Chưa có điểm nào để lưu nháp.');
      return;
    }
    setSavingDraft(true);
    let serverChanged = false;
    try {
      await specialistApi.updateScores({ submissionId: submission.id, reason: 'Lưu nháp điểm chấm của chuyên viên', isDraft: true, scoreItems: items });
      serverChanged = true;
      await uploadPendingScoreAttachments();
      await refreshSubmissionData();
      serverChanged = false;
      setScoreOverrides(new Map());
      toast.success('Đã lưu nháp điểm chấm.');
    } catch (error) {
      if (serverChanged) await refreshSubmissionData();
      toast.error('Không lưu được bản nháp điểm chấm.', { description: getFilesApiError(error) });
    } finally {
      setSavingDraft(false);
    }
  };

  const confirmForward = async ({ explanation, files, onProgress }: { explanation: string; files: File[]; onProgress: (percent: number) => void }) => {
    const isDirectApproval = !specialistPermissions.usesForwardingDialog;
    if (specialistApproveLocked) {
      toast.info(specialistLockReason);
      return;
    }
    const submission = submissionByGroup.get(selectedGroup.id);
    if (!submission) {
      toast.error(isDirectApproval ? 'Nhóm này chưa có hồ sơ để duyệt.' : 'Nhóm này chưa có hồ sơ để chuyển.');
      return;
    }
    if (!specialistPermissions.canApprove) {
      toast.error(isDirectApproval ? 'Hồ sơ không ở trạng thái bạn có thể duyệt.' : 'Hồ sơ không ở trạng thái bạn có thể chuyển lên cấp tiếp theo.');
      return;
    }
    if (scoredItems.length === 0) {
      toast.error('Nhóm tiêu chí không còn tiêu chí đang hiệu lực để duyệt.');
      return;
    }
    if (hasMissingApprovalScore) {
      toast.error('Vui lòng chấm đủ điểm và điểm thưởng cho tất cả tiêu chí con trước khi duyệt.');
      return;
    }
    let serverChanged = false;
    try {
      const items = specialistPermissions.canEdit ? buildScoreItems() : [];
      if (specialistPermissions.canEdit) {
        if (items.length > 0) {
          await specialistApi.updateScores({ submissionId: submission.id, reason: isDirectApproval ? 'Lưu điểm chấm trước khi duyệt hồ sơ' : 'Lưu điểm chấm trước khi chuyển hồ sơ', scoreItems: items });
          serverChanged = true;
        }
        serverChanged ||= pendingScoreAttachments.size > 0;
        await uploadPendingScoreAttachments();
      }
      if (isDirectApproval) {
        await specialistApi.approveSubmission(submission.id);
      } else {
        await specialistApi.forwardSubmission(submission.id, explanation, files, onProgress);
      }
      serverChanged = true;
      await refreshSubmissionData();
      serverChanged = false;
      setScoreOverrides(new Map());
      toast.success(isDirectApproval ? 'Đã duyệt hồ sơ.' : `Đã chuyển hồ sơ — ${specialistPermissions.forwardLabel}.`);
    } catch (error) {
      if (serverChanged) await refreshSubmissionData();
      toast.error(isDirectApproval ? 'Không thể duyệt hồ sơ.' : `Không thể chuyển hồ sơ (${specialistPermissions.forwardLabel}).`, { description: getFilesApiError(error) });
      throw error;
    }
  };

  const point = (value: number | null | undefined) => value?.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '—';
  const criterionCode = (item: SpecialistCriteriaItem) => adminDetail
    ? [adminDetail.groupNumber, displayGroup.items.indexOf(item) + 1].join('.')
    : item.code;
  const keyword = criterionSearch.trim().toLocaleLowerCase('vi-VN');
  const visibleCriteria = isAdminDetail
    ? sortedDetailItems.filter(item => (criterionCode(item) + ' ' + item.title).toLocaleLowerCase('vi-VN').includes(keyword))
    : [];
  if (isAdminDetail && !criterionSort) visibleCriteria.sort((a, b) => a.code.localeCompare(b.code, 'vi', { numeric: true }));
  const submissionHistory = selectedSubmission && (
        <RevisionHistorySection
          submissionId={selectedSubmission.id}
          results={(selectedSubmissionDetailQuery.data?.results ?? []).map((result) => ({
            id: result.id,
            criteriaId: result.criteriaId,
            criteriaContent: result.criteriaContent,
            point: result.point,
            bonusPoint: result.bonusPoint,
            explanation: result.explanation,
          }))}
        />
      );
  const DetailBody = isAdminDetail ? 'div' : Fragment;
  const groupBackPath = district ? withGroupPeriodFilter(`${basePath}/${district.localityId}`) : withGroupPeriodFilter(basePath);
  const requestLeaveDetail = () => {
    if (adminDetail) {
      if (leaveGuard?.current) leaveGuard.current(adminDetail.closeDialog);
      else adminDetail.closeDialog();
    } else if (hasUnsavedScores) setLeaveConfirmOpen(true);
    else navigate(groupBackPath);
  };

  return (
    <div className={isAdminDetail ? 'flex min-h-0 flex-1 flex-col' : 'space-y-5 pb-6'}>
      {!isEmbedded && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Link className="hover:text-primary" to={withGroupPeriodFilter(basePath)}>Danh sách địa phương</Link>
            <span>/</span>
            <Link className="hover:text-primary" to={withGroupPeriodFilter(`${basePath}/${district.localityId}`)}>{district.localityName}</Link>
            <span>/</span>
            <span className="font-medium text-foreground">{selectedGroup.groupName}</span>
          </div>
          <PageHeader
            title="Chi tiết chấm điểm kết quả tiêu chí"
            description={`${district.localityName} · ${selectedGroup.groupName}`}
            actions={<Button variant="back" render={<Link to={withGroupPeriodFilter(`${basePath}/${district.localityId}`)} />} nativeButton={false}><ArrowLeft className="size-4" />Quay lại nhóm tiêu chí</Button>}
          />
        </>
      )}

      <DetailBody {...(isAdminDetail ? { className: 'min-h-0 flex-1 overflow-y-auto px-4 pt-3 sm:px-5' } : {})}>
      <section className="overflow-hidden rounded-lg border border-border bg-card" aria-label="Tóm tắt hồ sơ chấm điểm">
        <div className={isAdminDetail ? 'grid grid-cols-2 gap-px bg-border sm:grid-cols-4 [&>div]:px-3 [&>div]:py-2' : 'grid gap-px bg-border sm:grid-cols-2 xl:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]'}>
          {!isAdminDetail && <div className="bg-card px-4 py-3.5 sm:col-span-2 xl:col-span-1">
            <p className="text-xs font-medium text-muted-foreground">Địa phương</p>
            <p className="mt-1 truncate text-sm font-semibold text-foreground">{district.localityName}</p>
          </div>}
          <div className="bg-card px-4 py-3.5">
            <p className="text-xs font-medium text-muted-foreground">Trạng thái</p>
            <div className="mt-1"><GroupStatusBadge status={displayGroup.status} role={scoringRole} stage={selectedSubmissionStage} /></div>
          </div>
          <div className="bg-card px-4 py-3.5">
            <p className="text-xs font-medium text-muted-foreground">Đã chấm</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-foreground">{scoredCount}<span className="text-sm font-normal text-muted-foreground"> / {scoredItems.length} tiêu chí</span></p>
          </div>
          <div className="bg-card px-4 py-3.5">
            <p className="text-xs font-medium text-muted-foreground">Điểm chuyên viên</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-foreground">{isAdminDetail ? point(specialistScore) : formatPoint(specialistScore)}<span className={isAdminDetail ? 'text-sm font-normal text-muted-foreground' : 'text-sm font-normal text-success'}> / {isAdminDetail ? point(maximumScore) : formatPoint(maximumScore)}</span></p>
          </div>
          <div className="bg-card px-4 py-3.5">
            <p className="text-xs font-medium text-muted-foreground">Điểm thưởng</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
              {isAdminDetail ? point(periodBonusUsed) : periodBonusUsed == null ? '—' : formatPoint(periodBonusUsed)}
              <span className={isAdminDetail ? 'text-sm font-normal text-muted-foreground' : 'text-sm font-normal text-success'}> / {isAdminDetail ? point(periodBonusLimit) : periodBonusLimit == null ? '—' : formatPoint(periodBonusLimit)}</span>
            </p>
          </div>
        </div>
      </section>

      {/* <StatusStepper state={stepperState} hasRevisionRequest={selectedGroup.hasModificationRequest} revisionTarget="LOCAL" /> */}

      {selectedGroup.modificationNote && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" />
          <div><p className="font-medium">Yêu cầu chỉnh sửa</p><p className="mt-0.5 text-foreground">{selectedGroup.modificationNote}</p></div>
        </div>
      )}

      {scoringRole === 'REVIEWER' && selectedSubmissionStage === 'ReviewerRevisionRequested' && selectedRevisionNotes.specialist && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Yêu cầu chỉnh sửa từ Chuyên viên</p>
            <div className="mt-1"><RevisionNoteView note={selectedRevisionNotes.specialist} reasonClassName="text-sm leading-5 text-foreground" onPreview={openRevisionFilePreview} /></div>
          </div>
        </div>
      )}

      {isAdminDetail ? (
        <>
          <div className="z-20 flex flex-wrap items-center gap-2 border-b bg-card py-3 lg:sticky lg:top-0">
            <label className="relative min-w-40 flex-1 lg:max-w-72">
              <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
              <Input type="search" aria-label="Tìm tiêu chí" placeholder="Tìm tiêu chí..." className="h-10 pl-9"
                value={criterionSearch} onChange={event => setCriterionSearch(event.target.value)} />
            </label>
            <FilterSelect label="Sắp xếp" allLabel="Theo mã" options={SPECIALIST_DETAIL_SORT_OPTIONS}
              value={SPECIALIST_DETAIL_SORT_OPTIONS.find(option => option.sort.column === criterionSort?.column)?.value ?? ''}
              onChange={value => setCriterionSort(SPECIALIST_DETAIL_SORT_OPTIONS.find(option => option.value === value)?.sort ?? null)} />
            <div className="lg:ml-auto"><Button variant="outline" onClick={() => setDocumentsOpen(true)}><FileText className="size-4" />Hồ sơ đính kèm</Button></div>
            <Button variant="outline" onClick={copyProposedScores} disabledReason={specialistActionsLocked ? specialistLockReason : undefined} disabled={!scoredItems.length || specialistActionsLocked}><Sparkles className="size-4" />Cho điểm theo đề xuất</Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline">••• Thao tác khác</Button>} />
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={!selectedSubmission} onClick={() => setHistoryOpen(true)}>Lịch sử các lần nộp</DropdownMenuItem>
                <DropdownMenuItem disabled={!selectedCriterion} onClick={() => setCriterionDetailOpen(true)}>Xem chi tiết</DropdownMenuItem>
                {specialistPermissions.canEdit && <DropdownMenuItem disabled={!selectedCriterion || selectedCriterion.isAddedBySpecialist || selectedCriterionRevisionLocked || specialistActionsLocked} onClick={() => setScoreEditOpen(true)}>Sửa điểm</DropdownMenuItem>}
                <DropdownMenuItem disabled={supplementaryAddLocked} onClick={openSupplementaryDialog}>Thêm tiêu chí bổ sung</DropdownMenuItem>
                {scoringRole === 'SPECIALIST' && <DropdownMenuItem disabled={!selectedGroupDetailQuery.data?.deadline} onClick={() => setExtensionOpen(true)}>Gia hạn nộp</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Dialog open={documentsOpen} onOpenChange={setDocumentsOpen}>
            <DialogContent className="max-h-[80dvh] overflow-y-auto sm:max-w-2xl">
              <DialogHeader><DialogTitle>Hồ sơ đính kèm</DialogTitle><DialogDescription>{selectedGroup.groupName}</DialogDescription></DialogHeader>
              {(specialistForwarding || specialistForwardingFiles.length > 0) && (
                <ForwardingDocumentsDialog documents={[{ label: 'Hồ sơ Chuyên viên chuyển lên', explanationLabel: 'Diễn giải hồ sơ từ chuyên viên', explanation: specialistForwarding?.reason, files: specialistForwardingFiles }]} onPreview={(file) => setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName || 'Tệp đính kèm' })} />
              )}
              {displayGroup.items.filter(item => item.evidenceFiles.length || item.supplementaryFiles.length).map(item => (
                <section key={item.id} className="space-y-2">
                  <h3 className="text-sm font-medium">{item.title}</h3>
                  <EvidenceInlineList files={[...item.evidenceFiles, ...item.supplementaryFiles]} onPreview={openEvidencePreview} />
                </section>
              ))}
              {!specialistForwarding && !specialistForwardingFiles.length && !displayGroup.items.some(item => item.evidenceFiles.length || item.supplementaryFiles.length) && <p>Chưa có hồ sơ đính kèm.</p>}
            </DialogContent>
          </Dialog>
          <div className="space-y-2.5 py-3">
            {!visibleCriteria.length && <p className="py-8 text-center text-sm text-muted-foreground">Không có tiêu chí phù hợp.</p>}
            {visibleCriteria.map(item => {
              const expanded = selectedCriterionId === item.id;
              const result = resultByCriteriaId.get(item.id);
              const scored = item.officialScore !== null && item.officialBonusScore !== null;
              const notes = leaderRevisionNotesForResult(selectedRevisionNotes.scorerRequest, result?.id, result?.criteriaId);
              const leaderNotes = leaderRevisionNotesForResult(selectedRevisionNotes.leaderRequest, result?.id, result?.criteriaId);
              const canEditScore = specialistPermissions.canEdit && !specialistActionsLocked && !item.isAddedBySpecialist && isScoringCriterionEditable(item);
              const showBonus = item.maxProposedBonusScore > 0 || item.proposedBonusScore > 0 || !!item.officialBonusScore;
              return (
                <article key={item.id} className="overflow-hidden rounded-[10px] border bg-card text-sm">
                  <div className="grid grid-cols-2 items-center gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_140px_160px_136px]">
                    <button type="button" aria-expanded={expanded} className="col-span-2 min-w-0 text-left lg:col-span-1"
                      onClick={() => setSelectedCriterionId(expanded ? null : item.id)}>
                      <span className="flex items-start gap-2 font-semibold">
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{criterionCode(item)}</span>
                        <span className={expanded ? 'break-words' : 'truncate'} title={item.title}>{item.title}</span>
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">{item.evidenceFiles.length} file minh chứng · {expanded ? 'Thu gọn' : 'Xem chi tiết'}</span>
                    </button>
                    <div>
                      <p className="text-xs text-muted-foreground">ĐP đề xuất</p>
                      <p className="font-semibold">{item.isAddedBySpecialist ? '—' : <>{point(item.proposedScore)} <span className="font-normal text-muted-foreground">/ {formatPoint(item.maxProposedScore)}</span></>}</p>
                      {showBonus && <p className="text-xs">Thưởng {point(item.proposedBonusScore)} / {formatPoint(item.maxProposedBonusScore)}</p>}
                    </div>
                    <div>
                      <p className="mb-1 text-xs text-muted-foreground">Chuyên viên chấm</p>
                      <button disabled={!canEditScore} className="min-w-16 rounded-md border px-2 py-1 text-left enabled:hover:border-primary" aria-label={'Sửa điểm ' + item.title}
                        onClick={() => { setSelectedCriterionId(item.id); setScoreEditOpen(true); }}>
                        {point(item.officialScore)}
                      </button>
                      {showBonus && <p className="mt-1 text-xs">Thưởng {point(item.officialBonusScore)}</p>}
                    </div>
                    <div className="col-span-2 flex items-center gap-2 lg:col-span-1">
                      <Badge variant="secondary" className={scored && !item.isDisabled ? 'bg-success/10 text-success' : ''}>
                        {item.isDisabled ? 'Vô hiệu' : item.isAddedBySpecialist ? 'Tiêu chí bổ sung' : scored ? 'Đã chấm' : 'Chưa chấm'}
                      </Badge>
                      <button type="button" className="ml-auto p-1" aria-label={(expanded ? 'Thu gọn ' : 'Mở ') + item.title} aria-expanded={expanded} onClick={() => setSelectedCriterionId(expanded ? null : item.id)}>
                        <ChevronDown className={cn('size-4', expanded && 'rotate-180')} />
                      </button>
                    </div>
                  </div>
                  {expanded && (
                    <div className="grid gap-4 border-t bg-muted/20 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,30%)]">
                      <div className="min-w-0 space-y-1 break-words text-sm leading-5 text-muted-foreground">
                        <h4 className="text-xs font-medium">Nội dung diễn giải</h4>
                        <div><ClampedText text={item.explanation} /></div>
                        <button className="mr-3 text-xs font-medium text-primary" onClick={() => setExpandedCriterionHistoryId(expandedCriterionHistoryId === item.id ? null : item.id)}>Lịch sử chấm</button>
                        {result && result.officialReason !== null && <button className="text-xs text-primary" onClick={() => setScoreRevisionResult(result)}>Xem điểm đã sửa</button>}
                        {notes.length > 0 && <RevisionNotesView notes={notes} onPreview={openRevisionFilePreview} />}
                        {leaderNotes.length > 0 && <RevisionNotesView notes={leaderNotes} onPreview={openRevisionFilePreview} />}
                      </div>
                      <div className="min-w-0">
                        <EvidenceInlineList files={item.evidenceFiles} countLabel="minh chứng" onPreview={openEvidencePreview} />
                        {item.supplementaryFiles.length > 0 && <EvidenceInlineList files={item.supplementaryFiles} countLabel="tệp bổ sung" onPreview={openEvidencePreview} />}
                      </div>
                      {expandedCriterionHistoryId === item.id && <div className="lg:col-span-2"><CriterionHistoryPanel resultId={result?.id} currentPoint={item.proposedScore} currentBonusPoint={item.proposedBonusScore} currentExplanation={item.explanation || null} /></div>}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      ) : (
      <div className="overflow-clip rounded-lg border border-border border-t-2 border-t-primary bg-card">
        <TableSectionHeader
          title="Chi tiết tiêu chí con"
          countLabel={`${selectedGroup.items.length} tiêu chí`}
          actions={
            (specialistForwarding || specialistForwardingFiles.length > 0) ? (
              <ForwardingDocumentsDialog documents={[{ label: 'Hồ sơ Chuyên viên chuyển lên', explanationLabel: 'Diễn giải hồ sơ từ chuyên viên', explanation: specialistForwarding?.reason, files: specialistForwardingFiles }]} onPreview={(file) => setPreviewFile({ id: file.id, originalName: file.displayName || file.originalName || 'Tệp đính kèm' })} />
            ) : undefined
          }
        />

        <div className="sticky top-[-16px] z-30 isolate sm:top-[-24px]">
        <div className="flex flex-col gap-3 border-b border-border bg-card px-4 py-3 shadow-[0_6px_12px_-12px_rgba(31,27,26,0.22)] sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap">
            <TableSortSelect sort={criterionSort} options={SPECIALIST_DETAIL_SORT_OPTIONS} onChange={setCriterionSort} />
            <TableColumnVisibility
              storageKey="specialist-review-criteria"
              columns={[
                { id: 'criterion', label: 'Tiêu chí con' },
                { id: 'evidence', label: 'Minh chứng' },
                { id: 'proposed', label: 'Địa phương đề xuất' },
                { id: 'explanation', label: 'Nội dung diễn giải' },
                { id: 'score', label: 'Chuyên viên chấm' },
                { id: 'specialist-revision-note', label: 'Yêu cầu chỉnh sửa chuyên viên' },
                { id: 'leader-revision-note', label: 'Yêu cầu chỉnh sửa lãnh đạo ban' },
              ]}
            />
            <Button variant="info" hideWhen={!selectedCriterion} disabled={!selectedCriterion} onClick={() => setCriterionDetailOpen(true)}>
              <Eye className="size-4" />Xem chi tiết
            </Button>
            {specialistPermissions.canEdit && (
              <>
                <Button
                  variant="edit"
                  hideWhen={!selectedCriterion}
                  disabled={!selectedCriterion || selectedCriterion.isAddedBySpecialist || selectedCriterion.isDisabled || specialistActionsLocked || selectedCriterionRevisionLocked}
                  disabledReason={selectedCriterionLockReason}
                  onClick={() => setScoreEditOpen(true)}
                >
                  <Edit3 className="size-4" />Sửa điểm
                </Button>
                <Button variant="default" onClick={copyProposedScores} disabled={displayGroup.items.length === 0 || specialistActionsLocked} disabledReason={specialistActionsLocked ? specialistLockReason : 'Nhóm tiêu chí chưa có tiêu chí con.'}><Sparkles className="size-4" />Cho điểm theo đề xuất</Button>
              </>
            )}
            {/* Reviewer không chấm điểm (canEdit=false) nhưng vẫn được thêm tiêu chí bổ sung khi hồ sơ đang ở bước của mình. */}
            <Button variant="success" onClick={openSupplementaryDialog} disabled={supplementaryAddLocked} disabledReason={supplementaryAddLocked ? specialistLockReason : undefined}><FilePlus2 className="size-4" />Thêm tiêu chí bổ sung</Button>
            {scoringRole === 'SPECIALIST' && (
              <Button variant="outline" className="border-info/60 text-info-foreground hover:bg-info/10 hover:text-info-foreground sm:col-span-2 lg:col-span-1" disabled={!selectedGroupDetailQuery.data?.deadline} disabledReason={!selectedGroupDetailQuery.data?.deadline ? 'Nhóm tiêu chí chưa có hạn nộp.' : undefined} onClick={() => setExtensionOpen(true)}>
                <CalendarClock className="size-4" />Gia hạn nộp
              </Button>
            )}
          </div>
        </div>
        <div className="hidden overflow-hidden bg-primary xl:block">
          <div ref={tableHeaderInnerRef} className="will-change-transform">
            <Table data-column-visibility-table="specialist-review-criteria" containerClassName="!overflow-visible" className="w-full min-w-[1800px] table-fixed">
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[15%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[13%]" />
            </colgroup>
            <TableHeader>
              <TableRow className="bg-primary hover:bg-primary">
                <TableHead className="sticky top-0 z-10 whitespace-normal border-r border-white/30 bg-primary px-4 py-3 leading-5 text-primary-foreground">Tiêu chí con</TableHead>
                <TableHead className="sticky top-0 z-10 whitespace-normal border-r border-white/30 bg-primary px-4 py-3 leading-5 text-primary-foreground">Minh chứng</TableHead>
                <SortableTableHead column="proposed" label="Địa phương đề xuất" ariaLabel="Địa phương đề xuất" sort={criterionSort} onSort={() => setCriterionSort((current) => toggleTableSort(current, 'proposed', 'desc'))} className="sticky top-0 z-10 whitespace-normal border-r border-white/30 bg-primary" />
                <TableHead className="sticky top-0 z-10 whitespace-normal border-r border-white/30 bg-primary px-4 py-3 leading-5 text-primary-foreground">Nội dung diễn giải</TableHead>
                <SortableTableHead column="official" label="Chuyên viên chấm" ariaLabel="Chuyên viên chấm" sort={criterionSort} onSort={() => setCriterionSort((current) => toggleTableSort(current, 'official', 'desc'))} className="sticky top-0 z-10 whitespace-normal border-r border-white/30 bg-primary" />
                <TableHead className="sticky top-0 z-10 whitespace-normal border-r border-white/30 bg-primary px-4 py-3 text-center leading-5 text-primary-foreground">Yêu cầu chỉnh sửa chuyên viên</TableHead>
                <TableHead className="sticky top-0 z-10 whitespace-normal bg-primary px-4 py-3 text-center leading-5 text-primary-foreground">Yêu cầu chỉnh sửa lãnh đạo ban</TableHead>
              </TableRow>
            </TableHeader>
            </Table>
          </div>
        </div>
        </div>

        <div
          className="hidden overflow-x-auto xl:block"
          onScroll={(event) => {
            if (tableHeaderInnerRef.current) {
              tableHeaderInnerRef.current.style.transform = `translateX(-${event.currentTarget.scrollLeft}px)`;
            }
          }}
        >
          <Table data-column-visibility-table="specialist-review-criteria" containerClassName="overflow-visible" className="w-full min-w-[1800px] table-fixed">
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[15%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[13%]" />
            </colgroup>
            <TableBody>
              {sortedDetailItems.map((item) => {
                const result = resultByCriteriaId.get(item.id);
                const reviewerNote = isScorerRevisionStage
                  ? revisionNoteForResult(selectedRevisionNotes.reviewer, result)
                  : isReviewerRevisionStage
                    ? revisionNoteForResult(selectedRevisionNotes.specialist, result)
                    : null;
                const specialistRevisionNotes = leaderRevisionNotesForResult(selectedRevisionNotes.scorerRequest, result?.id, result?.criteriaId);
                const leaderRevisionNotes = leaderRevisionNotesForResult(selectedRevisionNotes.leaderRequest, result?.id, result?.criteriaId);
                const historyExpanded = expandedCriterionHistoryId === item.id;
                return (
                  <Fragment key={item.id}>
                  <TableRow
                  aria-selected={selectedCriterionId === item.id}
                  className={selectedCriterionId === item.id ? 'cursor-pointer align-top bg-primary/[0.055] shadow-[inset_3px_0_0_#009ee3] hover:bg-primary/[0.07]' : 'cursor-pointer align-top hover:bg-muted/60'}
                  onClick={() => setSelectedCriterionId(item.id)}
                >
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5">
                    <TruncatedText
                      as="p"
                      value={item.title}
                      maxLines={4}
                      tooltipClassName="max-w-md p-3 text-sm leading-5"
                      className="font-semibold leading-5 text-foreground"
                      aria-label={`Xem đầy đủ tiêu chí: ${item.title}`}
                    />
                    <p className="mt-2 text-xs font-medium text-muted-foreground">{item.code}</p>
                    {item.isAddedBySpecialist && <Badge className="mt-3 bg-primary/10 text-primary">Tiêu chí bổ sung</Badge>}
                    {item.isDisabled && <Badge variant="secondary" className="mt-3">Vô hiệu</Badge>}
                    {reviewerNote && <Badge variant="warning" className="mt-3">Yêu cầu chỉnh sửa</Badge>}
                    {result && (
                      <div className="mt-3 flex flex-wrap items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-info-foreground hover:bg-info/10 hover:text-info-foreground dark:text-info"
                          aria-expanded={historyExpanded}
                          onClick={(event) => {
                            event.stopPropagation();
                            setExpandedCriterionHistoryId(historyExpanded ? null : item.id);
                          }}
                        >
                          {historyExpanded ? <ChevronDown className="size-4" /> : <History className="size-4" />}
                          {historyExpanded ? 'Ẩn lịch sử' : 'Xem lịch sử'}
                        </Button>
                        {result.officialReason !== null && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 px-2 text-info-foreground hover:bg-info/10 hover:text-info-foreground dark:text-info"
                            onClick={(event) => {
                              event.stopPropagation();
                              setScoreRevisionResult(result);
                            }}
                          >
                            <Eye className="size-4" />Xem điểm đã sửa
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5">
                    <EvidenceInlineList files={item.evidenceFiles} onPreview={openEvidencePreview} />
                  </TableCell>
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5"><ProposedScoreSummary item={item} /></TableCell>
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5 text-sm leading-6 text-muted-foreground"><ClampedText text={item.explanation} /></TableCell>
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5" onClick={(event) => event.stopPropagation()}>
                    {item.isAddedBySpecialist ? (
                      <p className="text-sm text-muted-foreground">—</p>
                    ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <SpecialistScoreInput
                        label="Điểm"
                        value={item.officialScore}
                        maximum={item.maxProposedScore}
                        disabled
                        onFocus={() => setSelectedCriterionId(item.id)}
                        onChange={(value) => updateCriterion(item.id, { officialScore: value })}
                      />
                      <SpecialistScoreInput
                        label="Điểm thưởng"
                        value={item.officialBonusScore}
                        maximum={item.maxProposedBonusScore}
                        disabled
                        onFocus={() => setSelectedCriterionId(item.id)}
                        onChange={(value) => updateCriterion(item.id, { officialBonusScore: value })}
                      />
                    </div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal border-r border-primary/15 px-4 py-5 text-center align-top"><RevisionNotesView notes={specialistRevisionNotes} onPreview={openRevisionFilePreview} /></TableCell>
                  <TableCell className="whitespace-normal px-4 py-5 text-center align-top"><RevisionNotesView notes={leaderRevisionNotes} onPreview={openRevisionFilePreview} /></TableCell>
                  </TableRow>
                  {historyExpanded && (
                  <TableRow className="bg-muted/20 hover:bg-muted/20">
                    <TableCell colSpan={7} className="px-4 py-3">
                      <CriterionHistoryPanel
                        resultId={result?.id}
                        currentPoint={item.proposedScore}
                        currentBonusPoint={item.proposedBonusScore}
                        currentExplanation={item.explanation || null}
                      />
                    </TableCell>
                  </TableRow>
                  )}
                  </Fragment>
                );
              })}
              {displayGroup.items.length === 0 && <TableRow><TableCell colSpan={7} className="h-32 text-center text-muted-foreground">Nhóm này chưa có tiêu chí con.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>

        <div className="divide-y divide-border xl:hidden">
          {sortedDetailItems.map((item) => {
            const result = resultByCriteriaId.get(item.id);
            const reviewerNote = isScorerRevisionStage
                  ? revisionNoteForResult(selectedRevisionNotes.reviewer, result)
                  : isReviewerRevisionStage
                    ? revisionNoteForResult(selectedRevisionNotes.specialist, result)
                    : null;
            const specialistRevisionNotes = leaderRevisionNotesForResult(selectedRevisionNotes.scorerRequest, result?.id, result?.criteriaId);
            const leaderRevisionNotes = leaderRevisionNotesForResult(selectedRevisionNotes.leaderRequest, result?.id, result?.criteriaId);
            const historyExpanded = expandedCriterionHistoryId === item.id;
            return (
            <article key={item.id} className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-primary">{item.code}</p>
                  <h3 className="mt-1 font-semibold leading-5 text-foreground">{item.title}</h3>
                </div>
                {item.isAddedBySpecialist && <Badge className="bg-primary/10 text-primary">Tiêu chí bổ sung</Badge>}
                {reviewerNote && <Badge variant="warning">Yêu cầu chỉnh sửa</Badge>}
              </div>
              <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xs font-semibold text-foreground">Minh chứng</h4>
                    <div className="mt-2">
                      <EvidenceInlineList files={item.evidenceFiles} onPreview={openEvidencePreview} />
                    </div>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-foreground">Nội dung diễn giải</h4>
                    <div className="mt-2"><ClampedText text={item.explanation} /></div>
                  </div>
                  {(specialistRevisionNotes.length > 0 || leaderRevisionNotes.length > 0) && (
                    <dl className="divide-y divide-border overflow-hidden rounded-md border border-border">
                      <div className="p-3"><dt className="text-xs font-medium text-muted-foreground">Yêu cầu chỉnh sửa chuyên viên</dt><dd className="mt-1"><RevisionNotesView notes={specialistRevisionNotes} reasonClassName="text-sm leading-5 text-foreground" onPreview={openRevisionFilePreview} /></dd></div>
                      <div className="p-3"><dt className="text-xs font-medium text-muted-foreground">Yêu cầu chỉnh sửa lãnh đạo ban</dt><dd className="mt-1"><RevisionNotesView notes={leaderRevisionNotes} reasonClassName="text-sm leading-5 text-foreground" onPreview={openRevisionFilePreview} /></dd></div>
                    </dl>
                  )}
                </div>
                <div className="space-y-4 rounded-md border border-border bg-muted/30 p-4">
                  <div>
                    <h4 className="text-xs font-semibold text-foreground">Địa phương đề xuất</h4>
                    <div className="mt-2"><ProposedScoreSummary item={item} /></div>
                  </div>
                  {!item.isAddedBySpecialist && (
                  <div className="border-t border-border pt-4">
                    <h4 className="text-xs font-semibold text-foreground">Chuyên viên chấm</h4>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <SpecialistScoreInput
                        label="Điểm"
                        value={item.officialScore}
                        maximum={item.maxProposedScore}
                        disabled
                        onFocus={() => setSelectedCriterionId(item.id)}
                        onChange={(value) => updateCriterion(item.id, { officialScore: value })}
                      />
                      <SpecialistScoreInput
                        label="Điểm thưởng"
                        value={item.officialBonusScore}
                        maximum={item.maxProposedBonusScore}
                        disabled
                        onFocus={() => setSelectedCriterionId(item.id)}
                        onChange={(value) => updateCriterion(item.id, { officialBonusScore: value })}
                      />
                    </div>
                  </div>
                  )}
                </div>
              </div>
              {result && (
                <div className="mt-4 border-t border-border pt-4">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full sm:w-auto"
                      aria-expanded={historyExpanded}
                      onClick={() => setExpandedCriterionHistoryId(historyExpanded ? null : item.id)}
                    >
                      {historyExpanded ? <ChevronDown className="size-4" /> : <History className="size-4" />}
                      {historyExpanded ? 'Ẩn lịch sử tiêu chí' : 'Xem lịch sử tiêu chí'}
                    </Button>
                    {result.officialReason !== null && <Button type="button" variant="info" className="w-full sm:w-auto" onClick={() => setScoreRevisionResult(result)}><Eye className="size-4" />Xem điểm đã sửa</Button>}
                  </div>
                  {historyExpanded && (
                    <div className="mt-3">
                      <CriterionHistoryPanel
                        resultId={result.id}
                        currentPoint={item.proposedScore}
                        currentBonusPoint={item.proposedBonusScore}
                        currentExplanation={item.explanation || null}
                      />
                    </div>
                  )}
                </div>
              )}
            </article>
            );
          })}
          {displayGroup.items.length === 0 && <p className="px-4 py-12 text-center text-sm text-muted-foreground">Nhóm này chưa có tiêu chí con.</p>}
        </div>
        <div className="sticky bottom-0 z-30 flex flex-col gap-2 border-t border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={requestLeaveDetail}>Đóng</Button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button variant="outline" className="border-warning/60 text-warning-foreground hover:bg-warning/10 hover:text-warning-foreground" disabled={specialistRevisionLocked || selectedSubmissionDetailQuery.isLoading} disabledReason={specialistRevisionLocked ? specialistLockReason : selectedSubmissionDetailQuery.isLoading ? 'Đang tải chi tiết hồ sơ.' : undefined} onClick={() => setRevisionOpen(true)}>
              <AlertCircle className="size-4 text-warning" />Yêu cầu chỉnh sửa
            </Button>
            {specialistPermissions.canEdit && (
              <Button variant="default" onClick={() => void saveDraftScores()} disabled={savingDraft || specialistActionsLocked} disabledReason={specialistActionsLocked ? specialistLockReason : undefined}><Save className="size-4" />{savingDraft ? 'Đang lưu' : 'Lưu nháp'}</Button>
            )}
            <Button onClick={openForwardDialog} disabled={approving || specialistApproveLocked || scoredItems.length === 0 || hasMissingApprovalScore} disabledReason={approvalDisabledReason}>
              {scoringRole === 'SPECIALIST' ? <CheckCircle2 className="size-4" /> : <Send className="size-4" />}
              {approving ? 'Đang duyệt…' : scoringRole === 'SPECIALIST' ? 'Duyệt' : specialistPermissions.forwardLabel}
            </Button>
          </div>
        </div>
      </div>
      )}

      {isAdminDetail ? (
        <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
          <DialogContent className="max-h-[80dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader><DialogTitle>Lịch sử các lần nộp</DialogTitle><DialogDescription>{selectedGroup.groupName}</DialogDescription></DialogHeader>
            {submissionHistory}
          </DialogContent>
        </Dialog>
      ) : submissionHistory}
      </DetailBody>
      {isAdminDetail && (
        <div className="flex shrink-0 flex-col gap-2 border-t border-border bg-card px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground" role="status">
              {savingDraft ? 'Đang lưu… · ' : hasUnsavedScores ? 'Có thay đổi chưa lưu · ' : ''}Còn {scoredItems.length - scoredCount} tiêu chí chưa chấm
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={requestLeaveDetail}>Đóng</Button>
            <Button variant="outline" className="border-warning/60 text-warning-foreground hover:bg-warning/10 hover:text-warning-foreground" disabled={specialistRevisionLocked || selectedSubmissionDetailQuery.isLoading} disabledReason={specialistRevisionLocked ? specialistLockReason : selectedSubmissionDetailQuery.isLoading ? 'Đang tải chi tiết hồ sơ.' : undefined} onClick={() => setRevisionOpen(true)}>
              <AlertCircle className="size-4 text-warning" />Yêu cầu chỉnh sửa
            </Button>
            <Button variant="outline" onClick={() => void saveDraftScores()} disabled={savingDraft || specialistActionsLocked} disabledReason={specialistActionsLocked ? specialistLockReason : undefined}><Save className="size-4" />{savingDraft ? 'Đang lưu' : 'Lưu nháp'}</Button>
            <Button onClick={openForwardDialog} disabled={approving || specialistApproveLocked || scoredItems.length === 0 || hasMissingApprovalScore} disabledReason={approvalDisabledReason}>
              {scoringRole === 'SPECIALIST' ? <CheckCircle2 className="size-4" /> : <Send className="size-4" />}
              {approving ? 'Đang duyệt…' : scoringRole === 'SPECIALIST' || specialistPermissions.forwardLabel === 'Duyệt' ? 'Duyệt nhóm tiêu chí' : specialistPermissions.forwardLabel}
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={leaveConfirmOpen}
        onOpenChange={setLeaveConfirmOpen}
        title="Đóng khi chưa lưu?"
        description="Điểm chấm đã thay đổi nhưng chưa được lưu nháp. Nếu đóng bây giờ, các thay đổi này sẽ mất."
        confirmLabel="Đóng không lưu"
        onConfirm={() => { setLeaveConfirmOpen(false); if (isAdminDetail) pendingLeave.current?.(); else navigate(groupBackPath); }}
      />

      <SupplementaryDialog
        open={supplementaryOpen}
        onOpenChange={setSupplementaryOpen}
        onSave={async ({ name, reason, file }) => {
          if (supplementaryAddLocked) {
            toast.info(specialistLockReason);
            return false;
          }
          const submission = submissionByGroup.get(selectedGroup.id);
          if (!submission) {
            toast.error('Nhóm này chưa có hồ sơ để bổ sung tiêu chí.');
            return false;
          }

          let serverChanged = false;
          try {
            const response = await specialistApi.addSupplementaryCriteria({
              submissionId: submission.id,
              content: name.trim(),
              note: reason.trim(),
            });
            serverChanged = true;
            if (file) {
              await filesApi.upload(file, {
                displayName: file.name,
                entityType: 'SubmissionResult',
                entityId: response.submissionResultId,
                category: 'supplementary',
              });
            }
            await refreshSubmissionData(true);
            serverChanged = false;
            toast.success('Đã thêm tiêu chí bổ sung. Hồ sơ đã chuyển về địa phương để bổ sung.');
            return true;
          } catch (error) {
            if (serverChanged) await refreshSubmissionData(true);
            toast.error('Không thể thêm tiêu chí bổ sung.', { description: getFilesApiError(error) });
            return false;
          }
        }}
      />
      <CriterionDetailDialog
        item={selectedCriterion}
        open={criterionDetailOpen}
        onOpenChange={setCriterionDetailOpen}
        onPreviewEvidence={(file) => {
          setCriterionDetailOpen(false);
          openEvidencePreview(file);
        }}
        onEdit={(item) => {
          if (specialistActionsLocked) {
            toast.info(specialistLockReason);
            return;
          }
          if (!isScoringCriterionEditable(item)) {
            toast.info('Chỉ được sửa các tiêu chí có trong yêu cầu chỉnh sửa của reviewer.');
            return;
          }
          setCriterionDetailOpen(false);
          setSelectedCriterionId(item.id);
          setScoreEditOpen(true);
        }}
        editDisabled={specialistActionsLocked || selectedCriterionRevisionLocked || selectedCriterion?.isDisabled}
        editDisabledReason={selectedCriterionLockReason}
      />
      <ScoreEditDialog
        item={selectedCriterion}
        open={scoreEditOpen}
        onOpenChange={setScoreEditOpen}
        periodBonusUsed={selectedSubmissionDetailQuery.data?.periodOfficialBonusUsed ?? null}
        periodBonusLimit={selectedSubmissionDetailQuery.data?.periodBonusLimit ?? null}
        initialAttachment={selectedCriterion ? pendingScoreAttachments.get(selectedCriterion.id) ?? null : null}
        onSave={(values, attachment, attachmentChanged) => {
          if (!selectedCriterion) return;
          if (specialistActionsLocked) {
            toast.info(specialistLockReason);
            return;
          }
          if (!isScoringCriterionEditable(selectedCriterion)) {
            toast.info('Chỉ được sửa các tiêu chí có trong yêu cầu chỉnh sửa của reviewer.');
            return;
          }
          if (attachmentChanged) {
            setPendingScoreAttachments((current) => {
              const next = new Map(current);
              if (attachment) next.set(selectedCriterion.id, attachment);
              else next.delete(selectedCriterion.id);
              return next;
            });
          }
          updateCriterion(selectedCriterion.id, {
            officialScore: values.score,
            officialBonusScore: values.bonusScore,
            scoreReason: values.reason.trim(),
          });
          toast.success('Đã cập nhật điểm chấm. Nhấn “Lưu nháp” để lưu vào hồ sơ.');
        }}
      />
      <OfficialScoreRevisionDialog
        open={Boolean(scoreRevisionResult)}
        onOpenChange={(open) => { if (!open) setScoreRevisionResult(null); }}
        result={scoreRevisionResult}
        criterionLabel={scoreRevisionCriterionLabel}
        onPreviewFile={setPreviewFile}
      />
      <RevisionRequestDialog
        open={revisionOpen}
        onOpenChange={setRevisionOpen}
        title={`Yêu cầu ${revisionTargetLabel} chỉnh sửa`}
        description={`Yêu cầu ${revisionTargetLabel} chỉnh sửa các tiêu chí đã chọn (hồ sơ của ${district.localityName}).`}
        localityName={district.localityName}
        criteria={revisionCriteria}
        defaultSelectedCriteriaIds={defaultSelectedCriteriaIds}
        defaultReason={selectedRevisionNote?.reason ?? ''}
        inheritedFile={inheritedRevisionFile ? {
          id: inheritedRevisionFile.id,
          name: inheritedRevisionFile.displayName || inheritedRevisionFile.originalName,
          sizeBytes: inheritedRevisionFile.sizeBytes,
        } : null}
        onPreviewInheritedFile={inheritedRevisionFile ? () => openRevisionFilePreview(inheritedRevisionFile) : undefined}
        onSubmit={async ({ criteriaIds, reason, files, inheritedFileId }) => {
          if (specialistRevisionLocked) {
            toast.info(specialistLockReason);
            return false;
          }
          const submission = submissionByGroup.get(selectedGroup.id);
          if (!submission) {
            toast.error('Nhóm này chưa có hồ sơ để yêu cầu chỉnh sửa.');
            return false;
          }
          const selectedResultIds = criteriaIds
            .map((criteriaId) => resultByCriteriaId.get(criteriaId)?.id)
            .filter((id): id is string => Boolean(id));
          if (selectedResultIds.length !== criteriaIds.length) {
            toast.error('Không tìm thấy kết quả của một hoặc nhiều tiêu chí đã chọn. Vui lòng tải lại hồ sơ.');
            return false;
          }
          if (selectedResultIds.length === 0) {
            toast.error('Vui lòng chọn ít nhất một tiêu chí có kết quả để yêu cầu chỉnh sửa.');
            return false;
          }
          try {
            const attachments = [...files];
            if (attachments.length === 0 && inheritedFileId) {
              if (inheritedRevisionFile?.id !== inheritedFileId) throw new Error('Không tìm thấy tệp đính kèm của yêu cầu trước.');
              const blob = await getFileBlob(inheritedFileId, inheritedRevisionFile.url);
              attachments.push(new File([blob], inheritedRevisionFile.displayName || inheritedRevisionFile.originalName, { type: blob.type }));
            }
            await specialistApi.requestRevision({
              submissionId: submission.id,
              reason,
              criteriaIds,
              submissionResultIds: selectedResultIds,
              files: attachments,
            });
            await refreshSubmissionData();
            toast.success(`Đã gửi yêu cầu chỉnh sửa đến ${revisionTargetLabel}.`);
            return true;
          } catch (error) {
            toast.error('Không thể gửi yêu cầu chỉnh sửa.', { description: getFilesApiError(error) });
            return false;
          }
        }}
      />
      <DeadlineExtensionDialog
        open={extensionOpen}
        onOpenChange={setExtensionOpen}
        localityName={district?.localityName ?? localityCode ?? ''}
        groupName={selectedGroup?.groupName ?? ''}
        groupDeadline={selectedGroupDetailQuery.data?.deadline}
        currentGrant={currentExtension ? { extendedDeadline: currentExtension.extendedDeadline, reason: currentExtension.reason } : null}
        onSubmit={async ({ extendedDeadline, reason }) => {
          if (!nhomTieuChiId || !localityCode) return false;
          try {
            await specialistApi.upsertDeadlineExtension(nhomTieuChiId, { wardCode: localityCode, extendedDeadline, reason: reason || undefined });
            await refreshDeadlineExtensions();
            toast.success('Đã lưu gia hạn nộp cho địa phương.');
            return true;
          } catch (error) {
            toast.error('Không thể lưu gia hạn nộp.', { description: getFilesApiError(error) });
            return false;
          }
        }}
        onRevoke={currentExtension ? async () => {
          if (!nhomTieuChiId || !localityCode) return false;
          try {
            await specialistApi.deleteDeadlineExtension(nhomTieuChiId, localityCode);
            await refreshDeadlineExtensions();
            toast.success('Đã thu hồi gia hạn nộp.');
            return true;
          } catch (error) {
            toast.error('Không thể thu hồi gia hạn.', { description: getFilesApiError(error) });
            return false;
          }
        } : undefined}
      />
      <FilePreviewDialog file={previewFile} onOpenChange={(open) => { if (!open) setPreviewFile(null); }} />
      <ForwardSubmissionDialog
        open={forwardOpen && specialistPermissions.usesForwardingDialog}
        onOpenChange={setForwardOpen}
        localityName={district.localityName}
        groupName={selectedGroup.groupName}
        targetLabel={basePath === '/chuyen-vien/duyet' ? 'Chuyên viên phụ trách thi đua khen thưởng' : undefined}
        explanationLabel={basePath === '/chuyen-vien/duyet' ? 'Diễn giải hồ sơ từ Lãnh đạo ban' : undefined}
        onConfirm={confirmForward}
      />
    </div>
  );
}
