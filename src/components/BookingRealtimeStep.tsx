import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  MailCheck,
  QrCode,
  RefreshCw,
  RotateCcw,
  Video,
} from 'lucide-react';
import { registerQrOverlayOpen } from '../lib/miniQuizBroadcast';
import { resolvePaymentQrUrl, useSiteSettings } from '../lib/siteSettings';
import { supabase } from '../lib/supabase';
import { formatVND } from '../lib/utils';
import { formatCountdown } from '../lib/vietqr';
import type { BookingSummary, CreateBookingResult } from '../types/database';

interface BookingRealtimeStepProps {
  initialBooking: CreateBookingResult;
  mentorName: string;
  studentName?: string;
  buyerName?: string;
  onBookAnother: () => void;
}

interface LiveBookingState {
  status: BookingSummary['status'];
  payment_deadline_at: string | null;
  mentor_deadline_at: string | null;
  meeting_url: string | null;
  meeting_platform: 'ZOOM' | 'GOOGLE_MEET' | null;
  cancel_reason: string | null;
}

export function BookingRealtimeStep({
  initialBooking,
  mentorName,
  studentName,
  buyerName,
  onBookAnother,
}: BookingRealtimeStepProps) {
  const [liveState, setLiveState] = useState<LiveBookingState>({
    status: initialBooking.status,
    payment_deadline_at: initialBooking.payment_deadline_at,
    mentor_deadline_at: initialBooking.mentor_deadline_at,
    meeting_url: initialBooking.meeting_url ?? null,
    meeting_platform: initialBooking.meeting_platform ?? null,
    cancel_reason: null,
  });

  const { settings: siteSettings } = useSiteSettings();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [qrImageError, setQrImageError] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Đồng hồ đếm ngược 1 giây/lần cho mốc 24 giờ giữ chỗ / phản hồi Mentor
  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  // Tạm ẩn hộp mời Mini-Quiz 21h khi màn hình đang hiển thị mã QR chờ chuyển khoản
  useEffect(() => {
    if (liveState.status !== 'PENDING_PAYMENT') return;
    return registerQrOverlayOpen();
  }, [liveState.status]);

  // Làm mới thủ công / đồng bộ tức thì từ bảng bookings
  const syncLatestBooking = useCallback(async () => {
    if (!supabase) return;
    setSyncing(true);
    const { data } = await supabase
      .from('bookings')
      .select('status, payment_deadline_at, mentor_deadline_at, meeting_url, meeting_platform, cancel_reason')
      .eq('id', initialBooking.booking_id)
      .maybeSingle();

    if (data) {
      setLiveState({
        status: data.status as BookingSummary['status'],
        payment_deadline_at: data.payment_deadline_at as string | null,
        mentor_deadline_at: data.mentor_deadline_at as string | null,
        meeting_url: data.meeting_url as string | null,
        meeting_platform: data.meeting_platform as 'ZOOM' | 'GOOGLE_MEET' | null,
        cancel_reason: (data.cancel_reason as string | null) ?? null,
      });
    }
    setSyncing(false);
  }, [initialBooking.booking_id]);

  // Đăng ký Supabase Realtime (Postgres Changes) lắng nghe thay đổi trạng thái theo booking id
  useEffect(() => {
    const client = supabase;
    if (!client) return;

    const channel = client
      .channel(`booking-status-${initialBooking.booking_id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'bookings',
          filter: `id=eq.${initialBooking.booking_id}`,
        },
        (payload) => {
          const next = payload.new as Partial<LiveBookingState>;
          setLiveState((prev) => ({
            status: (next.status as BookingSummary['status']) ?? prev.status,
            payment_deadline_at:
              next.payment_deadline_at !== undefined
                ? next.payment_deadline_at
                : prev.payment_deadline_at,
            mentor_deadline_at:
              next.mentor_deadline_at !== undefined
                ? next.mentor_deadline_at
                : prev.mentor_deadline_at,
            meeting_url: next.meeting_url !== undefined ? next.meeting_url : prev.meeting_url,
            meeting_platform:
              next.meeting_platform !== undefined ? next.meeting_platform : prev.meeting_platform,
            cancel_reason:
              next.cancel_reason !== undefined ? next.cancel_reason : prev.cancel_reason,
          }));
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [initialBooking.booking_id]);

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Fallback nhẹ nếu trình duyệt chặn clipboard trong iframe
      setCopiedField(null);
    }
  };

  const activeDeadlineIso =
    liveState.status === 'PENDING_PAYMENT'
      ? liveState.payment_deadline_at
      : liveState.status === 'PENDING_MENTOR'
        ? liveState.mentor_deadline_at
        : null;

  const remainingMs = activeDeadlineIso
    ? Math.max(0, new Date(activeDeadlineIso).getTime() - nowMs)
    : 0;

  const resolvedQr = resolvePaymentQrUrl(siteSettings, {
    amount: initialBooking.final_price,
    transferCode: initialBooking.transfer_code,
  });
  const qrUrl = resolvedQr.url;
  const isStaticQr = resolvedQr.source !== 'VIETQR_DYNAMIC';
  const startLabel = initialBooking.start_time.slice(0, 5);
  const endLabel = initialBooking.end_time.slice(0, 5);

  return (
    <div className="space-y-6">
      {/* Header tóm tắt đơn & nút đồng bộ trạng thái */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div>
          <p className="text-xs text-slate-500">
            Mã đơn:{' '}
            <span className="font-mono font-bold text-slate-900">{initialBooking.booking_code}</span>
            {' · '}
            <span className="tabular-nums">
              {initialBooking.booking_date} ({startLabel}–{endLabel})
            </span>
          </p>
          <h3 className="mt-1 text-lg font-bold text-slate-900">
            {initialBooking.lesson_title}
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Mentor: <strong className="text-slate-800">{mentorName}</strong>
            {studentName ? (
              <>
                {' · '}Học sinh: <strong className="text-slate-800">{studentName}</strong>
              </>
            ) : null}
            {buyerName ? (
              <>
                {' · '}Phụ huynh đặt hộ: <strong className="text-sky-700">{buyerName}</strong>
              </>
            ) : null}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void syncLatestBooking()}
          disabled={syncing}
          className="inline-flex items-center justify-center gap-1.5 min-h-10 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-sky-600' : ''}`} />
          <span>{syncing ? 'Đang cập nhật...' : 'Kiểm tra trạng thái'}</span>
        </button>
      </div>

      {/* TRẠNG THÁI 1: CHỜ THANH TOÁN QR (PENDING_PAYMENT) */}
      {liveState.status === 'PENDING_PAYMENT' && (
        <div className="space-y-5">
          <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-sm text-amber-950">
                <p className="font-bold">
                  {isStaticQr
                    ? 'Đang giữ chỗ Mentor — Chờ chuyển khoản qua mã QR'
                    : 'Đang giữ chỗ Mentor — Chờ chuyển khoản VietQR'}
                </p>
                <p className="text-xs text-amber-900/90 mt-0.5">
                  {isStaticQr
                    ? `Lưu ý: Ảnh QR tĩnh không tự điền số tiền và nội dung. Sau khi quét, vui lòng nhập chính xác số tiền ${formatVND(initialBooking.final_price)} và nội dung ${initialBooking.transfer_code}. Ngay khi Admin xác nhận, màn hình sẽ tự động chuyển sang “Chờ Mentor xác nhận”.`
                    : 'Ngay khi Admin xác nhận đã nhận tiền, màn hình này sẽ tự động chuyển sang “Chờ Mentor xác nhận” không cần tải lại trang.'}
                </p>
              </div>
            </div>
            {activeDeadlineIso && (
              <div className="sm:text-right shrink-0">
                <p className="text-[11px] font-medium text-amber-800">Thời hạn giữ slot còn lại</p>
                <p className="font-mono text-xl font-bold tabular-nums text-amber-950">
                  {formatCountdown(remainingMs)}
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Ảnh mã QR thanh toán */}
            <div className="md:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center">
              {qrImageError ? (
                <div className="w-full aspect-square max-w-[240px] rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center p-4 text-center text-slate-500">
                  <QrCode className="w-10 h-10 text-slate-400 mb-2" />
                  <p className="text-xs">
                    Không tải được ảnh QR. Vui lòng chuyển khoản thủ công theo thông tin bên cạnh.
                  </p>
                </div>
              ) : (
                <img
                  key={qrUrl}
                  src={qrUrl}
                  alt={`Mã QR thanh toán ${formatVND(initialBooking.final_price)} nội dung ${initialBooking.transfer_code}`}
                  referrerPolicy="no-referrer"
                  onError={() => setQrImageError(true)}
                  className="w-full max-w-[260px] h-auto rounded-lg bg-white border border-slate-200"
                />
              )}
              {isStaticQr ? (
                <p className="mt-3 w-full rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-center text-amber-900 leading-relaxed">
                  <strong>Ảnh QR tĩnh:</strong> Không tự điền sẵn số tiền & nội dung. Hãy nhập chính xác số tiền{' '}
                  <strong className="font-mono">{formatVND(initialBooking.final_price)}</strong> và mã{' '}
                  <strong className="font-mono">{initialBooking.transfer_code}</strong>.
                </p>
              ) : (
                <p className="mt-3 text-xs text-center text-slate-600">
                  Mở ứng dụng ngân hàng bất kỳ và quét mã VietQR để điền sẵn số tiền & nội dung.
                </p>
              )}
            </div>

            {/* Thông tin chuyển khoản chi tiết + nút Copy */}
            <div className="md:col-span-7 space-y-3">
              <div className="p-4 rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 text-sm">
                <div className="pb-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Ngân hàng</span>
                  <span className="font-semibold text-slate-900 text-right">{siteSettings.bankLabel}</span>
                </div>

                <div className="py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Số tài khoản</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold tabular-nums text-slate-900">
                      {siteSettings.accountNo}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('account', siteSettings.accountNo)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
                    >
                      {copiedField === 'account' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Chép</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Chủ tài khoản</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {siteSettings.accountName}
                  </span>
                </div>

                <div className="py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Số tiền chính xác</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold tabular-nums text-sky-700">
                      {formatVND(initialBooking.final_price)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('amount', String(initialBooking.final_price))}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
                    >
                      {copiedField === 'amount' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Chép</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Nội dung chuyển khoản</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-extrabold text-slate-900 bg-sky-50 px-2.5 py-1 rounded-md border border-sky-200">
                      {initialBooking.transfer_code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('code', initialBooking.transfer_code)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-xs font-semibold text-white"
                    >
                      {copiedField === 'code' ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Chép mã</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-500 leading-relaxed">
                Lưu ý: {siteSettings.paymentNote} (Mã đơn:{' '}
                <strong className="font-mono text-slate-700">{initialBooking.transfer_code}</strong>)
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TRẠNG THÁI 2: ĐÃ THANH TOÁN / TRỪ GÓI -> CHỜ MENTOR XÁC NHẬN (PENDING_MENTOR) */}
      {liveState.status === 'PENDING_MENTOR' && (
        <div className="p-6 rounded-2xl border border-sky-200 bg-sky-50/70 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <MailCheck className="w-6 h-6 text-sky-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-base font-bold text-slate-900">
                  Chờ Mentor xác nhận buổi học
                </h4>
                <p className="mt-1 text-sm text-slate-700 leading-relaxed">
                  {initialBooking.payment_method === 'PACKAGE'
                    ? 'Đã trừ 1 lượt từ Gói học tiết kiệm thành công. '
                    : initialBooking.payment_method === 'WALLET'
                      ? `Đã thanh toán ${formatVND(initialBooking.final_price)} từ Ví nội bộ thành công. `
                      : 'Admin đã xác nhận thanh toán thành công! '}
                  Hệ thống đã gửi Email xác nhận 1 chạm tới Mentor <strong className="font-semibold">{mentorName}</strong>. Ngay khi Mentor bấm nhận lớp, link phòng học Zoom/Google Meet sẽ xuất hiện tại đây tự động.
                </p>
              </div>
            </div>

            {activeDeadlineIso && (
              <div className="sm:text-right shrink-0 bg-white border border-sky-200 rounded-xl px-4 py-2.5">
                <p className="text-[11px] font-medium text-slate-500">Hạn Mentor phản hồi</p>
                <p className="font-mono text-lg font-bold tabular-nums text-sky-700">
                  {formatCountdown(remainingMs)}
                </p>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-sky-200/70 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <span>Nếu Mentor từ chối hoặc quá 24 giờ không phản hồi, lượt gói/tiền sẽ tự động hoàn lại.</span>
            <Link
              to="/my-schedule"
              className="font-semibold text-sky-700 hover:text-sky-800 underline underline-offset-4"
            >
              Xem trong Lịch học của tôi
            </Link>
          </div>
        </div>
      )}

      {/* TRẠNG THÁI 3: MENTOR ĐÃ NHẬN LỚP (CONFIRMED) -> HIỆN LINK ZOOM / GOOGLE MEET */}
      {liveState.status === 'CONFIRMED' && (
        <div className="p-6 rounded-2xl border border-emerald-200 bg-emerald-50/80 space-y-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-lg font-bold text-emerald-950">
                Buổi học đã được xác nhận!
              </h4>
              <p className="mt-1 text-sm text-emerald-900 leading-relaxed">
                Mentor <strong className="font-semibold">{mentorName}</strong> đã nhận lịch học vào ngày{' '}
                <strong className="font-mono tabular-nums">{initialBooking.booking_date}</strong> khung giờ{' '}
                <strong className="font-mono tabular-nums">
                  {startLabel}–{endLabel}
                </strong>
                . Hệ thống cũng sẽ gửi email nhắc lịch trước giờ học 15 phút.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {liveState.meeting_url ? (
              <a
                href={liveState.meeting_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors"
              >
                <Video className="w-4 h-4" />
                <span>
                  Mở phòng học {liveState.meeting_platform === 'ZOOM' ? 'Zoom' : 'Google Meet'}
                </span>
                <ExternalLink className="w-4 h-4" />
              </a>
            ) : (
              <div className="p-3 rounded-lg bg-white border border-emerald-200 text-xs text-emerald-900">
                Mentor đang cập nhật đường dẫn phòng học. Link Zoom/Google Meet sẽ hiển thị trong mục Lịch học của tôi trước giờ học.
              </div>
            )}

            <Link
              to="/my-schedule"
              className="inline-flex items-center justify-center min-h-11 px-4 py-2.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900 text-sm font-semibold transition-colors"
            >
              Đi tới Lịch học của tôi
            </Link>
          </div>
        </div>
      )}

      {/* TRẠNG THÁI 4: ĐÃ HOÀN THÀNH (COMPLETED) */}
      {liveState.status === 'COMPLETED' && (
        <div className="p-6 rounded-2xl border border-emerald-200 bg-emerald-50 space-y-3">
          <div className="flex items-center gap-2.5 text-emerald-900 font-bold">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span>Buổi học đã hoàn thành</span>
          </div>
          <p className="text-sm text-emerald-900">
            Bạn có thể vào Lịch học của tôi để gửi đánh giá sao và lời cảm ơn tới Mentor {mentorName}.
          </p>
          <Link
            to="/my-schedule"
            className="inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold"
          >
            Xem Lịch học của tôi
          </Link>
        </div>
      )}

      {/* TRẠNG THÁI 5: TỪ CHỐI / QUÁ HẠN / HỦY */}
      {(liveState.status === 'REJECTED_OR_EXPIRED' || liveState.status === 'CANCELLED') && (
        <div className="p-6 rounded-2xl border border-red-200 bg-red-50 space-y-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="text-sm text-red-900">
              <p className="font-bold">
                {liveState.status === 'REJECTED_OR_EXPIRED'
                  ? 'Mentor đã từ chối hoặc quá hạn phản hồi 24 giờ'
                  : 'Đơn đặt lịch đã bị hủy'}
              </p>
              {liveState.cancel_reason && (
                <p className="mt-1.5 rounded-lg bg-white/80 border border-red-200 px-3 py-2 text-xs text-red-900">
                  <strong>Lý do:</strong> {liveState.cancel_reason}
                </p>
              )}
              <p className="mt-1.5 text-xs leading-relaxed text-red-800">
                Slot lịch đã được giải phóng. Nếu bạn đã trừ lượt gói, đã thanh toán (QR hoặc Ví nội bộ), đổi {siteSettings.coinExchangeCoinsRequired} xu hoặc dùng mã Voucher, hệ thống tự động hoàn lại vào tài khoản của bạn.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onBookAnother}
            className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Chọn Mentor hoặc khung giờ khác</span>
          </button>
        </div>
      )}

      {/* Footer điều hướng phụ */}
      <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
        <button
          type="button"
          onClick={onBookAnother}
          className="font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
        >
          Đặt thêm buổi học mới
        </button>
        <Link to="/my-schedule" className="font-semibold text-sky-700 hover:text-sky-800">
          Quản lý tất cả đơn trong Lịch học của tôi →
        </Link>
      </div>
    </div>
  );
}
