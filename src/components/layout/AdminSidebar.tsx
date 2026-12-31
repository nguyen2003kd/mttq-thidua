import { useId, useState, type ComponentType } from 'react';
import { ChevronRight, House, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ROUTES } from '@/constants/routes';

export interface AdminSidebarItem {
  to: string;
  label: string;
  /** Kiểu icon tương thích NavItemDef của AppLayout (ComponentType<{ className?: string }>); icon lucide cũng thoả. */
  icon: ComponentType<{ className?: string }>;
  active: boolean;
}

export interface AdminSidebarProps {
  items: AdminSidebarItem[];
  onNavigate: (to: string) => void;
}

/**
 * Khung sidebar quản trị (chỉ hiển thị từ breakpoint xl trở lên, cùng nền/kiểu
 * với sidebar cũ trong AppLayout). Bản thân sidebar sở hữu trạng thái thu gọn:
 * mở rộng 240px (w-60) hoặc thu gọn 64px (w-16) để nội dung chính tự rộng ra.
 * Nút toggle nằm luôn trong sidebar ở cả hai trạng thái; khi thu gọn chỉ còn
 * icon, mỗi mục có aria-label + title để đọc được tên và vẫn điều hướng.
 */
export function AdminSidebar({ items, onNavigate }: AdminSidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const navId = useId();

  return (
    <aside
      className={`hidden shrink-0 flex-col bg-sidebar text-sidebar-foreground transition-[width] motion-reduce:transition-none xl:flex ${
        collapsed ? 'w-16' : 'w-60'
      }`}
      data-collapsed={collapsed ? 'true' : 'false'}
    >
      <div className={`flex shrink-0 gap-2 border-b border-white/20 px-2 py-3 ${collapsed ? 'flex-col' : 'items-center px-3'}`}>
        <Link
          to={ROUTES.ADMIN_CRITERIA_LIST}
          aria-label="Trang chủ"
          title="Trang chủ"
          className={`flex h-11 min-w-0 items-center gap-2 rounded-md text-sm font-semibold hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-accent ${collapsed ? 'shrink-0 justify-center' : 'flex-1 px-3'}`}
        >
          <House className="size-5 shrink-0" aria-hidden="true" />
          {!collapsed && <span className="truncate">Trang chủ</span>}
        </Link>
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          aria-expanded={!collapsed}
          aria-controls={navId}
          aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
          title={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
          className="flex size-11 shrink-0 items-center justify-center self-center rounded-md text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent"
        >
          {collapsed ? (
            <PanelLeftOpen className="size-5 shrink-0 stroke-[1.75]" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="size-5 shrink-0 stroke-[1.75]" aria-hidden="true" />
          )}
        </button>
      </div>
      <nav
        id={navId}
        className={`min-h-0 flex-1 space-y-2 overflow-y-auto py-5 ${collapsed ? 'px-2' : 'px-3'}`}
        aria-label="Điều hướng quản trị"
      >
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.to}
              type="button"
              onClick={() => onNavigate(item.to)}
              aria-current={item.active ? 'page' : undefined}
              aria-label={item.label}
              title={item.label}
              className={`group flex h-11 w-full items-center rounded-md text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                collapsed ? 'justify-center px-0' : 'gap-2 pl-3 pr-2'
              } ${
                item.active
                  ? 'bg-white font-semibold text-primary'
                  : 'font-medium text-white hover:bg-white/10 focus-visible:bg-white/10'
              }`}
            >
              <Icon
                className={`size-5 shrink-0 stroke-[1.75] ${item.active ? 'text-primary' : 'text-white/90'}`}
                aria-hidden="true"
              />
              {!collapsed && (
                <span
                  className={`truncate motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 ${
                    item.active ? 'text-primary' : 'text-white'
                  }`}
                >
                  {item.label}
                </span>
              )}
              {!collapsed && item.active && (
                <ChevronRight className="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
