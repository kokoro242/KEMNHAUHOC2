import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  GraduationCap,
  Link2,
  Loader2,
  MessageSquareHeart,
  PackageCheck,
  QrCode,
  RefreshCw,
  Star,
  Unlink,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { BookingRealtimeStep } from '../components/BookingRealtimeStep';
import { ReviewMentorModal } from '../components/ReviewMentorModal';
import { useAuth } from '../contexts/AuthContext';
import {
  cancelParentLinkRequest,
  cancelStudentBooking,
  fetchPackageOrders,
  fetchParentPendingLinks,
  fetchStudentActivePackages,
  isSafeHttpUrl,
  linkParentToStudentByEmail,
  type PackageOrderItem,
  type ParentLinkItem,
} from '../lib/packageOrders';
import { resolvePaymentQrUrl, useSiteSettings } from '../lib/siteSettings';
import { extractSupabaseError, supabase } from '../lib/supabase';
import { formatVND, formatVietnameseDate } from '../lib/utils';
import type {
  ActiveUserPackage,
  BookingSummary,
  CreateBookingResult,
} from '../types/database';

interface LinkedChildCard {
  linkId: string;
  id: string;
  full_name: string;
  email: string;
  coin_balance: number;
  wallet_balance: number;
  grade_id: number | null;
}

interface ChildBookingRow extends BookingSummary {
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

const STATUS_LABELS: Record<BookingSummary['status'], string> = {
  PENDING_PAYMENT: 'Chờ thanh toán QR',
  PENDING_MENTOR: 'Chờ Mentor xác nhận',
  CONFIRMED: 'Đã xác nhận',
  COMPLETED: 'Hoàn thành',
  REJECTED_OR_EXPIRED: 'Từ chối / Hết hạn',
  CANCELLED: 'Đã hủy',
};

type ParentStatusTab =
  | 'ALL'
  | 'PENDING_PAYMENT'
  | 'PENDING_MENTOR'
  | 'CONFIRMED'
  | 'COMPLETED'
  | 'CANCELLED';

const PARENT_BOOKINGS_PAGE_SIZE = 30;

const EMPTY_STATUS_COUNTS: Record<ParentStatusTab, number> = {
  ALL: 0,
  PENDING_PAYMENT: 0,
  PENDING_MENTOR: 0,
  CONFIRMED: 0,
  COMPLETED: 0,
  CANCELLED: 0,
};

function isTooCloseToCancel(bookingDate: string, startTime: string): boolean {
  const startDt = new Date(`${bookingDate}T${startTime.slice(0, 5)}:00`);
  if (Number.isNaN(startDt.getTime())) return false;
  return startDt.getTime() - Date.now() < 2 * 60 * 60 * 1000;
}

export function ParentPortalPage() {
  const { profile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();

  const [loadingChildren, setLoadingChildren] = useState(true);
  const [children, setChildren] = useState<LinkedChildCard[]>([]);
  const [pendingLinks, setPendingLinks] = useState<ParentLinkItem[]>([]);
  const [cancellingLinkId, setCancellingLinkId] = useState<string | null>(null);
  const [selectedChildId, setSelectedChildId] = useState<string>('');

  // Link child form
  const [studentEmailInput, setStudentEmailInput] = useState('');
  const [linking, setLinking] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Selected child's data
  const [loadingChildDetails, setLoadingChildDetails] = useState(false);
  const [childPackages, setChildPackages] = useState<ActiveUserPackage[]>([]);
  const [pendingPackageOrders, setPendingPackageOrders] = useState<PackageOrderItem[]>([]);
  const [childBookings, setChildBookings] = useState<ChildBookingRow[]>([]);
  const [bookingStatusTab, setBookingStatusTab] = useState<ParentStatusTab>('ALL');
  const [bookingsLimit, setBookingsLimit] = useState<number>(PARENT_BOOKINGS_PAGE_SIZE);
  const [totalFilteredBookings, setTotalFilteredBookings] = useState<number>(0);
  const [statusCounts, setStatusCounts] = useState<Record<ParentStatusTab, number>>(EMPTY_STATUS_COUNTS);
  const [mentorNameMap, setMentorNameMap] = useState<Map<string, string>>(new Map());
  const [childTransferCodeMap, setChildTransferCodeMap] = useState<Map<string, string>>(new Map());
  const [reviewedMap, setReviewedMap] = useState<Map<string, { rating: number; is_approved: boolean }>>(
    new Map()
  );

  // Modals
  const [qrBooking, setQrBooking] = useState<ChildBookingRow | null>(null);
  const [qrPackageOrder, setQrPackageOrder] = useState<PackageOrderItem | null>(null);
  const [pkgQrImgError, setPkgQrImgError] = useState(false);
  const [copiedPkgField, setCopiedPkgField] = useState<string | null>(null);
  const [checkingPkgOrder, setCheckingPkgOrder] = useState(false);
  const [reviewBooking, setReviewBooking] = useState<ChildBookingRow | null>(null);
  const [cancelBooking, setCancelBooking] = useState<ChildBookingRow | null>(null);
  const [unlinkChild, setUnlinkChild] = useState<LinkedChildCard | null>(null);
  const [acting, setActing] = useState(false);

  const loadLinkedChildren = useCallback(async () => {
    if (!supabase || !profile) {
      setLoadingChildren(false);
      return;
    }

    setLoadingChildren(true);
    const [verifiedRes, pendingRes] = await Promise.all([
      supabase
        .from('guardian_links')
        .select(
          'id, ward_id, ward:users!guardian_links_ward_id_fkey(id, full_name, email, coin_balance, wallet_balance, grade_id)'
        )
        .eq('guardian_id', profile.id)
        .eq('link_type', 'STUDENT_PARENT')
        .eq('status', 'VERIFIED')
        .order('created_at', { ascending: false }),
      fetchParentPendingLinks(profile.id),
    ]);

    setPendingLinks(pendingRes);

    const { data, error } = verifiedRes;
    if (error) {
      setFeedback({
        type: 'error',
        text: `Không thể tải danh sách con đã liên kết: ${extractSupabaseError('guardian_links', error).message}`,
      });
    } else if (data) {
      const list: LinkedChildCard[] = [];
      for (const row of data as unknown as Array<{
        id: string;
        ward:
          | {
              id: string;
              full_name: string;
              email: string;
              coin_balance: number;
              wallet_balance?: number;
              grade_id?: number | null;
            }
          | Array<{
              id: string;
              full_name: string;
              email: string;
              coin_balance: number;
              wallet_balance?: number;
              grade_id?: number | null;
            }>
          | null;
      }>) {
        const w = Array.isArray(row.ward) ? row.ward[0] : row.ward;
        if (w) {
          list.push({
            linkId: row.id,
            id: w.id,
            full_name: w.full_name,
            email: w.email,
            coin_balance: Number(w.coin_balance ?? 0),
            wallet_balance: Number(w.wallet_balance ?? 0),
            grade_id: w.grade_id ?? null,
          });
        }
      }
      setChildren(list);
      setSelectedChildId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id ?? '';
      });
    }

    setLoadingChildren(false);
  }, [profile]);

  useEffect(() => {
    void loadLinkedChildren();
  }, [loadLinkedChildren]);

  const loadChildDetails = useCallback(async () => {
    if (!supabase || !profile || !selectedChildId) {
      setChildPackages([]);
      setPendingPackageOrders([]);
      setChildBookings([]);
      setTotalFilteredBookings(0);
      setStatusCounts(EMPTY_STATUS_COUNTS);
      return;
    }

    setLoadingChildDetails(true);

    // Xây dựng truy vấn danh sách buổi học theo bộ lọc trạng thái & phân trang (không giới hạn cứng 40 buổi)
    let bookingsQuery = supabase
      .from('bookings')
      .select(
        `
          id, booking_code, student_id, mentor_id, booking_date, start_time, end_time,
          status, payment_method, discount_type, discount_amount, final_price,
          meeting_url, meeting_platform, payment_deadline_at, mentor_deadline_at, user_package_id,
          cancel_reason,
          lesson:lessons(title, slug)
        `,
        { count: 'exact' }
      )
      .eq('student_id', selectedChildId);

    if (bookingStatusTab === 'CANCELLED') {
      bookingsQuery = bookingsQuery.in('status', ['CANCELLED', 'REJECTED_OR_EXPIRED']);
    } else if (bookingStatusTab !== 'ALL') {
      bookingsQuery = bookingsQuery.eq('status', bookingStatusTab);
    }

    bookingsQuery = bookingsQuery
      .order('booking_date', { ascending: false })
      .order('start_time', { ascending: false })
      .range(0, bookingsLimit - 1);

    // Tổng hợp đầy đủ số lượng theo từng trạng thái (lặp batch nếu vượt 1.000 buổi)
    const fetchAllStatuses = async (): Promise<Array<{ status: string }>> => {
      if (!supabase) return [];
      const rows: Array<{ status: string }> = [];
      let from = 0;
      const batch = 1000;
      while (true) {
        const { data, error } = await supabase
          .from('bookings')
          .select('status')
          .eq('student_id', selectedChildId)
          .range(from, from + batch - 1);
        if (error || !data || data.length === 0) break;
        rows.push(...(data as Array<{ status: string }>));
        if (data.length < batch) break;
        from += batch;
      }
      return rows;
    };

    const [pkgsRes, pkgOrdersRes, bookingsRes, reviewsRes, allStatuses] = await Promise.all([
      fetchStudentActivePackages(selectedChildId),
      fetchPackageOrders({
        studentIds: [selectedChildId],
        statusFilter: 'PENDING',
        limit: 20,
      }),
      bookingsQuery,
      supabase
        .from('testimonials')
        .select('booking_id, rating, is_approved')
        .eq('author_id', profile.id),
      fetchAllStatuses(),
    ]);

    setChildPackages(pkgsRes);
    const visiblePendingPkgs = pkgOrdersRes.orders.filter(
      (o) =>
        o.status === 'PENDING' &&
        (o.buyer_id === profile.id || o.buyer_id === o.user_id)
    );
    setPendingPackageOrders(visiblePendingPkgs);

    const nextCounts: Record<ParentStatusTab, number> = {
      ALL: allStatuses.length,
      PENDING_PAYMENT: 0,
      PENDING_MENTOR: 0,
      CONFIRMED: 0,
      COMPLETED: 0,
      CANCELLED: 0,
    };
    for (const row of allStatuses) {
      if (row.status === 'PENDING_PAYMENT') nextCounts.PENDING_PAYMENT += 1;
      else if (row.status === 'PENDING_MENTOR') nextCounts.PENDING_MENTOR += 1;
      else if (row.status === 'CONFIRMED') nextCounts.CONFIRMED += 1;
      else if (row.status === 'COMPLETED') nextCounts.COMPLETED += 1;
      else if (row.status === 'CANCELLED' || row.status === 'REJECTED_OR_EXPIRED') {
        nextCounts.CANCELLED += 1;
      }
    }
    setStatusCounts(nextCounts);

    if (!bookingsRes.error && bookingsRes.data) {
      const normalized = (
        bookingsRes.data as unknown as Array<
          ChildBookingRow & {
            lesson?: { title: string; slug: string } | { title: string; slug: string }[];
          }
        >
      ).map((b) => ({
        ...b,
        lesson: Array.isArray(b.lesson) ? b.lesson[0] ?? null : b.lesson ?? null,
      }));
      setChildBookings(normalized);
      setTotalFilteredBookings(
        typeof bookingsRes.count === 'number' ? bookingsRes.count : normalized.length
      );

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

      const mMap = new Map<string, string>();
      ((mentorsRes.data as Array<{ id: string; full_name: string }> | null) ?? []).forEach((m) =>
        mMap.set(m.id, m.full_name)
      );
      setMentorNameMap(mMap);

      const txMap = new Map<string, string>();
      (
        (txRes.data as Array<{ booking_id: string | null; transfer_code: string | null }> | null) ??
        []
      ).forEach((tx) => {
        if (tx.booking_id && tx.transfer_code?.trim()) {
          txMap.set(tx.booking_id, tx.transfer_code.trim());
        }
      });
      setChildTransferCodeMap(txMap);
    } else {
      setChildBookings([]);
      setTotalFilteredBookings(0);
      setChildTransferCodeMap(new Map());
    }

    const rMap = new Map<string, { rating: number; is_approved: boolean }>();
    (
      (reviewsRes.data as Array<{
        booking_id: string | null;
        rating: number;
        is_approved: boolean;
      }> | null) ?? []
    ).forEach((r) => {
      if (r.booking_id) {
        rMap.set(r.booking_id, { rating: r.rating, is_approved: Boolean(r.is_approved) });
      }
    });
    setReviewedMap(rMap);

    setLoadingChildDetails(false);
  }, [profile, selectedChildId, bookingStatusTab, bookingsLimit]);

  useEffect(() => {
    void loadChildDetails();
  }, [loadChildDetails]);

  const handleLinkStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setLinking(true);
    setFeedback(null);

    const res = await linkParentToStudentByEmail({
      parentId: profile.id,
      studentEmail: studentEmailInput,
    });

    setLinking(false);
    if (res.error || !res.student) {
      setFeedback({ type: 'error', text: res.error ?? 'Liên kết thất bại.' });
      return;
    }

    setStudentEmailInput('');
    if (res.status === 'VERIFIED') {
      setFeedback({
        type: 'success',
        text: `Tài khoản Học sinh "${res.student.full_name}" (${res.student.email}) đã được liên kết sẵn với bạn.`,
      });
      await loadLinkedChildren();
      setSelectedChildId(res.student.id);
    } else {
      setFeedback({
        type: 'success',
        text: `Đã gửi lời mời liên kết tới tài khoản Học sinh "${res.student.full_name}" (${res.student.email}). Hãy nhắc con đăng nhập vào mục "Lịch học của tôi" và bấm "Đồng ý liên kết" để hoàn tất.`,
      });
      await loadLinkedChildren();
    }
  };

  const handleCancelPendingLink = async (item: ParentLinkItem) => {
    setCancellingLinkId(item.link_id);
    setFeedback(null);
    const res = await cancelParentLinkRequest(item.link_id);
    setCancellingLinkId(null);
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Không thể hủy lời mời liên kết.' });
      return;
    }
    setFeedback({
      type: 'success',
      text: `Đã hủy lời mời liên kết tới tài khoản "${item.full_name}".`,
    });
    await loadLinkedChildren();
  };

  const handleConfirmUnlink = async () => {
    if (!supabase || !unlinkChild) return;
    setActing(true);
    const { error } = await supabase
      .from('guardian_links')
      .delete()
      .eq('id', unlinkChild.linkId);
    setActing(false);

    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('guardian_links', error).message });
      return;
    }

    setUnlinkChild(null);
    setFeedback({
      type: 'success',
      text: `Đã gỡ liên kết với tài khoản "${unlinkChild.full_name}".`,
    });
    await loadLinkedChildren();
  };

  const handleConfirmCancelBooking = async () => {
    if (!cancelBooking || !profile) return;
    if (
      cancelBooking.status !== 'PENDING_PAYMENT' &&
      isTooCloseToCancel(cancelBooking.booking_date, cancelBooking.start_time)
    ) {
      setCancelBooking(null);
      setFeedback({
        type: 'error',
        text: 'Không thể hủy buổi học trong vòng 2 tiếng trước giờ bắt đầu. Vui lòng liên hệ Quản trị viên nếu có lý do bất khả kháng.',
      });
      return;
    }
    setActing(true);
    const res = await cancelStudentBooking({
      bookingId: cancelBooking.id,
      actorId: profile.id,
      paymentMethod: cancelBooking.payment_method,
      userPackageId: cancelBooking.user_package_id,
      currentStatus: cancelBooking.status,
      studentId: cancelBooking.student_id,
      finalPrice: cancelBooking.final_price,
      discountType: cancelBooking.discount_type,
      coinsToRefund: siteSettings.coinExchangeCoinsRequired,
    });
    setActing(false);

    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Không thể hủy buổi học.' });
      return;
    }

    setCancelBooking(null);
    const refundParts: string[] = [];
    if (res.refundedPackage) refundParts.push('1 lượt vào Gói học');
    if (res.refundedWallet && res.refundedWalletAmount > 0) {
      refundParts.push(`${formatVND(res.refundedWalletAmount)} vào Ví nội bộ của con`);
    }
    if (res.refundedCoins > 0) refundParts.push(`${res.refundedCoins} xu`);
    if (res.refundedVoucher) refundParts.push('1 lượt mã Voucher');

    setFeedback({
      type: 'success',
      text:
        refundParts.length > 0
          ? `Đã hủy buổi học của con và tự động hoàn lại ${refundParts.join(' + ')}.`
          : 'Đã hủy buổi học của con.',
    });
    await Promise.all([loadChildDetails(), loadLinkedChildren()]);
  };

  const selectedChild = useMemo(
    () => children.find((c) => c.id === selectedChildId) ?? null,
    [children, selectedChildId]
  );

  const totalChildCredits = useMemo(
    () => childPackages.reduce((sum, p) => sum + p.remaining_sessions, 0),
    [childPackages]
  );

  const upcomingCount = useMemo(
    () => statusCounts.CONFIRMED + statusCounts.PENDING_MENTOR + statusCounts.PENDING_PAYMENT,
    [statusCounts]
  );

  const handleCopyPkgField = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedPkgField(key);
      window.setTimeout(() => setCopiedPkgField(null), 1800);
    } catch {
      setCopiedPkgField(null);
    }
  };

  const handleCheckPkgOrderStatus = async () => {
    if (!supabase || !qrPackageOrder?.payment_transaction_id) return;
    setCheckingPkgOrder(true);
    const { data } = await supabase
      .from('payment_transactions')
      .select('status')
      .eq('id', qrPackageOrder.payment_transaction_id)
      .maybeSingle();

    const nextStatus = String((data as { status?: string } | null)?.status ?? '').toUpperCase();
    if (['SUCCESS', 'CONFIRMED', 'PAID', 'COMPLETED'].includes(nextStatus)) {
      setQrPackageOrder((prev) => (prev ? { ...prev, status: 'SUCCESS' } : prev));
      await Promise.all([loadChildDetails(), loadLinkedChildren()]);
    } else if (nextStatus === 'CANCELLED' || nextStatus === 'FAILED') {
      setQrPackageOrder((prev) => (prev ? { ...prev, status: 'CANCELLED' } : prev));
      await loadChildDetails();
    }
    setCheckingPkgOrder(false);
  };

  const resolvedPkgQr = qrPackageOrder
    ? resolvePaymentQrUrl(siteSettings, {
        amount: qrPackageOrder.amount,
        transferCode: qrPackageOrder.transfer_code,
        packageId: qrPackageOrder.package_id,
      })
    : null;

  const toBookingResult = (b: ChildBookingRow): CreateBookingResult => ({
    booking_id: b.id,
    booking_code: b.booking_code,
    transfer_code: childTransferCodeMap.get(b.id) ?? b.booking_code,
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

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-700">Cổng Phụ huynh học sinh</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            Xin chào Phụ huynh {profile?.full_name}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            Liên kết tài khoản của con để theo dõi trực tiếp lịch học 1-1, số lượt gói học còn lại,
            mua gói tiết kiệm hộ con và gửi đánh giá Mentor sau mỗi buổi học.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/packages"
            className="inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-semibold"
          >
            Mua gói tiết kiệm cho con
          </Link>
          <Link
            to="/lessons"
            className="inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold"
          >
            Đặt lịch học hộ con
          </Link>
        </div>
      </div>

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

      {/* Link Child Form */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-sky-600" />
              <span>Liên kết tài khoản Học sinh (Con)</span>
            </h2>
            <p className="text-xs text-slate-600">
              Nhập chính xác Email tài khoản Học sinh của con để gửi lời mời liên kết. Để bảo vệ
              tài khoản, con cần đăng nhập vào mục <strong>Lịch học của tôi</strong> và bấm{' '}
              <strong>Đồng ý liên kết</strong> trước khi kích hoạt.
            </p>
          </div>

          <form onSubmit={handleLinkStudent} className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
            <input
              type="email"
              required
              value={studentEmailInput}
              onChange={(e) => setStudentEmailInput(e.target.value)}
              placeholder="Nhập email tài khoản Học sinh của con..."
              className="w-full sm:w-72 h-10 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
            />
            <button
              type="submit"
              disabled={linking}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-60"
            >
              {linking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              <span>Gửi lời mời liên kết</span>
            </button>
          </form>
        </div>

        {/* Yêu cầu liên kết đang chờ con xác nhận */}
        {pendingLinks.length > 0 && (
          <div className="mt-4 pt-4 border-t border-slate-100 space-y-2">
            <p className="text-xs font-bold text-amber-800 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-600" />
              <span>Yêu cầu liên kết đang chờ con xác nhận ({pendingLinks.length})</span>
            </p>
            <div className="space-y-2">
              {pendingLinks.map((req) => (
                <div
                  key={req.link_id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900">{req.full_name}</p>
                    <p className="text-slate-600 truncate">
                      {req.email ? `${req.email} · ` : ''}Chờ con bấm “Đồng ý liên kết” tại mục Lịch học của tôi
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={cancellingLinkId === req.link_id}
                    onClick={() => void handleCancelPendingLink(req)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 font-semibold shrink-0 disabled:opacity-60"
                  >
                    {cancellingLinkId === req.link_id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5" />
                    )}
                    <span>Hủy lời mời</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Linked Children Tabs & Workspace */}
      {loadingChildren ? (
        <div className="py-12 flex items-center justify-center gap-2 text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
          <span className="text-sm">Đang tải danh sách tài khoản con...</span>
        </div>
      ) : children.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
          <Users className="w-9 h-9 text-slate-400 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">
            Chưa có tài khoản Học sinh nào được liên kết
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Hãy nhập Email tài khoản Học sinh của con vào ô phía trên để gửi lời mời liên kết. Sau
            khi con bấm xác nhận đồng ý, lịch học và gói học của con sẽ hiển thị tại đây.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Child Selector Strip */}
          <div className="flex flex-wrap items-center gap-2">
            {children.map((child) => {
              const isSelected = child.id === selectedChildId;
              return (
                <button
                  key={child.id}
                  type="button"
                  onClick={() => {
                    setSelectedChildId(child.id);
                    setBookingStatusTab('ALL');
                    setBookingsLimit(PARENT_BOOKINGS_PAGE_SIZE);
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-left transition-colors ${
                    isSelected
                      ? 'bg-sky-50 border-sky-400 text-sky-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <GraduationCap
                    className={`w-4 h-4 ${isSelected ? 'text-sky-600' : 'text-slate-400'}`}
                  />
                  <div>
                    <p className="text-xs font-bold leading-tight">{child.full_name}</p>
                    <p className="text-[11px] text-slate-500">{child.email}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedChild && (
            <>
              {/* Selected Child KPI Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                    <PackageCheck className="w-4 h-4" />
                    <span>Lượt gói học còn lại của con</span>
                  </p>
                  <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-950 tabular-nums">
                    {totalChildCredits} buổi
                  </p>
                  <div className="mt-1.5 space-y-0.5 text-[11px] text-emerald-800">
                    {childPackages.length > 0 ? (
                      childPackages.slice(0, 2).map((p) => (
                        <p key={p.id}>
                          · {p.package_name}: {p.remaining_sessions}/{p.total_sessions} lượt
                          {p.expires_at ? ` (HSD ${formatVietnameseDate(p.expires_at)})` : ''}
                        </p>
                      ))
                    ) : (
                      <Link to="/packages" className="font-bold text-emerald-700 hover:underline">
                        Chưa có gói — Mua gói cho con →
                      </Link>
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Buổi học sắp tới / đang chờ</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {upcomingCount} buổi
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Tổng cộng {statusCounts.ALL} buổi đã đặt
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Xu thưởng & Ví hoàn của con</p>
                  <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {selectedChild.coin_balance} xu · {formatVND(selectedChild.wallet_balance)}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">Tích lũy từ Mini-Quiz 21h</p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
                  <div>
                    <p className="text-xs text-slate-500">Quản lý liên kết</p>
                    <p className="mt-1 text-sm font-bold text-slate-900 truncate">
                      {selectedChild.full_name}
                    </p>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void loadChildDetails()}
                      disabled={loadingChildDetails}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingChildDetails ? 'animate-spin' : ''}`} />
                      <span>Làm mới</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnlinkChild(selectedChild)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:underline"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      <span>Gỡ liên kết</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Đơn mua Gói học (KNHG...) chờ duyệt QR của con */}
              {pendingPackageOrders.length > 0 && (
                <section className="bg-amber-50/85 border border-amber-200 rounded-2xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        Đơn mua Gói học đang chờ duyệt QR của {selectedChild.full_name} (
                        {pendingPackageOrders.length})
                      </span>
                    </h2>
                    <Link
                      to="/packages"
                      className="text-xs font-semibold text-amber-900 hover:underline"
                    >
                      Xem trang Gói học →
                    </Link>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {pendingPackageOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="bg-white border border-amber-200 rounded-xl p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {ord.package_name} ({ord.total_sessions} buổi)
                          </p>
                          <p className="text-xs font-mono text-sky-800 font-bold">
                            {ord.transfer_code} · {formatVND(ord.amount)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Tạo ngày {formatVietnameseDate(ord.created_at)} · Chờ Admin xác nhận QR
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPkgQrImgError(false);
                            setQrPackageOrder(ord);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Mở mã QR</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Selected Child's Bookings List */}
              <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">
                      Lịch học 1-1 của {selectedChild.full_name}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Phụ huynh có thể lọc theo trạng thái, quét QR thanh toán hộ, theo dõi giờ học,
                      hủy buổi hoặc gửi lời cảm ơn Mentor sau buổi hoàn thành.
                    </p>
                  </div>
                </div>

                {/* Bộ lọc trạng thái đơn giống trang Học sinh */}
                <div className="flex flex-wrap items-center gap-1.5 pb-1">
                  {(
                    [
                      { key: 'ALL', label: 'Tất cả' },
                      { key: 'PENDING_PAYMENT', label: 'Chờ QR' },
                      { key: 'PENDING_MENTOR', label: 'Chờ Mentor' },
                      { key: 'CONFIRMED', label: 'Sắp học' },
                      { key: 'COMPLETED', label: 'Hoàn thành' },
                      { key: 'CANCELLED', label: 'Đã hủy / Hết hạn' },
                    ] as Array<{ key: ParentStatusTab; label: string }>
                  ).map((tab) => {
                    const active = bookingStatusTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => {
                          setBookingStatusTab(tab.key);
                          setBookingsLimit(PARENT_BOOKINGS_PAGE_SIZE);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-sky-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            active ? 'text-sky-100' : 'text-slate-500'
                          }`}
                        >
                          ({statusCounts[tab.key]})
                        </span>
                      </button>
                    );
                  })}
                </div>

                {loadingChildDetails && childBookings.length === 0 ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
                    <span className="text-sm">Đang tải lịch học của con...</span>
                  </div>
                ) : childBookings.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <CalendarDays className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-sm font-semibold text-slate-700">
                      {bookingStatusTab === 'ALL'
                        ? `${selectedChild.full_name} chưa có buổi học nào`
                        : 'Không có buổi học nào ở trạng thái lọc này'}
                    </p>
                    {bookingStatusTab === 'ALL' ? (
                      <Link
                        to="/lessons"
                        className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                      >
                        Đặt buổi học đầu tiên cho con
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setBookingStatusTab('ALL');
                          setBookingsLimit(PARENT_BOOKINGS_PAGE_SIZE);
                        }}
                        className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                      >
                        Xem tất cả buổi học
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100">
                    {childBookings.map((booking) => {
                      const mentorName =
                        mentorNameMap.get(booking.mentor_id) ?? 'Mentor KEMNHAUHOC';
                      const rev = reviewedMap.get(booking.id);
                      const isCancelledOrRejected =
                        booking.status === 'CANCELLED' || booking.status === 'REJECTED_OR_EXPIRED';
                      const isCancellableStatus =
                        booking.status === 'PENDING_PAYMENT' ||
                        booking.status === 'PENDING_MENTOR' ||
                        booking.status === 'CONFIRMED';
                      const tooCloseToCancel =
                        booking.status !== 'PENDING_PAYMENT' &&
                        isTooCloseToCancel(booking.booking_date, booking.start_time);

                      return (
                        <div
                          key={booking.id}
                          className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <p className="text-xs text-slate-500 font-mono tabular-nums">
                              {booking.booking_code} · {booking.booking_date} ·{' '}
                              {booking.start_time.slice(0, 5)}–{booking.end_time.slice(0, 5)}
                            </p>
                            <h3 className="text-sm sm:text-base font-bold text-slate-900">
                              {booking.lesson?.title ?? 'Buổi học kèm 1-1'}
                            </h3>
                            <p className="text-xs text-slate-600">
                              Mentor: <strong className="text-slate-800">{mentorName}</strong> ·{' '}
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
                                {STATUS_LABELS[booking.status]}
                              </span>{' '}
                              ·{' '}
                              <span className="font-mono">
                                {booking.payment_method === 'PACKAGE'
                                  ? 'Trừ 1 lượt gói'
                                  : booking.payment_method === 'WALLET'
                                    ? `Ví nội bộ (${formatVND(booking.final_price)})`
                                    : formatVND(booking.final_price)}
                              </span>
                            </p>

                            {isCancelledOrRejected && (
                              <div className="mt-1 rounded-lg bg-red-50/80 border border-red-200/80 px-3 py-2 text-xs text-red-800 flex items-start gap-2">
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

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {booking.status === 'PENDING_PAYMENT' && (
                              <button
                                type="button"
                                onClick={() => setQrBooking(booking)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span>Thanh toán QR hộ con</span>
                              </button>
                            )}

                            {booking.status === 'CONFIRMED' && isSafeHttpUrl(booking.meeting_url) && (
                              <a
                                href={booking.meeting_url!}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                              >
                                <span>Link phòng học</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}

                            {booking.status === 'COMPLETED' &&
                              (rev ? (
                                <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                                  <span>Đã đánh giá {rev.rating}★</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setReviewBooking(booking)}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                                >
                                  <MessageSquareHeart className="w-3.5 h-3.5" />
                                  <span>Đánh giá Mentor</span>
                                </button>
                              ))}

                            {isCancellableStatus &&
                              (tooCloseToCancel ? (
                                <span
                                  title="Không thể hủy trong vòng 2 tiếng trước giờ học"
                                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 text-xs font-medium"
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>Quá sát giờ hủy (&lt;2h)</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setCancelBooking(booking)}
                                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-semibold"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>Hủy buổi</span>
                                </button>
                              ))}

                            {!isCancellableStatus && booking.status !== 'COMPLETED' && (
                              <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                                <Clock className="w-3.5 h-3.5" />
                                <span>{STATUS_LABELS[booking.status]}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    </div>

                    {childBookings.length < totalFilteredBookings && (
                      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                        <p className="text-xs text-slate-500 tabular-nums">
                          Đang hiển thị{' '}
                          <strong className="text-slate-800">{childBookings.length}</strong> /{' '}
                          <strong className="text-slate-800">{totalFilteredBookings}</strong> buổi
                          học
                        </p>
                        <button
                          type="button"
                          disabled={loadingChildDetails}
                          onClick={() =>
                            setBookingsLimit((prev) => prev + PARENT_BOOKINGS_PAGE_SIZE)
                          }
                          className="inline-flex items-center gap-2 min-h-9 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold"
                        >
                          {loadingChildDetails && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>Tải thêm {PARENT_BOOKINGS_PAGE_SIZE} buổi học</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* Modal 1: Reopen QR for Child Booking */}
      {qrBooking && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            setQrBooking(null);
            void loadChildDetails();
          }}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100">
              <p className="text-sm font-extrabold text-slate-900">
                Quét QR thanh toán hộ con — Đơn {qrBooking.booking_code}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQrBooking(null);
                  void loadChildDetails();
                }}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <BookingRealtimeStep
              initialBooking={toBookingResult(qrBooking)}
              mentorName={mentorNameMap.get(qrBooking.mentor_id) ?? 'Mentor KEMNHAUHOC'}
              studentName={selectedChild?.full_name}
              buyerName={profile?.full_name}
              onBookAnother={() => {
                setQrBooking(null);
                void loadChildDetails();
              }}
            />
          </div>
        </div>
      )}

      {/* Modal 2: Review Mentor */}
      {reviewBooking && profile && (
        <ReviewMentorModal
          bookingId={reviewBooking.id}
          bookingCode={reviewBooking.booking_code}
          lessonTitle={reviewBooking.lesson?.title ?? 'Buổi học kèm 1-1'}
          mentorId={reviewBooking.mentor_id}
          mentorName={mentorNameMap.get(reviewBooking.mentor_id) ?? 'Mentor KEMNHAUHOC'}
          authorId={profile.id}
          onClose={() => setReviewBooking(null)}
          onSubmitted={(bId, r) => {
            setReviewedMap((prev) => {
              const next = new Map(prev);
              next.set(bId, { rating: r, is_approved: false });
              return next;
            });
          }}
        />
      )}

      {/* Modal 3: Confirm Cancel Child Booking */}
      {cancelBooking && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !acting && setCancelBooking(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">Hủy buổi học của con?</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Đơn <strong className="font-mono">{cancelBooking.booking_code}</strong> (
                  {cancelBooking.booking_date} {cancelBooking.start_time.slice(0, 5)}) sẽ được hủy.
                  {cancelBooking.payment_method === 'PACKAGE' &&
                    ' 1 lượt gói học sẽ được hoàn lại vào gói của con.'}
                  {(cancelBooking.payment_method === 'WALLET' ||
                    (cancelBooking.payment_method === 'SINGLE_QR' &&
                      (cancelBooking.status === 'PENDING_MENTOR' ||
                        cancelBooking.status === 'CONFIRMED'))) &&
                    cancelBooking.final_price > 0 &&
                    ` ${formatVND(cancelBooking.final_price)} đã thanh toán sẽ được hoàn lại vào Ví nội bộ của con.`}
                  {cancelBooking.discount_type === 'COINS_100' &&
                    ' Số xu đã đổi giảm giá cũng sẽ được hoàn lại vào ví xu của con.'}
                  {cancelBooking.discount_type === 'VOUCHER' &&
                    ' Lượt dùng mã Voucher cũng sẽ được khôi phục lại.'}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={acting}
                onClick={() => setCancelBooking(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={acting}
                onClick={() => void handleConfirmCancelBooking()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {acting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận hủy</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 4: Confirm Unlink Child */}
      {unlinkChild && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !acting && setUnlinkChild(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Unlink className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">Gỡ liên kết tài khoản con?</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Bạn sẽ không còn xem được lịch học của <strong>{unlinkChild.full_name}</strong> cho
                  tới khi liên kết lại bằng email học sinh.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={acting}
                onClick={() => setUnlinkChild(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={acting}
                onClick={() => void handleConfirmUnlink()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {acting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Gỡ liên kết</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal 5: View Pending Package Order QR */}
      {qrPackageOrder && resolvedPkgQr && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setQrPackageOrder(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <p className="text-xs font-semibold text-sky-700">Thanh toán Gói học cho con</p>
                <h3 className="text-base font-extrabold text-slate-900 mt-0.5">
                  {qrPackageOrder.package_name} ({qrPackageOrder.total_sessions} buổi)
                </h3>
                <p className="text-xs text-slate-500">
                  Mã đơn: <span className="font-mono font-bold text-slate-800">{qrPackageOrder.transfer_code}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQrPackageOrder(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {qrPackageOrder.status === 'SUCCESS' ? (
              <div className="py-4 text-center space-y-2.5">
                <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                <p className="text-base font-bold text-slate-900">Gói học đã được kích hoạt!</p>
                <p className="text-xs text-slate-600">
                  Đã cộng <strong>{qrPackageOrder.total_sessions} lượt học</strong> vào tài khoản của{' '}
                  <strong>{selectedChild?.full_name}</strong>.
                </p>
              </div>
            ) : qrPackageOrder.status === 'CANCELLED' ? (
              <div className="py-4 text-center space-y-2">
                <p className="text-sm font-semibold text-red-700">
                  Đơn mua gói {qrPackageOrder.transfer_code} đã bị hủy.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-bold">Chờ chuyển khoản & Admin duyệt kích hoạt</p>
                    <p className="mt-0.5 text-amber-900">
                      {resolvedPkgQr.source === 'VIETQR_DYNAMIC'
                        ? `Quét mã VietQR để điền sẵn số tiền và nội dung ${qrPackageOrder.transfer_code}.`
                        : `Ảnh QR tĩnh không tự điền nội dung — vui lòng nhập đúng số tiền ${formatVND(qrPackageOrder.amount)} và nội dung ${qrPackageOrder.transfer_code} khi chuyển khoản.`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={checkingPkgOrder}
                    onClick={() => void handleCheckPkgOrderStatus()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingPkgOrder ? 'animate-spin' : ''}`} />
                    <span>Kiểm tra</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col items-center">
                    {!pkgQrImgError ? (
                      <img
                        key={resolvedPkgQr.url}
                        src={resolvedPkgQr.url}
                        alt={`Mã QR thanh toán gói ${qrPackageOrder.package_name}`}
                        referrerPolicy="no-referrer"
                        onError={() => setPkgQrImgError(true)}
                        className="w-48 h-48 object-contain rounded-xl bg-white p-2 border border-slate-100"
                      />
                    ) : (
                      <div className="w-48 h-48 flex flex-col items-center justify-center text-center text-xs text-slate-500 p-4 bg-white rounded-xl border border-slate-200">
                        <QrCode className="w-8 h-8 text-slate-400 mb-2" />
                        <span>Không tải được ảnh QR. Vui lòng chuyển khoản theo thông tin bên cạnh.</span>
                      </div>
                    )}
                    <p className="mt-2 text-[11px] text-center text-slate-600">
                      {resolvedPkgQr.source === 'VIETQR_DYNAMIC'
                        ? 'Quét mã VietQR tự điền sẵn số tiền & nội dung'
                        : 'Quét mã QR, sau đó tự nhập đúng số tiền & mã KNHG... bên cạnh'}
                    </p>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="text-slate-500">Ngân hàng & Chủ tài khoản</p>
                      <p className="font-bold text-slate-900 mt-0.5">{siteSettings.bankLabel}</p>
                      <p className="font-semibold text-slate-700">{siteSettings.accountName}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-slate-500">Số tài khoản</p>
                        <p className="font-mono font-bold text-slate-900 text-sm">{siteSettings.accountNo}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyPkgField('acc', siteSettings.accountNo)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedPkgField === 'acc' ? 'Đã chép' : 'Chép'}</span>
                      </button>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-slate-500">Số tiền cần chuyển</p>
                        <p className="font-mono font-bold text-sky-700 text-sm">
                          {formatVND(qrPackageOrder.amount)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyPkgField('amt', String(qrPackageOrder.amount))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedPkgField === 'amt' ? 'Đã chép' : 'Chép'}</span>
                      </button>
                    </div>
                    <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sky-800 font-semibold">Nội dung chuyển khoản</p>
                        <p className="font-mono font-extrabold text-sky-950 text-sm">
                          {qrPackageOrder.transfer_code}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyPkgField('code', qrPackageOrder.transfer_code)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedPkgField === 'code' ? 'Đã chép' : 'Chép mã'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
