import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
  UserCog,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAdminAccess } from '../lib/adminRbac';
import { formatVND, getRoleDefaultRoute, getRoleLabel } from '../lib/utils';

const BASE_NAV_ITEMS = [
  { to: '/', label: 'Trang chủ', end: true },
  { to: '/lessons', label: 'Bài học', end: false },
  { to: '/packages', label: 'Gói học tiết kiệm', end: false },
  { to: '/study-station', label: 'Trạm tự học đêm khuya', end: false },
];

export function Navbar() {
  const { profile, loading, signOut } = useAuth();
  const { access: adminAccess } = useAdminAccess(profile);
  const [menuOpen, setMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleSignOut = async () => {
    await signOut();
    setMenuOpen(false);
    navigate('/');
  };

  const portalPath = profile ? getRoleDefaultRoute(profile.role) : '/';
  const visibleBaseItems =
    profile?.role === 'PARENT'
      ? BASE_NAV_ITEMS.filter((item) => item.to !== '/study-station')
      : BASE_NAV_ITEMS;
  const navItems = [
    ...visibleBaseItems,
    profile?.role === 'PARENT'
      ? { to: '/parent', label: 'Lịch học của con', end: false }
      : { to: '/my-schedule', label: 'Lịch học của tôi', end: false },
  ];

  return (
    <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/90">
      {/* Row 1 (single row on >= lg; Logo + Auth always visible on all widths) */}
      <div className="max-w-7xl mx-auto h-14 lg:h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 lg:gap-6">
        {/* Zone 1: Brand Wordmark */}
        <Link
          to="/"
          className="inline-flex items-center gap-2.5 text-slate-900 font-extrabold text-base sm:text-lg tracking-tight whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 rounded-md"
        >
          <span
            aria-hidden="true"
            className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-gradient-to-br from-sky-600 to-sky-400 text-white shadow-sm shadow-sky-600/25 shrink-0"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.4">
              <path d="M4 19.5V6.5a2 2 0 0 1 2-2h5v15H6a2 2 0 0 0-2 2Z" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M20 19.5V6.5a2 2 0 0 0-2-2h-5v15h5a2 2 0 0 1 2 2Z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="font-[family-name:var(--font-display)] tracking-tight">KEMNHAUHOC</span>
        </Link>

        {/* Zone 2: Desktop Single-Row Navigation Links (>= lg) */}
        <nav aria-label="Điều hướng chính" className="hidden lg:flex items-center gap-4 xl:gap-6">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `relative py-1 text-[13px] xl:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600 ${
                  isActive
                    ? 'text-sky-700 font-semibold after:content-[""] after:absolute after:left-0 after:right-0 after:-bottom-1 after:h-0.5 after:bg-sky-600 after:rounded-full'
                    : 'text-slate-600 hover:text-slate-900'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* Zone 3: Auth Actions / User Menu (ALWAYS visible on all screen sizes) */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {loading ? (
            <div className="h-9 w-28 rounded-lg bg-slate-100 animate-pulse" aria-hidden="true" />
          ) : profile ? (
            <>
              {profile.role === 'ADMIN' && (
                <Link
                  to="/admin"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-10 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
                >
                  <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>Trang Admin</span>
                </Link>
              )}
              {profile.role === 'MENTOR' && (
                <Link
                  to="/mentor"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-10 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
                >
                  <GraduationCap className="w-4 h-4 text-sky-100 shrink-0" />
                  <span>Cổng Mentor</span>
                </Link>
              )}
              {profile.role === 'PARENT' && (
                <Link
                  to="/parent"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-10 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  <Users className="w-4 h-4 text-emerald-100 shrink-0" />
                  <span>Cổng Phụ huynh</span>
                </Link>
              )}
              <div className="relative" ref={dropdownRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 min-h-10 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
                >
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-sky-50 text-sky-700 text-xs font-bold shrink-0">
                    {profile.full_name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="max-w-28 sm:max-w-36 truncate text-xs sm:text-sm font-semibold text-slate-900 whitespace-nowrap">
                    {profile.full_name}
                  </span>
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-64 rounded-xl bg-white border border-slate-200 shadow-lg py-2 z-50"
                >
                  <div className="px-4 py-2.5 border-b border-slate-100">
                    <p className="text-sm font-semibold text-slate-900 truncate">{profile.full_name}</p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">{profile.email}</p>
                    <p className="text-xs font-medium text-sky-700 mt-1">
                      {profile.role === 'ADMIN' ? adminAccess.roleLabel : getRoleLabel(profile.role)}
                      {(profile.role === 'STUDENT' || profile.role === 'MENTOR') && (
                        <span className="text-slate-500 font-normal tabular-nums">
                          {' '}· {profile.coin_balance} xu · {formatVND(profile.wallet_balance)}
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="py-1">
                    <Link
                      to={portalPath}
                      role="menuitem"
                      className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                    >
                      <LayoutDashboard className="w-4 h-4 text-slate-500" />
                      <span>Không gian {getRoleLabel(profile.role)}</span>
                    </Link>
                    <Link
                      to="/profile"
                      role="menuitem"
                      className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                    >
                      <UserCog className="w-4 h-4 text-slate-500" />
                      <span>Hồ sơ & Đổi mật khẩu</span>
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 transition-colors text-left"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Đăng xuất</span>
                    </button>
                  </div>
                </div>
              )}
              </div>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="inline-flex items-center justify-center px-2.5 sm:px-3 py-2 min-h-10 text-xs sm:text-sm font-semibold text-slate-700 hover:text-sky-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 rounded-md"
              >
                Đăng nhập
              </Link>
              <Link
                to="/register"
                className="inline-flex items-center justify-center px-3.5 sm:px-4 py-2 min-h-10 rounded-xl bg-gradient-to-r from-sky-600 to-sky-500 hover:from-sky-700 hover:to-sky-600 text-white text-xs sm:text-sm font-semibold shadow-sm shadow-sky-600/20 transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
              >
                Đăng ký
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Compact Always-Visible Navigation Strip for viewports < lg (Preview panes, tablets, mobile) */}
      <nav
        aria-label="Điều hướng nhanh"
        className="lg:hidden border-t border-slate-100 bg-white/95"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-11 flex items-center gap-5 overflow-x-auto no-scrollbar">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `relative py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
                  isActive
                    ? 'text-sky-700 font-semibold after:content-[""] after:absolute after:left-0 after:right-0 after:bottom-0 after:h-0.5 after:bg-sky-600 after:rounded-full'
                    : 'text-slate-600 hover:text-slate-900'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </header>
  );
}
