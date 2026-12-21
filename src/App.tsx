import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertCircle, X } from 'lucide-react';
import { Footer } from './components/Footer';
import { MiniQuizLiveBanner } from './components/MiniQuizLiveBanner';
import { Navbar } from './components/Navbar';
import { GuestOnlyRoute, RouteGuard } from './components/RouteGuard';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import {
  LessonsCatalogPage,
  MySchedulePage,
  PackagesPage,
} from './pages/CatalogPages';
import { AccountActivatedPage } from './pages/AccountActivatedPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { GuardianConsentPage } from './pages/GuardianConsentPage';
import { HomePage } from './pages/HomePage';
import { LessonDetailPage } from './pages/LessonDetailPage';
import { LoginPage } from './pages/LoginPage';
import { MentorPortalPage } from './pages/MentorPortalPage';
import { MiniQuizPage } from './pages/MiniQuizPage';
import { ProfileSettingsPage } from './pages/ProfileSettingsPage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { ParentPortalPage } from './pages/RolePortals';
import { StudyStationPage } from './pages/StudyStationPage';

function AccountBlockedBanner() {
  const { blockedNotice, clearBlockedNotice, profileLoadError, retryProfileLoad, signOut } =
    useAuth();

  if (blockedNotice) {
    return (
      <div role="alert" className="bg-red-600 text-white border-b border-red-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="font-medium leading-relaxed">{blockedNotice}</span>
          </div>
          <button
            type="button"
            onClick={clearBlockedNotice}
            aria-label="Đóng thông báo"
            className="p-1 rounded-md hover:bg-red-700 shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  if (profileLoadError) {
    return (
      <div role="alert" className="bg-amber-50 text-amber-950 border-b border-amber-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span className="font-medium leading-relaxed">{profileLoadError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void retryProfileLoad()}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
            >
              Thử kết nối lại
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-xs font-semibold transition-colors"
            >
              Đăng xuất
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <div className="min-h-screen flex flex-col bg-[linear-gradient(180deg,#eaf3ff_0%,#f4f8ff_320px,#f4f8ff_100%)] text-slate-900">
          <Navbar />
          <AccountBlockedBanner />
          <MiniQuizLiveBanner />

          <div className="flex-1">
            <Routes>
              {/* Public Catalog & Home */}
              <Route path="/" element={<HomePage />} />
              <Route path="/lessons" element={<LessonsCatalogPage />} />
              <Route path="/lessons/:slug" element={<LessonDetailPage />} />
              <Route path="/packages" element={<PackagesPage />} />
              <Route path="/study-station" element={<StudyStationPage />} />
              <Route path="/study-room" element={<Navigate to="/study-station" replace />} />
              <Route path="/mini-quiz" element={<MiniQuizPage />} />

              {/* Auth Flows (Guest Only -> auto-route by role once logged in) */}
              <Route
                path="/login"
                element={
                  <GuestOnlyRoute>
                    <LoginPage />
                  </GuestOnlyRoute>
                }
              />
              <Route
                path="/register"
                element={
                  <GuestOnlyRoute>
                    <RegisterPage />
                  </GuestOnlyRoute>
                }
              />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/auth/activated" element={<AccountActivatedPage />} />
              <Route path="/activated" element={<AccountActivatedPage />} />
              <Route path="/xac-nhan-phu-huynh" element={<GuardianConsentPage />} />

              {/* Role-Guarded Routes */}
              <Route
                path="/my-schedule"
                element={
                  <RouteGuard allowedRoles={['STUDENT', 'PARENT', 'MENTOR', 'ADMIN']}>
                    <MySchedulePage />
                  </RouteGuard>
                }
              />
              <Route
                path="/profile"
                element={
                  <RouteGuard allowedRoles={['STUDENT', 'PARENT', 'MENTOR', 'ADMIN']}>
                    <ProfileSettingsPage />
                  </RouteGuard>
                }
              />
              <Route
                path="/mentor/*"
                element={
                  <RouteGuard allowedRoles={['MENTOR', 'ADMIN']}>
                    <MentorPortalPage />
                  </RouteGuard>
                }
              />
              <Route
                path="/parent/*"
                element={
                  <RouteGuard allowedRoles={['PARENT', 'ADMIN']}>
                    <ParentPortalPage />
                  </RouteGuard>
                }
              />
              <Route
                path="/admin/*"
                element={
                  <RouteGuard allowedRoles={['ADMIN']}>
                    <AdminDashboardPage />
                  </RouteGuard>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>

          <Footer />
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
