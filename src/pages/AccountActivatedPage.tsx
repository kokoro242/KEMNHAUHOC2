import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Home,
  Loader2,
  LogIn,
  MailCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { syncMentorGuardianFromAuthUser } from '../lib/guardianConsent';
import { supabase } from '../lib/supabase';

type ActivationState = 'verifying' | 'success' | 'error';

function readUrlAuthParams(): {
  code: string | null;
  errorDesc: string | null;
  errorCode: string | null;
} {
  const search = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  const hash = new URLSearchParams(hashRaw);

  const code = search.get('code');
  const errorCode = search.get('error_code') || hash.get('error_code') || search.get('error') || hash.get('error');
  const errorDesc =
    search.get('error_description') ||
    hash.get('error_description') ||
    search.get('message') ||
    hash.get('message');

  return { code, errorCode, errorDesc };
}

function mapActivationError(errorCode: string | null, rawDesc: string | null): string {
  const combined = `${errorCode ?? ''} ${rawDesc ?? ''}`.toLowerCase();
  if (combined.includes('expired') || combined.includes('otp_expired')) {
    return 'Liên kết kích hoạt đã hết hạn hoặc đã được sử dụng trước đó. Nếu tài khoản đã xác thực, bạn có thể bấm Đăng nhập ngay bên dưới.';
  }
  if (combined.includes('access_denied') || combined.includes('invalid')) {
    return 'Liên kết xác thực email không hợp lệ hoặc đã được dùng rồi. Bạn hãy thử đăng nhập bằng email đã đăng ký.';
  }
  if (rawDesc && rawDesc.trim()) {
    return rawDesc.replace(/\+/g, ' ');
  }
  return 'Không thể xác thực liên kết kích hoạt. Bạn hãy thử đăng nhập hoặc đăng ký lại.';
}

export function AccountActivatedPage() {
  const { signOut } = useAuth();
  const navigate = useNavigate();

  const [status, setStatus] = useState<ActivationState>('verifying');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [navigatingToLogin, setNavigatingToLogin] = useState(false);

  useEffect(() => {
    let active = true;

    const verifyActivation = async () => {
      const { code, errorCode, errorDesc } = readUrlAuthParams();

      if (errorCode || errorDesc) {
        if (!active) return;
        setErrorMessage(mapActivationError(errorCode, errorDesc));
        setStatus('error');
        return;
      }

      if (!supabase) {
        if (!active) return;
        setStatus('success');
        return;
      }

      // Hỗ trợ cả PKCE (?code=...) lẫn Implicit (#access_token=...) từ email xác nhận Supabase
      if (code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (!active) return;
        if (error) {
          // Trường hợp trình duyệt đã tự đổi code trước đó (StrictMode / detectSessionInUrl)
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData.session?.user) {
            await syncMentorGuardianFromAuthUser(sessionData.session.user);
            if (!active) return;
            setVerifiedEmail(sessionData.session.user.email ?? null);
            setStatus('success');
            return;
          }
          setErrorMessage(mapActivationError(error.name, error.message));
          setStatus('error');
          return;
        }
        const activatedUser = data.user ?? data.session?.user ?? null;
        if (activatedUser) {
          await syncMentorGuardianFromAuthUser(activatedUser);
        }
        if (!active) return;
        setVerifiedEmail(activatedUser?.email ?? null);
        setStatus('success');
        return;
      }

      // Chờ nhẹ để Supabase detectSessionInUrl xử lý hash token (nếu có)
      const { data: sessionData } = await supabase.auth.getSession();
      if (!active) return;
      if (sessionData.session?.user) {
        await syncMentorGuardianFromAuthUser(sessionData.session.user);
        if (!active) return;
        if (sessionData.session.user.email) {
          setVerifiedEmail(sessionData.session.user.email);
        }
      }
      setStatus('success');
    };

    void verifyActivation();

    return () => {
      active = false;
    };
  }, []);

  const handleGoToLogin = async () => {
    setNavigatingToLogin(true);
    // Đăng xuất phiên tạm tạo bởi liên kết email để trang /login hiển thị form đăng nhập sạch sẽ
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20">
      <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 text-center space-y-6">
        {status === 'verifying' ? (
          <div className="py-8 space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-200 inline-flex items-center justify-center mx-auto">
              <Loader2 className="w-7 h-7 text-sky-600 animate-spin" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Đang xác thực tài khoản...
              </h1>
              <p className="text-sm text-slate-600">
                Vui lòng đợi trong giây lát để hệ thống hoàn tất kích hoạt email của bạn.
              </p>
            </div>
          </div>
        ) : status === 'error' ? (
          <>
            <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 inline-flex items-center justify-center mx-auto">
              <AlertCircle className="w-7 h-7 text-amber-600" />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-amber-700">Xác thực email KEMNHAUHOC</p>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Liên kết kích hoạt không còn hiệu lực
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">{errorMessage}</p>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                disabled={navigatingToLogin}
                onClick={() => void handleGoToLogin()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>Đăng nhập ngay</span>
              </button>
              <Link
                to="/"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Home className="w-4 h-4 shrink-0" />
                <span>Về trang chủ</span>
              </Link>
            </div>
          </>
        ) : (
          <>
            <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 inline-flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-9 h-9 text-emerald-600" />
            </div>

            <div className="space-y-2.5">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <MailCheck className="w-4 h-4 shrink-0" />
                <span>Xác thực email thành công</span>
              </p>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
                Kích hoạt tài khoản thành công!
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {verifiedEmail ? (
                  <>
                    Tài khoản <strong className="text-slate-900">{verifiedEmail}</strong> đã được
                    kích hoạt trên hệ thống <strong className="text-slate-900">KEMNHAUHOC</strong>.
                  </>
                ) : (
                  <>
                    Tài khoản của bạn đã được kích hoạt thành công trên hệ thống{' '}
                    <strong className="text-slate-900">KEMNHAUHOC</strong>.
                  </>
                )}{' '}
                Bây giờ bạn có thể đăng nhập để đặt lịch học kèm 1-1, tham gia Trạm tự học đêm
                khuya và Mini-Quiz 21h.
              </p>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                disabled={navigatingToLogin}
                onClick={() => void handleGoToLogin()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {navigatingToLogin ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <LogIn className="w-4 h-4 shrink-0" />
                )}
                <span>Đăng nhập ngay</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              <Link
                to="/"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Home className="w-4 h-4 shrink-0" />
                <span>Về trang chủ</span>
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
