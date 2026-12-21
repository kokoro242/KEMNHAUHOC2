import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export function ResetPasswordPage() {
  const { signOut } = useAuth();
  const navigate = useNavigate();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const redirectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (newPassword.length < 6) {
      setErrorMessage('Mật khẩu mới cần có ít nhất 6 ký tự.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('Mật khẩu nhập lại chưa khớp với mật khẩu mới.');
      return;
    }

    if (!supabase) {
      setErrorMessage('Chưa kết nối Supabase để cập nhật mật khẩu.');
      return;
    }

    setSubmitting(true);
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    setSubmitting(false);

    if (error) {
      const lower = error.message.toLowerCase();
      if (lower.includes('auth session missing') || lower.includes('session')) {
        setErrorMessage(
          'Liên kết đặt lại mật khẩu đã hết hạn hoặc không hợp lệ. Vui lòng quay lại trang Đăng nhập để yêu cầu gửi lại email.'
        );
      } else if (lower.includes('different from the old password')) {
        setErrorMessage('Mật khẩu mới không được trùng với mật khẩu cũ.');
      } else if (lower.includes('at least')) {
        setErrorMessage('Mật khẩu mới cần có ít nhất 6 ký tự.');
      } else {
        setErrorMessage(error.message);
      }
      return;
    }

    setSuccessMessage('Đổi mật khẩu thành công!');
    setNewPassword('');
    setConfirmPassword('');

    redirectTimerRef.current = window.setTimeout(async () => {
      await signOut();
      navigate('/login', { replace: true });
    }, 1500);
  };

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
      <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
        <div className="mb-6">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700">
            <KeyRound className="w-3.5 h-3.5" />
            <span>Bảo mật tài khoản KEMNHAUHOC</span>
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900">
            Đặt lại mật khẩu mới
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Nhập mật khẩu mới cho tài khoản của bạn (tối thiểu 6 ký tự).
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div
            role="alert"
            className="mb-5 p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm flex items-start gap-3"
          >
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <span>Chưa kết nối Supabase để đặt lại mật khẩu.</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mb-5 p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="mb-5 p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">{successMessage}</p>
              <p className="mt-0.5 text-xs text-emerald-800">
                Đang chuyển bạn về trang Đăng nhập...
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="new-password" className="block text-sm font-medium text-slate-700 mb-1.5">
              Mật khẩu mới
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="new-password"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                required
                disabled={submitting || Boolean(successMessage)}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Ít nhất 6 ký tự"
                className="w-full h-11 pl-10 pr-11 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={showNewPassword ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800"
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="confirm-new-password" className="block text-sm font-medium text-slate-700 mb-1.5">
              Nhập lại mật khẩu mới
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="confirm-new-password"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                required
                disabled={submitting || Boolean(successMessage)}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Nhập lại đúng mật khẩu mới"
                className="w-full h-11 pl-10 pr-11 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? 'Ẩn mật khẩu xác nhận' : 'Hiện mật khẩu xác nhận'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800"
              >
                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || Boolean(successMessage) || !isSupabaseConfigured}
            className="w-full min-h-11 px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Đang lưu mật khẩu...</span>
              </>
            ) : (
              <span>Lưu mật khẩu mới</span>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          <Link
            to="/login"
            onClick={() => {
              void signOut();
            }}
            className="font-semibold text-sky-700 hover:text-sky-800 underline-offset-4 hover:underline"
          >
            Quay lại trang Đăng nhập
          </Link>
        </p>
      </div>
    </main>
  );
}
