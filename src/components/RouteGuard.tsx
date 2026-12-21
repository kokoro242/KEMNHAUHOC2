import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getRoleDefaultRoute } from '../lib/utils';
import type { UserRole } from '../types/database';

interface RouteGuardProps {
  allowedRoles?: UserRole[];
  children: ReactNode;
}

export function RouteGuard({ allowedRoles, children }: RouteGuardProps) {
  const { authUser, profile, loading, profileLoadError, retryProfileLoad, signOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
        <p className="text-sm font-medium">Đang xác thực phiên đăng nhập...</p>
      </div>
    );
  }

  if (authUser && !profile && profileLoadError) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white border border-amber-200 rounded-2xl p-6 text-center space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">
            Không thể xác minh trạng thái tài khoản
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">{profileLoadError}</p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void retryProfileLoad()}
              className="inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors"
            >
              Thử kết nối lại
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors"
            >
              Đăng xuất
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!authUser || !profile) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }

  if (profile.status === 'BANNED' || profile.status === 'INACTIVE') {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-2xl p-6 text-center space-y-3">
          <h2 className="text-lg font-extrabold text-red-700">
            {profile.status === 'BANNED'
              ? 'Tài khoản đang bị tạm khóa'
              : 'Tài khoản đang tạm ngưng hoạt động'}
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Tài khoản của bạn hiện không thể truy cập hệ thống bởi Quản trị viên. Vui lòng liên hệ
            bộ phận hỗ trợ KEMNHAUHOC để được kiểm tra lại.
          </p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors"
          >
            Đăng xuất
          </button>
        </div>
      </div>
    );
  }

  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    return <Navigate to={getRoleDefaultRoute(profile.role)} replace />;
  }

  return <>{children}</>;
}

export function GuestOnlyRoute({ children }: { children: ReactNode }) {
  const { authUser, profile, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
        <p className="text-sm font-medium">Đang kiểm tra tài khoản...</p>
      </div>
    );
  }

  if (authUser && profile) {
    return <Navigate to={getRoleDefaultRoute(profile.role)} replace />;
  }

  return <>{children}</>;
}
