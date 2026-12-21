import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Moon,
  RefreshCw,
  Trophy,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import { formatVND } from '../../lib/utils';

interface OverviewStats {
  totalRevenue: number;
  singleRevenue: number;
  packageRevenue: number;
  completedBookings: number;
  cancelledOrExpiredBookings: number;
  confirmedBookings: number;
  pendingPaymentBookings: number;
  pendingPackageOrdersCount: number;
  pendingMentorBookings: number;
  mentorAcceptRate: number | null;
  mentorAcceptedCount: number;
  mentorRespondedTotal: number;
  studyRoomSessionsCount: number;
  studyRoomTotalMinutes: number;
  quizAttemptsCount: number;
  quizUniquePlayers: number;
  pendingMentorsCount: number;
  pendingTestimonialsCount: number;
}

interface RecentBookingRow {
  id: string;
  booking_code: string;
  booking_date: string;
  start_time: string;
  status: string;
  final_price: number;
  payment_method: string | null;
  lesson: { title: string } | { title: string }[] | null;
}

const BOOKING_STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: 'Chờ duyệt QR',
  PENDING_MENTOR: 'Chờ Mentor 24h',
  CONFIRMED: 'Đã xác nhận',
  COMPLETED: 'Hoàn thành',
  REJECTED_OR_EXPIRED: 'Từ chối / Hết hạn',
  CANCELLED: 'Đã hủy',
};

function isPackageTransactionRow(row: Record<string, unknown>): boolean {
  const typeStr = String(
    row.target_type ?? row.transaction_type ?? row.payment_type ?? ''
  ).toUpperCase();
  const notes = typeof row.notes === 'string' ? row.notes : '';
  const transferCode = String(row.transfer_code ?? '').toUpperCase();
  return (
    Boolean(row.user_package_id) ||
    typeStr.includes('PACKAGE') ||
    typeStr.includes('GOI') ||
    notes.includes('PKG_ORDER::') ||
    transferCode.startsWith('KNHG')
  );
}

/**
 * Giao dịch chi từ Ví nội bộ (số dư hoàn tiền / chuyển thừa) không phải dòng tiền mới vào ngân hàng
 * nên phải loại trừ khỏi tổng doanh thu thực nhận để tránh cộng trùng.
 */
function isWalletInternalTransactionRow(row: Record<string, unknown>): boolean {
  const typeStr = String(
    row.target_type ?? row.transaction_type ?? row.payment_type ?? row.payment_method ?? ''
  ).toUpperCase();
  const notes = `${typeof row.notes === 'string' ? row.notes : ''} ${typeof row.admin_note === 'string' ? row.admin_note : ''}`.toLowerCase();
  const transferCode = String(row.transfer_code ?? '').toUpperCase();
  return (
    transferCode.startsWith('KNHW') ||
    typeStr.includes('WALLET') ||
    notes.includes('wallet_internal') ||
    notes.includes('ví nội bộ') ||
    notes.includes('vi noi bo')
  );
}

/**
 * Tải đầy đủ toàn bộ bản ghi theo từng lô 1.000 dòng (vượt giới hạn mặc định 1.000 dòng của PostgREST)
 * giúp chỉ số doanh thu và thống kê trên Dashboard Tổng quan luôn chính xác khi hệ thống tăng trưởng.
 */
async function fetchAllRows<T>(
  queryBatch: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown[] | null; error: { code?: string; message?: string } | null }>,
  batchSize = 1000
): Promise<{ data: T[]; error: { code?: string; message?: string } | null }> {
  const allRows: T[] = [];
  const maxPages = 100; // Giới hạn an toàn tối đa 100.000 dòng

  for (let page = 0; page < maxPages; page += 1) {
    const from = page * batchSize;
    const to = from + batchSize - 1;
    const { data, error } = await queryBatch(from, to);
    if (error) {
      return { data: allRows, error };
    }
    const batch = (data as T[] | null) ?? [];
    allRows.push(...batch);
    if (batch.length < batchSize) {
      break;
    }
  }

  return { data: allRows, error: null };
}

export function AdminOverviewSection() {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stats, setStats] = useState<OverviewStats>({
    totalRevenue: 0,
    singleRevenue: 0,
    packageRevenue: 0,
    completedBookings: 0,
    cancelledOrExpiredBookings: 0,
    confirmedBookings: 0,
    pendingPaymentBookings: 0,
    pendingPackageOrdersCount: 0,
    pendingMentorBookings: 0,
    mentorAcceptRate: null,
    mentorAcceptedCount: 0,
    mentorRespondedTotal: 0,
    studyRoomSessionsCount: 0,
    studyRoomTotalMinutes: 0,
    quizAttemptsCount: 0,
    quizUniquePlayers: 0,
    pendingMentorsCount: 0,
    pendingTestimonialsCount: 0,
  });
  const [recentBookings, setRecentBookings] = useState<RecentBookingRow[]>([]);

  const loadOverview = useCallback(async () => {
    if (!supabase) {
      setErrorMsg('Chưa kết nối Supabase.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    const sb = supabase;
    const [
      paymentsRes,
      pendingUserPackagesRes,
      bookingsRes,
      recentRes,
      studyRes,
      quizRes,
      mentorsRes,
      testimonialsRes,
    ] = await Promise.all([
      fetchAllRows<Record<string, unknown>>((from, to) =>
        sb.from('payment_transactions').select('*').order('id', { ascending: true }).range(from, to)
      ),
      fetchAllRows<{ id: string }>((from, to) =>
        sb
          .from('user_packages')
          .select('id')
          .eq('status', 'PENDING_PAYMENT')
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{
        id: string;
        status: string;
        final_price: number;
        payment_method: string | null;
      }>((from, to) =>
        sb
          .from('bookings')
          .select('id, status, final_price, payment_method')
          .order('id', { ascending: true })
          .range(from, to)
      ),
      sb
        .from('bookings')
        .select('id, booking_code, booking_date, start_time, status, final_price, payment_method, lesson:lessons(title)')
        .order('created_at', { ascending: false })
        .limit(8),
      fetchAllRows<Record<string, unknown>>((from, to) =>
        sb
          .from('study_room_sessions')
          .select('*')
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{ id: string; user_id?: string | null }>((from, to) =>
        sb
          .from('quiz_attempts')
          .select('id, user_id')
          .order('id', { ascending: true })
          .range(from, to)
      ),
      sb
        .from('mentor_profiles')
        .select('user_id', { count: 'exact', head: true })
        .eq('approval_status', 'PENDING'),
      sb
        .from('testimonials')
        .select('id', { count: 'exact', head: true })
        .eq('is_approved', false),
    ]);

    if (bookingsRes.error) {
      setErrorMsg(extractSupabaseError('bookings', bookingsRes.error).message);
    }

    // 1. Tính doanh thu mua lẻ & gói học + đếm đơn mua Gói học (KNHG...) chờ duyệt QR
    let singleRevenue = 0;
    let packageRevenue = 0;
    let pendingPackageOrdersCount = 0;

    const paymentRows = paymentsRes.data;
    const seenUserPackageIds = new Set<string>();

    for (const row of paymentRows) {
      if (typeof row.user_package_id === 'string' && row.user_package_id) {
        seenUserPackageIds.add(row.user_package_id);
      }
      if (isPackageTransactionRow(row)) {
        const rawStatus = String(row.status ?? 'PENDING').toUpperCase();
        const isTerminal = ['SUCCESS', 'CONFIRMED', 'PAID', 'COMPLETED', 'CANCELLED', 'FAILED', 'REJECTED'].includes(
          rawStatus
        );
        if (!isTerminal) {
          pendingPackageOrdersCount += 1;
        }
      }
    }

    // Bổ sung dự phòng nếu có user_packages đang PENDING_PAYMENT mà chưa có dòng payment_transactions tương ứng
    const pendingUpRows = (pendingUserPackagesRes.data as Array<{ id: string }> | null) ?? [];
    for (const up of pendingUpRows) {
      if (up.id && !seenUserPackageIds.has(up.id)) {
        pendingPackageOrdersCount += 1;
      }
    }

    const paidTransactions = paymentRows.filter(
      (row) =>
        ['SUCCESS', 'CONFIRMED', 'PAID', 'COMPLETED'].includes(String(row.status ?? '').toUpperCase()) &&
        !isWalletInternalTransactionRow(row)
    );

    if (paidTransactions.length > 0) {
      for (const tx of paidTransactions) {
        const amount = Number(tx.actual_amount ?? tx.expected_amount ?? tx.amount ?? 0);
        if (isPackageTransactionRow(tx)) {
          packageRevenue += amount;
        } else {
          singleRevenue += amount;
        }
      }
    } else {
      // Dự phòng: tổng hợp từ đơn đặt lịch đã thanh toán nếu payment_transactions chưa có bản ghi
      const bookingRowsFallback = (bookingsRes.data as Array<{
        status: string;
        final_price: number;
        payment_method: string | null;
      }> | null) ?? [];
      for (const b of bookingRowsFallback) {
        if (['PENDING_MENTOR', 'CONFIRMED', 'COMPLETED'].includes(b.status)) {
          if (b.payment_method === 'WALLET') {
            continue;
          }
          if (b.payment_method === 'PACKAGE') {
            packageRevenue += Number(b.final_price ?? 0);
          } else {
            singleRevenue += Number(b.final_price ?? 0);
          }
        }
      }
    }

    // 2. Thống kê buổi học & tỷ lệ Mentor nhận lớp
    const bookingRows = (bookingsRes.data as Array<{
      status: string;
      final_price: number;
      payment_method: string | null;
    }> | null) ?? [];

    let completedBookings = 0;
    let cancelledOrExpiredBookings = 0;
    let confirmedBookings = 0;
    let pendingPaymentBookings = 0;
    let pendingMentorBookings = 0;
    let rejectedOrExpiredCount = 0;

    for (const b of bookingRows) {
      if (b.status === 'COMPLETED') completedBookings += 1;
      else if (b.status === 'CONFIRMED') confirmedBookings += 1;
      else if (b.status === 'PENDING_PAYMENT') pendingPaymentBookings += 1;
      else if (b.status === 'PENDING_MENTOR') pendingMentorBookings += 1;
      else if (b.status === 'REJECTED_OR_EXPIRED') {
        rejectedOrExpiredCount += 1;
        cancelledOrExpiredBookings += 1;
      } else if (b.status === 'CANCELLED') {
        cancelledOrExpiredBookings += 1;
      }
    }

    const mentorAcceptedCount = confirmedBookings + completedBookings;
    const mentorRespondedTotal = mentorAcceptedCount + rejectedOrExpiredCount;
    const mentorAcceptRate =
      mentorRespondedTotal > 0 ? Math.round((mentorAcceptedCount / mentorRespondedTotal) * 100) : null;

    // 3. Trạm tự học & Mini-Quiz 21h
    const studyRows = (studyRes.data as Array<Record<string, unknown>> | null) ?? [];
    const studyRoomTotalMinutes = studyRows.reduce((sum, row) => {
      const explicit = Number(row.duration_minutes ?? 0);
      if (explicit > 0) return sum + explicit;
      if (row.ended_at || Number(row.coins_earned ?? row.coins_awarded ?? 0) > 0) {
        return sum + 25;
      }
      return sum;
    }, 0);

    const quizRows = (quizRes.data as Array<{ id: string; user_id?: string | null }> | null) ?? [];
    const quizUniquePlayers = new Set(
      quizRows.map((r) => r.user_id).filter((id): id is string => Boolean(id))
    ).size;

    setStats({
      totalRevenue: singleRevenue + packageRevenue,
      singleRevenue,
      packageRevenue,
      completedBookings,
      cancelledOrExpiredBookings,
      confirmedBookings,
      pendingPaymentBookings,
      pendingPackageOrdersCount,
      pendingMentorBookings,
      mentorAcceptRate,
      mentorAcceptedCount,
      mentorRespondedTotal,
      studyRoomSessionsCount: studyRows.length,
      studyRoomTotalMinutes,
      quizAttemptsCount: quizRows.length,
      quizUniquePlayers,
      pendingMentorsCount: mentorsRes.count ?? 0,
      pendingTestimonialsCount: testimonialsRes.count ?? 0,
    });

    if (recentRes.data) {
      setRecentBookings(recentRes.data as unknown as RecentBookingRow[]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Tổng quan vận hành hệ thống</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Số liệu thực theo thời gian thực từ cơ sở dữ liệu KEMNHAUHOC.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-600' : ''}`} />
          <span>Làm mới số liệu</span>
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-900 text-sm flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
          <span className="text-sm">Đang tổng hợp chỉ số KPI...</span>
        </div>
      ) : (
        <>
          {/* 4 Thẻ KPI cốt lõi */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Tổng doanh thu</span>
                <Wallet className="w-4 h-4 text-sky-600" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {formatVND(stats.totalRevenue)}
              </p>
              <p className="mt-2 text-xs text-slate-600 tabular-nums">
                Mua lẻ: <strong className="font-mono text-slate-800">{formatVND(stats.singleRevenue)}</strong>
                {' · '}
                Gói học: <strong className="font-mono text-slate-800">{formatVND(stats.packageRevenue)}</strong>
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Buổi hoàn thành / Hủy</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {stats.completedBookings}{' '}
                <span className="text-slate-400 font-normal">/</span>{' '}
                <span className="text-red-700">{stats.cancelledOrExpiredBookings}</span>
              </p>
              <p className="mt-2 text-xs text-slate-600 tabular-nums">
                Đang sắp dạy: {stats.confirmedBookings} · Chờ QR: {stats.pendingPaymentBookings}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Tỷ lệ Mentor nhận lớp</span>
                <UserCheck className="w-4 h-4 text-sky-600" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {stats.mentorAcceptRate !== null ? `${stats.mentorAcceptRate}%` : '—'}
              </p>
              <p className="mt-2 text-xs text-slate-600 tabular-nums">
                {stats.mentorAcceptedCount}/{stats.mentorRespondedTotal} đơn đã phản hồi · Chờ 24h:{' '}
                {stats.pendingMentorBookings}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Trạm tự học & Mini-Quiz 21h</span>
                <Trophy className="w-4 h-4 text-amber-600" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {stats.studyRoomSessionsCount}{' '}
                <span className="text-sm font-sans font-semibold text-slate-500">lượt</span>
                <span className="text-slate-300 mx-1.5">/</span>
                {stats.quizUniquePlayers}{' '}
                <span className="text-sm font-sans font-semibold text-slate-500">người chơi</span>
              </p>
              <p className="mt-2 text-xs text-slate-600 tabular-nums flex items-center gap-1">
                <Moon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  {stats.studyRoomTotalMinutes} phút tự học · {stats.quizAttemptsCount} lượt nộp Quiz
                </span>
              </p>
            </div>
          </div>

          {/* Hàng đợi việc cần Admin xử lý ngay */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Link
              to="/admin/bookings"
              className={`border rounded-xl p-4 flex items-center justify-between transition-colors ${
                stats.pendingPaymentBookings > 0
                  ? 'bg-amber-50/50 border-amber-300 hover:border-amber-400'
                  : 'bg-white border-slate-200 hover:border-sky-400'
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-slate-600">Đơn buổi lẻ chờ duyệt QR</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-700">
                  {stats.pendingPaymentBookings} đơn
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </Link>

            <Link
              to="/admin/packages"
              className={`border rounded-xl p-4 flex items-center justify-between transition-colors ${
                stats.pendingPackageOrdersCount > 0
                  ? 'bg-amber-50/50 border-amber-300 hover:border-amber-400'
                  : 'bg-white border-slate-200 hover:border-sky-400'
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-slate-600">
                  Đơn mua Gói học chờ duyệt QR
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-indigo-700">
                  {stats.pendingPackageOrdersCount} đơn
                </p>
                <p className="mt-0.5 text-[11px] font-mono text-slate-500">Mã KNHG…</p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </Link>

            <Link
              to="/admin/mentors"
              className="bg-white border border-slate-200 hover:border-sky-400 rounded-xl p-4 flex items-center justify-between transition-colors"
            >
              <div>
                <p className="text-xs font-semibold text-slate-600">Hồ sơ Mentor chờ phê duyệt</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-sky-700">
                  {stats.pendingMentorsCount} hồ sơ
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </Link>

            <Link
              to="/admin/community"
              className="bg-white border border-slate-200 hover:border-sky-400 rounded-xl p-4 flex items-center justify-between transition-colors"
            >
              <div>
                <p className="text-xs font-semibold text-slate-600">Lời cảm ơn chờ duyệt</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
                  {stats.pendingTestimonialsCount} đánh giá
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </Link>
          </div>

          {/* Bảng đơn đặt lịch mới nhất */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Đơn đặt lịch gần đây nhất</h3>
              <Link
                to="/admin/bookings"
                className="text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
              >
                Xem toàn bộ đơn
              </Link>
            </div>

            {recentBookings.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Chưa có đơn đặt lịch nào trong hệ thống.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                      <th className="py-2.5 px-4 font-semibold">Mã đơn</th>
                      <th className="py-2.5 px-4 font-semibold">Bài học</th>
                      <th className="py-2.5 px-4 font-semibold">Ngày & Giờ</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Thanh toán</th>
                      <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentBookings.map((b) => {
                      const lesson = Array.isArray(b.lesson) ? b.lesson[0] : b.lesson;
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                            {b.booking_code}
                          </td>
                          <td className="py-2.5 px-4 text-slate-800 max-w-xs truncate">
                            {lesson?.title ?? 'Buổi học 1-1'}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600">
                            {b.booking_date} · {b.start_time.slice(0, 5)}
                          </td>
                          <td className="py-2.5 px-4 font-mono font-semibold tabular-nums text-right text-slate-900">
                            {formatVND(b.final_price)}
                          </td>
                          <td className="py-2.5 px-4 text-xs font-semibold text-slate-700">
                            {BOOKING_STATUS_LABELS[b.status] ?? b.status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
