import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  MessageSquareHeart,
  PackageCheck,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Star,
  Unlink,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { BookingRealtimeStep } from '../components/BookingRealtimeStep';
import { ReviewMentorModal } from '../components/ReviewMentorModal';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchStudentActivePackages,
  fetchStudentParentLinks,
  isSafeHttpUrl,
  respondParentLinkRequest,
  type ParentLinkItem,
} from '../lib/packageOrders';
import { registerQrOverlayOpen } from '../lib/miniQuizBroadcast';
import { useSiteSettings } from '../lib/siteSettings';
import { extractSupabaseError, isSupabaseConfigured, supabase } from '../lib/supabase';
import { formatVND, formatVietnameseDate } from '../lib/utils';
import type {
  ActiveUserPackage,
  BookingSummary,
  CreateBookingResult,
} from '../types/database';

interface DetailedBookingRow extends BookingSummary {
  student_id: string;
  mentor_id: string;
  payment_method: 'SINGLE_QR' | 'PACKAGE' | 'WALLET' | null;
  discount_type: 'NONE' | 'VOUCHER' | 'COINS_100' | null;
  discount_amount: number | null;
  payment_deadline_at: string | null;
  mentor_deadline_at: string | null;
  meeting_platform: 'ZOOM' | 'GOOGLE_MEET' | null;
  user_package_id: string | null;
  cancel_reason: string | null;
}

interface ReviewStatusInfo {
  rating: number;
  is_approved: boolean;
}

const BOOKING_STATUS_LABELS: Record<BookingSummary['status'], string> = {
  PENDING_PAYMENT: 'Chờ thanh toán QR (24h)',
  PENDING_MENTOR: 'Chờ Mentor xác nhận (24h)',
  CONFIRMED: 'Đã xác nhận',
  COMPLETED: 'Đã hoàn thành',
  REJECTED_OR_EXPIRED: 'Mentor từ chối / Quá hạn',
  CANCELLED: 'Đã hủy',
};

type StatusTab = 'ALL' | 'PENDING_PAYMENT' | 'PENDING_MENTOR' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';

export function MySchedulePage() {
  const { profile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();

  const [bookings, setBookings] = useState<DetailedBookingRow[]>([]);
  const [mentorNameMap, setMentorNameMap] = useState<Map<string, string>>(new Map());
  const [transferCodeMap, setTransferCodeMap] = useState<Map<string, string>>(new Map());
  const [reviewedMap, setReviewedMap] = useState<Map<string, ReviewStatusInfo>>(new Map());
  const [activePackages, setActivePackages] = useState<ActiveUserPackage[]>([]);
  const [parentLinks, setParentLinks] = useState<ParentLinkItem[]>([]);
  const [actingLinkId, setActingLinkId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [statusTab, setStatusTab] = useState<StatusTab>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Modals
  const [qrModalBooking, setQrModalBooking] = useState<DetailedBookingRow | null>(null);
  const [reviewModalBooking, setReviewModalBooking] = useState<DetailedBookingRow | null>(null);

  // Tạm ẩn hộp mời Mini-Quiz 21h trong lúc đang mở khung quét mã QR thanh toán
  useEffect(() => {
    if (!qrModalBooking) return;
    return registerQrOverlayOpen();
  }, [qrModalBooking]);

  const loadScheduleData = useCallback(async () => {
    if (!supabase || !profile || profile.role === 'PARENT') {
      setLoading(false);
      return;
    }

    setLoading(true);

    // Lọc chặt đúng các buổi học của chính tài khoản đang đăng nhập (tránh Admin/Mentor thấy nhầm đơn người khác)
    const [bookingsRes, packagesRes, reviewsRes, parentLinksRes] = await Promise.all([
      supabase
        .from('bookings')
        .select(
          `
          id, booking_code, student_id, mentor_id, booking_date, start_time, end_time,
          status, payment_method, discount_type, discount_amount, final_price,
          meeting_url, meeting_platform, payment_deadline_at, mentor_deadline_at, user_package_id,
          cancel_reason,
          lesson:lessons(title, slug)
        `
        )
        .eq('student_id', profile.id)
        .order('booking_date', { ascending: false })
        .order('start_time', { ascending: false })
        .limit(50),
      fetchStudentActivePackages(profile.id),
      supabase
        .from('testimonials')
        .select('booking_id, rating, is_approved')
        .eq('author_id', profile.id),
      profile.role === 'STUDENT' ? fetchStudentParentLinks(profile.id) : Promise.resolve([]),
    ]);

    if (bookingsRes.error) {
      setFeedback({
        type: 'error',
        text: `Không thể tải lịch học: ${extractSupabaseError('bookings', bookingsRes.error).message}`,
      });
    } else if (bookingsRes.data) {
      const normalized = (
        bookingsRes.data as unknown as Array<
          DetailedBookingRow & {
            lesson?: { title: string; slug: string } | { title: string; slug: string }[];
          }
        >
      ).map((b) => ({
        ...b,
        lesson: Array.isArray(b.lesson) ? b.lesson[0] ?? null : b.lesson ?? null,
      }));
      setBookings(normalized);

      // Lấy tên Mentor & mã chuyển khoản chính xác từ payment_transactions cho các đơn chờ thanh toán QR
      const mentorIds = Array.from(new Set(normalized.map((b) => b.mentor_id).filter(Boolean)));
      const pendingIds = normalized
        .filter((b) => b.status === 'PENDING_PAYMENT')
        .map((b) => b.id);

      const [mentorsRes, txRes] = await Promise.all([
        mentorIds.length > 0
          ? supabase.from('users').select('id, full_name').in('id', mentorIds)
          : Promise.resolve({ data: [] }),
        pendingIds.length > 0
          ? supabase
              .from('payment_transactions')
              .select('booking_id, transfer_code')
              .in('booking_id', pendingIds)
          : Promise.resolve({ data: [] }),
      ]);

      const nextMap = new Map<string, string>();
      ((mentorsRes.data as Array<{ id: string; full_name: string }> | null) ?? []).forEach((m) =>
        nextMap.set(m.id, m.full_name)
      );
      setMentorNameMap(nextMap);

      const nextTxMap = new Map<string, string>();
      (
        (txRes.data as Array<{ booking_id: string | null; transfer_code: string | null }> | null) ??
        []
      ).forEach((tx) => {
        if (tx.booking_id && tx.transfer_code?.trim()) {
          nextTxMap.set(tx.booking_id, tx.transfer_code.trim());
        }
      });
      setTransferCodeMap(nextTxMap);
    }

    setActivePackages(packagesRes);
    setParentLinks(parentLinksRes);

    const nextReviewed = new Map<string, ReviewStatusInfo>();
    (
      (reviewsRes.data as Array<{
        booking_id: string | null;
        rating: number;
        is_approved: boolean;
      }> | null) ?? []
    ).forEach((r) => {
      if (r.booking_id) {
        nextReviewed.set(r.booking_id, { rating: r.rating, is_approved: Boolean(r.is_approved) });
      }
    });
    setReviewedMap(nextReviewed);

    setLoading(false);
  }, [profile]);

  useEffect(() => {
    void loadScheduleData();
  }, [loadScheduleData]);

  const totalRemainingSessions = useMemo(
    () => activePackages.reduce((sum, p) => sum + p.remaining_sessions, 0),
    [activePackages]
  );

  const filteredBookings = useMemo(() => {
    if (statusTab === 'ALL') return bookings;
    if (statusTab === 'CANCELLED') {
      return bookings.filter(
        (b) => b.status === 'CANCELLED' || b.status === 'REJECTED_OR_EXPIRED'
      );
    }
    return bookings.filter((b) => b.status === statusTab);
  }, [bookings, statusTab]);

  const pendingParentLinks = useMemo(
    () => parentLinks.filter((l) => l.status === 'PENDING'),
    [parentLinks]
  );
  const verifiedParentLinks = useMemo(
    () => parentLinks.filter((l) => l.status === 'VERIFIED'),
    [parentLinks]
  );

  const handleRespondParentLink = async (
    item: ParentLinkItem,
    action: 'APPROVE' | 'REJECT' | 'UNLINK'
  ) => {
    setActingLinkId(item.link_id);
    setFeedback(null);
    const res = await respondParentLinkRequest({ linkId: item.link_id, action });
    setActingLinkId(null);

    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Không thể xử lý yêu cầu liên kết.' });
      return;
    }

    setFeedback({
      type: 'success',
      text:
        action === 'APPROVE'
          ? `Đã đồng ý liên kết với Phụ huynh ${item.full_name} (${item.email}).`
          : action === 'REJECT'
            ? `Đã từ chối lời mời liên kết từ ${item.full_name}.`
            : `Đã gỡ liên kết với Phụ huynh ${item.full_name}.`,
    });
    await loadScheduleData();
  };

  const toCreateBookingResult = (b: DetailedBookingRow): CreateBookingResult => ({
    booking_id: b.id,
    booking_code: b.booking_code,
    transfer_code: transferCodeMap.get(b.id) ?? b.booking_code,
    payment_transaction_id: null,
    lesson_title: b.lesson?.title ?? 'Buổi học kèm 1-1',
    booking_date: b.booking_date,
    start_time: b.start_time,
    end_time: b.end_time,
    payment_method: b.payment_method ?? 'SINGLE_QR',
    base_price: b.final_price + Number(b.discount_amount ?? 0),
    discount_type: b.discount_type ?? 'NONE',
    discount_amount: Number(b.discount_amount ?? 0),
    final_price: b.final_price,
    status: b.status,
    payment_deadline_at: b.payment_deadline_at,
    mentor_deadline_at: b.mentor_deadline_at,
    meeting_url: b.meeting_url,
    meeting_platform: b.meeting_platform,
  });

  if (profile?.role === 'PARENT') {
    return <Navigate to="/parent" replace />;
  }

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-700">Lịch học cá nhân</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            Lịch học của tôi
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {profile?.role === 'MENTOR' ? (
              <>
                Theo dõi các buổi học 1-1 bạn tự đặt cho những môn/bài học không đăng ký dạy (lịch
                dạy kèm của bạn nằm riêng tại{' '}
                <Link to="/mentor" className="font-semibold text-sky-700 hover:underline">
                  Cổng Mentor
                </Link>
                ).
              </>
            ) : (
              'Theo dõi buổi học, mở lại mã QR thanh toán hoặc gửi lời cảm ơn Mentor sau khi hoàn thành. Nếu cần hủy hoặc đổi lịch đã đăng ký, vui lòng nhờ Phụ huynh hoặc liên hệ Quản trị viên.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadScheduleData()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 min-h-10 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
          <Link
            to="/lessons"
            className="inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            Đặt thêm buổi học mới
          </Link>
        </div>
      </div>

      {/* Summary Cards: Package Credits, Coins, Wallet, Daily Limit */}
      {profile && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 flex flex-col justify-between">
            <div>
              <p className="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                <PackageCheck className="w-4 h-4" />
                <span>Lượt gói học còn lại</span>
              </p>
              <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-emerald-950">
                {totalRemainingSessions} buổi
              </p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-emerald-800 truncate">
                {activePackages.length > 0
                  ? activePackages[0].expires_at
                    ? `HSD: ${formatVietnameseDate(activePackages[0].expires_at)}`
                    : activePackages[0].package_name
                  : 'Chưa có gói đang hoạt động'}
              </span>
              <Link
                to="/packages"
                className="font-bold text-emerald-700 hover:underline whitespace-nowrap shrink-0"
              >
                Mua gói →
              </Link>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Số dư xu thưởng</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {profile.coin_balance} xu
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {siteSettings.coinExchangeCoinsRequired} xu đổi giảm{' '}
              {formatVND(siteSettings.coinExchangeDiscountVnd)}/buổi
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Số dư ví tiền hoàn</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {formatVND(profile.wallet_balance)}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Hoàn tự động khi chuyển dư / hủy hợp lệ</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Giới hạn đặt lịch</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
              4 buổi / ngày
            </p>
            <p className="mt-1 text-[11px] text-slate-500">60 phút kèm 1-1 qua Zoom / Meet</p>
          </div>
        </div>
      )}

      {/* Lời mời liên kết Phụ huynh chờ Học sinh duyệt (bảo vệ quyền riêng tư & ví học sinh) */}
      {profile?.role === 'STUDENT' && pendingParentLinks.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50/90 p-5 space-y-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                Lời mời liên kết tài khoản từ Phụ huynh ({pendingParentLinks.length})
              </h2>
              <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                Chỉ bấm <strong>Đồng ý liên kết</strong> nếu đây đúng là Phụ huynh của bạn. Khi
                đồng ý, Phụ huynh có thể xem lịch học, đặt lịch/mua gói hộ, hủy buổi và sử dụng gói
                học/xu/ví nội bộ của bạn.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {pendingParentLinks.map((req) => (
              <div
                key={req.link_id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-amber-200"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">{req.full_name}</p>
                  <p className="text-xs text-slate-600 truncate">
                    {req.email}
                    {req.phone ? ` · SĐT: ${req.phone}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={actingLinkId === req.link_id}
                    onClick={() => void handleRespondParentLink(req, 'APPROVE')}
                    className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    {actingLinkId === req.link_id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UserCheck className="w-3.5 h-3.5" />
                    )}
                    <span>Đồng ý liên kết</span>
                  </button>
                  <button
                    type="button"
                    disabled={actingLinkId === req.link_id}
                    onClick={() => void handleRespondParentLink(req, 'REJECT')}
                    className="inline-flex items-center gap-1 min-h-9 px-3 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 disabled:opacity-60 text-red-700 text-xs font-semibold"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Từ chối</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Danh sách Phụ huynh đang liên kết (cho phép Học sinh chủ động gỡ liên kết bất cứ lúc nào) */}
      {profile?.role === 'STUDENT' && verifiedParentLinks.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
          <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-emerald-600" />
            <span>Phụ huynh đang liên kết với tài khoản của bạn ({verifiedParentLinks.length})</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {verifiedParentLinks.map((parent) => (
              <div
                key={parent.link_id}
                className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
              >
                <span className="font-semibold text-slate-900">{parent.full_name}</span>
                {parent.email && <span className="text-slate-500">({parent.email})</span>}
                <button
                  type="button"
                  disabled={actingLinkId === parent.link_id}
                  onClick={() => void handleRespondParentLink(parent, 'UNLINK')}
                  className="inline-flex items-center gap-1 text-red-600 hover:text-red-700 font-semibold disabled:opacity-60"
                >
                  <Unlink className="w-3 h-3" />
                  <span>Gỡ</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {feedback && (
        <div
          role="alert"
          className={`rounded-xl border px-4 py-3 text-sm flex items-start gap-2.5 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-60 hover:opacity-100"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'ALL', label: `Tất cả (${bookings.length})` },
            {
              id: 'PENDING_PAYMENT',
              label: `Chờ thanh toán QR (${bookings.filter((b) => b.status === 'PENDING_PAYMENT').length})`,
            },
            {
              id: 'PENDING_MENTOR',
              label: `Chờ Mentor (${bookings.filter((b) => b.status === 'PENDING_MENTOR').length})`,
            },
            {
              id: 'CONFIRMED',
              label: `Đã xác nhận (${bookings.filter((b) => b.status === 'CONFIRMED').length})`,
            },
            {
              id: 'COMPLETED',
              label: `Hoàn thành (${bookings.filter((b) => b.status === 'COMPLETED').length})`,
            },
            {
              id: 'CANCELLED',
              label: `Đã hủy / Hết hạn (${
                bookings.filter(
                  (b) => b.status === 'CANCELLED' || b.status === 'REJECTED_OR_EXPIRED'
                ).length
              })`,
            },
          ] as Array<{ id: StatusTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusTab(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              statusTab === tab.id
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Bookings List */}
      <div>
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-slate-600">
            <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
            <span className="text-sm">Đang tải lịch học...</span>
          </div>
        ) : filteredBookings.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
            <CalendarDays className="w-8 h-8 text-slate-400 mx-auto" />
            <h2 className="mt-3 text-base font-semibold text-slate-900">
              {statusTab === 'ALL'
                ? 'Bạn chưa có buổi học nào'
                : 'Không có buổi học nào ở trạng thái này'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Chọn một chuyên đề phù hợp ở Danh mục bài học để đặt buổi kèm 1-1.
            </p>
            <Link
              to="/lessons"
              className="mt-4 inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold"
            >
              Khám phá bài học ngay
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredBookings.map((booking) => {
              const mentorName = mentorNameMap.get(booking.mentor_id) ?? 'Mentor KEMNHAUHOC';
              const reviewInfo = reviewedMap.get(booking.id);
              const isCancelledOrRejected =
                booking.status === 'CANCELLED' || booking.status === 'REJECTED_OR_EXPIRED';

              return (
                <div
                  key={booking.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <p className="text-xs text-slate-500 font-mono tabular-nums">
                      {booking.booking_code} · {booking.booking_date} ·{' '}
                      {booking.start_time.slice(0, 5)}–{booking.end_time.slice(0, 5)}
                    </p>
                    <h3 className="text-base font-bold text-slate-900">
                      {booking.lesson?.title ?? 'Buổi học kèm 1-1'}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <span className="text-slate-600">
                        Mentor: <strong className="text-slate-800">{mentorName}</strong>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span
                        className={`font-semibold ${
                          booking.status === 'CONFIRMED' || booking.status === 'COMPLETED'
                            ? 'text-emerald-700'
                            : booking.status === 'PENDING_PAYMENT'
                              ? 'text-amber-700'
                              : isCancelledOrRejected
                                ? 'text-red-600'
                                : 'text-sky-700'
                        }`}
                      >
                        {BOOKING_STATUS_LABELS[booking.status]}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {booking.payment_method === 'PACKAGE'
                          ? 'Thanh toán bằng Gói học (1 lượt)'
                          : booking.payment_method === 'WALLET'
                            ? `Ví nội bộ (${formatVND(booking.final_price)})`
                            : formatVND(booking.final_price)}
                      </span>
                    </div>

                    {isCancelledOrRejected && (
                      <div className="mt-1.5 rounded-lg bg-red-50/80 border border-red-200/80 px-3 py-2 text-xs text-red-800 flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>Lý do:</strong>{' '}
                          {booking.cancel_reason?.trim()
                            ? booking.cancel_reason.trim()
                            : booking.status === 'REJECTED_OR_EXPIRED'
                              ? 'Mentor từ chối nhận lớp hoặc quá hạn phản hồi 24 giờ.'
                              : 'Đơn đặt lịch đã bị hủy.'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {/* Reopen VietQR for PENDING_PAYMENT */}
                    {booking.status === 'PENDING_PAYMENT' && (
                      <button
                        type="button"
                        onClick={() => setQrModalBooking(booking)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold whitespace-nowrap"
                      >
                        <QrCode className="w-4 h-4" />
                        <span>Mở lại mã QR thanh toán</span>
                      </button>
                    )}

                    {/* Join Room for CONFIRMED */}
                    {booking.status === 'CONFIRMED' && isSafeHttpUrl(booking.meeting_url) && (
                      <a
                        href={booking.meeting_url!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold whitespace-nowrap"
                      >
                        <span>Vào phòng học</span>
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}

                    {/* Review / Thank You Mentor for COMPLETED */}
                    {booking.status === 'COMPLETED' &&
                      (reviewInfo ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                          <span>
                            Đã đánh giá {reviewInfo.rating}★ (
                            {reviewInfo.is_approved ? 'Đã hiển thị' : 'Chờ duyệt'})
                          </span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReviewModalBooking(booking)}
                          className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-semibold whitespace-nowrap"
                        >
                          <MessageSquareHeart className="w-4 h-4" />
                          <span>Đánh giá & Cảm ơn Mentor</span>
                        </button>
                      ))}

                    {booking.status !== 'PENDING_PAYMENT' &&
                      booking.status !== 'CONFIRMED' &&
                      booking.status !== 'COMPLETED' && (
                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
                          <Clock className="w-4 h-4" />
                          <span>{BOOKING_STATUS_LABELS[booking.status]}</span>
                        </span>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal 1: Reopen QR Payment (Realtime) */}
      {qrModalBooking && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            setQrModalBooking(null);
            void loadScheduleData();
          }}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100">
              <p className="text-sm font-extrabold text-slate-900">
                Thanh toán VietQR cho đơn {qrModalBooking.booking_code}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQrModalBooking(null);
                  void loadScheduleData();
                }}
                className="p-1 text-slate-400 hover:text-slate-600"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <BookingRealtimeStep
              initialBooking={toCreateBookingResult(qrModalBooking)}
              mentorName={mentorNameMap.get(qrModalBooking.mentor_id) ?? 'Mentor KEMNHAUHOC'}
              studentName={profile?.full_name}
              onBookAnother={() => {
                setQrModalBooking(null);
                void loadScheduleData();
              }}
            />
          </div>
        </div>
      )}

      {/* Modal 2: Review & Thank You Mentor */}
      {reviewModalBooking && profile && (
        <ReviewMentorModal
          bookingId={reviewModalBooking.id}
          bookingCode={reviewModalBooking.booking_code}
          lessonTitle={reviewModalBooking.lesson?.title ?? 'Buổi học kèm 1-1'}
          mentorId={reviewModalBooking.mentor_id}
          mentorName={mentorNameMap.get(reviewModalBooking.mentor_id) ?? 'Mentor KEMNHAUHOC'}
          authorId={profile.id}
          onClose={() => setReviewModalBooking(null)}
          onSubmitted={(bId, r) => {
            setReviewedMap((prev) => {
              const next = new Map(prev);
              next.set(bId, { rating: r, is_approved: false });
              return next;
            });
          }}
        />
      )}
    </main>
  );
}
