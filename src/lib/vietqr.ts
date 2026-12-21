export interface VietQRConfig {
  bankId: string;
  bankLabel: string;
  accountNo: string;
  accountName: string;
}

export const VIETQR_CONFIG: VietQRConfig = {
  bankId: (import.meta.env.VITE_VIETQR_BANK_ID as string | undefined)?.trim() || 'MB',
  bankLabel:
    (import.meta.env.VITE_VIETQR_BANK_LABEL as string | undefined)?.trim() ||
    'MB Bank (Ngân hàng Quân Đội)',
  accountNo: (import.meta.env.VITE_VIETQR_ACCOUNT_NO as string | undefined)?.trim() || '0388882026',
  accountName:
    (import.meta.env.VITE_VIETQR_ACCOUNT_NAME as string | undefined)?.trim() ||
    'KEMNHAUHOC EDTECH',
};

export const VIETQR_BANK_PRESETS: Array<{ id: string; label: string }> = [
  { id: 'MB', label: 'MB Bank (Ngân hàng Quân Đội)' },
  { id: 'VCB', label: 'Vietcombank (Ngoại Thương Việt Nam)' },
  { id: 'TCB', label: 'Techcombank (Kỹ Thương Việt Nam)' },
  { id: 'BIDV', label: 'BIDV (Đầu tư & Phát triển Việt Nam)' },
  { id: 'ICB', label: 'VietinBank (Công Thương Việt Nam)' },
  { id: 'ACB', label: 'ACB (Ngân hàng Á Châu)' },
  { id: 'VPB', label: 'VPBank (Việt Nam Thịnh Vượng)' },
  { id: 'TPB', label: 'TPBank (Tiên Phong)' },
  { id: 'VIB', label: 'VIB (Quốc Tế)' },
  { id: 'STB', label: 'Sacombank (Sài Gòn Thương Tín)' },
  { id: 'HDB', label: 'HDBank (Phát triển TP.HCM)' },
  { id: 'MSB', label: 'MSB (Hàng Hải)' },
  { id: 'OCB', label: 'OCB (Phương Đông)' },
  { id: 'SHB', label: 'SHB (Sài Gòn - Hà Nội)' },
  { id: 'AGRIBANK', label: 'Agribank (Nông nghiệp & PTNT)' },
];

/**
 * Sinh URL ảnh mã VietQR tĩnh chuẩn img.vietqr.io (compact2) kèm số tiền & mã định danh KNH xxxxx.
 */
export function buildVietQRImageUrl(
  amount: number,
  transferCode: string,
  configOverride?: Partial<VietQRConfig>
): string {
  const bankId = (configOverride?.bankId ?? VIETQR_CONFIG.bankId).trim() || 'MB';
  const accountNo = (configOverride?.accountNo ?? VIETQR_CONFIG.accountNo).trim() || '0388882026';
  const accountName =
    (configOverride?.accountName ?? VIETQR_CONFIG.accountName).trim() || 'KEMNHAUHOC EDTECH';

  const safeAmount = Math.max(0, Math.round(amount));
  const cleanInfo = transferCode.trim();
  const params = new URLSearchParams();

  if (safeAmount > 0) {
    params.set('amount', String(safeAmount));
  }
  if (cleanInfo) {
    params.set('addInfo', cleanInfo);
  }
  if (accountName) {
    params.set('accountName', accountName);
  }

  return `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNo)}-compact2.png?${params.toString()}`;
}

/**
 * Định dạng khoảng thời gian còn lại (ms) sang chuỗi HH:MM:SS.
 */
export function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return '00:00:00';
  const totalSeconds = Math.floor(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((unit) => String(unit).padStart(2, '0')).join(':');
}
