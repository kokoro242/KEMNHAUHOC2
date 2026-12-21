import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Home,
  Loader2,
  Phone,
  ShieldCheck,
  User,
  Video,
  Wallet,
} from 'lucide-react';
import { extractSupabaseError, supabase } from '../lib/supabase';

interface GuardianConsentInfo {
  mentor_name: string;
  guardian_full_name?: string | null;
  masked_phone: string;
  already_verified: boolean;
  expires_at?: string | null;
}

type PageStatus = 'loading' | 'error' | 'already_verified' | 'ready' | 'submitted_success';

function parseRpcPayload(data: unknown): Record<string, unknown> | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    const first = data[0];
    return first && typeof first === 'object' ? (first as Record<string, unknown>) : null;
  }
  if (typeof data === 'object') {
    return data as Record<string, unknown>;
  }
  return null;
}

export function GuardianConsentPage() {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') ?? '').trim();

  const [pageStatus, setPageStatus] = useState<PageStatus>('loading');
  const [errorText, setErrorText] = useState<string>('');
  const [consentInfo, setConsentInfo] = useState<GuardianConsentInfo | null>(null);

  // Form states
  const [guardianName, setGuardianName] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const fetchConsentInfo = async () => {
      if (!token) {
        if (!active) return;
        setErrorText(
          'Đường dẫn xác nhận thiếu mã bảo mật (token). Vui lòng mở đúng đường dẫn do quản trị viên KEMNHAUHOC gửi.'
        );
        setPageStatus('error');
        return;
      }

      if (!supabase) {
        if (!active) return;
        setErrorText('Chưa cấu hình kết nối máy chủ Supabase.');
        setPageStatus('error');
        return;
      }

      setPageStatus('loading');
      setErrorText('');

      const { data, error } = await supabase.rpc('get_guardian_consent_info', {
        p_token: token,
      });

      if (!active) return;

      if (error) {
        setErrorText(
          extractSupabaseError('rpc.get_guardian_consent_info', error).message ||
            'Đường dẫn xác nhận không hợp lệ hoặc đã hết hạn. Vui lòng liên hệ quản trị viên để nhận đường dẫn mới.'
        );
        setPageStatus('error');
        return;
      }

      const row = parseRpcPayload(data);
      if (!row) {
        setErrorText(
          'Đường dẫn xác nhận không tồn tại hoặc đã hết hạn. Vui lòng liên hệ quản trị viên KEMNHAUHOC để được cấp lại.'
        );
        setPageStatus('error');
        return;
      }

      const isInvalid =
        row.valid === false ||
        row.success === false ||
        row.expired === true ||
        Boolean(row.error);

      if (isInvalid) {
        const msg =
          (typeof row.error === 'string' && row.error) ||
          (typeof row.message === 'string' && row.message) ||
          'Đường dẫn xác nhận đã hết hạn hoặc không còn hợp lệ. Vui lòng liên hệ Admin để tạo lại link mới.';
        setErrorText(msg);
        setPageStatus('error');
        return;
      }

      const mentorName = String(row.mentor_name ?? row.mentor_full_name ?? 'Mentor').trim();
      const maskedPhone = String(row.masked_phone ?? row.guardian_phone_masked ?? '—').trim();
      const prefillGuardian = String(row.guardian_full_name ?? row.guardian_name ?? '').trim();
      const alreadyVerified =
        row.already_verified === true ||
        String(row.status ?? '').toUpperCase() === 'VERIFIED';

      setConsentInfo({
        mentor_name: mentorName,
        guardian_full_name: prefillGuardian || null,
        masked_phone: maskedPhone,
        already_verified: alreadyVerified,
        expires_at: typeof row.expires_at === 'string' ? row.expires_at : null,
      });

      if (prefillGuardian) {
        setGuardianName(prefillGuardian);
      }

      setPageStatus(alreadyVerified ? 'already_verified' : 'ready');
    };

    void fetchConsentInfo();

    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!guardianName.trim()) {
      setSubmitError('Vui lòng nhập đầy đủ Họ tên phụ huynh.');
      return;
    }

    const digits = phoneInput.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 12) {
      setSubmitError('Vui lòng nhập đúng Số điện thoại phụ huynh đã đăng ký (9–12 chữ số).');
      return;
    }

    if (!agreed) {
      setSubmitError('Vui lòng tích vào ô xác nhận đồng thuận trước khi gửi.');
      return;
    }

    if (!supabase) {
      setSubmitError('Chưa kết nối máy chủ Supabase.');
      return;
    }

    setSubmitting(true);
    const { data, error } = await supabase.rpc('confirm_guardian_consent', {
      p_token: token,
      p_guardian_name: guardianName.trim(),
      p_phone_input: phoneInput.trim(),
    });
    setSubmitting(false);

    if (error) {
      setSubmitError(extractSupabaseError('rpc.confirm_guardian_consent', error).message);
      return;
    }

    const payload = parseRpcPayload(data);
    if (payload && (payload.success === false || payload.valid === false || payload.error)) {
      const msg =
        (typeof payload.error === 'string' && payload.error) ||
        (typeof payload.message === 'string' && payload.message) ||
        'Số điện thoại nhập lại chưa khớp hoặc liên kết đã hết hạn. Vui lòng kiểm tra lại.';
      setSubmitError(msg);
      return;
    }

    setPageStatus('submitted_success');
  };

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-14">
      {pageStatus === 'loading' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-200 inline-flex items-center justify-center mx-auto">
            <Loader2 className="w-7 h-7 text-sky-600 animate-spin" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-slate-900">
              Đang kiểm tra đường dẫn xác nhận...
            </h1>
            <p className="text-sm text-slate-600">
              Vui lòng đợi trong giây lát để hệ thống tải thông tin xác nhận phụ huynh.
            </p>
          </div>
        </section>
      )}

      {pageStatus === 'error' && (
        <section
          role="alert"
          className="bg-white border border-red-200 rounded-2xl p-6 sm:p-10 text-center space-y-5"
        >
          <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 inline-flex items-center justify-center mx-auto">
            <AlertCircle className="w-8 h-8 text-red-600" />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-red-700">Không thể xác nhận đường dẫn</p>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
              Đường dẫn không hợp lệ hoặc đã hết hạn
            </h1>
            <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl p-4 max-w-lg mx-auto leading-relaxed">
              {errorText}
            </p>
          </div>
          <div className="pt-1">
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Home className="w-4 h-4 shrink-0" />
              <span>Về trang chủ KEMNHAUHOC</span>
            </Link>
          </div>
        </section>
      )}

      {pageStatus === 'already_verified' && consentInfo && (
        <section
          role="status"
          className="bg-white border border-emerald-200 rounded-2xl p-6 sm:p-10 text-center space-y-5"
        >
          <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 inline-flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-9 h-9 text-emerald-600" />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-emerald-700">
              Đồng thuận phụ huynh KEMNHAUHOC
            </p>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">
              Phụ huynh đã xác nhận đồng thuận thành công cho Mentor {consentInfo.mentor_name}.
            </h1>
            <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
              Thông tin xác nhận đã được lưu an toàn trên hệ thống. Quản trị viên KEMNHAUHOC sẽ hoàn
              tất phê duyệt để con có thể bắt đầu nhận lớp hướng dẫn học tập trực tuyến.
            </p>
          </div>
          <div className="pt-1">
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Home className="w-4 h-4 shrink-0" />
              <span>Về trang chủ KEMNHAUHOC</span>
            </Link>
          </div>
        </section>
      )}

      {pageStatus === 'submitted_success' && consentInfo && (
        <section
          role="status"
          className="bg-white border border-emerald-200 rounded-2xl p-6 sm:p-10 text-center space-y-5"
        >
          <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 inline-flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-9 h-9 text-emerald-600" />
          </div>
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-emerald-700">Cảm ơn Quý Phụ huynh</p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
              Xác nhận đồng thuận thành công!
            </h1>
            <p className="text-sm sm:text-base text-emerald-950 bg-emerald-50 border border-emerald-200 rounded-xl p-4 max-w-lg mx-auto leading-relaxed">
              Cảm ơn Phụ huynh <strong>{guardianName.trim()}</strong> đã xác nhận đồng thuận. Mentor{' '}
              <strong>{consentInfo.mentor_name}</strong> đã hoàn tất điều kiện pháp lý từ phụ huynh và
              sẵn sàng để Quản trị viên kích hoạt bắt đầu nhận lớp trên nền tảng{' '}
              <strong>KEMNHAUHOC</strong>.
            </p>
          </div>
          <div className="pt-2">
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Home className="w-4 h-4 shrink-0" />
              <span>Khám phá KEMNHAUHOC</span>
            </Link>
          </div>
        </section>
      )}

      {pageStatus === 'ready' && consentInfo && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {/* Header trang trọng */}
          <div className="px-6 py-6 sm:px-8 sm:py-7 border-b border-slate-200 bg-slate-50/70 space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-sky-700">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Xác thực đồng thuận pháp lý · Không cần tạo tài khoản</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 leading-snug">
              Xác nhận đồng thuận của Phụ huynh Mentor — KEMNHAUHOC
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Kính mời Quý Phụ huynh xem lại thông tin đăng ký của con và quy định bảo vệ an toàn
              trước khi xác nhận đồng ý.
            </p>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            {/* Tóm tắt thông tin Mentor con & Số điện thoại đang lưu dạng che */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <p className="text-xs font-medium text-slate-500">Họ tên Mentor con</p>
                <p className="mt-1 text-base font-bold text-slate-900">{consentInfo.mentor_name}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Số điện thoại phụ huynh đã đăng ký
                </p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums text-sky-700">
                  {consentInfo.masked_phone}
                </p>
              </div>
            </div>

            {/* Quy định an toàn & Minh bạch */}
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">
                Quy định an toàn & hoạt động dành cho Mentor dưới 18 tuổi
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1.5">
                  <Video className="w-4 h-4 text-sky-600" />
                  <p className="text-xs font-bold text-slate-900">100% học trực tuyến</p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Toàn bộ buổi kèm 1-1 diễn ra trực tuyến qua Zoom hoặc Google Meet, không gặp mặt
                    ngoài đời.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1.5">
                  <CalendarClock className="w-4 h-4 text-amber-600" />
                  <p className="text-xs font-bold text-slate-900">Tối đa 4 buổi/ngày</p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Hệ thống tự động giới hạn tối đa 4 buổi/ngày để đảm bảo sức khỏe và lịch học
                    chính khóa của con.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1.5">
                  <Wallet className="w-4 h-4 text-emerald-600" />
                  <p className="text-xs font-bold text-slate-900">Thù lao 30.000đ/buổi</p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Mức thù lao 30.000đ cho mỗi buổi hoàn thành được đối soát công khai theo từng
                    tháng.
                  </p>
                </div>
              </div>
            </div>

            {/* Form xác nhận của Phụ huynh */}
            <form onSubmit={handleSubmit} className="space-y-4 pt-2 border-t border-slate-200">
              {submitError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="consent-guardian-name"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  Họ tên phụ huynh <span className="text-red-600">*</span>
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="consent-guardian-name"
                    type="text"
                    required
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    placeholder="Nhập họ tên đầy đủ của phụ huynh"
                    className="w-full h-12 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="consent-guardian-phone"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  Nhập lại Số điện thoại phụ huynh (để đối chiếu){' '}
                  <span className="text-red-600">*</span>
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="consent-guardian-phone"
                    type="tel"
                    inputMode="tel"
                    required
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder={`Nhập số điện thoại khớp với ${consentInfo.masked_phone}`}
                    className="w-full h-12 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                  />
                </div>
              </div>

              <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50/80 cursor-pointer hover:border-sky-300 transition-colors">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-0.5 w-5 h-5 rounded border-slate-300 text-sky-600 focus:ring-sky-600 shrink-0"
                />
                <span className="text-sm text-slate-800 leading-relaxed font-medium">
                  Tôi là phụ huynh/người giám hộ hợp pháp và đồng ý cho con tham gia làm Mentor trên
                  nền tảng KEMNHAUHOC.
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting || !agreed}
                className="w-full min-h-12 px-5 py-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Đang gửi xác nhận...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-5 h-5 shrink-0" />
                    <span>Xác nhận đồng ý</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </section>
      )}
    </main>
  );
}
