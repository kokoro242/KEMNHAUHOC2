import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  CreditCard,
  Edit3,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Save,
  Shuffle,
  Ticket,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  approvePackageOrder,
  fetchPackageOrders,
  rejectPackageOrder,
  type PackageOrderItem,
} from '../../lib/packageOrders';
import { saveCoinExchangeSettings, useSiteSettings } from '../../lib/siteSettings';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import { formatVND, formatVietnameseDate } from '../../lib/utils';
import type { CoursePackage } from '../../types/database';

interface VoucherRow {
  id: string;
  code: string;
  title: string | null;
  source: 'ADMIN_BULK' | 'PROMO_CAMPAIGN';
  discount_amount: number;
  max_uses: number | null;
  used_count: number;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
}

const VOUCHER_SOURCE_LABELS: Record<VoucherRow['source'], string> = {
  ADMIN_BULK: 'Admin phát hành hàng loạt (ADMIN_BULK)',
  PROMO_CAMPAIGN: 'Chiến dịch khuyến mãi (PROMO_CAMPAIGN)',
};

export function AdminPackagesVouchersSection() {
  const { profile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const PACKAGE_ORDERS_PAGE_SIZE = 30;
  const [packages, setPackages] = useState<CoursePackage[]>([]);
  const packagesRef = useRef<CoursePackage[]>([]);
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [packageOrders, setPackageOrders] = useState<PackageOrderItem[]>([]);
  const [orderFilter, setOrderFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const orderFilterRef = useRef<'PENDING' | 'ALL'>('PENDING');
  const [ordersTotalCount, setOrdersTotalCount] = useState(0);
  const [pendingOrdersTotalCount, setPendingOrdersTotalCount] = useState(0);
  const [allOrdersTotalCount, setAllOrdersTotalCount] = useState(0);
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [actingOrderId, setActingOrderId] = useState<string | null>(null);

  // Package edit state
  const [editingPkg, setEditingPkg] = useState<CoursePackage | null>(null);
  const [pkgName, setPkgName] = useState('');
  const [pkgSessions, setPkgSessions] = useState(5);
  const [pkgOriginalPrice, setPkgOriginalPrice] = useState(200000);
  const [pkgSalePrice, setPkgSalePrice] = useState(185000);
  const [pkgValidityDays, setPkgValidityDays] = useState(90);
  const [savingPkg, setSavingPkg] = useState(false);

  // Voucher create form
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherTitle, setVoucherTitle] = useState('');
  const [voucherSource, setVoucherSource] = useState<'ADMIN_BULK' | 'PROMO_CAMPAIGN'>(
    'PROMO_CAMPAIGN'
  );
  const [voucherMaxUses, setVoucherMaxUses] = useState('100');
  const [voucherExpiresAt, setVoucherExpiresAt] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [creatingVoucher, setCreatingVoucher] = useState(false);

  // Cấu hình đổi xu đồng bộ toàn hệ thống qua bảng site_settings trên Supabase
  const [coinsRequired, setCoinsRequired] = useState<number>(siteSettings.coinExchangeCoinsRequired);
  const [coinDiscountVnd, setCoinDiscountVnd] = useState<number>(siteSettings.coinExchangeDiscountVnd);
  const [savingCoinRule, setSavingCoinRule] = useState(false);

  useEffect(() => {
    setCoinsRequired(siteSettings.coinExchangeCoinsRequired);
    setCoinDiscountVnd(siteSettings.coinExchangeDiscountVnd);
  }, [siteSettings.coinExchangeCoinsRequired, siteSettings.coinExchangeDiscountVnd]);

  const loadPackageOrdersPage = useCallback(
    async (
      filter: 'PENDING' | 'ALL',
      offset: number,
      append: boolean,
      pkgsOverride?: CoursePackage[]
    ) => {
      if (!supabase) return;
      if (append) {
        setLoadingMoreOrders(true);
      } else {
        setLoadingOrders(true);
      }

      const activePkgs = pkgsOverride ?? packagesRef.current;

      const [ordersRes, pendingCountRes, allCountRes] = await Promise.all([
        fetchPackageOrders({
          packagesList: activePkgs,
          statusFilter: filter,
          limit: PACKAGE_ORDERS_PAGE_SIZE,
          offset,
        }),
        append
          ? Promise.resolve(null)
          : fetchPackageOrders({
              packagesList: activePkgs,
              statusFilter: 'PENDING',
              limit: 1,
              offset: 0,
            }),
        append
          ? Promise.resolve(null)
          : fetchPackageOrders({
              packagesList: activePkgs,
              statusFilter: 'ALL',
              limit: 1,
              offset: 0,
            }),
      ]);

      if (!ordersRes.error) {
        setPackageOrders((prev) => {
          if (!append) return ordersRes.orders;
          const seen = new Set(prev.map((o) => o.id));
          return [...prev, ...ordersRes.orders.filter((o) => !seen.has(o.id))];
        });
        setOrdersTotalCount(ordersRes.totalCount);
        setOrdersHasMore(ordersRes.hasMore);
      }
      if (pendingCountRes && !pendingCountRes.error) {
        setPendingOrdersTotalCount(pendingCountRes.totalCount);
      }
      if (allCountRes && !allCountRes.error) {
        setAllOrdersTotalCount(allCountRes.totalCount);
      }

      setLoadingOrders(false);
      setLoadingMoreOrders(false);
    },
    []
  );

  const loadData = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const [pkgRes, vRes] = await Promise.all([
      supabase.from('course_packages').select('*').order('display_order', { ascending: true }),
      supabase.from('vouchers').select('*').order('created_at', { ascending: false }).limit(50),
    ]);

    const loadedPkgs = (pkgRes.data as CoursePackage[] | null) ?? [];
    if (pkgRes.error) {
      setFeedback({ type: 'error', text: extractSupabaseError('course_packages', pkgRes.error).message });
    } else {
      packagesRef.current = loadedPkgs;
      setPackages(loadedPkgs);
    }

    if (vRes.data) {
      setVouchers(vRes.data as VoucherRow[]);
    }

    await loadPackageOrdersPage(orderFilterRef.current, 0, false, loadedPkgs);

    setLoading(false);
  }, [loadPackageOrdersPage]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openEditPackage = (pkg: CoursePackage) => {
    setEditingPkg(pkg);
    setPkgName(pkg.name);
    setPkgSessions(pkg.total_sessions);
    setPkgOriginalPrice(pkg.original_price);
    setPkgSalePrice(pkg.sale_price);
    setPkgValidityDays(pkg.validity_days);
  };

  const handleSavePackage = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !editingPkg) return;

    setSavingPkg(true);
    setFeedback(null);

    const { error } = await supabase
      .from('course_packages')
      .update({
        name: pkgName.trim(),
        total_sessions: Math.max(1, Number(pkgSessions) || 5),
        original_price: Math.max(0, Number(pkgOriginalPrice) || 0),
        sale_price: Math.max(0, Number(pkgSalePrice) || 0),
        validity_days: Math.max(7, Number(pkgValidityDays) || 90),
      })
      .eq('id', editingPkg.id);

    setSavingPkg(false);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('course_packages', error).message });
      return;
    }

    setEditingPkg(null);
    setFeedback({ type: 'success', text: 'Đã cập nhật cấu hình gói học thành công.' });
    void loadData();
  };

  const handleTogglePackage = async (pkg: CoursePackage) => {
    if (!supabase) return;
    const nextActive = !pkg.is_active;
    const { error } = await supabase
      .from('course_packages')
      .update({ is_active: nextActive })
      .eq('id', pkg.id);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('course_packages', error).message });
      return;
    }
    setPackages((prev) =>
      prev.map((item) => (item.id === pkg.id ? { ...item, is_active: nextActive } : item))
    );
  };

  const generateRandomVoucherCode = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 6; i += 1) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
    setVoucherCode(`KNH10K-${suffix}`);
  };

  const handleCreateVoucher = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !profile) return;

    const cleanCode = voucherCode.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleanCode) {
      setFeedback({ type: 'error', text: 'Vui lòng nhập hoặc tạo mã Voucher.' });
      return;
    }

    setCreatingVoucher(true);
    setFeedback(null);

    const payload: Record<string, unknown> = {
      code: cleanCode,
      source: voucherSource,
      discount_amount: 10000,
      max_uses: Math.max(1, Number(voucherMaxUses) || 100),
      is_active: true,
    };

    if (voucherTitle.trim()) {
      payload.title = voucherTitle.trim();
    }
    if (voucherExpiresAt) {
      payload.expires_at = `${voucherExpiresAt}T23:59:59+07:00`;
    }

    const { error } = await supabase.from('vouchers').insert(payload);

    setCreatingVoucher(false);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('vouchers', error).message });
      return;
    }

    setVoucherCode('');
    setVoucherTitle('');
    setFeedback({
      type: 'success',
      text: `Đã phát hành mã Voucher ${cleanCode} (-10.000đ · ${voucherSource}).`,
    });
    void loadData();
  };

  const handleToggleVoucher = async (voucher: VoucherRow) => {
    if (!supabase) return;
    const nextActive = !voucher.is_active;
    const { error } = await supabase
      .from('vouchers')
      .update({ is_active: nextActive })
      .eq('id', voucher.id);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('vouchers', error).message });
      return;
    }
    setVouchers((prev) =>
      prev.map((v) => (v.id === voucher.id ? { ...v, is_active: nextActive } : v))
    );
  };

  const handleSaveCoinRule = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCoinRule(true);
    setFeedback(null);

    const safeCoins = Math.min(10000, Math.max(10, Math.round(Number(coinsRequired) || 100)));
    const safeVnd = Math.min(40000, Math.max(1000, Math.round(Number(coinDiscountVnd) || 10000)));

    const saveRes = await saveCoinExchangeSettings(safeCoins, safeVnd);

    if (supabase && profile) {
      await supabase.from('admin_audit_logs').insert({
        admin_id: profile.id,
        action: 'UPDATE_COIN_CONVERSION_RULE',
        target_table: 'site_settings',
        details: {
          coins_required: safeCoins,
          discount_vnd: safeVnd,
          stackable_with_voucher: false,
          synced_to_supabase: saveRes.savedToSupabase,
        },
      });
    }

    setCoinsRequired(safeCoins);
    setCoinDiscountVnd(safeVnd);
    setSavingCoinRule(false);

    if (!saveRes.savedToSupabase) {
      setFeedback({
        type: 'error',
        text: `Không thể lưu cấu hình đổi xu lên hệ thống (${saveRes.errorMessage ?? 'lỗi kết nối'}). Vui lòng thử lại sau.`,
      });
      return;
    }

    setFeedback({
      type: 'success',
      text: `Đã đồng bộ cấu hình đổi xu toàn hệ thống: ${safeCoins} xu = ${formatVND(safeVnd)} (áp dụng ngay cho toàn bộ học sinh khi đặt lịch).`,
    });
  };

  const handleApproveOrder = async (order: PackageOrderItem) => {
    if (!profile) return;
    setActingOrderId(order.id);
    setFeedback(null);
    const res = await approvePackageOrder({ order, adminId: profile.id });
    setActingOrderId(null);
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Duyệt đơn mua gói thất bại.' });
      return;
    }
    setFeedback({
      type: 'success',
      text: `Đã duyệt đơn ${order.transfer_code} và kích hoạt ${order.total_sessions} lượt học (${order.package_name}) cho ${order.student_name ?? 'học sinh'}.`,
    });
    await loadData();
  };

  const handleRejectOrder = async (order: PackageOrderItem) => {
    if (!profile) return;
    setActingOrderId(order.id);
    setFeedback(null);
    const res = await rejectPackageOrder({ order, adminId: profile.id });
    setActingOrderId(null);
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Hủy đơn mua gói thất bại.' });
      return;
    }
    setFeedback({
      type: 'success',
      text: `Đã hủy đơn mua gói ${order.transfer_code}.`,
    });
    await loadData();
  };

  const handleSwitchOrderFilter = (nextFilter: 'PENDING' | 'ALL') => {
    if (nextFilter === orderFilter) return;
    orderFilterRef.current = nextFilter;
    setOrderFilter(nextFilter);
    void loadPackageOrdersPage(nextFilter, 0, false);
  };

  const pendingOrdersCount = pendingOrdersTotalCount;
  const visibleOrders = packageOrders;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Gói học tiết kiệm, Duyệt QR Gói & Voucher</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Duyệt kích hoạt đơn mua gói qua QR (mã KNHG...), quản trị gói 5 / 10 / 20 buổi, phát
            hành Voucher giảm 10.000đ và cấu hình quy đổi 100 xu = 10.000đ.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Làm mới</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-sm flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
          <span className="text-sm">Đang tải danh sách gói học và Voucher...</span>
        </div>
      ) : (
        <>
          {/* PHẦN 0: ĐƠN MUA GÓI HỌC CHỜ DUYỆT QR */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Đơn mua Gói học qua QR ({pendingOrdersCount} chờ duyệt)
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSwitchOrderFilter('PENDING')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    orderFilter === 'PENDING'
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Chờ duyệt ({pendingOrdersCount})
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchOrderFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    orderFilter === 'ALL'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Tất cả ({allOrdersTotalCount})
                </button>
              </div>
            </div>

            {loadingOrders ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                <span>Đang tải đơn mua gói...</span>
              </div>
            ) : visibleOrders.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                {orderFilter === 'PENDING'
                  ? 'Hiện không có đơn mua gói học nào đang chờ duyệt QR.'
                  : 'Chưa có đơn mua gói học nào được tạo.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleOrders.map((order) => (
                  <div
                    key={order.id}
                    className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                          {order.transfer_code}
                        </span>
                        <span className="text-sm font-bold text-slate-900">
                          {order.package_name} ({order.total_sessions} buổi)
                        </span>
                        <span className="font-mono text-xs font-bold text-emerald-700">
                          {formatVND(order.amount)}
                        </span>
                        {order.status === 'PENDING' && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                            Chờ duyệt QR
                          </span>
                        )}
                        {order.status === 'SUCCESS' && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Đã kích hoạt
                          </span>
                        )}
                        {(order.status === 'CANCELLED' || order.status === 'FAILED') && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                            Đã hủy
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        Học sinh nhận gói:{' '}
                        <strong className="text-slate-700">
                          {order.student_name ?? order.user_id.slice(0, 8)}
                        </strong>
                        {order.student_email ? ` (${order.student_email})` : ''}
                        {order.student_phone ? ` · SĐT: ${order.student_phone}` : ''}
                        {order.buyer_id && order.buyer_id !== order.user_id ? (
                          <>
                            {' · '}
                            <span className="text-sky-700 font-semibold">
                              Phụ huynh mua hộ: {order.buyer_name ?? order.buyer_id.slice(0, 8)}
                            </span>
                            {order.buyer_phone ? ` (SĐT: ${order.buyer_phone})` : order.buyer_email ? ` (${order.buyer_email})` : ''}
                          </>
                        ) : null}{' '}
                        · Tạo ngày {formatVietnameseDate(order.created_at)}
                      </p>
                    </div>

                    {order.status === 'PENDING' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={actingOrderId === order.id}
                          onClick={() => void handleApproveOrder(order)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60"
                        >
                          {actingOrderId === order.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>Duyệt & Kích hoạt gói</span>
                        </button>
                        <button
                          type="button"
                          disabled={actingOrderId === order.id}
                          onClick={() => void handleRejectOrder(order)}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-semibold disabled:opacity-60"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Hủy đơn</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                <div className="pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    Đang hiển thị <strong className="text-slate-800">{visibleOrders.length}</strong>{' '}
                    / <strong className="text-slate-800">{ordersTotalCount}</strong> đơn mua gói
                  </span>
                  {ordersHasMore && (
                    <button
                      type="button"
                      disabled={loadingMoreOrders}
                      onClick={() =>
                        void loadPackageOrdersPage(orderFilter, packageOrders.length, true)
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold"
                    >
                      {loadingMoreOrders && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Tải thêm đơn gói học</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* PHẦN 1: QUẢN LÝ GÓI HỌC 5/10/20 BUỔI */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Gói học tiết kiệm ({packages.length} gói)
              </h3>
            </div>

            {editingPkg && (
              <form
                onSubmit={handleSavePackage}
                className="p-4 rounded-xl border border-sky-300 bg-sky-50/40 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-slate-900">
                    Chỉnh sửa gói: {editingPkg.code}
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingPkg(null)}
                    className="w-7 h-7 inline-flex items-center justify-center rounded-md hover:bg-white text-slate-500"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="lg:col-span-2">
                    <label htmlFor="pkg-name" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tên gói học
                    </label>
                    <input
                      id="pkg-name"
                      type="text"
                      required
                      value={pkgName}
                      onChange={(e) => setPkgName(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="pkg-ses" className="block text-xs font-semibold text-slate-700 mb-1">
                      Số buổi
                    </label>
                    <input
                      id="pkg-ses"
                      type="number"
                      min={1}
                      value={pkgSessions}
                      onChange={(e) => setPkgSessions(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="pkg-sale" className="block text-xs font-semibold text-slate-700 mb-1">
                      Giá bán (VND)
                    </label>
                    <input
                      id="pkg-sale"
                      type="number"
                      min={0}
                      step={1000}
                      value={pkgSalePrice}
                      onChange={(e) => setPkgSalePrice(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="pkg-days" className="block text-xs font-semibold text-slate-700 mb-1">
                      Hạn dùng (ngày)
                    </label>
                    <input
                      id="pkg-days"
                      type="number"
                      min={7}
                      value={pkgValidityDays}
                      onChange={(e) => setPkgValidityDays(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={savingPkg}
                    className="inline-flex items-center gap-1.5 min-h-9 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                  >
                    {savingPkg ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Lưu gói học</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingPkg(null)}
                    className="min-h-9 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                  >
                    Hủy
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {packages.map((pkg) => {
                const perSession = Math.round(pkg.sale_price / Math.max(1, pkg.total_sessions));
                return (
                  <div
                    key={pkg.id}
                    className="p-4 rounded-xl border border-slate-200 bg-slate-50/40 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-mono text-slate-500">
                        {pkg.code} · {pkg.total_sessions} buổi · Hạn {pkg.validity_days} ngày
                      </p>
                      <h4 className="mt-1 text-base font-bold text-slate-900">{pkg.name}</h4>
                      <p className="mt-2 font-mono text-xl font-bold tabular-nums text-sky-700">
                        {formatVND(pkg.sale_price)}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        Chỉ {formatVND(perSession)}/buổi · Giá gốc {formatVND(pkg.original_price)}
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => void handleTogglePackage(pkg)}
                        className={`min-h-8 px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                          pkg.is_active
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-white text-slate-500'
                        }`}
                      >
                        {pkg.is_active ? 'Đang mở bán' : 'Đang ẩn'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditPackage(pkg)}
                        className="inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Sửa giá</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* PHẦN 2: PHÁT HÀNH VOUCHER (-10.000đ) & CẤU HÌNH ĐỔI 100 XU = 10.000đ */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Form phát hành Voucher */}
            <form
              onSubmit={handleCreateVoucher}
              className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Ticket className="w-4 h-4 text-sky-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Phát hành mã Voucher giảm 10.000đ
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="v-code" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Mã Voucher <span className="text-red-600">*</span>
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="v-code"
                      type="text"
                      required
                      value={voucherCode}
                      onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                      placeholder="VD: KNH10K-THPT"
                      className="flex-1 h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm uppercase"
                    />
                    <button
                      type="button"
                      onClick={generateRandomVoucherCode}
                      title="Sinh mã ngẫu nhiên"
                      className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 shrink-0"
                    >
                      <Shuffle className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="v-source" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nguồn phát hành (theo v2.0)
                  </label>
                  <select
                    id="v-source"
                    value={voucherSource}
                    onChange={(e) =>
                      setVoucherSource(e.target.value as 'ADMIN_BULK' | 'PROMO_CAMPAIGN')
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  >
                    <option value="PROMO_CAMPAIGN">{VOUCHER_SOURCE_LABELS.PROMO_CAMPAIGN}</option>
                    <option value="ADMIN_BULK">{VOUCHER_SOURCE_LABELS.ADMIN_BULK}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Mức giảm cố định
                  </label>
                  <input
                    type="text"
                    readOnly
                    value="10.000đ / buổi lẻ"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono font-semibold text-slate-700"
                  />
                </div>
                <div>
                  <label htmlFor="v-max" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Giới hạn lượt dùng
                  </label>
                  <input
                    id="v-max"
                    type="number"
                    min={1}
                    value={voucherMaxUses}
                    onChange={(e) => setVoucherMaxUses(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="v-exp" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Hạn sử dụng
                  </label>
                  <input
                    id="v-exp"
                    type="date"
                    value={voucherExpiresAt}
                    onChange={(e) => setVoucherExpiresAt(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="v-title" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Tên chiến dịch / Mô tả ngắn
                </label>
                <input
                  id="v-title"
                  type="text"
                  value={voucherTitle}
                  onChange={(e) => setVoucherTitle(e.target.value)}
                  placeholder="VD: Chiến dịch ôn thi Học kỳ 1 — Giảm 10k buổi lẻ"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={creatingVoucher}
                className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold"
              >
                {creatingVoucher ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>Phát hành mã Voucher</span>
              </button>
            </form>

            {/* Cấu hình đổi 100 xu = 10.000đ */}
            <form
              onSubmit={handleSaveCoinRule}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Cấu hình quy đổi Xu học tập
                </h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Học sinh tích xu từ Trạm tự học (+2 xu) & Mini-Quiz 21h (+1 xu/câu đúng) và đổi giảm
                giá trực tiếp khi đặt buổi lẻ. Tỷ lệ lưu tại đây sẽ đồng bộ toàn hệ thống và không
                cộng dồn với mã Voucher.
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cfg-coins" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Số xu cần đổi
                  </label>
                  <input
                    id="cfg-coins"
                    type="number"
                    min={10}
                    max={10000}
                    step={10}
                    value={coinsRequired}
                    onChange={(e) => setCoinsRequired(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-vnd" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Giá trị giảm (tối đa 40.000đ)
                  </label>
                  <input
                    id="cfg-vnd"
                    type="number"
                    min={1000}
                    max={40000}
                    step={1000}
                    value={coinDiscountVnd}
                    onChange={(e) => setCoinDiscountVnd(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 font-mono tabular-nums">
                Tỷ lệ hiện tại: <strong>{coinsRequired} xu = {formatVND(coinDiscountVnd)}</strong> ·
                Cộng dồn Voucher: <strong>KHÔNG</strong>
              </div>

              <button
                type="submit"
                disabled={savingCoinRule}
                className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {savingCoinRule ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Lưu cấu hình đổi xu</span>
              </button>
            </form>
          </div>

          {/* Danh sách Voucher đã phát hành */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                Danh sách mã Voucher đã phát hành ({vouchers.length})
              </h3>
            </div>

            {vouchers.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Chưa có mã Voucher nào được phát hành.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                      <th className="py-3 px-4 font-semibold">Mã Voucher</th>
                      <th className="py-3 px-4 font-semibold">Nguồn</th>
                      <th className="py-3 px-4 font-semibold text-right">Mức giảm</th>
                      <th className="py-3 px-4 font-semibold text-right">Đã dùng / Tối đa</th>
                      <th className="py-3 px-4 font-semibold">Hạn sử dụng</th>
                      <th className="py-3 px-4 font-semibold text-right">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vouchers.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <p className="font-mono font-bold text-slate-900">{v.code}</p>
                          {v.title && <p className="text-xs text-slate-500">{v.title}</p>}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-slate-700">{v.source}</td>
                        <td className="py-3 px-4 font-mono font-semibold tabular-nums text-right text-emerald-700">
                          -{formatVND(v.discount_amount)}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-700">
                          {v.used_count} / {v.max_uses ?? '∞'}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                          {v.expires_at ? new Date(v.expires_at).toLocaleDateString('vi-VN') : 'Không hạn'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => void handleToggleVoucher(v)}
                            className={`min-h-8 px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                              v.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-slate-50 text-slate-600'
                            }`}
                          >
                            {v.is_active ? 'Đang kích hoạt' : 'Đã tắt'}
                          </button>
                        </td>
                      </tr>
                    ))}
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
