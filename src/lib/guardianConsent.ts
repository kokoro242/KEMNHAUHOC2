import { supabase } from './supabase';

export interface GuardianConsentLinkRow {
  id: string;
  mentor_id?: string | null;
  ward_id?: string | null;
  guardian_full_name?: string | null;
  guardian_phone?: string | null;
  consent_token?: string | null;
  consent_token_expires_at?: string | null;
  status: string;
  legal_consent_confirmed: boolean;
  consent_confirmed_at?: string | null;
  created_at?: string | null;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Tạo chuỗi consent_token ngẫu nhiên >= 32 ký tự:
 * crypto.randomUUID().replace(/-/g, '') + Date.now()
 */
export function generateGuardianConsentToken(): string {
  const uuidPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(
          0,
          32
        );
  return `${uuidPart}${Date.now()}`;
}

export function getSevenDaysFromNowIso(): string {
  return new Date(Date.now() + SEVEN_DAYS_MS).toISOString();
}

export function buildGuardianConsentUrl(token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/xac-nhan-phu-huynh?token=${encodeURIComponent(token)}`;
}

export function buildGuardianZaloMessage(params: {
  mentorName: string;
  guardianName?: string | null;
  consentUrl: string;
}): string {
  const greeting = params.guardianName?.trim()
    ? `Kính chào Phụ huynh ${params.guardianName.trim()},`
    : 'Kính chào Quý Phụ huynh,';
  return [
    greeting,
    `Em ${params.mentorName} (dưới 18 tuổi) vừa đăng ký tham gia làm Mentor hướng dẫn học 1-1 trực tuyến trên nền tảng KEMNHAUHOC.`,
    `Để đảm bảo quy định an toàn và pháp lý (học trực tuyến qua Zoom/Google Meet, giới hạn tối đa 4 buổi/ngày, thù lao minh bạch 30.000đ/buổi), kính nhờ Phụ huynh bấm vào đường dẫn dưới đây để xác nhận đồng thuận cho con:`,
    params.consentUrl,
    `Đường dẫn có hiệu lực trong 7 ngày. Trân trọng cảm ơn Quý Phụ huynh — Đội ngũ KEMNHAUHOC.`,
  ].join('\n\n');
}

export function isValidGuardianPhone(rawPhone: string): boolean {
  const digits = rawPhone.replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 12;
}

/**
 * Tự động thêm hoặc cập nhật bản ghi trong bảng guardian_links cho Mentor
 * (bao gồm cả Mentor <18 tuổi cần xác nhận đồng thuận và Mentor >=18 tuổi lưu liên hệ dự phòng).
 * Hỗ trợ dự phòng nếu DB vẫn có ràng buộc NOT NULL trên ward_id / link_type cũ.
 */
export async function insertPendingGuardianLink(params: {
  mentorId: string;
  guardianFullName?: string;
  guardianPhone?: string;
}): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Chưa kết nối Supabase.' };

  const cleanName = (params.guardianFullName ?? '').trim();
  const cleanPhone = (params.guardianPhone ?? '').trim();
  if (!cleanName && !cleanPhone) {
    return { error: null };
  }

  const token = generateGuardianConsentToken();
  const expiresAt = getSevenDaysFromNowIso();

  // Kiểm tra xem đã có bản ghi guardian_links nào cho Mentor này chưa (cột mentor_id hoặc ward_id cũ)
  const existingCheck = await supabase
    .from('guardian_links')
    .select('id, status, consent_token, consent_token_expires_at, guardian_full_name, guardian_phone')
    .eq('mentor_id', params.mentorId)
    .order('created_at', { ascending: false })
    .limit(1);

  let existingRow =
    !existingCheck.error && existingCheck.data && existingCheck.data.length > 0
      ? (existingCheck.data[0] as {
          id: string;
          status: string;
          consent_token?: string | null;
          consent_token_expires_at?: string | null;
          guardian_full_name?: string | null;
          guardian_phone?: string | null;
        })
      : null;

  if (!existingRow) {
    const legacyCheck = await supabase
      .from('guardian_links')
      .select('id, status, consent_token, consent_token_expires_at, guardian_full_name, guardian_phone')
      .eq('ward_id', params.mentorId)
      .eq('link_type', 'MENTOR_PARENT')
      .order('created_at', { ascending: false })
      .limit(1);

    if (!legacyCheck.error && legacyCheck.data && legacyCheck.data.length > 0) {
      existingRow = legacyCheck.data[0] as {
        id: string;
        status: string;
        consent_token?: string | null;
        consent_token_expires_at?: string | null;
        guardian_full_name?: string | null;
        guardian_phone?: string | null;
      };
    }
  }

  if (existingRow) {
    if (existingRow.status === 'VERIFIED') {
      return { error: null };
    }
    const updatePayload: Record<string, unknown> = {
      guardian_full_name: cleanName || existingRow.guardian_full_name || '',
      guardian_phone: cleanPhone || existingRow.guardian_phone || '',
      status: 'PENDING',
      legal_consent_confirmed: false,
    };
    if (!existingRow.consent_token) {
      updatePayload.consent_token = token;
      updatePayload.consent_token_expires_at = expiresAt;
    }
    const { error: updateErr } = await supabase
      .from('guardian_links')
      .update(updatePayload)
      .eq('id', existingRow.id);
    return { error: updateErr ? updateErr.message : null };
  }

  const commonFields = {
    guardian_full_name: cleanName,
    guardian_phone: cleanPhone,
    consent_token: token,
    consent_token_expires_at: expiresAt,
    status: 'PENDING',
    legal_consent_confirmed: false,
  };

  const firstAttempt = await supabase.from('guardian_links').insert({
    mentor_id: params.mentorId,
    ...commonFields,
  });
  if (!firstAttempt.error) {
    return { error: null };
  }

  const msg = firstAttempt.error.message.toLowerCase();
  const code = firstAttempt.error.code ?? '';

  // Dự phòng 1: Cột mentor_id chưa có trong schema cache (PGRST204 / 42703) -> ghi bằng ward_id cũ
  if (code === 'PGRST204' || code === '42703' || msg.includes('mentor_id')) {
    const legacyAttempt = await supabase.from('guardian_links').insert({
      ward_id: params.mentorId,
      link_type: 'MENTOR_PARENT',
      ...commonFields,
    });
    if (!legacyAttempt.error) {
      return { error: null };
    }
    // Nếu cột link_type cũng không tồn tại, thử chỉ với ward_id
    if (legacyAttempt.error.message.toLowerCase().includes('link_type')) {
      const minimalWardAttempt = await supabase.from('guardian_links').insert({
        ward_id: params.mentorId,
        ...commonFields,
      });
      if (!minimalWardAttempt.error) {
        return { error: null };
      }
      return { error: minimalWardAttempt.error.message };
    }
    return { error: legacyAttempt.error.message };
  }

  // Dự phòng 2: Bảng có mentor_id nhưng vẫn còn ràng buộc NOT NULL trên ward_id / link_type cũ
  if (code === '23502' || msg.includes('ward_id') || msg.includes('link_type')) {
    const fallbackAttempt = await supabase.from('guardian_links').insert({
      mentor_id: params.mentorId,
      ward_id: params.mentorId,
      link_type: 'MENTOR_PARENT',
      ...commonFields,
    });
    if (!fallbackAttempt.error) {
      return { error: null };
    }
    return { error: fallbackAttempt.error.message };
  }

  return { error: firstAttempt.error.message };
}

/**
 * Đồng bộ thông tin phụ huynh / người giám hộ từ auth user_metadata vào guardian_links
 * ngay khi Mentor xác thực email hoặc đăng nhập (áp dụng cho cả Mentor <18 và >=18 tuổi).
 */
export async function syncMentorGuardianFromAuthUser(authUser: {
  id: string;
  user_metadata?: Record<string, unknown> | null;
} | null | undefined): Promise<void> {
  if (!supabase || !authUser?.id || !authUser.user_metadata) return;

  const meta = authUser.user_metadata;
  const metaRole = String(meta.role ?? '').trim().toUpperCase();
  if (metaRole && metaRole !== 'MENTOR') return;

  const metaName = String(meta.guardian_full_name ?? '').trim();
  const metaPhone = String(meta.guardian_phone ?? '').trim();
  if (!metaName && !metaPhone) return;

  // Kiểm tra xem đã có bản ghi đầy đủ chưa để tránh ghi đè không cần thiết
  const existing = await supabase
    .from('guardian_links')
    .select('id, status, guardian_full_name, guardian_phone')
    .eq('mentor_id', authUser.id)
    .limit(1);

  if (!existing.error && existing.data && existing.data.length > 0) {
    const row = existing.data[0] as {
      status: string;
      guardian_full_name?: string | null;
      guardian_phone?: string | null;
    };
    if (
      row.status === 'VERIFIED' ||
      (row.guardian_full_name?.trim() && row.guardian_phone?.trim())
    ) {
      return;
    }
  }

  await insertPendingGuardianLink({
    mentorId: authUser.id,
    guardianFullName: metaName,
    guardianPhone: metaPhone,
  });
}
