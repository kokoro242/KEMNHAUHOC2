import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { VIETQR_CONFIG, buildVietQRImageUrl } from './vietqr';

export type PaymentQrMode = 'VIETQR_DYNAMIC' | 'CUSTOM_IMAGE';

export interface StudyMusicTrack {
  id: string;
  title: string;
  subtitle: string;
  audioUrl: string;
  enabled: boolean;
}

export interface SiteSettings {
  // 1. Payment & VietQR
  qrMode: PaymentQrMode;
  bankId: string;
  bankLabel: string;
  accountNo: string;
  accountName: string;
  customQrImageUrl: string;
  customQrByTier: Record<string, string>;
  paymentNote: string;

  // 2. Homepage & Hot Lessons Carousel
  announcementEnabled: boolean;
  announcementText: string;
  hotSlideLabel: string;
  hotSlideIntervalSec: number;
  heroBadge: string;
  heroTitle: string;
  heroDescription: string;
  heroImageUrl: string;

  // 3. Footer & Support Contact
  footerDescription: string;
  supportHotline: string;
  supportEmail: string;
  footerBottomNote: string;

  // 4. Study Station Music
  studyMusicTracks: StudyMusicTrack[];
  studyMusicAllowBuiltin: boolean;
  studyMusicDefaultTrackId: string;

  // 5. Terms & Regulations (Student & Mentor)
  studentTermsContent: string;
  mentorTermsContent: string;
  termsUpdatedAt: string;

  // 6. Coin Exchange Configuration (Admin Tab 5 -> synced globally)
  coinExchangeCoinsRequired: number;
  coinExchangeDiscountVnd: number;
}

export const SITE_SETTINGS_STORAGE_KEY = 'knh_site_settings_v2';
export const SITE_SETTINGS_ROW_KEY = 'homepage_and_payment';
export const COIN_EXCHANGE_ROW_KEY = 'coin_exchange_config';
export const SITE_SETTINGS_EVENT = 'knh-site-settings-updated';

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  qrMode: 'VIETQR_DYNAMIC',
  bankId: VIETQR_CONFIG.bankId,
  bankLabel: VIETQR_CONFIG.bankLabel,
  accountNo: VIETQR_CONFIG.accountNo,
  accountName: VIETQR_CONFIG.accountName,
  customQrImageUrl: '',
  customQrByTier: {},
  paymentNote:
    'Vui lòng giữ nguyên nội dung chuyển khoản để Admin đối soát nhanh chóng. Nếu chuyển thừa, phần dư sẽ được hoàn vào ví nội bộ.',

  announcementEnabled: false,
  announcementText: '',
  hotSlideLabel: 'Bài học Hot',
  hotSlideIntervalSec: 5,
  heroBadge: 'Học kèm 1-1 THPT · Khối 10 – 12 · 60 phút / buổi',
  heroTitle: 'Hiểu sâu từng chuyên đề khó cùng Mentor 1-1',
  heroDescription:
    'Kết nối nhanh với đội ngũ học sinh giỏi và sinh viên chọn lọc. Học phí minh bạch 40.000đ/buổi, giữ chỗ linh hoạt 24 giờ và kiểm soát tối đa 4 buổi/ngày.',
  heroImageUrl: '',

  footerDescription:
    'Nền tảng học kèm 1-1 trực tuyến 60 phút dành cho học sinh THPT (Khối 10–12). Học phí minh bạch 40.000đ/buổi, tuân thủ pháp lý đồng thuận phụ huynh cho Mentor dưới 18 tuổi.',
  supportHotline: '',
  supportEmail: '',
  footerBottomNote: 'Học kèm 1-1 qua Zoom / Google Meet · Giới hạn tối đa 4 buổi/ngày',

  studyMusicTracks: [],
  studyMusicAllowBuiltin: true,
  studyMusicDefaultTrackId: 'lofi-rain',

  studentTermsContent: `1. Quy định chung về tài khoản Học sinh
- Cung cấp thông tin họ tên, email và khối lớp chính xác để hệ thống sắp xếp bài học và hỗ trợ kịp thời.
- Không chia sẻ tài khoản cho người khác hoặc sử dụng tài khoản vào mục đích gây rối, spam hệ thống.

2. Quy định đặt lịch và thanh toán học phí
- Học phí chuẩn là 40.000đ/buổi kèm 1-1 trực tuyến (thời lượng 60 phút), chưa bao gồm ưu đãi từ gói học hoặc voucher.
- Khi chuyển khoản qua mã QR, cần ghi đúng nội dung chuyển khoản hệ thống hiển thị để Admin đối soát nhanh chóng.
- Nếu Mentor từ chối hoặc quá hạn phản hồi 24 giờ, hệ thống sẽ hoàn lượt học / hoàn số dư về ví nội bộ theo quy định.

3. Quy định tham gia buổi học trực tuyến
- Vào phòng Zoom / Google Meet đúng giờ đã đặt, chuẩn bị sẵn bài tập hoặc phần kiến thức cần hỏi.
- Giữ thái độ lịch sự, tôn trọng Mentor trong suốt buổi học; không ghi hình hoặc phát tán trái phép hình ảnh/âm thanh buổi học.
- Mọi buổi học chỉ diễn ra 100% trực tuyến trên nền tảng, nghiêm cấm yêu cầu gặp mặt riêng ngoài đời.

4. Trạm tự học & Mini-Quiz 21h
- Tham gia Mini-Quiz trung thực, không sử dụng công cụ gian lận; xu thưởng được cộng minh bạch vào tài khoản để đổi ưu đãi học phí.`,

  mentorTermsContent: `1. Điều kiện độ tuổi và xác nhận pháp lý
- Mentor bắt buộc phải đủ từ 16 tuổi trở lên và khai báo ngày sinh trung thực khi đăng ký.
- Mentor từ 16 đến dưới 18 tuổi bắt buộc cung cấp họ tên và số điện thoại phụ huynh hợp pháp để hoàn tất xác nhận đồng thuận trước khi hoạt động.
- Tài khoản Mentor chỉ được phép nhận lớp sau khi đã có xác nhận của phụ huynh (nếu dưới 18 tuổi) VÀ được Quản trị viên kích hoạt chính thức.

2. Quy định giảng dạy & an toàn học tập
- 100% buổi dạy kèm diễn ra trực tuyến qua Zoom hoặc Google Meet, thời lượng đầy đủ 60 phút/buổi; nghiêm cấm hẹn gặp học sinh ngoài đời hoặc giao dịch học phí riêng ngoài hệ thống.
- Tuân thủ giới hạn tối đa 4 buổi/ngày để đảm bảo chất lượng giảng dạy và lịch học chính khóa.
- Chủ động phản hồi yêu cầu đặt lịch trong vòng 24 giờ qua Cổng Mentor hoặc Email 1 chạm; vào lớp đúng giờ, giữ tác phong chuẩn mực, tận tâm hỗ trợ học sinh.

3. Thù lao và đối soát minh bạch
- Thù lao chuẩn là 30.000đ/buổi hoàn thành hợp lệ, được tổng hợp và đối soát chuyển khoản định kỳ hàng tháng theo thông tin ngân hàng Mentor đã khai báo.

4. Quyền kiểm soát và dừng hoạt động
- Quản trị viên KEMNHAUHOC có quyền nhắc nhở, tạm dừng hoạt động hoặc thu hồi quyền nhận lớp ngay lập tức nếu Mentor vi phạm quy định an toàn, bỏ buổi không lý do, gian lận hoặc gây ảnh hưởng tiêu cực đến học sinh.`,

  termsUpdatedAt: '',
  coinExchangeCoinsRequired: 100,
  coinExchangeDiscountVnd: 10000,
};

export const SITE_SETTINGS_SETUP_SQL = `-- Chạy 1 lần trong Supabase SQL Editor để đồng bộ Cài đặt Trang chủ & QR cho mọi người dùng
CREATE TABLE IF NOT EXISTS public.site_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read site_settings" ON public.site_settings;
CREATE POLICY "Public can read site_settings"
  ON public.site_settings
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Admin can manage site_settings" ON public.site_settings;
CREATE POLICY "Admin can manage site_settings"
  ON public.site_settings
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND UPPER(u.role) = 'ADMIN'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND UPPER(u.role) = 'ADMIN'
    )
  );`;

function mergeSiteSettings(raw: Partial<SiteSettings> | null | undefined): SiteSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SITE_SETTINGS };
  const normalizedTracks: StudyMusicTrack[] = Array.isArray(raw.studyMusicTracks)
    ? (raw.studyMusicTracks as unknown[])
        .filter((item): item is Partial<StudyMusicTrack> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
          id: typeof item.id === 'string' && item.id.trim() ? item.id : `track-${idx + 1}`,
          title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : `Bản nhạc #${idx + 1}`,
          subtitle: typeof item.subtitle === 'string' ? item.subtitle.trim() : '',
          audioUrl: typeof item.audioUrl === 'string' ? item.audioUrl.trim() : '',
          enabled: item.enabled !== false,
        }))
        .filter((item) => item.audioUrl.length > 0)
    : [];

  const normalizedCustomQrByTier: Record<string, string> = {};
  if (raw.customQrByTier && typeof raw.customQrByTier === 'object') {
    for (const [key, val] of Object.entries(raw.customQrByTier)) {
      if (typeof val === 'string' && val.trim()) {
        normalizedCustomQrByTier[key] = val.trim();
      }
    }
  }

  return {
    ...DEFAULT_SITE_SETTINGS,
    ...raw,
    qrMode: raw.qrMode === 'CUSTOM_IMAGE' ? 'CUSTOM_IMAGE' : 'VIETQR_DYNAMIC',
    customQrByTier: normalizedCustomQrByTier,
    hotSlideIntervalSec:
      typeof raw.hotSlideIntervalSec === 'number' &&
      raw.hotSlideIntervalSec >= 2 &&
      raw.hotSlideIntervalSec <= 30
        ? raw.hotSlideIntervalSec
        : DEFAULT_SITE_SETTINGS.hotSlideIntervalSec,
    announcementEnabled: Boolean(raw.announcementEnabled),
    studyMusicTracks: normalizedTracks,
    studyMusicAllowBuiltin:
      raw.studyMusicAllowBuiltin !== undefined ? Boolean(raw.studyMusicAllowBuiltin) : true,
    studyMusicDefaultTrackId:
      typeof raw.studyMusicDefaultTrackId === 'string' && raw.studyMusicDefaultTrackId.trim()
        ? raw.studyMusicDefaultTrackId.trim()
        : DEFAULT_SITE_SETTINGS.studyMusicDefaultTrackId,
    studentTermsContent:
      typeof raw.studentTermsContent === 'string' && raw.studentTermsContent.trim()
        ? raw.studentTermsContent
        : DEFAULT_SITE_SETTINGS.studentTermsContent,
    mentorTermsContent:
      typeof raw.mentorTermsContent === 'string' && raw.mentorTermsContent.trim()
        ? raw.mentorTermsContent
        : DEFAULT_SITE_SETTINGS.mentorTermsContent,
    termsUpdatedAt: typeof raw.termsUpdatedAt === 'string' ? raw.termsUpdatedAt : '',
    coinExchangeCoinsRequired:
      typeof raw.coinExchangeCoinsRequired === 'number' &&
      Number.isFinite(raw.coinExchangeCoinsRequired) &&
      raw.coinExchangeCoinsRequired >= 10 &&
      raw.coinExchangeCoinsRequired <= 10000
        ? Math.round(raw.coinExchangeCoinsRequired)
        : DEFAULT_SITE_SETTINGS.coinExchangeCoinsRequired,
    coinExchangeDiscountVnd:
      typeof raw.coinExchangeDiscountVnd === 'number' &&
      Number.isFinite(raw.coinExchangeDiscountVnd) &&
      raw.coinExchangeDiscountVnd >= 1000 &&
      raw.coinExchangeDiscountVnd <= 40000
        ? Math.round(raw.coinExchangeDiscountVnd)
        : DEFAULT_SITE_SETTINGS.coinExchangeDiscountVnd,
  };
}

export interface ResolvePaymentQrOptions {
  amount: number;
  transferCode: string;
  packageId?: string | null;
  tierKey?: string | null;
}

export interface ResolvedPaymentQr {
  url: string;
  source: 'VIETQR_DYNAMIC' | 'CUSTOM_TIER' | 'CUSTOM_DEFAULT';
}

export function resolvePaymentQrUrl(
  settings: SiteSettings,
  options: ResolvePaymentQrOptions
): ResolvedPaymentQr {
  if (settings.qrMode === 'CUSTOM_IMAGE') {
    const map = settings.customQrByTier ?? {};
    const roundedAmount = Math.max(0, Math.round(options.amount));
    const candidateKeys: string[] = [];

    if (options.tierKey) {
      candidateKeys.push(options.tierKey);
    }
    if (options.packageId) {
      candidateKeys.push(`PKG_${options.packageId}`);
    }
    if (!options.packageId) {
      const coinDiscountedPrice = Math.max(0, 40000 - (settings.coinExchangeDiscountVnd || 10000));
      if (roundedAmount === coinDiscountedPrice && roundedAmount > 0) {
        candidateKeys.push('SINGLE_COIN_DISCOUNT');
      }
      if (roundedAmount === 30000) candidateKeys.push('SINGLE_30000');
      if (roundedAmount === 40000) candidateKeys.push('SINGLE_40000');
    }
    if (roundedAmount > 0) {
      candidateKeys.push(`AMOUNT_${roundedAmount}`);
    }

    for (const key of candidateKeys) {
      const matched = map[key]?.trim();
      if (matched) {
        return { url: matched, source: 'CUSTOM_TIER' };
      }
    }

    if (settings.customQrImageUrl.trim()) {
      return { url: settings.customQrImageUrl.trim(), source: 'CUSTOM_DEFAULT' };
    }
  }

  return {
    url: buildVietQRImageUrl(options.amount, options.transferCode, {
      bankId: settings.bankId,
      bankLabel: settings.bankLabel,
      accountNo: settings.accountNo,
      accountName: settings.accountName,
    }),
    source: 'VIETQR_DYNAMIC',
  };
}

export function readCachedSiteSettings(): SiteSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SITE_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SITE_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SITE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SiteSettings>;
    return mergeSiteSettings(parsed);
  } catch {
    return { ...DEFAULT_SITE_SETTINGS };
  }
}

export function writeCachedSiteSettings(settings: SiteSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SITE_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent(SITE_SETTINGS_EVENT, { detail: settings }));
  } catch {
    // ignore storage quota errors
  }
}

export interface FetchSiteSettingsResult {
  settings: SiteSettings;
  source: 'supabase' | 'local';
  tableMissing: boolean;
}

export async function fetchSiteSettings(): Promise<FetchSiteSettingsResult> {
  const cached = readCachedSiteSettings();
  if (!supabase) {
    return { settings: cached, source: 'local', tableMissing: false };
  }

  const { data, error } = await supabase
    .from('site_settings')
    .select('key, value')
    .in('key', [SITE_SETTINGS_ROW_KEY, COIN_EXCHANGE_ROW_KEY]);

  if (error) {
    const msg = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
    const missing =
      error.code === '42P01' ||
      error.code === 'PGRST205' ||
      msg.includes('could not find the table') ||
      msg.includes('does not exist');
    return { settings: cached, source: 'local', tableMissing: missing };
  }

  const rows = (data as Array<{ key?: string; value?: Partial<SiteSettings> }> | null) ?? [];
  if (rows.length > 0) {
    const mainRow = rows.find((r) => r.key === SITE_SETTINGS_ROW_KEY);
    const coinRow = rows.find((r) => r.key === COIN_EXCHANGE_ROW_KEY);
    const combinedRaw: Partial<SiteSettings> = {
      ...(mainRow?.value && typeof mainRow.value === 'object' ? mainRow.value : {}),
      ...(coinRow?.value && typeof coinRow.value === 'object' ? coinRow.value : {}),
    };
    const merged = mergeSiteSettings(combinedRaw);
    writeCachedSiteSettings(merged);
    return { settings: merged, source: 'supabase', tableMissing: false };
  }

  return { settings: cached, source: 'supabase', tableMissing: false };
}

export interface SaveSiteSettingsResult {
  savedToSupabase: boolean;
  tableMissing: boolean;
  errorMessage: string | null;
}

export async function saveSiteSettings(next: SiteSettings): Promise<SaveSiteSettingsResult> {
  const sanitized = mergeSiteSettings(next);
  writeCachedSiteSettings(sanitized);

  if (!supabase) {
    return {
      savedToSupabase: false,
      tableMissing: false,
      errorMessage: 'Đang tạm gián đoạn kết nối máy chủ — đã lưu tạm trên trình duyệt hiện tại.',
    };
  }

  const { error } = await supabase.from('site_settings').upsert(
    {
      key: SITE_SETTINGS_ROW_KEY,
      value: sanitized,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );

  if (error) {
    const msg = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
    const missing =
      error.code === '42P01' ||
      error.code === 'PGRST205' ||
      msg.includes('could not find the table') ||
      msg.includes('does not exist');
    return {
      savedToSupabase: false,
      tableMissing: missing,
      errorMessage: error.message,
    };
  }

  return {
    savedToSupabase: true,
    tableMissing: false,
    errorMessage: null,
  };
}

/**
 * Lưu riêng cấu hình quy đổi Xu học tập (Admin mục 5 - quyền packages hoặc settings).
 * Ưu tiên gọi RPC save_coin_exchange_config (đồng bộ cả coin_exchange_config và homepage_and_payment),
 * dự phòng ghi trực tiếp key coin_exchange_config rồi mới tới homepage_and_payment.
 */
export async function saveCoinExchangeSettings(
  coinsRequired: number,
  discountVnd: number
): Promise<SaveSiteSettingsResult> {
  const safeCoins = Math.min(10000, Math.max(10, Math.round(Number(coinsRequired) || 100)));
  const safeVnd = Math.min(40000, Math.max(1000, Math.round(Number(discountVnd) || 10000)));
  const nowIso = new Date().toISOString();

  const { settings: latest } = await fetchSiteSettings();
  const nextSettings: SiteSettings = {
    ...latest,
    coinExchangeCoinsRequired: safeCoins,
    coinExchangeDiscountVnd: safeVnd,
  };

  if (!supabase) {
    writeCachedSiteSettings(nextSettings);
    return {
      savedToSupabase: false,
      tableMissing: false,
      errorMessage: 'Đang tạm gián đoạn kết nối máy chủ — đã lưu tạm trên trình duyệt hiện tại.',
    };
  }

  // 1. Ưu tiên gọi RPC SECURITY DEFINER save_coin_exchange_config (cho phép Admin 2 quyền packages lưu an toàn)
  const rpcRes = await supabase.rpc('save_coin_exchange_config', {
    p_coins_required: safeCoins,
    p_discount_vnd: safeVnd,
  });

  if (!rpcRes.error) {
    writeCachedSiteSettings(nextSettings);
    return { savedToSupabase: true, tableMissing: false, errorMessage: null };
  }

  const rpcMsg = `${rpcRes.error.code ?? ''} ${rpcRes.error.message ?? ''}`.toLowerCase();
  const rpcMissing =
    rpcRes.error.code === 'PGRST202' ||
    rpcRes.error.code === '42883' ||
    rpcMsg.includes('could not find the function') ||
    rpcMsg.includes('does not exist');

  if (!rpcMissing) {
    return {
      savedToSupabase: false,
      tableMissing: false,
      errorMessage: rpcRes.error.message,
    };
  }

  // 2. Dự phòng ghi trực tiếp khóa riêng coin_exchange_config (RLS mở cho quyền packages & settings)
  const coinKeyRes = await supabase.from('site_settings').upsert(
    {
      key: COIN_EXCHANGE_ROW_KEY,
      value: {
        coinExchangeCoinsRequired: safeCoins,
        coinExchangeDiscountVnd: safeVnd,
      },
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );

  if (!coinKeyRes.error) {
    // Đồng bộ nhẹ sang homepage_and_payment nếu tài khoản hiện tại cũng có quyền settings (bỏ qua lỗi nếu là Admin 2 chỉ có packages)
    await supabase.from('site_settings').upsert(
      {
        key: SITE_SETTINGS_ROW_KEY,
        value: nextSettings,
        updated_at: nowIso,
      },
      { onConflict: 'key' }
    );
    writeCachedSiteSettings(nextSettings);
    return { savedToSupabase: true, tableMissing: false, errorMessage: null };
  }

  // 3. Dự phòng cuối: cập nhật homepage_and_payment nếu chính sách RLS cũ vẫn áp dụng
  const legacyRes = await saveSiteSettings(nextSettings);
  if (legacyRes.savedToSupabase) {
    return legacyRes;
  }

  const errMsg = `${coinKeyRes.error.code ?? ''} ${coinKeyRes.error.message ?? ''}`.toLowerCase();
  const isRlsDenied =
    coinKeyRes.error.code === '42501' || errMsg.includes('row-level security');
  return {
    savedToSupabase: false,
    tableMissing: legacyRes.tableMissing,
    errorMessage: isRlsDenied
      ? 'Tài khoản Admin 2 (quyền Gói học) cần được cập nhật quyền lưu cấu hình quy đổi Xu trên hệ thống (hoặc nhờ Admin 1 thao tác).'
      : legacyRes.errorMessage ?? coinKeyRes.error.message,
  };
}

export function useSiteSettings() {
  const [settings, setSettings] = useState<SiteSettings>(() => readCachedSiteSettings());
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    const res = await fetchSiteSettings();
    setSettings(res.settings);
    setTableMissing(res.tableMissing);
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchSiteSettings().then((res) => {
      if (!active) return;
      setSettings(res.settings);
      setTableMissing(res.tableMissing);
      setLoading(false);
    });

    const handleCustomUpdate = (event: Event) => {
      const detail = (event as CustomEvent<SiteSettings>).detail;
      if (detail) {
        setSettings(mergeSiteSettings(detail));
      }
    };

    const handleStorageUpdate = (event: StorageEvent) => {
      if (event.key === SITE_SETTINGS_STORAGE_KEY) {
        setSettings(readCachedSiteSettings());
      }
    };

    window.addEventListener(SITE_SETTINGS_EVENT, handleCustomUpdate);
    window.addEventListener('storage', handleStorageUpdate);

    return () => {
      active = false;
      window.removeEventListener(SITE_SETTINGS_EVENT, handleCustomUpdate);
      window.removeEventListener('storage', handleStorageUpdate);
    };
  }, []);

  return { settings, loading, tableMissing, reload };
}
