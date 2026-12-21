import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Loader2,
  Phone,
  User,
  UserCheck,
  Users,
} from 'lucide-react';
import { TermsModal } from '../components/TermsModal';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../lib/siteSettings';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { calculateAge, getRoleDefaultRoute, isUnder18Date } from '../lib/utils';
import type { Grade, PublicSignupRole } from '../types/database';

interface RoleOption {
  value: PublicSignupRole;
  title: string;
  subtitle: string;
  icon: typeof GraduationCap;
}

const ROLE_OPTIONS: RoleOption[] = [
  {
    value: 'STUDENT',
    title: 'Học sinh',
    subtitle: 'Tìm bài học Khối 10–12, đặt lịch kèm 1-1, vào Trạm tự học & Mini-Quiz.',
    icon: GraduationCap,
  },
  {
    value: 'PARENT',
    title: 'Phụ huynh học sinh',
    subtitle: 'Liên kết tài khoản con, mua gói tiết kiệm, đặt lịch hộ và theo dõi buổi học.',
    icon: Users,
  },
  {
    value: 'MENTOR',
    title: 'Mentor',
    subtitle: 'Học sinh giỏi / Sinh viên đăng ký dạy kèm 1-1, nhận lịch qua Email 1 chạm.',
    icon: UserCheck,
  },
];

function parseRoleParam(param: string | null): PublicSignupRole {
  if (param === 'STUDENT' || param === 'PARENT' || param === 'MENTOR') {
    return param;
  }
  return 'STUDENT';
}

export function RegisterPage() {
  const { signUp } = useAuth();
  const { settings: siteSettings } = useSiteSettings();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [role, setRole] = useState<PublicSignupRole>(() => parseRoleParam(searchParams.get('role')));
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [guardianFullName, setGuardianFullName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [gradeId, setGradeId] = useState<number | ''>('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);

  const [activeGrades, setActiveGrades] = useState<Grade[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    supabase
      .from('grades')
      .select('id, grade_number, name, is_active, display_order')
      .eq('is_active', true)
      .order('display_order', { ascending: true })
      .then(({ data }) => {
        if (data) {
          setActiveGrades(data as Grade[]);
        }
      });
  }, []);

  const computedAge = useMemo(() => calculateAge(dateOfBirth), [dateOfBirth]);
  const mentorIsUnder16 = role === 'MENTOR' && computedAge !== null && computedAge < 16;
  const mentorIsUnder18 =
    role === 'MENTOR' && computedAge !== null && computedAge >= 16 && isUnder18Date(dateOfBirth);
  const requiresTermsAgreement = role === 'STUDENT' || role === 'MENTOR';
  const todayIso = new Date().toISOString().split('T')[0];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setConfirmationMessage(null);

    if (!fullName.trim()) {
      setErrorMessage('Vui lòng nhập họ và tên đầy đủ.');
      return;
    }

    if (password.length < 6) {
      setErrorMessage('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Mật khẩu nhập lại chưa khớp.');
      return;
    }

    if (role === 'MENTOR') {
      if (!dateOfBirth) {
        setErrorMessage('Tài khoản Mentor bắt buộc nhập Ngày sinh để kiểm tra độ tuổi (tối thiểu 16 tuổi).');
        return;
      }
      if (computedAge === null || computedAge < 0 || computedAge > 80) {
        setErrorMessage('Ngày sinh chưa hợp lệ. Vui lòng kiểm tra lại.');
        return;
      }
      if (computedAge < 16) {
        setErrorMessage(
          'Rất tiếc, học sinh dưới 16 tuổi không được phép đăng ký làm Mentor. Bạn cần đủ từ 16 tuổi trở lên (hoặc chọn đăng ký tài khoản Học sinh).'
        );
        return;
      }
      if (mentorIsUnder18) {
        if (!guardianFullName.trim()) {
          setErrorMessage('Mentor dưới 18 tuổi bắt buộc nhập Họ tên phụ huynh.');
          return;
        }
        const digitsOnly = guardianPhone.replace(/\D/g, '');
        if (digitsOnly.length < 9 || digitsOnly.length > 12) {
          setErrorMessage('Vui lòng nhập Số điện thoại phụ huynh hợp lệ (9–12 chữ số).');
          return;
        }
      } else if (guardianPhone.trim()) {
        const digitsOnly = guardianPhone.replace(/\D/g, '');
        if (digitsOnly.length < 9 || digitsOnly.length > 12) {
          setErrorMessage('Số điện thoại phụ huynh chưa hợp lệ (cần 9–12 chữ số).');
          return;
        }
      }
    }

    if (requiresTermsAgreement && !agreedToTerms) {
      setErrorMessage(
        `Vui lòng đọc và tích chọn đồng ý với Điều khoản & Quy định dành cho ${
          role === 'MENTOR' ? 'Mentor' : 'Học sinh'
        } trước khi đăng ký.`
      );
      return;
    }

    setSubmitting(true);
    const result = await signUp({
      email,
      password,
      fullName,
      role,
      dateOfBirth: dateOfBirth || undefined,
      phone: phone || undefined,
      gradeId: role === 'STUDENT' && gradeId ? Number(gradeId) : null,
      guardianFullName: role === 'MENTOR' && guardianFullName.trim() ? guardianFullName.trim() : undefined,
      guardianPhone: role === 'MENTOR' && guardianPhone.trim() ? guardianPhone.trim() : undefined,
    });
    setSubmitting(false);

    if (result.error) {
      setErrorMessage(result.error);
      return;
    }

    if (result.needsEmailConfirmation) {
      const under18Note = mentorIsUnder18
        ? ' Quản trị viên sẽ gửi đường dẫn xác nhận đồng thuận tới số điện thoại phụ huynh bạn vừa cung cấp để hoàn tất phê duyệt hồ sơ Mentor.'
        : '';
      setConfirmationMessage(
        `Đăng ký thành công! Vui lòng kiểm tra hộp thư ${email.trim()} và bấm vào liên kết xác thực để kích hoạt tài khoản.${under18Note}`
      );
      return;
    }

    navigate(getRoleDefaultRoute(result.role ?? role), { replace: true });
  };

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
        <div className="mb-6">
          <p className="text-xs font-semibold text-sky-700">Tạo tài khoản mới</p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Đăng ký tham gia KEMNHAUHOC
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Chọn đúng nhóm tài khoản để hệ thống phân quyền và mở đúng cổng tính năng dành riêng cho bạn.
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm flex items-start gap-3"
          >
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Hệ thống đăng ký đang tạm bảo trì</p>
              <p className="mt-1 text-xs leading-relaxed">
                Chưa thể kết nối máy chủ đăng ký vào lúc này. Vui lòng thử lại sau ít phút.
              </p>
            </div>
          </div>
        )}

        {confirmationMessage ? (
          <div className="p-5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-950 space-y-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold">Kiểm tra email để hoàn tất đăng ký</h2>
                <p className="mt-1 text-sm leading-relaxed text-emerald-900">{confirmationMessage}</p>
              </div>
            </div>
            <div className="pt-2">
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors"
              >
                <span>Đi tới trang Đăng nhập</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Step 1: Role Selector (3 groups) */}
            <fieldset>
              <legend className="text-sm font-semibold text-slate-900 mb-3">
                1. Chọn nhóm tài khoản của bạn
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {ROLE_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const isSelected = role === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => {
                        setRole(option.value);
                        setAgreedToTerms(false);
                        setErrorMessage(null);
                      }}
                      aria-pressed={isSelected}
                      className={`text-left p-4 rounded-xl border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
                        isSelected
                          ? 'border-sky-600 bg-sky-50/70'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-2 text-sm font-bold ${
                            isSelected ? 'text-sky-800' : 'text-slate-900'
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-sky-600' : 'text-slate-500'}`} />
                          <span>{option.title}</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">{option.value}</span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{option.subtitle}</p>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {errorMessage && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Step 2: Account Fields */}
            <div className="space-y-4">
              <p className="text-sm font-semibold text-slate-900">2. Thông tin tài khoản</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reg-fullname" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Họ và tên <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="reg-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Nguyễn Minh Anh"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>

                <div>
                  <label htmlFor="reg-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Email <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@example.com"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reg-phone" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Số điện thoại liên hệ
                  </label>
                  <input
                    id="reg-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="09xx xxx xxx"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>

                {role === 'STUDENT' && (
                  <div>
                    <label htmlFor="reg-grade" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Khối lớp hiện tại
                    </label>
                    <select
                      id="reg-grade"
                      value={gradeId}
                      onChange={(e) => setGradeId(e.target.value ? Number(e.target.value) : '')}
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                    >
                      <option value="">Chọn khối THPT (10–12)</option>
                      {activeGrades.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {role === 'MENTOR' && (
                  <div>
                    <label htmlFor="reg-dob" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Ngày sinh <span className="text-red-600">*</span>
                    </label>
                    <div className="relative">
                      <Calendar className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-dob"
                        type="date"
                        required
                        max={todayIso}
                        value={dateOfBirth}
                        onChange={(e) => setDateOfBirth(e.target.value)}
                        className="w-full h-11 pl-10 pr-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Kiểm tra độ tuổi tối thiểu 16 & Thông tin Phụ huynh cho Mentor */}
              {role === 'MENTOR' && (
                mentorIsUnder16 ? (
                  <div
                    role="alert"
                    className="p-4 sm:p-5 rounded-xl border border-red-300 bg-red-50 text-red-950 flex items-start gap-3"
                  >
                    <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                    <div className="text-sm leading-relaxed space-y-1">
                      <p className="font-bold text-red-900">
                        Chưa đủ độ tuổi đăng ký Mentor (Hiện {computedAge} tuổi — dưới 16 tuổi)
                      </p>
                      <p className="text-xs text-red-800 leading-relaxed">
                        Theo quy định của KEMNHAUHOC, tài khoản Mentor bắt buộc phải đủ từ{' '}
                        <strong>16 tuổi trở lên</strong>. Bạn không thể tiếp tục đăng ký vai trò
                        Mentor với ngày sinh này — hãy chuyển sang đăng ký tài khoản{' '}
                        <strong>Học sinh</strong> nếu muốn tham gia học tập.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`p-4 sm:p-5 rounded-xl border space-y-4 ${
                      mentorIsUnder18
                        ? 'border-amber-300 bg-amber-50/90 text-amber-950'
                        : dateOfBirth && computedAge !== null
                          ? 'border-emerald-200 bg-emerald-50/60 text-slate-900'
                          : 'border-slate-200 bg-slate-50/80 text-slate-900'
                    }`}
                  >
                    {dateOfBirth && computedAge !== null ? (
                      mentorIsUnder18 ? (
                        <div role="status" className="flex items-start gap-3">
                          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                          <div className="text-sm leading-relaxed">
                            <p className="font-bold text-amber-900">
                              Cần xác nhận đồng thuận từ Phụ huynh (Hiện {computedAge} tuổi — từ 16 đến dưới 18 tuổi)
                            </p>
                            <p className="mt-1 text-xs text-amber-900/90 leading-relaxed">
                              Vui lòng điền đầy đủ Họ tên và Số điện thoại Bố/Mẹ hoặc Người giám hộ hợp pháp
                              bên dưới. Quản trị viên KEMNHAUHOC sẽ gửi đường dẫn xác nhận đồng thuận trực tiếp
                              qua Zalo/SMS cho phụ huynh (phụ huynh không cần tạo tài khoản).
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div role="status" className="flex items-start gap-2.5 text-sm text-emerald-900">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          <span>
                            Đủ 18 tuổi (<span className="tabular-nums font-semibold">{computedAge} tuổi</span>) —
                            Không bắt buộc xác nhận phụ huynh, bạn vẫn có thể nhập SĐT phụ huynh bên dưới nếu muốn lưu liên hệ dự phòng.
                          </span>
                        </div>
                      )
                    ) : (
                      <div className="flex items-start gap-2.5 text-sm">
                        <Phone className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-semibold text-slate-900">
                            Thông tin Phụ huynh của Mentor
                          </p>
                          <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                            Mentor bắt buộc đủ từ <strong>16 tuổi trở lên</strong>. Nếu từ 16 đến dưới 18 tuổi,
                            bắt buộc nhập Họ tên và SĐT phụ huynh để Admin gửi link xác nhận đồng thuận qua Zalo/SMS.
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label
                          htmlFor="reg-guardian-name"
                          className={`block text-xs font-semibold mb-1.5 ${
                            mentorIsUnder18 ? 'text-amber-950' : 'text-slate-700'
                          }`}
                        >
                          Họ tên phụ huynh{' '}
                          {mentorIsUnder18 ? (
                            <span className="text-red-600">*</span>
                          ) : (
                            <span className="font-normal text-slate-500">(bắt buộc nếu 16–17 tuổi)</span>
                          )}
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-guardian-name"
                            type="text"
                            required={mentorIsUnder18}
                            value={guardianFullName}
                            onChange={(e) => setGuardianFullName(e.target.value)}
                            placeholder="Nguyễn Văn B"
                            className={`w-full h-11 pl-10 pr-3.5 rounded-lg border bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 ${
                              mentorIsUnder18 ? 'border-amber-300' : 'border-slate-300'
                            }`}
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="reg-guardian-phone"
                          className={`block text-xs font-semibold mb-1.5 ${
                            mentorIsUnder18 ? 'text-amber-950' : 'text-slate-700'
                          }`}
                        >
                          Số điện thoại phụ huynh{' '}
                          {mentorIsUnder18 ? (
                            <span className="text-red-600">*</span>
                          ) : (
                            <span className="font-normal text-slate-500">(bắt buộc nếu 16–17 tuổi)</span>
                          )}
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-guardian-phone"
                            type="tel"
                            inputMode="tel"
                            required={mentorIsUnder18}
                            value={guardianPhone}
                            onChange={(e) => setGuardianPhone(e.target.value)}
                            placeholder="09xx xxx xxx"
                            className={`w-full h-11 pl-10 pr-3.5 rounded-lg border bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 ${
                              mentorIsUnder18 ? 'border-amber-300' : 'border-slate-300'
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reg-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Mật khẩu <span className="text-red-600">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="reg-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Tối thiểu 6 ký tự"
                      className="w-full h-11 pl-3.5 pr-11 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-confirm-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Nhập lại mật khẩu <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="reg-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>
              </div>
            </div>

            {/* Đồng ý Điều khoản & Quy định cho Học sinh & Mentor */}
            {requiresTermsAgreement && !mentorIsUnder16 && (
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 space-y-1.5">
                <div className="flex items-start gap-3">
                  <input
                    id="reg-agree-terms"
                    type="checkbox"
                    checked={agreedToTerms}
                    onChange={(e) => {
                      setAgreedToTerms(e.target.checked);
                      if (e.target.checked) setErrorMessage(null);
                    }}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600 shrink-0 cursor-pointer"
                  />
                  <label
                    htmlFor="reg-agree-terms"
                    className="text-sm text-slate-800 leading-relaxed cursor-pointer select-none"
                  >
                    Tôi đã đọc và đồng ý tuân thủ{' '}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        setTermsModalOpen(true);
                      }}
                      className="font-semibold text-sky-700 hover:text-sky-800 underline underline-offset-4 transition-colors"
                    >
                      Điều khoản &amp; Quy định dành cho{' '}
                      {role === 'MENTOR' ? 'Mentor' : 'Học sinh'}
                    </button>{' '}
                    của KEMNHAUHOC. <span className="text-red-600">*</span>
                  </label>
                </div>
                <p className="pl-7 text-xs text-slate-500">
                  Bấm vào dòng chữ màu xanh phía trên để xem đầy đủ nội dung quy định.
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={
                submitting ||
                !isSupabaseConfigured ||
                mentorIsUnder16 ||
                (requiresTermsAgreement && !agreedToTerms)
              }
              className="w-full min-h-11 px-5 py-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang tạo tài khoản...</span>
                </>
              ) : mentorIsUnder16 ? (
                <span>Chưa đủ 16 tuổi để đăng ký Mentor</span>
              ) : (
                <>
                  <span>Tạo tài khoản {ROLE_OPTIONS.find((r) => r.value === role)?.title}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-slate-600">
          Đã có tài khoản KEMNHAUHOC?{' '}
          <Link to="/login" className="font-semibold text-sky-700 hover:text-sky-800 underline-offset-4 hover:underline">
            Đăng nhập
          </Link>
        </p>
      </div>

      <TermsModal
        open={termsModalOpen && requiresTermsAgreement}
        role={role === 'MENTOR' ? 'MENTOR' : 'STUDENT'}
        content={
          role === 'MENTOR'
            ? siteSettings.mentorTermsContent
            : siteSettings.studentTermsContent
        }
        updatedAt={siteSettings.termsUpdatedAt}
        onClose={() => setTermsModalOpen(false)}
        onAccept={() => {
          setAgreedToTerms(true);
          setErrorMessage(null);
        }}
      />
    </main>
  );
}
