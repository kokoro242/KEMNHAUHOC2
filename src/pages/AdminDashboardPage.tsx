import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CreditCard,
  Crown,
  LayoutDashboard,
  Loader2,
  Lock,
  MessageSquareHeart,
  Package,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { AdminAccountsSection } from '../components/admin/AdminAccountsSection';
import { AdminBookingsSection } from '../components/admin/AdminBookingsSection';
import { AdminCatalogSection } from '../components/admin/AdminCatalogSection';
import { AdminCommunitySection } from '../components/admin/AdminCommunitySection';
import { AdminMentorsSection } from '../components/admin/AdminMentorsSection';
import { AdminOverviewSection } from '../components/admin/AdminOverviewSection';
import { AdminPackagesVouchersSection } from '../components/admin/AdminPackagesVouchersSection';
import { AdminSiteSettingsSection } from '../components/admin/AdminSiteSettingsSection';
import { useAuth } from '../contexts/AuthContext';
import { useAdminAccess } from '../lib/adminRbac';
import type { AdminPermissionKey } from '../types/database';

type AdminModuleId = AdminPermissionKey;

interface AdminNavItem {
  id: AdminModuleId;
  path: string;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}

const ADMIN_MODULES: AdminNavItem[] = [
  {
    id: 'overview',
    path: '/admin',
    label: '1. Dashboard Tổng quan',
    shortLabel: '1. Tổng quan',
    icon: LayoutDashboard,
  },
  {
    id: 'catalog',
    path: '/admin/catalog',
    label: '2. Môn, Khối (10–12) & Bài học',
    shortLabel: '2. Môn & Bài học',
    icon: BookOpen,
  },
  {
    id: 'mentors',
    path: '/admin/mentors',
    label: '3. Mentor, Pháp lý & Đối soát',
    shortLabel: '3. Mentor & Đối soát',
    icon: ShieldCheck,
  },
  {
    id: 'bookings',
    path: '/admin/bookings',
    label: '4. Đơn đặt lịch & Duyệt QR',
    shortLabel: '4. Đơn & QR',
    icon: CreditCard,
  },
  {
    id: 'packages',
    path: '/admin/packages',
    label: '5. Gói học & Voucher',
    shortLabel: '5. Gói & Voucher',
    icon: Package,
  },
  {
    id: 'community',
    path: '/admin/community',
    label: '6. Cộng đồng (Quiz 21h & Cảm ơn)',
    shortLabel: '6. Cộng đồng',
    icon: MessageSquareHeart,
  },
  {
    id: 'settings',
    path: '/admin/settings',
    label: '7. Cài đặt, QR & Điều khoản',
    shortLabel: '7. Cài đặt & Điều khoản',
    icon: Settings,
  },
  {
    id: 'accounts',
    path: '/admin/accounts',
    label: '8. Tài khoản & Phân quyền Admin',
    shortLabel: '8. Tài khoản & Admin',
    icon: Users,
  },
];

function resolveAdminModule(pathname: string): AdminModuleId {
  if (pathname.startsWith('/admin/catalog')) return 'catalog';
  if (pathname.startsWith('/admin/mentors')) return 'mentors';
  if (pathname.startsWith('/admin/bookings')) return 'bookings';
  if (pathname.startsWith('/admin/packages')) return 'packages';
  if (pathname.startsWith('/admin/community')) return 'community';
  if (pathname.startsWith('/admin/settings')) return 'settings';
  if (pathname.startsWith('/admin/accounts')) return 'accounts';
  return 'overview';
}

export function AdminDashboardPage() {
  const { profile } = useAuth();
  const { access, loadingRbac } = useAdminAccess(profile);
  const location = useLocation();
  const navigate = useNavigate();

  const activeModule = resolveAdminModule(location.pathname);
  const visibleModules = ADMIN_MODULES.filter((mod) => access.canAccess(mod.id));
  const firstAllowedModule = visibleModules[0] ?? ADMIN_MODULES[0];
  const hasPermissionForActive = access.canAccess(activeModule);
  const currentMeta =
    ADMIN_MODULES.find((item) => item.id === activeModule) ?? firstAllowedModule;

  // Nếu Admin 2 vào thẳng /admin nhưng không được cấp quyền Tổng quan -> tự điều hướng tới phân hệ đầu tiên được cấp
  useEffect(() => {
    if (
      !loadingRbac &&
      activeModule === 'overview' &&
      !hasPermissionForActive &&
      firstAllowedModule &&
      firstAllowedModule.id !== 'overview'
    ) {
      navigate(firstAllowedModule.path, { replace: true });
    }
  }, [activeModule, firstAllowedModule, hasPermissionForActive, loadingRbac, navigate]);

  if (loadingRbac) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
        <p className="text-sm font-medium">Đang kiểm tra phân quyền quản trị...</p>
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Left Sidebar — Hiển thị đúng các phân hệ được cấp quyền */}
        <aside
          aria-label="Thanh điều hướng Quản trị Admin"
          className="w-full lg:w-[276px] shrink-0 lg:sticky lg:top-20"
        >
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
            <div className="px-2 pb-3 border-b border-slate-100">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-md border mb-1.5 bg-slate-50 border-slate-200 text-slate-700">
                {access.isSuperAdmin ? (
                  <>
                    <Crown className="w-3.5 h-3.5 text-amber-600" />
                    <span className="text-amber-800">{access.roleLabel}</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                    <span className="text-indigo-800">{access.roleLabel}</span>
                  </>
                )}
              </div>
              <h1 className="text-base font-extrabold text-slate-900">
                Admin KEMNHAUHOC
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 truncate">{profile?.email}</p>
            </div>

            {/* Desktop vertical sidebar */}
            <nav className="hidden lg:flex flex-col gap-1">
              {visibleModules.map((mod) => {
                const Icon = mod.icon;
                const isActive = activeModule === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => navigate(mod.path)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left text-sm font-semibold transition-colors ${
                      isActive
                        ? 'bg-sky-50 text-sky-800 border border-sky-200'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 border border-transparent'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-sky-600' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{mod.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Tablet/Mobile scrollable module selector */}
            <nav className="flex lg:hidden items-center gap-1.5 overflow-x-auto pb-1">
              {visibleModules.map((mod) => {
                const Icon = mod.icon;
                const isActive = activeModule === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => navigate(mod.path)}
                    className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      isActive
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{mod.shortLabel}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Main Workspace Content */}
        <main className="flex-1 min-w-0 space-y-5">
          {/* Breadcrumb Bar */}
          <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">Quản trị Admin</span>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-sky-700">{currentMeta.label}</span>
            </div>
            <span className="font-mono text-slate-500">
              {access.roleLabel} · {profile?.full_name}
            </span>
          </div>

          {!hasPermissionForActive ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-xl mx-auto space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Bạn không có quyền truy cập phân hệ này
              </h2>
              <p className="text-sm text-slate-600">
                Tài khoản của bạn đang ở cấp <strong>{access.roleLabel}</strong> và chưa được Admin
                1 (Toàn quyền) cấp quyền sử dụng mục <strong>{currentMeta.label}</strong>.
              </p>
              {firstAllowedModule && (
                <button
                  type="button"
                  onClick={() => navigate(firstAllowedModule.path)}
                  className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                >
                  Quay về {firstAllowedModule.shortLabel}
                </button>
              )}
            </div>
          ) : (
            <>
              {activeModule === 'overview' && <AdminOverviewSection />}
              {activeModule === 'catalog' && <AdminCatalogSection />}
              {activeModule === 'mentors' && <AdminMentorsSection />}
              {activeModule === 'bookings' && <AdminBookingsSection />}
              {activeModule === 'packages' && <AdminPackagesVouchersSection />}
              {activeModule === 'community' && <AdminCommunitySection />}
              {activeModule === 'settings' && <AdminSiteSettingsSection />}
              {activeModule === 'accounts' && <AdminAccountsSection />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
