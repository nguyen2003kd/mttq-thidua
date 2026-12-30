import { pageByRole } from '../pageByRole';
import { lazy, Suspense, type ComponentType } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Building2, CalendarRange, Gauge, Layers, MapPin, Users } from 'lucide-react';
import { PageHeader, PageLoading } from '@/components/core';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthStore } from '@/store/authStore';

const UserManagementPage = pageByRole(
  () => import('./UserManagementPage'),
  () => import('../specialist/UserManagementPage'),
);
const LocalityAccountsPage = pageByRole(
  () => import('./LocalityAccountsPage'),
  () => import('../specialist/LocalityAccountsPage'),
);
const DepartmentManagementPage = pageByRole(
  () => import('./DepartmentManagementPage'),
  () => import('../specialist/DepartmentManagementPage'),
);
const ClusterManagementPage = lazy(() => import('./ClusterManagementPage'));
const PeriodManagementPage = lazy(() => import('./PeriodManagementPage'));
const ScoringConfigManagementPage = pageByRole(
  () => import('./ScoringConfigManagementPage'),
  () => import('../specialist/ScoringConfigManagementPage'),
);

const MANAGEMENT_TABS = [
  { value: 'tai-khoan', label: 'Tài khoản', icon: Users },
  { value: 'dia-phuong', label: 'Địa phương', icon: MapPin },
  { value: 'ban', label: 'Ban', icon: Building2 },
  { value: 'cum', label: 'Cụm', icon: Layers },
  { value: 'ky', label: 'Kỳ thi đua', icon: CalendarRange },
  { value: 'cau-hinh-diem', label: 'Cấu hình điểm', icon: Gauge },
] as const;

type ManagementTab = (typeof MANAGEMENT_TABS)[number]['value'];

const MANAGEMENT_PAGES = {
  'tai-khoan': UserManagementPage,
  'dia-phuong': LocalityAccountsPage,
  ban: DepartmentManagementPage,
  cum: ClusterManagementPage,
  ky: PeriodManagementPage,
  'cau-hinh-diem': ScoringConfigManagementPage,
} satisfies Record<ManagementTab, ComponentType<{ embedded?: boolean }>>;

function isManagementTab(value: string | null): value is ManagementTab {
  return MANAGEMENT_TABS.some((tab) => tab.value === value);
}

export default function AdminManagementPage() {
  const isAdminRole = useAuthStore((state) => state.user?.role === 'ADMIN');
  const location = useLocation();
  const isAdminRoute = location.pathname === '/thi-dua/admin' || location.pathname.startsWith('/thi-dua/admin/');
  const isAdmin = isAdminRole && isAdminRoute;
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: ManagementTab = isManagementTab(requestedTab) ? requestedTab : 'tai-khoan';
  const ActivePage = MANAGEMENT_PAGES[activeTab];
  const activeLabel = MANAGEMENT_TABS.find((tab) => tab.value === activeTab)?.label ?? 'dữ liệu';

  return (
    <div className={isAdmin ? 'space-y-4 pb-6' : 'space-y-5 pb-6'}>
      <PageHeader
        title="Quản lý hệ thống"
        description="Quản lý tài khoản, ban, cụm và kỳ thi đua tại một nơi."
        className={isAdmin ? 'border-b-0 pb-0 [&_h1]:text-2xl' : undefined}
      />

      <Tabs
        value={activeTab}
        onValueChange={(value) => setSearchParams((current) => {
          const next = new URLSearchParams(current);
          next.set('tab', value);
          return next;
        })}
        className={isAdmin ? 'gap-0 rounded-[10px] border border-border bg-card' : undefined}
      >
        <TabsList
          variant="line"
          aria-label="Chọn nội dung quản lý"
          className={isAdmin
            ? '!h-auto w-full flex-wrap justify-start gap-3 rounded-none border-b border-border !px-2 !py-0'
            : '!h-auto w-full flex-wrap justify-start gap-1 border-b border-border pb-2'}
        >
          {MANAGEMENT_TABS.map(({ value, label, icon: Icon }) => (
            <TabsTrigger
              key={value}
              value={value}
              className={isAdmin
                ? '!flex-none h-12 rounded-none px-2 text-sm font-medium text-muted-foreground hover:text-foreground data-active:bg-transparent data-active:font-semibold data-active:text-primary after:bg-primary group-data-horizontal/tabs:after:bottom-0'
                : '!flex-none h-10 rounded-md px-4 data-active:bg-primary/5 data-active:text-primary after:bg-primary'}
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        {MANAGEMENT_TABS.map(({ value }) => (
          <TabsContent key={value} value={value} className={isAdmin ? 'min-w-0 p-0' : 'min-w-0 pt-3'}>
            {activeTab === value && (
              <Suspense fallback={<PageLoading label={`Đang tải ${activeLabel.toLowerCase()}…`} />}>
                <ActivePage embedded />
              </Suspense>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
