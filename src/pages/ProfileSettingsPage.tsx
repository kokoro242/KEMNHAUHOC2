import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  Mail,
  Phone,
  Save,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAdminAccess } from '../lib/adminRbac';
import { extractSupabaseError, supabase } from '../lib/supabase';
import {
  calculateAge,
  formatVietnameseDate,
  getRoleDefaultRoute,
  getRoleLabel,
} from '../lib/utils';
import type { Grade } from '../types/database';

export function ProfileSettingsPage() {
  const { profile, refreshProfile } = useAuth();
  const { access: adminAccess } = useAdminAccess(profile);

  const [grades, setGrades] = useState<Grade[]>([]);

  // Profile form states
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gradeId, setGradeId] = useState<string>('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Change password states
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Sync form values whenever profile loads/updates
  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name ?? '');
    setPhone(profile.phone ?? '');
    setDateOfBirth(profile.date_of_birth ?? '');
    setGradeId(profile.grade_id ? String(profile.grade_id) : '');
  }, [profile]);

  // Load grades (Khối 10, 11, 12)
  useEffect(() => {
    if (!supabase) return;
    supabase
      .from('grades')
      .select('id, grade_number, name, is_active, display_order')
      .eq('is_active', true)
      .order('display_order', { ascending: true })
      .then(({ data }) => {
        if (data) setGrades(data as Grade[]);
      });
  }, []);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile || !supabase) return;

    setProfileFeedback(null);
    const trimmedName = fullName.trim();
    const trimmedPhone = phone.trim();

    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setProfileFeedback({
        type: 'error',
        text: 'Họ và tên cần từ 2 đến 120 ký tự.',
      });
      return;
    }

    if (trimmedPhone && !/^[0-9+\s.-]{8,15}$/.test(trimmedPhone)) {
      setProfileFeedback({
        type: 'error',
        text: 'Số điện thoại không hợp lệ (chỉ nhập 8–15 chữ số).',
      });
      return;
    }

    if (dateOfBirth) {
      const age = calculateAge(dateOfBirth);
      if (age === null || age < 6 || age > 100) {
        setProfileFeedback({
          type: 'error',
          text: 'Ngày sinh không hợp lệ. Vui lòng kiểm tra lại.',
        });
        return;
      }
      if (profile.role === 'MENTOR' && age < 16) {
        setProfileFeedback({
          type: 'error',
          text: 'Tài khoản Mentor bắt buộc đủ từ 16 tuổi trở lên.',
        });
        return;
      }
    }

    const parsedGradeId = gradeId ? Number(gradeId) : null;

    setSavingProfile(true);

    // 1. Cập nhật đúng các cột thông tin cá nhân an toàn trong public.users (tuyệt đối không chạm role/status/admin_level)
    const { error: dbErr } = await supabase
      .from('users')
      .update({
        full_name: trimmedName,
        phone: trimmedPhone || null,
        date_of_birth: dateOfBirth || null,
        grade_id: parsedGradeId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', profile.id);

    if (dbErr) {
      setSavingProfile(false);
      setProfileFeedback({
        type: 'error',
        text: `Không thể lưu hồ sơ trên cơ sở dữ liệu: ${extractSupabaseError('users', dbErr).message}`,
      });
      return;
    }

    // 2. Đồng bộ nhẹ user_metadata trên Supabase Auth (không chặn nếu bỏ qua)
    await supabase.auth.updateUser({
      data: {
        full_name: trimmedName,
        phone: trimmedPhone || null,
        date_of_birth: dateOfBirth || null,
        grade_id: parsedGradeId,
      },
    });

    await refreshProfile();
    setSavingProfile(false);
    setProfileFeedback({
      type: 'success',
      text: 'Đã cập nhật thông tin cá nhân thành công!',
    });
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile || !supabase) return;

    setPasswordFeedback(null);

    if (!currentPassword) {
      setPasswordFeedback({
        type: 'error',
        text: 'Vui lòng nhập mật khẩu hiện tại để xác minh chủ tài khoản.',
      });
      return;
    }

    if (newPassword.length < 6) {
      setPasswordFeedback({
        type: 'error',
        text: 'Mật khẩu mới cần có ít nhất 6 ký tự.',
      });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordFeedback({
        type: 'error',
        text: 'Mật khẩu nhập lại chưa khớp với mật khẩu mới.',
      });
      return;
    }

    if (newPassword === currentPassword) {
      setPasswordFeedback({
        type: 'error',
        text: 'Mật khẩu mới phải khác với mật khẩu hiện tại.',
      });
      return;
    }

    setSavingPassword(true);

    // 1. Xác minh lại mật khẩu hiện tại trước khi cho phép đổi mật khẩu
    const { error: verifyErr } = await supabase.auth.signInWithPassword({
      email: profile.email,
      password: currentPassword,
    });

    if (verifyErr) {
      setSavingPassword(false);
      setPasswordFeedback({
        type: 'error',
        text: 'Mật khẩu hiện tại chưa chính xác. Vui lòng kiểm tra lại.',
      });
      return;
    }

    // 2. Cập nhật mật khẩu mới trên Supabase Auth
    const { error: updateErr } = await supabase.auth.updateUser({
      password: newPassword,
    });

    setSavingPassword(false);

    if (updateErr) {
      const lower = updateErr.message.toLowerCase();
      if (lower.includes('different from the old password')) {
        setPasswordFeedback({
          type: 'error',
          text: 'Mật khẩu mới phải khác với mật khẩu cũ.',
        });
      } else {
        setPasswordFeedback({
          type: 'error',
          text: updateErr.message,
        });
      }
      return;
    }

    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordFeedback({
      type: 'success',
      text: 'Đổi mật khẩu thành công! Bạn có thể tiếp tục sử dụng tài khoản bình thường.',
    });
  };

  if (!profile) return null;

  const portalPath = getRoleDefaultRoute(profile.role);
  const roleDisplay =
    profile.role === 'ADMIN' ? adminAccess.roleLabel : getRoleLabel(profile.role);

  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-10 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-700">Cài đặt tài khoản</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            Hồ sơ cá nhân & Đổi mật khẩu
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Cập nhật họ tên, số điện thoại liên hệ, ngày sinh, khối lớp và quản lý mật khẩu đăng nhập.
          </p>
        </div>

        <Link
          to={portalPath}
          className="inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0"
        >
          <LayoutDashboard className="w-4 h-4 text-sky-600" />
          <span>Về Không gian {getRoleLabel(profile.role)}</span>
        </Link>
      </div>

      {/* Account Summary Strip */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center text-lg font-extrabold shrink-0">
            {profile.full_name.trim().charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-slate-900 truncate">
              {profile.full_name}
            </h2>
            <p className="text-xs text-slate-500 truncate">{profile.email}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-800 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{roleDisplay}</span>
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 font-medium">
            Tham gia: {formatVietnameseDate(profile.created_at)}
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Card 1: Personal Info Form */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <User className="w-4 h-4 text-sky-600" />
              <span>Thông tin cá nhân</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Số điện thoại giúp Admin và Mentor liên hệ hỗ trợ kịp thời khi đặt lịch học.
            </p>
          </div>

          {profileFeedback && (
            <div
              role="alert"
              className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${
                profileFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {profileFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{profileFeedback.text}</span>
            </div>
          )}

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Email đăng nhập (cố định)
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  value={profile.email}
                  disabled
                  className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-500 cursor-not-allowed"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="profile-fullname"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Họ và tên <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="profile-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nhập họ và tên đầy đủ"
                  className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="profile-phone"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  Số điện thoại / Zalo
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="profile-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="09xx xxx xxx"
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="profile-dob"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  Ngày sinh
                </label>
                <div className="relative">
                  <Calendar className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="profile-dob"
                    type="date"
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>
              </div>
            </div>

            {profile.role === 'STUDENT' && (
              <div>
                <label
                  htmlFor="profile-grade"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  Khối lớp đang học
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="profile-grade"
                    value={gradeId}
                    onChange={(e) => setGradeId(e.target.value)}
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  >
                    <option value="">-- Chọn khối lớp (Khối 10 – 12) --</option>
                    {grades.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="pt-2">
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold disabled:opacity-60 transition-colors"
              >
                {savingProfile ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang lưu thay đổi...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Lưu thông tin cá nhân</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Card 2: Change Password Form */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-sky-600" />
              <span>Đổi mật khẩu</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Xác minh mật khẩu hiện tại trước khi thiết lập mật khẩu mới (tối thiểu 6 ký tự).
            </p>
          </div>

          {passwordFeedback && (
            <div
              role="alert"
              className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${
                passwordFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {passwordFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{passwordFeedback.text}</span>
            </div>
          )}

          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label
                htmlFor="current-password"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Mật khẩu hiện tại
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="current-password"
                  type={showCurrent ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Nhập mật khẩu đang dùng"
                  className="w-full h-11 pl-10 pr-11 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((prev) => !prev)}
                  aria-label={showCurrent ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800"
                >
                  {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="profile-new-password"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Mật khẩu mới
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="profile-new-password"
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Ít nhất 6 ký tự"
                  className="w-full h-11 pl-10 pr-11 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((prev) => !prev)}
                  aria-label={showNew ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800"
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="profile-confirm-password"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Nhập lại mật khẩu mới
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="profile-confirm-password"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Nhập lại đúng mật khẩu mới"
                  className="w-full h-11 pl-10 pr-11 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((prev) => !prev)}
                  aria-label={showConfirm ? 'Ẩn mật khẩu xác nhận' : 'Hiện mật khẩu xác nhận'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800"
                >
                  {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={savingPassword}
                className="w-full inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold disabled:opacity-60 transition-colors"
              >
                {savingPassword ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang cập nhật mật khẩu...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>Cập nhật mật khẩu mới</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
