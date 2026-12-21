import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  PackageCheck,
  QrCode,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createPackageOrder,
  fetchPackageOrders,
  fetchStudentActivePackages,
  type PackageOrderItem,
} from '../lib/packageOrders';
import { registerQrOverlayOpen } from '../lib/miniQuizBroadcast';
import { resolvePaymentQrUrl, useSiteSettings } from '../lib/siteSettings';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { formatVND, formatVietnameseDate } from '../lib/utils';
import type { ActiveUserPackage, CoursePackage, LinkedStudent } from '../types/database';

export function PackagesPage() {
  const { profile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();
  const isMentorAccount = profile?.role === 'MENTOR';

  const [packages, setPackages] = useState<CoursePackage[]>([]);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);

  // Active packages & pending orders for current user (or linked children if PARENT)
  const [linkedStudents, setLinkedStudents] = useState<LinkedStudent[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [activePackages, setActivePackages] = useState<ActiveUserPackage[]>([]);
  const [pendingOrders, setPendingOrders] = useState<PackageOrderItem[]>([]);

  // Checkout Modal
  const [selectedPkg, setSelectedPkg] = useState<CoursePackage | null>(null);
  const [activeOrder, setActiveOrder] = useState<PackageOrderItem | null>(null);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [checkingOrder, setCheckingOrder] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [qrImgError, setQrImgError] = useState(false);

  const isCheckoutModalOpen = Boolean(selectedPkg || activeOrder);
  useEffect(() => {
    if (!isCheckoutModalOpen) return;
    return registerQrOverlayOpen();
  }, [isCheckoutModalOpen]);

  // Load course_packages
  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    supabase
      .from('course_packages')
      .select(
        'id, code, name, description, total_sessions, original_price, sale_price, validity_days, is_featured, is_active, display_order'
      )
      .eq('is_active', true)
      .order('display_order', { ascending: true })
      .then(({ data, error: err }) => {
        if (err) {
          setError(err.message);
        } else if (data) {
          setPackages(data as CoursePackage[]);
        }
        setLoading(false);
      });
  }, []);

  // Load linked students if PARENT, otherwise target self
  useEffect(() => {
    if (!profile) {
      setLinkedStudents([]);
      setSelectedStudentId('');
      return;
    }

    if (profile.role === 'PARENT' && supabase) {
      supabase
        .from('guardian_links')
        .select('ward_id, ward:users!guardian_links_ward_id_fkey(id, full_name, email, coin_balance)')
        .eq('guardian_id', profile.id)
        .eq('link_type', 'STUDENT_PARENT')
        .eq('status', 'VERIFIED')
        .then(({ data }) => {
          const students: LinkedStudent[] = [];
          for (const row of ((data as unknown as Array<{
            ward: LinkedStudent | LinkedStudent[] | null;
          }>) ?? [])) {
            const w = Array.isArray(row.ward) ? row.ward[0] : row.ward;
            if (w) students.push(w);
          }
          setLinkedStudents(students);
          if (students.length > 0) {
            setSelectedStudentId(students[0].id);
          }
        });
    } else {
      setSelectedStudentId(profile.id);
    }
  }, [profile]);

  const loadUserPackageState = useCallback(async () => {
    if (!profile) {
      setActivePackages([]);
      setPendingOrders([]);
      return;
    }

    const targetIds =
      profile.role === 'PARENT'
        ? linkedStudents.map((s) => s.id)
        : [profile.id];

    if (targetIds.length === 0) {
      setActivePackages([]);
      setPendingOrders([]);
      return;
    }

    const [activeRes, ordersRes] = await Promise.all([
      fetchStudentActivePackages(selectedStudentId || targetIds[0]),
      fetchPackageOrders({ studentIds: targetIds, packagesList: packages }),
    ]);

    setActivePackages(activeRes);
    const visiblePending = ordersRes.orders.filter((o) => {
      if (o.status !== 'PENDING') return false;
      if (profile.role === 'PARENT') {
        // Phụ huynh chỉ thấy đơn do chính mình tạo hoặc đơn tự tạo của con mình (tránh lẫn đơn của phụ huynh khác)
        return o.buyer_id === profile.id || o.buyer_id === o.user_id;
      }
      return true;
    });
    setPendingOrders(visiblePending);
  }, [profile, linkedStudents, selectedStudentId, packages]);

  useEffect(() => {
    void loadUserPackageState();
  }, [loadUserPackageState]);

  // Realtime sync while checkout modal is open with a PENDING order
  useEffect(() => {
    const client = supabase;
    if (!client || !activeOrder || activeOrder.status !== 'PENDING' || !activeOrder.payment_transaction_id) {
      return;
    }

    const channel = client
      .channel(`pkg-order-${activeOrder.payment_transaction_id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'payment_transactions',
          filter: `id=eq.${activeOrder.payment_transaction_id}`,
        },
        (payload) => {
          const nextStatus = String(
            (payload.new as { status?: string } | null)?.status ?? ''
          ).toUpperCase();
          if (['SUCCESS', 'CONFIRMED', 'PAID', 'COMPLETED'].includes(nextStatus)) {
            setActiveOrder((prev) => (prev ? { ...prev, status: 'SUCCESS' } : prev));
            void loadUserPackageState();
          } else if (nextStatus === 'CANCELLED' || nextStatus === 'FAILED') {
            setActiveOrder((prev) => (prev ? { ...prev, status: 'CANCELLED' } : prev));
            void loadUserPackageState();
          }
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [activeOrder, loadUserPackageState]);

  const openCheckoutForPackage = (pkg: CoursePackage) => {
    setSelectedPkg(pkg);
    setActiveOrder(null);
    setOrderError(null);
    setQrImgError(false);
  };

  const openExistingPendingOrder = (order: PackageOrderItem) => {
    const matchingPkg = packages.find((p) => p.id === order.package_id) ?? null;
    setSelectedPkg(matchingPkg);
    setActiveOrder(order);
    setOrderError(null);
    setQrImgError(false);
  };

  const handleCreateOrder = async () => {
    if (!profile || !selectedPkg) return;

    const targetStudentId =
      profile.role === 'PARENT' ? selectedStudentId : profile.id;

    if (!targetStudentId) {
      setOrderError('Vui lòng liên kết tài khoản Học sinh (con) tại Cổng Phụ huynh trước khi mua gói.');
      return;
    }

    setCreatingOrder(true);
    setOrderError(null);

    const res = await createPackageOrder({
      buyerId: profile.id,
      recipientStudentId: targetStudentId,
      pkg: selectedPkg,
    });

    setCreatingOrder(false);
    if (res.error || !res.order) {
      setOrderError(res.error ?? 'Không thể tạo đơn mua gói học.');
      return;
    }

    const recipientStudent =
      profile.role === 'PARENT'
        ? linkedStudents.find((s) => s.id === targetStudentId)
        : null;

    setActiveOrder({
      ...res.order,
      student_name: recipientStudent?.full_name ?? profile.full_name,
      student_email: recipientStudent?.email ?? profile.email,
      buyer_name: profile.full_name,
      buyer_email: profile.email,
    });
    void loadUserPackageState();
  };

  const handleCheckOrderStatus = async () => {
    if (!supabase || !activeOrder?.payment_transaction_id) return;
    setCheckingOrder(true);
    const { data } = await supabase
      .from('payment_transactions')
      .select('status')
      .eq('id', activeOrder.payment_transaction_id)
      .maybeSingle();

    const nextStatus = String((data as { status?: string } | null)?.status ?? '').toUpperCase();
    if (['SUCCESS', 'CONFIRMED', 'PAID', 'COMPLETED'].includes(nextStatus)) {
      setActiveOrder((prev) => (prev ? { ...prev, status: 'SUCCESS' } : prev));
      await loadUserPackageState();
    } else if (nextStatus === 'CANCELLED' || nextStatus === 'FAILED') {
      setActiveOrder((prev) => (prev ? { ...prev, status: 'CANCELLED' } : prev));
      await loadUserPackageState();
    }
    setCheckingOrder(false);
  };

  const handleCopy = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(label);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      setCopiedField(null);
    }
  };

  const totalRemainingSessions = activePackages.reduce(
    (sum, item) => sum + item.remaining_sessions,
    0
  );

  const resolvedCheckoutQr = activeOrder
    ? resolvePaymentQrUrl(siteSettings, {
        amount: activeOrder.amount,
        transferCode: activeOrder.transfer_code,
        packageId: activeOrder.package_id,
      })
    : null;
  const checkoutQrUrl = resolvedCheckoutQr?.url ?? '';
  const isStaticCheckoutQr =
    resolvedCheckoutQr !== null && resolvedCheckoutQr.source !== 'VIETQR_DYNAMIC';

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-12 space-y-8">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold text-sky-700">Tiết kiệm chi phí học dài hạn</p>
        <h1 className="mt-1.5 text-3xl font-extrabold tracking-tight text-slate-900">
          Gói học tiết kiệm 5, 10 và 20 buổi
        </h1>
        <p className="mt-3 text-base text-slate-600 leading-relaxed">
          Trừ trực tiếp 1 lượt học khi đặt lịch 1-1 và tự động hoàn lượt nếu hủy hợp lệ hoặc Mentor
          từ chối. Quét mã VietQR để mua gói nhanh, Admin kích hoạt trực tiếp vào tài khoản học sinh.
        </p>
      </div>

      {/* Ghi chú dành cho tài khoản Mentor khi mua Gói học */}
      {isMentorAccount && (
        <div
          role="status"
          className="rounded-2xl border border-sky-200 bg-sky-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-sky-950"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Mentor có thể mua Gói học cho các môn/bài học không đăng ký dạy</p>
              <p className="text-xs text-sky-900 mt-0.5 leading-relaxed">
                Bạn có thể mua gói và trừ lượt khi đặt lịch học 1-1 ở những môn học hoặc bài học mà
                bạn chưa đăng ký dạy. Hệ thống sẽ tự động chặn nếu bạn chọn nhầm bài học mình đang
                đăng ký dạy.
              </p>
            </div>
          </div>
          <Link
            to="/lessons"
            className="inline-flex items-center justify-center px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Xem danh sách Bài học
          </Link>
        </div>
      )}

      {/* Logged-in user's active package balance & pending QR orders */}
      {profile && (totalRemainingSessions > 0 || pendingOrders.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {totalRemainingSessions > 0 && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-5 flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                  <PackageCheck className="w-4 h-4" />
                  <span>Gói học đang hoạt động</span>
                </p>
                <p className="text-2xl font-extrabold text-emerald-950 tabular-nums">
                  Còn {totalRemainingSessions} lượt học
                </p>
                <div className="space-y-0.5 text-xs text-emerald-800">
                  {activePackages.map((ap) => (
                    <p key={ap.id}>
                      · {ap.package_name}: <strong>{ap.remaining_sessions}/{ap.total_sessions}</strong> lượt
                      {ap.expires_at ? ` (HSD: ${formatVietnameseDate(ap.expires_at)})` : ''}
                    </p>
                  ))}
                </div>
              </div>
              <Link
                to="/lessons"
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
              >
                Đặt lịch ngay
              </Link>
            </div>
          )}

          {pendingOrders.length > 0 && (
            <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900">
                  <Clock className="w-4 h-4 text-amber-600" />
                  <span>Đơn mua gói đang chờ thanh toán QR ({pendingOrders.length})</span>
                </p>
              </div>
              <div className="space-y-2">
                {pendingOrders.slice(0, 3).map((ord) => (
                  <div
                    key={ord.id}
                    className="bg-white border border-amber-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {ord.package_name} ({ord.total_sessions} buổi)
                      </p>
                      <p className="text-[11px] text-slate-600 font-mono">
                        {ord.transfer_code} · {formatVND(ord.amount)}
                      </p>
                      {(ord.student_name || (ord.buyer_id !== ord.user_id && ord.buyer_name)) && (
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          Học sinh: <strong className="text-slate-700">{ord.student_name ?? 'Học sinh'}</strong>
                          {ord.buyer_id !== ord.user_id && ord.buyer_name
                            ? ` · PH: ${ord.buyer_name}`
                            : ''}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openExistingPendingOrder(ord)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>Mở mã QR</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm flex items-center gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-72 rounded-2xl bg-white border border-slate-200 animate-pulse"
            />
          ))}
        </div>
      ) : packages.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
          Hiện chưa có gói học nào khả dụng. Vui lòng quay lại sau ít phút.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {packages.map((pkg) => {
            const perSession = Math.round(pkg.sale_price / pkg.total_sessions);
            const saved = pkg.original_price - pkg.sale_price;

            return (
              <article
                key={pkg.id}
                className={`rounded-2xl p-6 sm:p-7 flex flex-col justify-between transition-all duration-200 hover:-translate-y-0.5 ${
                  pkg.is_featured
                    ? 'bg-gradient-to-b from-sky-50/70 to-white border-2 border-sky-600 shadow-md shadow-sky-900/10'
                    : 'bg-white border border-slate-200 hover:border-sky-300 hover:shadow-md hover:shadow-sky-900/5'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-500">
                      {pkg.total_sessions} BUỔI · {pkg.validity_days} NGÀY
                    </span>
                    {pkg.is_featured && (
                      <span className="font-semibold text-sky-700">Phổ biến nhất</span>
                    )}
                  </div>

                  <h2 className="mt-2.5 text-xl font-bold text-slate-900">{pkg.name}</h2>
                  {pkg.description && (
                    <p className="mt-2 text-sm text-slate-600 leading-relaxed">{pkg.description}</p>
                  )}

                  <div className="mt-6 pt-5 border-t border-slate-100">
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-mono text-3xl font-bold tabular-nums text-slate-900">
                        {formatVND(pkg.sale_price)}
                      </span>
                      {saved > 0 && (
                        <span className="font-mono text-sm line-through tabular-nums text-slate-400">
                          {formatVND(pkg.original_price)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs text-emerald-700 font-medium tabular-nums">
                      Chỉ {formatVND(perSession)}/buổi
                      {saved > 0 ? ` · Tiết kiệm ${formatVND(saved)}` : ''}
                    </p>
                  </div>

                  <ul className="mt-5 space-y-2 text-sm text-slate-600">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Đặt lịch thẳng sang trạng thái chờ Mentor</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Tự động hoàn lượt nếu hủy hợp lệ hoặc Mentor từ chối</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Phụ huynh có thể mua hộ trực tiếp cho con</span>
                    </li>
                  </ul>
                </div>

                <div className="mt-7">
                  {profile ? (
                    <button
                      type="button"
                      onClick={() => openCheckoutForPackage(pkg)}
                      className={`w-full inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                        pkg.is_featured
                          ? 'bg-sky-600 hover:bg-sky-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Mua gói này qua QR</span>
                    </button>
                  ) : (
                    <Link
                      to="/login?redirect=/packages"
                      className={`w-full inline-flex items-center justify-center min-h-11 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                        pkg.is_featured
                          ? 'bg-sky-600 hover:bg-sky-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      Đăng nhập để mua gói
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Package Purchase QR Modal */}
      {(selectedPkg || activeOrder) && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !creatingOrder && (setSelectedPkg(null), setActiveOrder(null))}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-sky-700">Thanh toán Gói học tiết kiệm</p>
                <h3 className="mt-0.5 text-lg font-extrabold text-slate-900">
                  {activeOrder?.package_name ?? selectedPkg?.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeOrder?.total_sessions ?? selectedPkg?.total_sessions} buổi · Hạn dùng{' '}
                  {activeOrder?.validity_days ?? selectedPkg?.validity_days} ngày
                </p>
              </div>
              <button
                type="button"
                onClick={() => !creatingOrder && (setSelectedPkg(null), setActiveOrder(null))}
                className="p-1 text-slate-400 hover:text-slate-600"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {orderError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{orderError}</span>
              </div>
            )}

            {/* Step 1: Confirm recipient before creating order */}
            {!activeOrder && selectedPkg ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-slate-500">Tổng thanh toán</p>
                    <p className="text-2xl font-extrabold font-mono text-slate-900 tabular-nums">
                      {formatVND(selectedPkg.sale_price)}
                    </p>
                  </div>
                  <div className="text-right text-xs text-emerald-700 font-semibold">
                    <p>{selectedPkg.total_sessions} buổi kèm 1-1</p>
                    <p className="text-slate-500 font-normal">
                      ({formatVND(Math.round(selectedPkg.sale_price / selectedPkg.total_sessions))}/buổi)
                    </p>
                  </div>
                </div>

                {profile?.role === 'PARENT' && (
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700">
                      Chọn tài khoản Học sinh (con) nhận lượt học
                    </label>
                    {linkedStudents.length === 0 ? (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 space-y-2">
                        <p className="flex items-center gap-1.5 font-semibold">
                          <Users className="w-4 h-4 text-amber-600" />
                          <span>Bạn chưa liên kết tài khoản con nào</span>
                        </p>
                        <p>
                          Vui lòng vào Cổng Phụ huynh để nhập Email tài khoản Học sinh của con trước
                          khi mua gói hộ con.
                        </p>
                        <Link
                          to="/parent"
                          className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                        >
                          Đi tới Cổng Phụ huynh để liên kết
                        </Link>
                      </div>
                    ) : (
                      <select
                        value={selectedStudentId}
                        onChange={(e) => setSelectedStudentId(e.target.value)}
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:border-sky-600"
                      >
                        {linkedStudents.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.full_name} ({st.email})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setSelectedPkg(null)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={
                      creatingOrder ||
                      (profile?.role === 'PARENT' && linkedStudents.length === 0)
                    }
                    onClick={() => void handleCreateOrder()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {creatingOrder ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Đang tạo mã QR...</span>
                      </>
                    ) : (
                      <>
                        <QrCode className="w-4 h-4" />
                        <span>Tạo đơn & Hiện mã QR thanh toán</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : activeOrder?.status === 'SUCCESS' ? (
              /* Order Approved! */
              <div className="py-4 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 inline-flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h4 className="text-lg font-extrabold text-slate-900">
                  Gói học đã được kích hoạt thành công!
                </h4>
                <p className="text-sm text-slate-600">
                  Đã cộng <strong>{activeOrder.total_sessions} lượt học</strong> vào tài khoản. Bạn
                  có thể chọn thanh toán bằng Gói học ngay ở Bước 3 khi đặt lịch.
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                  <Link
                    to="/lessons"
                    className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                  >
                    Đặt lịch học ngay
                  </Link>
                  <Link
                    to="/my-schedule"
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold"
                  >
                    Xem Lịch học của tôi
                  </Link>
                </div>
              </div>
            ) : activeOrder?.status === 'CANCELLED' ? (
              <div className="py-4 text-center space-y-3">
                <p className="text-sm font-semibold text-red-700">
                  Đơn mua gói {activeOrder.transfer_code} đã bị hủy.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveOrder(null);
                    setSelectedPkg(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                >
                  Đóng
                </button>
              </div>
            ) : (
              /* Step 2: Live VietQR Payment Screen */
              activeOrder && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold">Chờ chuyển khoản & Admin duyệt kích hoạt gói</p>
                      <p className="mt-0.5 text-amber-900">
                        {isStaticCheckoutQr ? (
                          <>
                            Ảnh QR tĩnh không tự điền số tiền và nội dung — sau khi quét, vui lòng
                            nhập chính xác số tiền{' '}
                            <strong className="font-mono">{formatVND(activeOrder.amount)}</strong>{' '}
                            và nội dung chuyển khoản{' '}
                            <strong className="font-mono">{activeOrder.transfer_code}</strong>. Ngay
                            khi Admin duyệt, lượt học sẽ cộng tự động vào tài khoản.
                          </>
                        ) : (
                          <>
                            Quét mã VietQR bên dưới để điền sẵn số tiền và nội dung{' '}
                            <strong className="font-mono">{activeOrder.transfer_code}</strong> (giữ
                            nguyên không sửa). Ngay khi Admin duyệt, lượt học sẽ cộng tự động vào
                            tài khoản.
                          </>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={checkingOrder}
                      onClick={() => void handleCheckOrderStatus()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingOrder ? 'animate-spin' : ''}`} />
                      <span>Kiểm tra</span>
                    </button>
                  </div>

                  {(activeOrder.student_name || activeOrder.buyer_name) && (
                    <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>
                        Học sinh nhận gói:{' '}
                        <strong className="text-slate-900">
                          {activeOrder.student_name ?? 'Học sinh'}
                        </strong>
                      </span>
                      {activeOrder.buyer_id !== activeOrder.user_id && activeOrder.buyer_name && (
                        <span>
                          Phụ huynh thanh toán:{' '}
                          <strong className="text-sky-800">{activeOrder.buyer_name}</strong>
                        </span>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col items-center justify-center">
                      {!qrImgError ? (
                        <img
                          key={checkoutQrUrl}
                          src={checkoutQrUrl}
                          alt={`Mã QR thanh toán gói ${activeOrder.package_name}`}
                          referrerPolicy="no-referrer"
                          onError={() => setQrImgError(true)}
                          className="w-52 h-52 object-contain rounded-xl bg-white p-2 border border-slate-100"
                        />
                      ) : (
                        <div className="w-52 h-52 flex flex-col items-center justify-center text-center text-xs text-slate-500 p-4 bg-white rounded-xl border border-slate-200">
                          <QrCode className="w-8 h-8 text-slate-400 mb-2" />
                          <span>Không tải được ảnh QR. Vui lòng chuyển khoản thủ công theo thông tin bên cạnh.</span>
                        </div>
                      )}
                      {isStaticCheckoutQr ? (
                        <p className="mt-2.5 w-full rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-center text-amber-900 leading-relaxed">
                          <strong>Ảnh QR tĩnh:</strong> Vui lòng nhập tay đúng số tiền{' '}
                          <strong className="font-mono">{formatVND(activeOrder.amount)}</strong> và
                          mã <strong className="font-mono">{activeOrder.transfer_code}</strong>.
                        </p>
                      ) : (
                        <p className="mt-2 text-[11px] text-center text-slate-500">
                          Quét bằng ứng dụng ngân hàng (VietQR tự điền sẵn số tiền & nội dung)
                        </p>
                      )}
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
                          <p className="font-mono font-bold text-slate-900 text-sm">
                            {siteSettings.accountNo}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopy('acc', siteSettings.accountNo)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedField === 'acc' ? 'Đã chép' : 'Chép'}</span>
                        </button>
                      </div>

                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-slate-500">Số tiền cần chuyển</p>
                          <p className="font-mono font-bold text-sky-700 text-sm">
                            {formatVND(activeOrder.amount)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopy('amt', String(activeOrder.amount))}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedField === 'amt' ? 'Đã chép' : 'Chép'}</span>
                        </button>
                      </div>

                      <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-sky-800 font-semibold">Nội dung chuyển khoản</p>
                          <p className="font-mono font-extrabold text-sky-950 text-sm">
                            {activeOrder.transfer_code}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopy('code', activeOrder.transfer_code)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedField === 'code' ? 'Đã chép' : 'Chép mã'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </main>
  );
}
