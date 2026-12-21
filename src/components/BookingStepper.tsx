import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Loader2,
  PackageCheck,
  RefreshCw,
  Star,
  Tag,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { createWalletBooking } from '../lib/packageOrders';
import { useSiteSettings } from '../lib/siteSettings';
import { extractSupabaseError, supabase } from '../lib/supabase';
import { formatVND } from '../lib/utils';
import type {
  ActiveUserPackage,
  AvailableMentor,
  CreateBookingResult,
  LessonWithRelations,
  LinkedStudent,
} from '../types/database';
import { BookingRealtimeStep } from './BookingRealtimeStep';

interface BookingStepperProps {
  lesson: LessonWithRelations;
}

interface TimeSlot {
  start: string; // HH:MM:SS
  end: string;
  label: string;
  period: string;
}

const STANDARD_SLOTS: TimeSlot[] = [
  { start: '08:00:00', end: '09:00:00', label: '08:00 – 09:00', period: 'Sáng' },
  { start: '09:00:00', end: '10:00:00', label: '09:00 – 10:00', period: 'Sáng' },
  { start: '14:00:00', end: '15:00:00', label: '14:00 – 15:00', period: 'Chiều' },
  { start: '15:00:00', end: '16:00:00', label: '15:00 – 16:00', period: 'Chiều' },
  { start: '16:00:00', end: '17:00:00', label: '16:00 – 17:00', period: 'Chiều' },
  { start: '18:00:00', end: '19:00:00', label: '18:00 – 19:00', period: 'Tối' },
  { start: '19:00:00', end: '20:00:00', label: '19:00 – 20:00', period: 'Tối (Phổ biến)' },
  { start: '20:00:00', end: '21:00:00', label: '20:00 – 21:00', period: 'Tối (Phổ biến)' },
  { start: '21:00:00', end: '22:00:00', label: '21:00 – 22:00', period: 'Tối' },
];

const STEPS = [
  { num: 1, label: 'Ngày & khung giờ' },
  { num: 2, label: 'Chọn Mentor' },
  { num: 3, label: 'Thanh toán & Ưu đãi' },
  { num: 4, label: 'QR & Theo dõi' },
] as const;

function getLocalDateIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isSlotTooSoon(dateIso: string, startTime: string): boolean {
  const [y, m, d] = dateIso.split('-').map(Number);
  const [hh, mm] = startTime.split(':').map(Number);
  if (!y || !m || !d) return false;
  const slotDate = new Date(y, m - 1, d, hh, mm, 0);
  const twoHoursLater = new Date(Date.now() + 2 * 60 * 60 * 1000);
  return slotDate <= twoHoursLater;
}

function getPlatformLabel(platform: AvailableMentor['preferred_platform']): string {
  if (platform === 'ZOOM') return 'Zoom';
  if (platform === 'GOOGLE_MEET') return 'Google Meet';
  return 'Zoom / Google Meet';
}

export function BookingStepper({ lesson }: BookingStepperProps) {
  const { profile, refreshProfile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();
  const coinsRequired = siteSettings.coinExchangeCoinsRequired;
  const coinDiscountVnd = siteSettings.coinExchangeDiscountVnd;

  const todayIso = useMemo(() => getLocalDateIso(0), []);
  const tomorrowIso = useMemo(() => getLocalDateIso(1), []);
  const dayAfterIso = useMemo(() => getLocalDateIso(2), []);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Step 1 state
  const [selectedDate, setSelectedDate] = useState<string>(tomorrowIso);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(STANDARD_SLOTS[6]); // 19:00-20:00

  // Parent booking-for-child support
  const [linkedStudents, setLinkedStudents] = useState<LinkedStudent[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');

  // Step 2 state (RPC get_available_mentors)
  const [mentors, setMentors] = useState<AvailableMentor[]>([]);
  const [loadingMentors, setLoadingMentors] = useState(false);
  const [mentorsError, setMentorsError] = useState<string | null>(null);
  const [selectedMentor, setSelectedMentor] = useState<AvailableMentor | null>(null);

  // Step 3 state (Payment & Non-stacking Discounts)
  const [paymentMode, setPaymentMode] = useState<'SINGLE_QR' | 'PACKAGE' | 'WALLET'>('SINGLE_QR');
  const [voucherCode, setVoucherCode] = useState('');
  const [validatedVoucher, setValidatedVoucher] = useState<{
    code: string;
    discountAmount: number;
    title: string | null;
  } | null>(null);
  const [checkingVoucher, setCheckingVoucher] = useState(false);
  const [voucherFeedback, setVoucherFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [useCoins, setUseCoins] = useState(false);
  const [activePackages, setActivePackages] = useState<ActiveUserPackage[]>([]);
  const [studentCoinBalance, setStudentCoinBalance] = useState<number>(profile?.coin_balance ?? 0);
  const [studentWalletBalance, setStudentWalletBalance] = useState<number>(
    profile?.wallet_balance ?? 0
  );
  const [loadingBillingInfo, setLoadingBillingInfo] = useState(false);

  // Step 4 state (RPC create_booking + Realtime)
  const [submittingBooking, setSubmittingBooking] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<CreateBookingResult | null>(null);

  // Kiểm tra xem tài khoản MENTOR hiện tại có đang đăng ký dạy chính bài học này không
  const [checkingMentorLesson, setCheckingMentorLesson] = useState(false);
  const [isTeachingThisLesson, setIsTeachingThisLesson] = useState(false);

  const canBook =
    profile !== null &&
    (profile.role === 'STUDENT' ||
      profile.role === 'PARENT' ||
      profile.role === 'MENTOR' ||
      profile.role === 'ADMIN');

  // Xác định student_id mục tiêu (Học sinh / Mentor học thêm / Admin tự đặt hoặc Phụ huynh đặt hộ con)
  useEffect(() => {
    if (!profile) {
      setSelectedStudentId('');
      setLinkedStudents([]);
      setStudentWalletBalance(0);
      return;
    }

    if (profile.role === 'STUDENT' || profile.role === 'MENTOR' || profile.role === 'ADMIN') {
      setSelectedStudentId(profile.id);
      setStudentCoinBalance(profile.coin_balance);
      setStudentWalletBalance(profile.wallet_balance);
      return;
    }

    if (profile.role === 'PARENT' && supabase) {
      supabase
        .from('guardian_links')
        .select(
          'ward_id, ward:users!guardian_links_ward_id_fkey(id, full_name, email, coin_balance, wallet_balance)'
        )
        .eq('guardian_id', profile.id)
        .eq('link_type', 'STUDENT_PARENT')
        .eq('status', 'VERIFIED')
        .then(({ data }) => {
          if (!data) return;
          const students: LinkedStudent[] = [];
          for (const row of data as unknown as Array<{
            ward: LinkedStudent | LinkedStudent[] | null;
          }>) {
            const w = Array.isArray(row.ward) ? row.ward[0] : row.ward;
            if (w) students.push(w);
          }
          setLinkedStudents(students);
          if (students.length > 0) {
            setSelectedStudentId(students[0].id);
            setStudentCoinBalance(students[0].coin_balance);
            setStudentWalletBalance(Number(students[0].wallet_balance ?? 0));
          }
        });
    }
  }, [profile]);

  // Nếu đổi ngày khiến slot đang chọn bị quá sát giờ (<2h) -> bỏ chọn slot đó
  useEffect(() => {
    if (selectedSlot && isSlotTooSoon(selectedDate, selectedSlot.start)) {
      setSelectedSlot(null);
    }
  }, [selectedDate, selectedSlot]);

  // Kiểm tra bài học hiện tại có thuộc danh sách Mentor đăng ký dạy không
  useEffect(() => {
    if (!supabase || profile?.role !== 'MENTOR') {
      setIsTeachingThisLesson(false);
      setCheckingMentorLesson(false);
      return;
    }

    let cancelled = false;
    setCheckingMentorLesson(true);
    supabase
      .from('mentor_lessons')
      .select('id')
      .eq('mentor_id', profile.id)
      .eq('lesson_id', lesson.id)
      .eq('is_active', true)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setIsTeachingThisLesson(Boolean(data));
        setCheckingMentorLesson(false);
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.id, profile?.role, lesson.id]);

  // Gọi RPC get_available_mentors ở Bước 2
  const fetchAvailableMentors = useCallback(async () => {
    if (!supabase || !selectedSlot || !selectedDate) return;

    setLoadingMentors(true);
    setMentorsError(null);
    setSelectedMentor(null);

    const { data, error } = await supabase.rpc('get_available_mentors', {
      p_lesson_id: lesson.id,
      p_date: selectedDate,
      p_start_time: selectedSlot.start,
    });

    if (error) {
      const detail = extractSupabaseError('get_available_mentors', error);
      setMentorsError(detail.message);
      setMentors([]);
    } else {
      const rawMentors = (data ?? []) as AvailableMentor[];
      // Đảm bảo Mentor không bao giờ tự thấy hoặc tự đặt chính mình
      const filteredMentors =
        profile?.role === 'MENTOR'
          ? rawMentors.filter((m) => m.mentor_id !== profile.id)
          : rawMentors;
      setMentors(filteredMentors);
    }

    setLoadingMentors(false);
  }, [lesson.id, selectedDate, selectedSlot, profile?.id, profile?.role]);

  // Tải gói học còn lượt, số dư xu & Ví nội bộ mới nhất khi vào Bước 3
  const fetchBillingInfo = useCallback(async () => {
    if (!supabase || !selectedStudentId) return;

    setLoadingBillingInfo(true);
    const [pkgRes, userRes] = await Promise.all([
      supabase
        .from('user_packages')
        .select('id, remaining_sessions, total_sessions, expires_at, package:course_packages(name)')
        .eq('user_id', selectedStudentId)
        .eq('status', 'ACTIVE')
        .gt('remaining_sessions', 0)
        .order('expires_at', { ascending: true, nullsFirst: false }),
      supabase
        .from('users')
        .select('coin_balance, wallet_balance')
        .eq('id', selectedStudentId)
        .maybeSingle(),
    ]);

    if (!pkgRes.error && pkgRes.data) {
      const now = Date.now();
      const validPkgs: ActiveUserPackage[] = (
        pkgRes.data as unknown as Array<{
          id: string;
          remaining_sessions: number;
          total_sessions: number;
          expires_at: string | null;
          package: { name: string } | { name: string }[] | null;
        }>
      )
        .filter((p) => !p.expires_at || new Date(p.expires_at).getTime() > now)
        .map((p) => {
          const pkgObj = Array.isArray(p.package) ? p.package[0] : p.package;
          return {
            id: p.id,
            remaining_sessions: p.remaining_sessions,
            total_sessions: p.total_sessions,
            expires_at: p.expires_at,
            package_name: pkgObj?.name ?? 'Gói học tiết kiệm',
          };
        });
      setActivePackages(validPkgs);
      if (validPkgs.length === 0 && paymentMode === 'PACKAGE') {
        setPaymentMode('SINGLE_QR');
      }
    }

    if (!userRes.error && userRes.data) {
      const coins = Number(userRes.data.coin_balance ?? 0);
      const wallet = Number(userRes.data.wallet_balance ?? 0);
      setStudentCoinBalance(coins);
      setStudentWalletBalance(wallet);
      if (coins < coinsRequired) setUseCoins(false);
      const maxDiscountPossible = Math.max(10000, coinDiscountVnd);
      if (wallet < Math.max(0, lesson.base_price - maxDiscountPossible) && paymentMode === 'WALLET') {
        setPaymentMode('SINGLE_QR');
      }
    }

    setLoadingBillingInfo(false);
  }, [selectedStudentId, paymentMode, lesson.base_price, coinsRequired, coinDiscountVnd]);

  const handleGoToStep2 = () => {
    if (!selectedDate || !selectedSlot || isTeachingThisLesson || checkingMentorLesson) return;
    setStep(2);
    void fetchAvailableMentors();
  };

  const handleGoToStep3 = () => {
    if (!selectedMentor || selectedMentor.is_daily_full) return;
    setBookingError(null);
    setStep(3);
    void fetchBillingInfo();
  };

  // Quy tắc KHÓA CHÉO ưu đãi (tuyệt đối không cộng dồn Voucher và đổi xu)
  const cleanVoucherInput = voucherCode.trim().toUpperCase();
  const hasVoucherText = cleanVoucherInput.length > 0;
  const appliedVoucher =
    validatedVoucher && validatedVoucher.code === cleanVoucherInput ? validatedVoucher : null;
  const totalPackageCredits = activePackages.reduce((sum, p) => sum + p.remaining_sessions, 0);
  const canUseCoins = studentCoinBalance >= coinsRequired && !hasVoucherText;

  const verifyVoucherCode = useCallback(
    async (
      rawCode: string
    ): Promise<{ code: string; discountAmount: number; title: string | null } | null> => {
      const normalized = rawCode.trim().toUpperCase();
      if (!normalized) {
        setValidatedVoucher(null);
        setVoucherFeedback(null);
        return null;
      }
      if (!supabase) {
        setVoucherFeedback({ type: 'error', text: 'Chưa kết nối hệ thống để kiểm tra mã Voucher.' });
        return null;
      }

      setCheckingVoucher(true);
      setVoucherFeedback(null);

      const { data, error } = await supabase
        .from('vouchers')
        .select('code, title, discount_amount, max_uses, used_count, expires_at, is_active')
        .ilike('code', normalized)
        .maybeSingle();

      setCheckingVoucher(false);

      if (error) {
        setValidatedVoucher(null);
        setVoucherFeedback({
          type: 'error',
          text: `Không thể kiểm tra mã Voucher: ${extractSupabaseError('vouchers', error).message}`,
        });
        return null;
      }

      if (!data || data.is_active !== true) {
        setValidatedVoucher(null);
        setVoucherFeedback({
          type: 'error',
          text: `Mã Voucher "${normalized}" không tồn tại hoặc đã ngừng áp dụng.`,
        });
        return null;
      }

      if (data.expires_at && new Date(data.expires_at as string).getTime() <= Date.now()) {
        setValidatedVoucher(null);
        setVoucherFeedback({
          type: 'error',
          text: `Mã Voucher "${String(data.code).toUpperCase()}" đã hết hạn sử dụng.`,
        });
        return null;
      }

      const maxUses = data.max_uses !== null && data.max_uses !== undefined ? Number(data.max_uses) : null;
      const usedCount = Number(data.used_count ?? 0);
      if (maxUses !== null && usedCount >= maxUses) {
        setValidatedVoucher(null);
        setVoucherFeedback({
          type: 'error',
          text: `Mã Voucher "${String(data.code).toUpperCase()}" đã hết lượt sử dụng.`,
        });
        return null;
      }

      const rawDiscount = Math.max(0, Number(data.discount_amount ?? 0));
      const effectiveDiscount = Math.min(lesson.base_price, rawDiscount);
      const validObj = {
        code: String(data.code).trim().toUpperCase(),
        discountAmount: rawDiscount,
        title: typeof data.title === 'string' ? data.title : null,
      };
      setVoucherCode(validObj.code);
      setValidatedVoucher(validObj);
      setVoucherFeedback({
        type: 'success',
        text: `Đã áp dụng mã ${validObj.code}${validObj.title ? ` (${validObj.title})` : ''}: giảm ${formatVND(effectiveDiscount)}.`,
      });
      return validObj;
    },
    [lesson.base_price]
  );

  const handleVoucherChange = (val: string) => {
    const cleaned = val.toUpperCase();
    setVoucherCode(cleaned);
    setValidatedVoucher(null);
    setVoucherFeedback(null);
    if (cleaned.trim().length > 0 && useCoins) {
      setUseCoins(false);
    }
  };

  const handleClearVoucher = () => {
    setVoucherCode('');
    setValidatedVoucher(null);
    setVoucherFeedback(null);
  };

  const handleToggleCoins = () => {
    if (studentCoinBalance < coinsRequired || hasVoucherText) return;
    setUseCoins((prev) => {
      const next = !prev;
      if (next) {
        setVoucherCode('');
        setValidatedVoucher(null);
        setVoucherFeedback(null);
      }
      return next;
    });
  };

  const supportsDiscount = paymentMode === 'SINGLE_QR' || paymentMode === 'WALLET';
  const discountAmount = supportsDiscount
    ? useCoins
      ? Math.min(lesson.base_price, coinDiscountVnd)
      : appliedVoucher
        ? Math.min(lesson.base_price, appliedVoucher.discountAmount)
        : 0
    : 0;
  const finalPayableAmount =
    paymentMode === 'PACKAGE' ? 0 : Math.max(0, lesson.base_price - discountAmount);
  const minWalletRequired = Math.max(
    0,
    lesson.base_price - Math.max(appliedVoucher?.discountAmount ?? 10000, coinDiscountVnd)
  );
  const canSelectWallet = studentWalletBalance > 0 && studentWalletBalance >= minWalletRequired;
  const walletInsufficient =
    paymentMode === 'WALLET' && studentWalletBalance < finalPayableAmount;

  // Gọi RPC create_booking (QR / Gói) hoặc create_wallet_booking (Ví nội bộ) khi bấm xác nhận ở Bước 3
  const handleConfirmBooking = async () => {
    if (!supabase || !profile || !selectedMentor || !selectedSlot) return;

    setBookingError(null);

    let effectiveVoucher = appliedVoucher;
    if (supportsDiscount && hasVoucherText && !effectiveVoucher) {
      effectiveVoucher = await verifyVoucherCode(cleanVoucherInput);
      if (!effectiveVoucher) {
        setBookingError(
          'Mã Voucher bạn nhập không hợp lệ hoặc đã hết hạn. Vui lòng kiểm tra lại hoặc xóa mã trước khi xác nhận.'
        );
        return;
      }
    }

    const effectiveDiscount = supportsDiscount
      ? useCoins
        ? Math.min(lesson.base_price, coinDiscountVnd)
        : effectiveVoucher
          ? Math.min(lesson.base_price, effectiveVoucher.discountAmount)
          : 0
      : 0;
    const effectivePayable =
      paymentMode === 'PACKAGE' ? 0 : Math.max(0, lesson.base_price - effectiveDiscount);

    if (paymentMode === 'WALLET' && studentWalletBalance < effectivePayable) {
      setBookingError(
        `Số dư Ví nội bộ (${formatVND(studentWalletBalance)}) chưa đủ để thanh toán ${formatVND(effectivePayable)}. Hãy áp mã Voucher / đổi ${coinsRequired} xu hoặc chọn Chuyển khoản VietQR.`
      );
      return;
    }

    const targetStudentId = selectedStudentId || profile.id;
    setSubmittingBooking(true);

    if (paymentMode === 'WALLET') {
      const walletRes = await createWalletBooking({
        studentId: targetStudentId,
        bookedBy: profile.id,
        mentorId: selectedMentor.mentor_id,
        lessonId: lesson.id,
        date: selectedDate,
        startTime: selectedSlot.start,
        voucherCode: effectiveVoucher ? effectiveVoucher.code : null,
        useCoins,
      });

      setSubmittingBooking(false);
      if (walletRes.error || !walletRes.data) {
        setBookingError(walletRes.error ?? 'Không thể thanh toán bằng Ví nội bộ.');
        return;
      }

      setCreatedBooking(walletRes.data);
      setStep(4);
      void refreshProfile();
      return;
    }

    const { data, error } = await supabase.rpc('create_booking', {
      p_student_id: targetStudentId,
      p_booked_by: profile.id,
      p_mentor_id: selectedMentor.mentor_id,
      p_lesson_id: lesson.id,
      p_date: selectedDate,
      p_start_time: selectedSlot.start,
      p_payment_mode: paymentMode,
      p_voucher_code:
        paymentMode === 'SINGLE_QR' && effectiveVoucher ? effectiveVoucher.code : null,
      p_use_coins: paymentMode === 'SINGLE_QR' ? useCoins : false,
    });

    setSubmittingBooking(false);

    if (error) {
      const detail = extractSupabaseError('create_booking', error);
      setBookingError(detail.message);
      return;
    }

    if (data) {
      setCreatedBooking(data as CreateBookingResult);
      setStep(4);
      void refreshProfile();
    }
  };

  const handleResetFlow = () => {
    setCreatedBooking(null);
    setSelectedMentor(null);
    setVoucherCode('');
    setValidatedVoucher(null);
    setVoucherFeedback(null);
    setUseCoins(false);
    setPaymentMode('SINGLE_QR');
    setBookingError(null);
    setStep(1);
  };

  return (
    <section
      aria-labelledby="booking-stepper-heading"
      className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-7 space-y-6"
    >
      {/* Header & Stepper Progress Bar */}
      <div>
        <p className="text-xs font-semibold text-sky-700">Quy trình đặt lịch 1-1 chuẩn hóa</p>
        <h2 id="booking-stepper-heading" className="mt-1 text-xl font-bold text-slate-900">
          Đặt lịch học kèm 60 phút
        </h2>

        <ol className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Các bước đặt lịch">
          {STEPS.map((item) => {
            const isActive = step === item.num;
            const isCompleted = step > item.num;
            const clickable = isCompleted && step < 4;

            return (
              <li key={item.num}>
                <button
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    if (clickable) setStep(item.num as 1 | 2 | 3);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors ${
                    isActive
                      ? 'border-sky-600 bg-sky-50 text-sky-900'
                      : isCompleted
                        ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900 hover:bg-emerald-50'
                        : 'border-slate-200 bg-slate-50/70 text-slate-500'
                  } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    {isCompleted ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <span className="font-mono tabular-nums">{item.num}.</span>
                    )}
                    <span className="truncate">{item.label}</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {/* ===================================================================== */}
      {/* BƯỚC 1: CHỌN NGÀY & KHUNG GIỜ CHUẨN                                   */}
      {/* ===================================================================== */}
      {step === 1 && (
        <div className="space-y-6">
          {/* Thông báo quyền đặt lịch của Mentor */}
          {profile?.role === 'MENTOR' && (
            isTeachingThisLesson ? (
              <div
                role="alert"
                className="p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-sm flex items-start gap-2.5"
              >
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Bạn đang đăng ký dạy bài học này</p>
                  <p className="mt-0.5 text-xs text-amber-900 leading-relaxed">
                    Mentor không thể tự đặt lịch học cho những bài học mình đang đăng ký dạy. Bạn
                    vẫn có thể đặt lịch học kèm 1-1 cho các môn học hoặc bài học khác mà bạn chưa
                    đăng ký dạy.
                  </p>
                </div>
              </div>
            ) : !checkingMentorLesson ? (
              <div className="p-3.5 rounded-xl border border-sky-200 bg-sky-50/70 text-sky-900 text-xs flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <span>
                  Bạn chưa đăng ký dạy bài học này nên có thể đặt lịch học kèm 1-1 với các Mentor
                  khác (dùng Gói học, Ví nội bộ hoặc chuyển khoản QR).
                </span>
              </div>
            ) : null
          )}

          {/* Nếu là Phụ huynh -> chọn con cần đặt lịch hộ */}
          {profile?.role === 'PARENT' && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
              <label htmlFor="parent-child-select" className="block text-sm font-semibold text-slate-900">
                Chọn tài khoản con cần đặt lịch hộ
              </label>
              {linkedStudents.length > 0 ? (
                <select
                  id="parent-child-select"
                  value={selectedStudentId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedStudentId(nextId);
                    const found = linkedStudents.find((s) => s.id === nextId);
                    if (found) {
                      setStudentCoinBalance(found.coin_balance);
                      setStudentWalletBalance(Number(found.wallet_balance ?? 0));
                    }
                  }}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
                >
                  {linkedStudents.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} ({s.email})
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-xs text-amber-800">
                  Tài khoản Phụ huynh chưa có liên kết Học sinh đã xác thực (VERIFIED). Vui lòng liên kết tài khoản con trong Cổng Phụ huynh trước khi đặt lịch.
                </p>
              )}
            </div>
          )}

          {/* Chọn ngày học (chặn ngày quá khứ) */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label htmlFor="booking-date-input" className="text-sm font-semibold text-slate-900">
                Chọn ngày học
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: 'Hôm nay', value: todayIso },
                  { label: 'Ngày mai', value: tomorrowIso },
                  { label: 'Ngày kia', value: dayAfterIso },
                ].map((quick) => (
                  <button
                    key={quick.value}
                    type="button"
                    onClick={() => setSelectedDate(quick.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      selectedDate === quick.value
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {quick.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="booking-date-input"
                type="date"
                min={todayIso}
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value >= todayIso) {
                    setSelectedDate(e.target.value);
                  }
                }}
                className="w-full h-11 pl-10 pr-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
              />
            </div>
          </div>

          {/* Chọn khung giờ chuẩn 60 phút */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">
                Chọn khung giờ học ({lesson.duration_minutes} phút)
              </p>
              <span className="text-xs text-slate-500">Đặt trước giờ học tối thiểu 2 tiếng</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {STANDARD_SLOTS.map((slot) => {
                const disabled = isSlotTooSoon(selectedDate, slot.start);
                const isSelected = selectedSlot?.start === slot.start && !disabled;

                return (
                  <button
                    key={slot.start}
                    type="button"
                    disabled={disabled}
                    onClick={() => setSelectedSlot(slot)}
                    aria-pressed={isSelected}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      disabled
                        ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                        : isSelected
                          ? 'border-sky-600 bg-sky-50 text-sky-900'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-sm font-bold tabular-nums">{slot.label}</span>
                      {isSelected && <Check className="w-4 h-4 text-sky-600 shrink-0" />}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {disabled ? 'Quá sát giờ học' : slot.period}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Action Bước 1 -> Bước 2 */}
          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              Đơn giá: <strong className="font-mono text-slate-900">{formatVND(lesson.base_price)}</strong> / buổi · Tối đa 4 buổi/ngày
            </p>

            {!profile ? (
              <Link
                to={`/login?redirect=${encodeURIComponent(`/lessons/${lesson.slug}`)}`}
                className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <span>Đăng nhập để lọc Mentor rảnh</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            ) : profile.role === 'MENTOR' && isTeachingThisLesson ? (
              <Link
                to="/lessons"
                className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <span>Chọn bài học khác để đặt lịch</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            ) : !canBook ? (
              <p className="text-xs font-medium text-amber-800">
                Tài khoản vai trò {profile.role} không dùng để đặt lịch học. Hãy đăng nhập bằng tài khoản Học sinh, Mentor hoặc Phụ huynh.
              </p>
            ) : (
              <button
                type="button"
                disabled={
                  !selectedDate ||
                  !selectedSlot ||
                  checkingMentorLesson ||
                  isTeachingThisLesson ||
                  (profile.role === 'PARENT' && !selectedStudentId)
                }
                onClick={handleGoToStep2}
                className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <span>{checkingMentorLesson ? 'Đang kiểm tra...' : 'Tìm Mentor rảnh'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* BƯỚC 2: CHỌN MENTOR RẢNH (RPC get_available_mentors)                  */}
      {/* ===================================================================== */}
      {step === 2 && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
            <span>
              Khung giờ đã chọn:{' '}
              <strong className="font-mono text-slate-900">
                {selectedDate} · {selectedSlot?.label}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => void fetchAvailableMentors()}
              className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:text-sky-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingMentors ? 'animate-spin' : ''}`} />
              <span>Tải lại danh sách</span>
            </button>
          </div>

          {mentorsError && (
            <div
              role="alert"
              className="p-4 rounded-xl border border-red-200 bg-red-50 text-red-900 text-sm flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Không thể tải danh sách Mentor rảnh</p>
                <p className="mt-0.5 text-xs font-mono text-red-800">{mentorsError}</p>
              </div>
            </div>
          )}

          {loadingMentors ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
              <p className="text-sm">Đang lọc Mentor rảnh và kiểm tra giới hạn 4 buổi/ngày...</p>
            </div>
          ) : mentors.length === 0 ? (
            <div className="p-8 rounded-xl border border-slate-200 bg-slate-50/70 text-center space-y-2">
              <Clock className="w-7 h-7 text-slate-400 mx-auto" />
              <h3 className="text-sm font-bold text-slate-900">
                Chưa có Mentor rảnh trong khung giờ này
              </h3>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                Tất cả Mentor dạy chuyên đề này hiện bận hoặc chưa mở lịch rảnh vào ngày {selectedDate} lúc {selectedSlot?.label}. Hãy thử chọn khung giờ khác.
              </p>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="mt-2 inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Chọn lại ngày / giờ</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {mentors.map((mentor) => {
                const isFull = mentor.is_daily_full;
                const isPicked = selectedMentor?.mentor_id === mentor.mentor_id && !isFull;

                return (
                  <div
                    key={mentor.mentor_id}
                    className={`p-4 sm:p-5 rounded-xl border transition-colors ${
                      isFull
                        ? 'border-slate-200 bg-slate-50/80 opacity-80'
                        : isPicked
                          ? 'border-sky-600 bg-sky-50/50'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        {mentor.avatar_url ? (
                          <img
                            src={mentor.avatar_url}
                            alt={mentor.full_name}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-xl object-cover shrink-0 border border-slate-200"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-sky-100 text-sky-800 font-bold text-base flex items-center justify-center shrink-0">
                            {mentor.full_name.trim().charAt(0).toUpperCase()}
                          </div>
                        )}

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-bold text-slate-900">
                              {mentor.full_name}
                            </h3>
                            {isFull && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 text-xs font-semibold">
                                <Ban className="w-3 h-3" />
                                <span>Kín lịch</span>
                              </span>
                            )}
                          </div>

                          <p className="text-xs font-medium text-slate-700 mt-0.5">
                            {mentor.school_or_org}
                          </p>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                            <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-amber-700">
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                              {Number(mentor.rating_avg).toFixed(1)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{mentor.total_completed} buổi đã dạy</span>
                            <span aria-hidden="true">·</span>
                            <span>{getPlatformLabel(mentor.preferred_platform)}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-mono tabular-nums ${
                                isFull ? 'text-slate-600 font-semibold' : 'text-emerald-700'
                              }`}
                            >
                              {mentor.sessions_today_count}/{mentor.max_sessions_per_day} buổi hôm nay
                            </span>
                          </div>

                          {mentor.achievements && (
                            <p className="mt-2 text-xs text-slate-600 line-clamp-2 leading-relaxed">
                              {mentor.achievements}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0">
                        <button
                          type="button"
                          disabled={isFull}
                          onClick={() => setSelectedMentor(mentor)}
                          className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                            isFull
                              ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                              : isPicked
                                ? 'bg-sky-600 text-white'
                                : 'border border-sky-600 text-sky-700 bg-white hover:bg-sky-50'
                          }`}
                        >
                          {isFull ? (
                            <span>Kín lịch</span>
                          ) : isPicked ? (
                            <>
                              <UserCheck className="w-4 h-4" />
                              <span>Đã chọn</span>
                            </>
                          ) : (
                            <span>Chọn Mentor</span>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Quay lại</span>
            </button>

            <button
              type="button"
              disabled={!selectedMentor || selectedMentor.is_daily_full}
              onClick={handleGoToStep3}
              className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
            >
              <span>Tiếp tục thanh toán</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* BƯỚC 3: THANH TOÁN & ƯU ĐÃI (KHÓA CHÉO VOUCHER vs 100 XU / GÓI HỌC)   */}
      {/* ===================================================================== */}
      {step === 3 && (
        <div className="space-y-6">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
            <p>
              Mentor đã chọn:{' '}
              <strong className="text-slate-900">{selectedMentor?.full_name}</strong> ({selectedMentor?.school_or_org})
            </p>
            <p className="font-mono tabular-nums">
              Lịch học: {selectedDate} · {selectedSlot?.label} ({lesson.duration_minutes} phút)
            </p>
          </div>

          {loadingBillingInfo ? (
            <div className="py-6 flex items-center justify-center gap-2 text-sm text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
              <span>Đang kiểm tra lượt Gói học, số dư Ví nội bộ và xu...</span>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Lựa chọn A: Mua lẻ QR 40.000đ */}
              <div
                className={`p-5 rounded-xl border transition-colors ${
                  paymentMode === 'SINGLE_QR'
                    ? 'border-sky-600 bg-sky-50/30'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="flex items-start gap-3">
                    <input
                      type="radio"
                      name="paymentMode"
                      checked={paymentMode === 'SINGLE_QR'}
                      onChange={() => setPaymentMode('SINGLE_QR')}
                      className="mt-1 w-4 h-4 text-sky-600 focus:ring-sky-600"
                    />
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        Lựa chọn A. Mua lẻ chuyển khoản VietQR
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Đơn giá {formatVND(lesson.base_price)}/buổi. Áp tối đa 1 ưu đãi (Voucher hoặc đổi {coinsRequired} xu — không cộng dồn).
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold tabular-nums text-slate-900 shrink-0">
                    {formatVND(lesson.base_price)}
                  </span>
                </label>
              </div>

              {/* Lựa chọn B: Dùng 1 lượt Gói học tiết kiệm (5 / 10 / 20 buổi) */}
              <div
                className={`p-5 rounded-xl border transition-colors ${
                  totalPackageCredits === 0
                    ? 'border-slate-200 bg-slate-50/70 opacity-75'
                    : paymentMode === 'PACKAGE'
                      ? 'border-sky-600 bg-sky-50/30'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <label
                  className={`flex items-start justify-between gap-3 ${
                    totalPackageCredits > 0 ? 'cursor-pointer' : 'cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="radio"
                      name="paymentMode"
                      disabled={totalPackageCredits === 0}
                      checked={paymentMode === 'PACKAGE'}
                      onChange={() => {
                        setPaymentMode('PACKAGE');
                        setVoucherCode('');
                        setValidatedVoucher(null);
                        setVoucherFeedback(null);
                        setUseCoins(false);
                      }}
                      className="mt-1 w-4 h-4 text-sky-600 focus:ring-sky-600 disabled:opacity-50"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                        <PackageCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Lựa chọn B. Dùng 1 lượt Gói học tiết kiệm</span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        {totalPackageCredits > 0
                          ? `Bạn còn ${totalPackageCredits} lượt học khả dụng (${activePackages[0]?.package_name}). Trừ thẳng 1 lượt và chuyển ngay sang Chờ Mentor xác nhận.`
                          : 'Bạn chưa có lượt gói tiết kiệm khả dụng. Có thể mua gói 5 / 10 / 20 buổi để tiết kiệm đến 20%.'}
                      </p>
                      {totalPackageCredits === 0 && (
                        <Link
                          to="/packages"
                          className="inline-block mt-1.5 text-xs font-semibold text-sky-700 hover:underline"
                        >
                          Xem bảng giá Gói học tiết kiệm →
                        </Link>
                      )}
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold tabular-nums text-emerald-700 shrink-0">
                    0đ
                  </span>
                </label>
              </div>

              {/* Lựa chọn C: Thanh toán bằng Ví nội bộ (số dư hoàn tiền) */}
              <div
                className={`p-5 rounded-xl border transition-colors ${
                  !canSelectWallet
                    ? 'border-slate-200 bg-slate-50/70 opacity-75'
                    : paymentMode === 'WALLET'
                      ? 'border-sky-600 bg-sky-50/30'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <label
                  className={`flex items-start justify-between gap-3 ${
                    canSelectWallet ? 'cursor-pointer' : 'cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="radio"
                      name="paymentMode"
                      disabled={!canSelectWallet}
                      checked={paymentMode === 'WALLET'}
                      onChange={() => setPaymentMode('WALLET')}
                      className="mt-1 w-4 h-4 text-sky-600 focus:ring-sky-600 disabled:opacity-50"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                        <Wallet className="w-4 h-4 text-sky-600 shrink-0" />
                        <span>Lựa chọn C. Thanh toán bằng Ví nội bộ (Số dư hoàn tiền)</span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        Số dư ví hiện tại:{' '}
                        <strong className="font-mono text-slate-900">
                          {formatVND(studentWalletBalance)}
                        </strong>
                        {studentWalletBalance >= lesson.base_price
                          ? ' · Trừ trực tiếp từ ví và chuyển ngay sang Chờ Mentor xác nhận (không cần quét QR).'
                          : canSelectWallet
                            ? ` · Đủ số dư khi áp thêm mã Voucher hoặc đổi ${coinsRequired} xu (-${formatVND(coinDiscountVnd)}).`
                            : ` · Chưa đủ số dư để đặt buổi này (cần tối thiểu ${formatVND(minWalletRequired)} nếu có ưu đãi hoặc ${formatVND(lesson.base_price)}).`}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold tabular-nums text-sky-700 shrink-0">
                    {formatVND(studentWalletBalance)}
                  </span>
                </label>
              </div>

              {/* Khối ưu đãi giảm học phí (Áp dụng cho cả Mua lẻ QR và Ví nội bộ — tuyệt đối không cộng dồn) */}
              {supportsDiscount && (
                <div className="p-5 rounded-xl border border-slate-200 bg-white space-y-4">
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      Ưu đãi giảm học phí (tùy chọn)
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Áp dụng tối đa 1 ưu đãi (Mã Voucher hoặc đổi {coinsRequired} xu giảm {formatVND(coinDiscountVnd)} — không cộng dồn).
                    </p>
                  </div>

                  {/* Ưu đãi 1: Mã Voucher (kiểm tra thật trên hệ thống trước khi trừ) */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="voucher-code-input"
                      className="flex items-center gap-1.5 text-xs font-semibold text-slate-800"
                    >
                      <Tag className="w-3.5 h-3.5 text-sky-600" />
                      <span>Nhập mã Voucher (giảm theo mệnh giá mã)</span>
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap gap-2">
                      <input
                        id="voucher-code-input"
                        type="text"
                        disabled={useCoins || checkingVoucher}
                        value={voucherCode}
                        onChange={(e) => handleVoucherChange(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && hasVoucherText && !useCoins && !checkingVoucher) {
                            e.preventDefault();
                            void verifyVoucherCode(voucherCode);
                          }
                        }}
                        placeholder={
                          useCoins
                            ? `Đang dùng ${coinsRequired} xu — tắt công tắc xu để nhập Voucher`
                            : 'Nhập mã khuyến mãi (VD: KNH10K)'
                        }
                        className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 disabled:text-slate-400 text-sm font-mono uppercase focus:outline-none focus:border-sky-600"
                      />
                      <button
                        type="button"
                        disabled={!hasVoucherText || useCoins || checkingVoucher}
                        onClick={() => void verifyVoucherCode(voucherCode)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 h-10 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                      >
                        {checkingVoucher ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Kiểm tra...</span>
                          </>
                        ) : (
                          <span>Áp dụng</span>
                        )}
                      </button>
                      {hasVoucherText && (
                        <button
                          type="button"
                          onClick={handleClearVoucher}
                          disabled={checkingVoucher}
                          className="px-3 h-10 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0"
                        >
                          Xóa mã
                        </button>
                      )}
                    </div>
                    {voucherFeedback && (
                      <p
                        className={`text-xs font-medium flex items-center gap-1.5 ${
                          voucherFeedback.type === 'success' ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {voucherFeedback.type === 'success' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{voucherFeedback.text}</span>
                      </p>
                    )}
                    {hasVoucherText && !appliedVoucher && !voucherFeedback && !checkingVoucher && (
                      <p className="text-[11px] text-amber-700">
                        Bấm <strong>Áp dụng</strong> để kiểm tra mã hợp lệ và tính số tiền được giảm.
                      </p>
                    )}
                    {useCoins && (
                      <p className="text-[11px] text-slate-500">
                        Ô nhập Voucher đã khóa vì bạn đang bật đổi {coinsRequired} xu (tuyệt đối không cộng dồn).
                      </p>
                    )}
                  </div>

                  {/* Ưu đãi 2: Công tắc đổi xu theo cấu hình Admin */}
                  <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <Coins className="w-4 h-4 text-amber-500 shrink-0" />
                        <span>
                          Đổi {coinsRequired} xu giảm {formatVND(coinDiscountVnd)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        Số dư hiện tại:{' '}
                        <strong className="font-mono text-slate-900">{studentCoinBalance} xu</strong>
                        {hasVoucherText
                          ? ' · Đã khóa vì đang nhập mã Voucher'
                          : studentCoinBalance < coinsRequired
                            ? ` · Cần tối thiểu ${coinsRequired} xu`
                            : ' · Đủ điều kiện đổi ngay'}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={useCoins}
                      aria-label={`Đổi ${coinsRequired} xu giảm ${formatVND(coinDiscountVnd)}`}
                      disabled={!canUseCoins}
                      onClick={handleToggleCoins}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
                        useCoins
                          ? 'bg-sky-600'
                          : canUseCoins
                            ? 'bg-slate-300'
                            : 'bg-slate-200 cursor-not-allowed'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                          useCoins ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bảng tổng kết thanh toán */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Học phí tiêu chuẩn (60 phút)</span>
              <span className="font-mono tabular-nums">{formatVND(lesson.base_price)}</span>
            </div>
            {paymentMode === 'PACKAGE' ? (
              <div className="flex justify-between text-emerald-700">
                <span>Trừ 1 lượt Gói học tiết kiệm</span>
                <span className="font-mono tabular-nums">-{formatVND(lesson.base_price)}</span>
              </div>
            ) : discountAmount > 0 ? (
              <div className="flex justify-between text-emerald-700">
                <span>
                  Ưu đãi ({appliedVoucher ? `Voucher ${appliedVoucher.code}` : `Đổi ${coinsRequired} xu`})
                </span>
                <span className="font-mono tabular-nums">-{formatVND(discountAmount)}</span>
              </div>
            ) : null}
            <div className="pt-2 border-t border-slate-200 flex justify-between items-baseline">
              <span className="font-bold text-slate-900">
                {paymentMode === 'WALLET' ? 'Số tiền trừ từ Ví nội bộ' : 'Số tiền cần thanh toán'}
              </span>
              <span className="font-mono text-xl font-extrabold tabular-nums text-sky-700">
                {formatVND(finalPayableAmount)}
              </span>
            </div>
            {paymentMode === 'WALLET' && !walletInsufficient && (
              <div className="flex justify-between text-xs text-emerald-700 font-medium">
                <span>Số dư Ví nội bộ còn lại sau đặt lịch</span>
                <span className="font-mono tabular-nums">
                  {formatVND(Math.max(0, studentWalletBalance - finalPayableAmount))}
                </span>
              </div>
            )}
          </div>

          {walletInsufficient && (
            <div
              role="status"
              className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Số dư Ví nội bộ hiện tại ({formatVND(studentWalletBalance)}) chưa đủ{' '}
                {formatVND(finalPayableAmount)}. Hãy nhập mã Voucher hoặc bật đổi {coinsRequired} xu (-
                {formatVND(coinDiscountVnd)}) ở trên, hoặc chuyển sang{' '}
                <strong>Lựa chọn A (VietQR)</strong>.
              </span>
            </div>
          )}

          {bookingError && (
            <div
              role="alert"
              className="p-4 rounded-xl border border-red-200 bg-red-50 text-red-900 text-sm flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{bookingError}</span>
            </div>
          )}

          <div className="pt-2 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={submittingBooking}
              className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Đổi Mentor</span>
            </button>

            <button
              type="button"
              disabled={submittingBooking || loadingBillingInfo || walletInsufficient}
              onClick={() => void handleConfirmBooking()}
              className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              {submittingBooking ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang giữ chỗ...</span>
                </>
              ) : (
                <>
                  <span>
                    {paymentMode === 'PACKAGE'
                      ? 'Xác nhận trừ 1 lượt gói'
                      : paymentMode === 'WALLET'
                        ? `Xác nhận trừ Ví nội bộ (${formatVND(finalPayableAmount)})`
                        : `Xác nhận & Lấy mã QR (${formatVND(finalPayableAmount)})`}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* BƯỚC 4: THANH TOÁN VIETQR & THEO DÕI REALTIME                         */}
      {/* ===================================================================== */}
      {step === 4 && createdBooking && (
        <BookingRealtimeStep
          initialBooking={createdBooking}
          mentorName={selectedMentor?.full_name ?? 'Mentor KEMNHAUHOC'}
          studentName={
            profile?.role === 'PARENT'
              ? linkedStudents.find((s) => s.id === selectedStudentId)?.full_name
              : profile?.full_name
          }
          buyerName={profile?.role === 'PARENT' ? profile.full_name : undefined}
          onBookAnother={handleResetFlow}
        />
      )}
    </section>
  );
}
