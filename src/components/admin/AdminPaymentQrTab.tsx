import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Package, QrCode, Save, Trash2, Upload } from 'lucide-react';
import { resolvePaymentQrUrl, type SiteSettings } from '../../lib/siteSettings';
import { supabase } from '../../lib/supabase';
import { formatVND } from '../../lib/utils';
import { VIETQR_BANK_PRESETS } from '../../lib/vietqr';

interface AdminPaymentQrTabProps {
  form: SiteSettings;
  setForm: React.Dispatch<React.SetStateAction<SiteSettings>>;
  savingSettings: boolean;
  uploadingQr: boolean;
  uploadingTierKey: string | null;
  onUploadQrImage: (e: ChangeEvent<HTMLInputElement>) => void;
  onUploadTierQrImage: (tierKey: string, e: ChangeEvent<HTMLInputElement>) => void;
  onSaveSettings: (e: FormEvent) => void;
}

interface PackageRow {
  id: string;
  name: string;
  total_sessions: number;
  sale_price: number;
  is_active: boolean;
}

interface PaymentPreviewTier {
  key: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  amount: number;
  sampleTransferCode: string;
  packageId?: string;
  isPackage: boolean;
}

const FALLBACK_PACKAGES: PackageRow[] = [
  { id: 'sample-5', name: 'Gói 5 buổi', total_sessions: 5, sale_price: 185000, is_active: true },
  { id: 'sample-10', name: 'Gói 10 buổi', total_sessions: 10, sale_price: 350000, is_active: true },
  { id: 'sample-20', name: 'Gói 20 buổi', total_sessions: 20, sale_price: 660000, is_active: true },
];

export function AdminPaymentQrTab({
  form,
  setForm,
  savingSettings,
  uploadingQr,
  uploadingTierKey,
  onUploadQrImage,
  onUploadTierQrImage,
  onSaveSettings,
}: AdminPaymentQrTabProps) {
  const [previewQrError, setPreviewQrError] = useState(false);
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [loadingPackages, setLoadingPackages] = useState(Boolean(supabase));
  const [selectedTierKey, setSelectedTierKey] = useState<string>('SINGLE_40000');

  useEffect(() => {
    let active = true;
    const client = supabase;
    if (!client) {
      setLoadingPackages(false);
      return;
    }

    const loadPackages = async () => {
      setLoadingPackages(true);
      const { data, error } = await client
        .from('course_packages')
        .select('id, name, total_sessions, sale_price, is_active')
        .eq('is_active', true)
        .order('total_sessions', { ascending: true });

      if (!active) return;
      if (!error && Array.isArray(data)) {
        setPackages(
          (data as Array<Record<string, unknown>>).map((row) => ({
            id: String(row.id),
            name: String(row.name ?? `Gói ${row.total_sessions ?? ''} buổi`),
            total_sessions: Number(row.total_sessions ?? 0),
            sale_price: Number(row.sale_price ?? 0),
            is_active: Boolean(row.is_active),
          }))
        );
      }
      setLoadingPackages(false);
    };

    void loadPackages();
    return () => {
      active = false;
    };
  }, []);

  const effectivePackages = packages.length > 0 ? packages : FALLBACK_PACKAGES;
  const usingLivePackages = packages.length > 0;

  const baseSinglePrice = 40000;
  const coinRequired = form.coinExchangeCoinsRequired || 100;
  const coinDiscountVnd = form.coinExchangeDiscountVnd || 10000;
  const coinDiscountedPrice = Math.max(0, baseSinglePrice - coinDiscountVnd);
  const pricePairLabel =
    coinDiscountedPrice === 30000
      ? '40.000đ / 30.000đ'
      : `40.000đ / ${formatVND(coinDiscountedPrice)} / 30.000đ`;

  const tiers = useMemo<PaymentPreviewTier[]>(() => {
    const baseTiers: PaymentPreviewTier[] = [
      {
        key: 'SINGLE_40000',
        shortLabel: 'Buổi lẻ · 40.000đ',
        title: 'Buổi học 1-1 tiêu chuẩn (40.000đ)',
        subtitle: 'Áp dụng tại Bước 4 khi học sinh đặt 1 buổi lẻ không dùng mã giảm giá.',
        amount: baseSinglePrice,
        sampleTransferCode: 'KNH 20268',
        isPackage: false,
      },
    ];

    if (coinDiscountedPrice === 30000) {
      baseTiers.push({
        key: 'SINGLE_30000',
        shortLabel: `Ưu đãi · ${formatVND(coinDiscountedPrice)}`,
        title: `Buổi học 1-1 ưu đãi Voucher / ${coinRequired} xu (${formatVND(coinDiscountedPrice)})`,
        subtitle: `Áp dụng tại Bước 4 khi học sinh áp mã Voucher hoặc đổi ${coinRequired} xu giảm ${formatVND(coinDiscountVnd)}.`,
        amount: coinDiscountedPrice,
        sampleTransferCode: 'KNH 20269',
        isPackage: false,
      });
    } else {
      baseTiers.push(
        {
          key: 'SINGLE_COIN_DISCOUNT',
          shortLabel: `Đổi ${coinRequired} xu · ${formatVND(coinDiscountedPrice)}`,
          title: `Buổi học 1-1 ưu đãi đổi ${coinRequired} xu (${formatVND(coinDiscountedPrice)})`,
          subtitle: `Áp dụng tại Bước 4 khi học sinh đổi ${coinRequired} xu giảm ${formatVND(coinDiscountVnd)} (tự động đồng bộ theo cấu hình đổi xu ở mục 5).`,
          amount: coinDiscountedPrice,
          sampleTransferCode: 'KNH 20269',
          isPackage: false,
        },
        {
          key: 'SINGLE_30000',
          shortLabel: 'Voucher · 30.000đ',
          title: 'Buổi học 1-1 ưu đãi mã Voucher (30.000đ)',
          subtitle: 'Áp dụng tại Bước 4 khi học sinh nhập mã Voucher giảm 10.000đ.',
          amount: 30000,
          sampleTransferCode: 'KNH 20270',
          isPackage: false,
        }
      );
    }

    const pkgTiers: PaymentPreviewTier[] = effectivePackages.map((pkg, idx) => ({
      key: `PKG_${pkg.id}`,
      shortLabel: `${pkg.name} · ${formatVND(pkg.sale_price)}`,
      title: `${pkg.name} (${pkg.total_sessions} buổi · ${formatVND(pkg.sale_price)})`,
      subtitle: `Áp dụng tại trang Gói học tiết kiệm khi học sinh hoặc phụ huynh mua ${pkg.name}.`,
      amount: pkg.sale_price,
      sampleTransferCode: `KNHG261219A${idx + 1}K`,
      packageId: pkg.id,
      isPackage: true,
    }));

    return [...baseTiers, ...pkgTiers];
  }, [effectivePackages, coinRequired, coinDiscountVnd, coinDiscountedPrice]);

  const activeTier = useMemo(
    () => tiers.find((t) => t.key === selectedTierKey) ?? tiers[0],
    [selectedTierKey, tiers]
  );

  const resolvedPreview = resolvePaymentQrUrl(form, {
    amount: activeTier.amount,
    transferCode: activeTier.sampleTransferCode,
    packageId: activeTier.packageId,
    tierKey: activeTier.key,
  });

  const updateTierCustomUrl = (tierKey: string, value: string) => {
    setPreviewQrError(false);
    setForm((prev) => {
      const nextMap = { ...(prev.customQrByTier ?? {}) };
      if (value.trim()) {
        nextMap[tierKey] = value;
      } else {
        delete nextMap[tierKey];
      }
      return { ...prev, customQrByTier: nextMap };
    });
  };

  return (
    <form onSubmit={onSaveSettings} className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      <div className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-slate-900">Chế độ hiển thị mã QR thanh toán</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Áp dụng đồng bộ cho cả Bước 4 Đặt buổi học 1-1 ({pricePairLabel}) và trang Mua Gói học tiết kiệm (5 / 10 / 20 buổi).
          </p>

          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setPreviewQrError(false);
                setForm((prev) => ({ ...prev, qrMode: 'VIETQR_DYNAMIC' }));
              }}
              className={`p-4 rounded-xl border text-left transition-colors ${
                form.qrMode === 'VIETQR_DYNAMIC'
                  ? 'border-sky-600 bg-sky-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <p className="text-sm font-bold text-slate-900">Tạo mã VietQR tự động (Khuyên dùng)</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Chỉ cần nhập 1 tài khoản ngân hàng: hệ thống tự sinh mã QR đúng số tiền {pricePairLabel} hay giá từng gói học kèm mã <span className="font-mono">KNH...</span> riêng cho từng đơn.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setPreviewQrError(false);
                setForm((prev) => ({ ...prev, qrMode: 'CUSTOM_IMAGE' }));
              }}
              className={`p-4 rounded-xl border text-left transition-colors ${
                form.qrMode === 'CUSTOM_IMAGE'
                  ? 'border-sky-600 bg-sky-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <p className="text-sm font-bold text-slate-900">Dùng ảnh QR tải lên</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Tải 1 ảnh QR dùng chung hoặc tải riêng từng ảnh QR cho mức {pricePairLabel} và từng gói học.
              </p>
            </button>
          </div>

          {form.qrMode === 'VIETQR_DYNAMIC' && (
            <div className="mt-3 p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/70 flex items-start gap-2.5 text-xs text-emerald-900 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Tự động khớp mọi mức giá & từng gói học:</span> Bạn hãy bấm chọn từng mẫu đơn bên khung <span className="font-semibold">Xem trước màn hình học sinh</span> phía bên phải để quét thử mã QR thực tế cho mức {pricePairLabel} và từng gói học.
              </div>
            </div>
          )}
        </div>

        {form.qrMode === 'CUSTOM_IMAGE' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-semibold text-slate-900">Ảnh QR mặc định (dùng chung)</span>
                  <p className="text-xs text-slate-500">
                    Hiển thị cho các đơn chưa tải ảnh QR riêng bên dưới.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition-colors">
                  {uploadingQr ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{uploadingQr ? 'Đang tải lên...' : 'Tải ảnh QR chung'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      setPreviewQrError(false);
                      onUploadQrImage(e);
                    }}
                    disabled={uploadingQr}
                    className="hidden"
                  />
                </label>
              </div>

              <div>
                <label htmlFor="custom-qr-url" className="block text-xs font-medium text-slate-600 mb-1">
                  Hoặc dán đường dẫn ảnh QR mặc định (URL)
                </label>
                <input
                  id="custom-qr-url"
                  type="url"
                  value={form.customQrImageUrl}
                  onChange={(e) => {
                    setPreviewQrError(false);
                    setForm((prev) => ({ ...prev, customQrImageUrl: e.target.value }));
                  }}
                  placeholder="https://.../my-qr.png"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-semibold text-slate-900">
                    Ảnh QR riêng cho từng mẫu đơn ({pricePairLabel} & từng gói học)
                  </span>
                  <p className="text-xs text-slate-500">
                    Tuỳ chọn: nếu để trống một mục, hệ thống sẽ tự dùng ảnh QR mặc định ở trên.
                  </p>
                </div>
                {loadingPackages && (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Đang tải gói học...
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                {tiers.map((tier) => {
                  const currentVal = form.customQrByTier?.[tier.key] ?? '';
                  const isUploadingThis = uploadingTierKey === tier.key;
                  const isSelected = selectedTierKey === tier.key;

                  return (
                    <div
                      key={tier.key}
                      className={`p-3 rounded-xl border bg-white space-y-2 transition-colors ${
                        isSelected ? 'border-sky-400' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewQrError(false);
                            setSelectedTierKey(tier.key);
                          }}
                          className="text-left group"
                        >
                          <p className="text-xs font-bold text-slate-900 group-hover:text-sky-700">
                            {tier.shortLabel}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {currentVal.trim()
                              ? 'Đang dùng ảnh QR riêng cho mức này'
                              : 'Đang dùng ảnh QR mặc định chung'}
                          </p>
                        </button>

                        <div className="flex items-center gap-1.5">
                          <label className="inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer transition-colors">
                            {isUploadingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            <span>{isUploadingThis ? 'Đang tải...' : 'Tải ảnh'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => {
                                setPreviewQrError(false);
                                setSelectedTierKey(tier.key);
                                onUploadTierQrImage(tier.key, e);
                              }}
                              disabled={Boolean(uploadingTierKey)}
                              className="hidden"
                            />
                          </label>

                          {currentVal.trim() && (
                            <button
                              type="button"
                              onClick={() => updateTierCustomUrl(tier.key, '')}
                              title="Xóa ảnh riêng (quay về ảnh mặc định)"
                              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <input
                        type="url"
                        value={currentVal}
                        onFocus={() => setSelectedTierKey(tier.key)}
                        onChange={(e) => updateTierCustomUrl(tier.key, e.target.value)}
                        placeholder={`Dán URL ảnh QR riêng cho ${tier.shortLabel} (tuỳ chọn)`}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="bank-preset" className="block text-sm font-medium text-slate-700 mb-1.5">
              Chọn nhanh Ngân hàng (VietQR)
            </label>
            <select
              id="bank-preset"
              value={VIETQR_BANK_PRESETS.some((b) => b.id === form.bankId) ? form.bankId : 'CUSTOM'}
              onChange={(e) => {
                const picked = VIETQR_BANK_PRESETS.find((b) => b.id === e.target.value);
                if (picked) {
                  setPreviewQrError(false);
                  setForm((prev) => ({ ...prev, bankId: picked.id, bankLabel: picked.label }));
                }
              }}
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            >
              {VIETQR_BANK_PRESETS.map((bank) => (
                <option key={bank.id} value={bank.id}>
                  {bank.id} — {bank.label}
                </option>
              ))}
              <option value="CUSTOM">Ngân hàng khác (tự nhập mã)</option>
            </select>
          </div>

          <div>
            <label htmlFor="bank-id" className="block text-sm font-medium text-slate-700 mb-1.5">
              Mã ngân hàng VietQR (Bank ID / BIN)
            </label>
            <input
              id="bank-id"
              type="text"
              required
              value={form.bankId}
              onChange={(e) => {
                setPreviewQrError(false);
                setForm((prev) => ({ ...prev, bankId: e.target.value.toUpperCase() }));
              }}
              placeholder="VD: MB, VCB, TCB, BIDV..."
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>
        </div>

        <div>
          <label htmlFor="bank-label" className="block text-sm font-medium text-slate-700 mb-1.5">
            Tên ngân hàng hiển thị cho học sinh
          </label>
          <input
            id="bank-label"
            type="text"
            required
            value={form.bankLabel}
            onChange={(e) => setForm((prev) => ({ ...prev, bankLabel: e.target.value }))}
            placeholder="VD: MB Bank (Ngân hàng Quân Đội)"
            className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="account-no" className="block text-sm font-medium text-slate-700 mb-1.5">
              Số tài khoản nhận tiền
            </label>
            <input
              id="account-no"
              type="text"
              required
              value={form.accountNo}
              onChange={(e) => {
                setPreviewQrError(false);
                setForm((prev) => ({ ...prev, accountNo: e.target.value.trim() }));
              }}
              placeholder="0388882026"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>

          <div>
            <label htmlFor="account-name" className="block text-sm font-medium text-slate-700 mb-1.5">
              Tên chủ tài khoản (IN HOA không dấu)
            </label>
            <input
              id="account-name"
              type="text"
              required
              value={form.accountName}
              onChange={(e) => {
                setPreviewQrError(false);
                setForm((prev) => ({ ...prev, accountName: e.target.value.toUpperCase() }));
              }}
              placeholder="NGUYEN VAN A"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>
        </div>

        <div>
          <label htmlFor="payment-note" className="block text-sm font-medium text-slate-700 mb-1.5">
            Ghi chú hướng dẫn chuyển khoản
          </label>
          <textarea
            id="payment-note"
            rows={2}
            value={form.paymentNote}
            onChange={(e) => setForm((prev) => ({ ...prev, paymentNote: e.target.value }))}
            className="w-full p-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
          />
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-2 min-h-11 px-6 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{savingSettings ? 'Đang lưu...' : 'Lưu cài đặt QR thanh toán'}</span>
          </button>
        </div>
      </div>

      {/* Live Preview across every price tier & package */}
      <div className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <p className="text-xs font-semibold text-sky-700">Xem trước & quét thử màn hình học sinh</p>
          <h3 className="text-base font-bold text-slate-900 mt-0.5">
            Khung thanh toán QR theo từng mẫu đơn
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Chọn nhanh mức {pricePairLabel} hoặc từng gói học để kiểm tra mã QR thực tế học sinh sẽ quét.
          </p>
        </div>

        {/* Tier Selector */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
            <span>Chọn mẫu đơn để xem trước</span>
            {usingLivePackages && (
              <span className="inline-flex items-center gap-1 normal-case font-medium text-emerald-700">
                <Package className="w-3 h-3" />
                Đang đồng bộ {packages.length} gói học thật
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {tiers.map((tier) => {
              const isSelected = activeTier.key === tier.key;
              const hasCustomTierImg =
                form.qrMode === 'CUSTOM_IMAGE' && Boolean(form.customQrByTier?.[tier.key]?.trim());

              return (
                <button
                  key={tier.key}
                  type="button"
                  onClick={() => {
                    setPreviewQrError(false);
                    setSelectedTierKey(tier.key);
                  }}
                  className={`px-3 py-2 rounded-xl border text-left transition-colors ${
                    isSelected
                      ? 'border-sky-600 bg-sky-50 text-sky-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-bold truncate">
                    {tier.isPackage ? tier.shortLabel.split(' · ')[0] : tier.shortLabel.split(' · ')[0]}
                  </p>
                  <div className="mt-0.5 flex items-center justify-between gap-1">
                    <span className="font-mono text-xs font-semibold tabular-nums text-sky-700">
                      {formatVND(tier.amount)}
                    </span>
                    {hasCustomTierImg && (
                      <span className="text-[10px] font-semibold text-emerald-700">Ảnh riêng</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col items-center">
          <p className="text-xs font-bold text-slate-900 text-center mb-2.5">{activeTier.title}</p>

          {activeTier.amount <= 0 ? (
            <div className="w-56 h-56 rounded-lg bg-white border border-emerald-200 flex flex-col items-center justify-center p-4 text-center text-emerald-800">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mb-2" />
              <p className="text-xs font-semibold">
                Mức ưu đãi đổi xu hiện tại là 0đ — học sinh không cần quét mã QR chuyển khoản.
              </p>
            </div>
          ) : previewQrError || !resolvedPreview.url ? (
            <div className="w-56 h-56 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center p-4 text-center text-slate-500">
              <QrCode className="w-10 h-10 text-slate-400 mb-2" />
              <p className="text-xs">
                Chưa tải được ảnh QR. Kiểm tra lại Mã ngân hàng / Số tài khoản hoặc ảnh tải lên.
              </p>
            </div>
          ) : (
            <img
              key={resolvedPreview.url}
              src={resolvedPreview.url}
              alt={`Xem trước mã QR ${activeTier.title}`}
              referrerPolicy="no-referrer"
              onError={() => setPreviewQrError(true)}
              className="w-56 h-auto max-h-64 object-contain rounded-lg bg-white border border-slate-200"
            />
          )}

          <p className="mt-2.5 text-xs text-slate-600 text-center leading-relaxed">
            {activeTier.amount <= 0
              ? 'Đơn được miễn phí hoàn toàn sau khi áp dụng ưu đãi đổi xu'
              : resolvedPreview.source === 'CUSTOM_TIER'
                ? 'Đang hiển thị ảnh QR riêng bạn tải lên cho mẫu đơn này'
                : resolvedPreview.source === 'CUSTOM_DEFAULT'
                  ? 'Đang hiển thị ảnh QR mặc định dùng chung bạn tải lên'
                  : 'Mã VietQR tự động điền sẵn đúng số tiền & nội dung chuyển khoản'}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 text-xs sm:text-sm">
          <div className="pb-2.5 flex items-center justify-between gap-2">
            <span className="text-slate-500">Mẫu đơn</span>
            <span className="font-semibold text-slate-900 text-right">{activeTier.shortLabel}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <span className="text-slate-500">Ngân hàng</span>
            <span className="font-semibold text-slate-900 text-right">{form.bankLabel || '—'}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <span className="text-slate-500">Số tài khoản</span>
            <span className="font-mono font-bold tabular-nums text-slate-900">{form.accountNo || '—'}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <span className="text-slate-500">Chủ tài khoản</span>
            <span className="font-semibold text-slate-900 text-right">{form.accountName || '—'}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <span className="text-slate-500">Số tiền mẫu</span>
            <span className="font-mono font-bold tabular-nums text-sky-700">
              {formatVND(activeTier.amount)}
            </span>
          </div>
          <div className="pt-2.5 flex items-center justify-between gap-2">
            <span className="text-slate-500">Nội dung mẫu</span>
            <span className="font-mono font-bold text-slate-900">{activeTier.sampleTransferCode}</span>
          </div>
        </div>

        <p className="text-xs text-slate-500 leading-relaxed">{activeTier.subtitle}</p>
      </div>
    </form>
  );
}
