import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clustersApi } from '@/features/admin/api/clustersApi';
import { periodsApi, type PeriodApi } from '@/features/admin/api/periodsApi';
import { resultPublicationApi } from '@/features/duyet/api/resultPublicationApi';
import * as emulationClassification from '@/lib/emulationClassification';
import { useAuthStore } from '@/store/authStore';
import { specialistApi, type SubmissionApi, type SubmissionResultItem } from '../api/specialistApi';
import SpecialistScoreSummaryPage from './SpecialistScoreSummaryPage';

// Keep the real auth store, with an empty and synchronous persistence layer.
vi.mock('@/utils/storage', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/storage')>(),
  createStorage: () => ({
    getItem: () => ({ state: {} }),
    setItem: () => undefined,
    removeItem: () => undefined,
  }),
}));

vi.mock('./SpecialistReviewPage', () => ({
  default: ({ embeddedDetail }: {
    embeddedDetail?: { localityId: string; criteriaGroupId: string };
  }) => (
    <div
      data-testid="embedded-specialist-review"
      data-locality-id={embeddedDetail?.localityId}
      data-group-id={embeddedDetail?.criteriaGroupId}
    />
  ),
}));

class ResizeObserverStub {
  observe() {}
  disconnect() {}
}

const result = {
  id: 'result-1',
  submissionId: 'submission-1',
  criteriaId: 'criterion-1',
  criteriaContent: 'Tổ chức tuyên truyền pháp luật',
  snapshotMaxPoint: 10,
  snapshotMaxBonusPoint: 2,
  point: 8,
  bonusPoint: 1,
  officialPoint: 9,
  officialBonusPoint: 1,
  officialReason: null,
  explanation: 'Đã tổ chức hoạt động tại khu phố.',
  reviewStatus: 'Reviewed',
  files: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: null,
} satisfies SubmissionResultItem;

const submission: SubmissionApi = {
  id: 'submission-1',
  criteriaGroupId: 'group-1',
  criteriaGroupName: 'An ninh trật tự',
  currentStage: 'ReviewerApproved',
  totalProposedPoint: 9,
  totalFinalPoint: 10,
  submittedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: null,
  createdBy: '26362',
  createdByUsername: 'Phường Trảng Dài',
  createdByWardCode: '26362',
  localityFullName: 'Phường Trảng Dài',
  hasSubmission: true,
  results: [result],
};

function makePeriod(
  id: string,
  startYear: number,
  endYear: number,
  status: PeriodApi['status'],
  updatedAt: string | null = null,
  createdAt = `${startYear}-01-01T00:00:00.000Z`,
): PeriodApi {
  return {
    id,
    startYear,
    endYear,
    name: `${startYear}-${endYear}`,
    status,
    scoringConfigId: null,
    scoringConfigName: null,
    maxBonusPointPerPeriod: 5,
    maxBonusPointPerCriteria: 1,
    createdBy: null,
    updatedBy: null,
    createdAt,
    updatedAt,
  };
}

function prepareQueries(periods: PeriodApi[] = []) {
  vi.spyOn(specialistApi, 'listAllSubmissions').mockResolvedValue({
    items: [submission],
    total: 1,
    page: 1,
    pageSize: 100,
  } as unknown as Awaited<ReturnType<typeof specialistApi.listAllSubmissions>>);
  vi.spyOn(specialistApi, 'getSubmission').mockResolvedValue(submission);
  vi.spyOn(periodsApi, 'list').mockResolvedValue({
    items: periods,
    total: periods.length,
    page: 1,
    pageSize: 100,
  });
  vi.spyOn(clustersApi, 'list').mockResolvedValue([]);
  vi.spyOn(emulationClassification, 'fetchScoringConfigs').mockResolvedValue([]);
  vi.spyOn(resultPublicationApi, 'getOverview').mockImplementation((periodId) => Promise.resolve({
    periodId,
    periodName: periods.find((period) => period.id === periodId)?.name ?? '',
    totalLocalities: 0,
    localitiesWithData: 0,
    localitiesCompleted: 0,
    localitiesRequiresRevision: 0,
    localitiesNotSubmitted: 0,
    totalCurrentPoint: 0,
    totalMaxPoint: 0,
    completionRate: 0,
    isPublished: false,
    publishedBy: null,
    publishedByName: null,
    publishedAt: null,
    criteriaGroups: [],
  }));
}

let queryClient: QueryClient;
const unexpectedRequests: string[] = [];

function signInAs(role: 'SPECIALIST' | 'REVIEWER' | 'ADMIN' | 'COUNCIL' | 'COMMITTEE') {
  const id = 'summary-test-user';
  useAuthStore.getState().setStore({
    id,
    user: { id, name: 'Chuyên viên kiểm thử', role },
    roles: [role],
    access_token: 'summary-test-token',
  });
}

function renderPage(readOnly = false, initialEntry = '/chuyen-vien/tong-hop-cham-diem') {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SpecialistScoreSummaryPage readOnly={readOnly} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  unexpectedRequests.length = 0;
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  // Query errors can be swallowed by a fallback UI, so also assert these calls never happen.
  vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {
    unexpectedRequests.push('XMLHttpRequest');
    throw new Error('Unexpected XMLHttpRequest in score summary test');
  });
  vi.stubGlobal('fetch', vi.fn(() => {
    unexpectedRequests.push('fetch');
    throw new Error('Unexpected fetch in score summary test');
  }));
  signInAs('SPECIALIST');
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  useAuthStore.getState().resetStore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(unexpectedRequests).toEqual([]);
});

describe('SpecialistScoreSummaryPage period filter', () => {
  it('defaults to the period with the most recent updatedAt', async () => {
    prepareQueries([
      makePeriod('period-latest-update', 2025, 2026, 'Closed', '2026-06-02T00:00:00.000Z'),
      makePeriod('period-latest-start-year', 2027, 2028, 'Active', '2026-06-01T00:00:00.000Z'),
    ]);
    renderPage();

    expect(await screen.findByRole('combobox', { name: 'Kỳ thi đua: 2025-2026' })).toBeInTheDocument();
    await waitFor(() => expect(periodsApi.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 100,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    }));
    await waitFor(() => expect(specialistApi.listAllSubmissions).toHaveBeenCalledWith(
      expect.objectContaining({ periodId: 'period-latest-update' }),
    ));
    expect(specialistApi.listAllSubmissions).toHaveBeenCalledTimes(1);
  });

  it('uses createdAt as a fallback when updatedAt is null', async () => {
    prepareQueries([
      makePeriod('period-updated', 2027, 2028, 'Active', '2026-06-01T00:00:00.000Z'),
      makePeriod('period-created-latest', 2025, 2026, 'Closed', null, '2026-06-02T00:00:00.000Z'),
    ]);
    renderPage();

    expect(await screen.findByRole('combobox', { name: 'Kỳ thi đua: 2025-2026' })).toBeInTheDocument();
    await waitFor(() => expect(specialistApi.listAllSubmissions).toHaveBeenCalledWith(
      expect.objectContaining({ periodId: 'period-created-latest' }),
    ));
    expect(specialistApi.listAllSubmissions).toHaveBeenCalledTimes(1);
  });

  it('preserves a period explicitly selected in the URL', async () => {
    prepareQueries([
      makePeriod('period-active', 2025, 2026, 'Active'),
      makePeriod('period-latest', 2027, 2028, 'Closed'),
    ]);
    renderPage(false, '/chuyen-vien/tong-hop-cham-diem?periodFilter=period-active');

    expect(await screen.findByRole('combobox', { name: 'Kỳ thi đua: 2025-2026' })).toBeInTheDocument();
    await waitFor(() => expect(specialistApi.listAllSubmissions).toHaveBeenCalledWith(
      expect.objectContaining({ periodId: 'period-active' }),
    ));
    expect(specialistApi.listAllSubmissions).toHaveBeenCalledTimes(1);
  });

  it('passes the selected period to the publication dialog and locks its period selector', async () => {
    const periods = [
      makePeriod('period-active', 2025, 2026, 'Active'),
      makePeriod('period-latest', 2027, 2028, 'Closed'),
    ];
    prepareQueries(periods);
    vi.spyOn(periodsApi, 'listAll').mockResolvedValue(periods);
    vi.spyOn(resultPublicationApi, 'getPreview').mockResolvedValue({
      periodId: 'period-active',
      periodName: '2025-2026',
      canPublish: false,
      isPublished: false,
      totalLocalities: 1,
      localitiesNotSubmitted: 0,
      localitiesRequiresRevision: 0,
      message: 'Chưa đủ điều kiện công bố.',
      publishedAt: null,
      unpublishedLocalityGroups: [],
    });
    vi.spyOn(resultPublicationApi, 'getCriteriaGroups').mockResolvedValue([]);
    renderPage(false, '/chuyen-vien/tong-hop-cham-diem?periodFilter=period-active');

    await screen.findByRole('region', { name: 'Đề xuất điểm' });
    expect(resultPublicationApi.getOverview).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Công bố kết quả' }));
    const dialog = await screen.findByRole('dialog', { name: 'Xác nhận công bố kết quả' });
    const periodSelector = await within(dialog).findByRole('combobox');
    await waitFor(() => expect(periodSelector).toHaveTextContent('2025-2026'));
    expect(periodSelector).toBeDisabled();
    await waitFor(() => expect(resultPublicationApi.getPreview).toHaveBeenCalledWith('period-active'));
    expect(resultPublicationApi.getCriteriaGroups).toHaveBeenCalledWith('period-active');
  });
});

describe('SpecialistScoreSummaryPage detail modal', () => {
  it('opens the selected group directly in specialist review without a comparison tab', async () => {
    prepareQueries();
    signInAs('REVIEWER');
    renderPage();

    const locality = await screen.findByRole('button', { name: /Phường Trảng Dài/ });
    expect(screen.queryByRole('button', { name: 'Công bố kết quả' })).not.toBeInTheDocument();
    fireEvent.click(locality);
    fireEvent.click(await screen.findByRole('button', { name: /An ninh trật tự/ }));
    expect(await screen.findByRole('dialog')).toHaveClass('h-[calc(100dvh-2rem)]', 'sm:max-w-[1880px]');
    expect(screen.getByRole('button', { name: 'Tất cả nhóm tiêu chí' })).toBeInTheDocument();
    expect(await screen.findByTestId('embedded-specialist-review')).toHaveAttribute('data-locality-id', '26362');
    expect(screen.getByTestId('embedded-specialist-review')).toHaveAttribute('data-group-id', 'group-1');
    expect(screen.queryByRole('tab', { name: 'Đối chiếu điểm' })).not.toBeInTheDocument();
    expect(specialistApi.getSubmission).not.toHaveBeenCalled();
  });

  it('keeps the redesigned score summary and review dialog for ADMIN', async () => {
    prepareQueries([makePeriod('period-active', 2025, 2026, 'Active')]);
    signInAs('ADMIN');
    renderPage();
    expect(await screen.findByRole('region', { name: 'Phân bố xếp loại' })).toBeInTheDocument();
    await waitFor(() => expect(resultPublicationApi.getOverview).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /Phường Trảng Dài/ }));
    fireEvent.click(await screen.findByRole('button', { name: /An ninh trật tự/ }));
    expect(await screen.findByRole('dialog')).toHaveClass('h-[calc(100dvh-1rem)]', 'w-[calc(100vw-1rem)]');
    expect(screen.getByRole('dialog')).toHaveClass('sm:h-[calc(100dvh-4rem)]', 'sm:w-[calc(100vw-4rem)]', 'rounded-[10px]');
    expect(await screen.findByTestId('embedded-specialist-review')).toBeInTheDocument();
  });

  it.each(['COUNCIL', 'COMMITTEE'] as const)('keeps the original read-only summary for %s', async (role) => {
    prepareQueries([makePeriod('period-active', 2025, 2026, 'Active')]);
    signInAs(role);
    renderPage(true);
    expect(await screen.findByRole('region', { name: 'Đề xuất điểm' })).toBeInTheDocument();
    expect(resultPublicationApi.getOverview).not.toHaveBeenCalled();

    const locality = await screen.findByRole('button', { name: /Phường Trảng Dài/ });
    expect(screen.queryByRole('button', { name: 'Công bố kết quả' })).not.toBeInTheDocument();
    fireEvent.click(locality);
    fireEvent.click(await screen.findByRole('button', { name: /An ninh trật tự/ }));

    expect(screen.queryByRole('tab', { name: 'Thẩm định' })).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('sm:max-w-[1440px]');
    expect(await within(dialog).findByRole('columnheader', { name: /Địa phương đề xuất/ })).toHaveClass('whitespace-normal');
    expect(within(dialog).getByText('Tổ chức tuyên truyền pháp luật')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('embedded-specialist-review')).not.toBeInTheDocument();
  });
});
