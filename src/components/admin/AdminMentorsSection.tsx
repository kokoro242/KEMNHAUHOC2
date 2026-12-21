import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Calculator,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Link2,
  Loader2,
  Lock,
  MessageSquareText,
  Pencil,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  buildGuardianConsentUrl,
  buildGuardianZaloMessage,
  generateGuardianConsentToken,
  getSevenDaysFromNowIso,
  insertPendingGuardianLink,
  isValidGuardianPhone,
  type GuardianConsentLinkRow,
} from '../../lib/guardianConsent';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import { formatVND, isUnder18Date } from '../../lib/utils';

interface MentorProfileAdminRow {
  user_id: string;
  school_or_org: string;
  is_under_18: boolean;
  achievements: string | null;
  preferred_platform: string;
  default_meeting_url: string | null;
  max_sessions_per_day: number;
  payout_rate_per_session: number;
  bank_name: string | null;
  bank_account_no: string | null;
  bank_account_holder: string | null;
  rating_avg: number;
  total_completed: number;
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  created_at: string;
  hasProfileRow?: boolean;
}

interface UserBasicRow {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  date_of_birth: string | null;
  created_at?: string | null;
}

interface MentorPayoutAdminRow {
  id: string;
  mentor_id: string;
  payout_month: string;
  completed_sessions: number;
  rate_per_session: number;
  total_amount: number;
  status: 'DRAFT' | 'CONFIRMED' | 'PAID';
  transfer_reference: string | null;
  paid_at: string | null;
}

const APPROVAL_LABELS: Record<MentorProfileAdminRow['approval_status'], string> = {
  PENDING: 'Chờ Admin kích hoạt',
  APPROVED: 'Đang hoạt động',
  REJECTED: 'Đã từ chối',
  SUSPENDED: 'Đã dừng hoạt động',
};

const PAYOUT_STATUS_LABELS: Record<MentorPayoutAdminRow['status'], string> = {
  DRAFT: 'Nháp',
  CONFIRMED: 'Đã chốt bảng kê',
  PAID: 'Đã chuyển khoản',
};

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function AdminMentorsSection() {
  const { profile } = useAuth();

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [mentors, setMentors] = useState<MentorProfileAdminRow[]>([]);
  const [usersMap, setUsersMap] = useState<Map<string, UserBasicRow>>(new Map());
  const [guardianLinkMap, setGuardianLinkMap] = useState<Map<string, GuardianConsentLinkRow>>(
    new Map()
  );
  const [payouts, setPayouts] = useState<MentorPayoutAdminRow[]>([]);

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [actingMentorId, setActingMentorId] = useState<string | null>(null);
  const [regeneratingMentorId, setRegeneratingMentorId] = useState<string | null>(null);
  const [editingGuardianMentorId, setEditingGuardianMentorId] = useState<string | null>(null);
  const [guardianNameDraft, setGuardianNameDraft] = useState('');
  const [guardianPhoneDraft, setGuardianPhoneDraft] = useState('');
  const [savingGuardianContact, setSavingGuardianContact] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Payout reconciliation controls
  const [payoutMonth, setPayoutMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [generatingPayouts, setGeneratingPayouts] = useState(false);
  const [transferRefs, setTransferRefs] = useState<Record<string, string>>({});
  const [updatingPayoutId, setUpdatingPayoutId] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadData = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const [mpRes, usersRes, glRes, payRes] = await Promise.all([
      supabase.from('mentor_profiles').select('*').order('created_at', { ascending: false }),
      supabase
        .from('users')
        .select('id, full_name, email, phone, date_of_birth, created_at')
        .eq('role', 'MENTOR')
        .order('created_at', { ascending: false }),
      supabase.from('guardian_links').select('*').order('created_at', { ascending: false }),
      supabase
        .from('mentor_payouts')
        .select('*')
        .order('payout_month', { ascending: false })
        .order('total_amount', { ascending: false }),
    ]);

    const userRows = (usersRes.data as UserBasicRow[] | null) ?? [];
    setUsersMap(new Map(userRows.map((u) => [u.id, u])));

    if (mpRes.error) {
      setFeedback({ type: 'error', text: extractSupabaseError('mentor_profiles', mpRes.error).message });
    } else {
      const existingProfiles = ((mpRes.data as MentorProfileAdminRow[] | null) ?? []).map((row) => ({
        ...row,
        hasProfileRow: true,
      }));
      const existingIds = new Set(existingProfiles.map((m) => m.user_id));

      // Bổ sung cả các Mentor vừa đăng ký nhưng chưa lưu bảng mentor_profiles để Admin có thể gửi link phụ huynh / kích hoạt / dừng hoạt động ngay
      const pendingUsersWithoutProfile: MentorProfileAdminRow[] = userRows
        .filter((u) => !existingIds.has(u.id))
        .map((u) => ({
          user_id: u.id,
          school_or_org: 'Chưa cập nhật trường/đơn vị',
          is_under_18: isUnder18Date(u.date_of_birth ?? ''),
          achievements: null,
          preferred_platform: 'GOOGLE_MEET',
          default_meeting_url: null,
          max_sessions_per_day: 4,
          payout_rate_per_session: 30000,
          bank_name: null,
          bank_account_no: null,
          bank_account_holder: null,
          rating_avg: 0,
          total_completed: 0,
          approval_status: 'PENDING',
          created_at: u.created_at ?? new Date().toISOString(),
          hasProfileRow: false,
        }));

      setMentors([...pendingUsersWithoutProfile, ...existingProfiles]);
    }

    if (glRes.data) {
      const linkMap = new Map<string, GuardianConsentLinkRow>();
      for (const raw of glRes.data as Array<GuardianConsentLinkRow & { link_type?: string | null }>) {
        if (raw.link_type === 'STUDENT_PARENT' && !raw.mentor_id) continue;
        const mentorKey = raw.mentor_id ?? raw.ward_id;
        if (!mentorKey) continue;
        const existing = linkMap.get(mentorKey);
        if (!existing || (raw.status === 'VERIFIED' && existing.status !== 'VERIFIED')) {
          linkMap.set(mentorKey, raw);
        }
      }
      setGuardianLinkMap(linkMap);
    }

    if (payRes.data) {
      setPayouts(payRes.data as MentorPayoutAdminRow[]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredMentors = useMemo(() => {
    if (statusFilter === 'ALL') return mentors;
    return mentors.filter((m) => m.approval_status === statusFilter);
  }, [mentors, statusFilter]);

  const monthPayouts = useMemo(
    () => payouts.filter((p) => p.payout_month.startsWith(payoutMonth)),
    [payouts, payoutMonth]
  );

  const copyTextToClipboard = async (text: string, successToast: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successToast);
    } catch {
      setFeedback({
        type: 'error',
        text: 'Trình duyệt không cho phép tự động sao chép. Vui lòng thử lại hoặc cấp quyền Clipboard.',
      });
    }
  };

  const openGuardianContactEditor = (
    mentorId: string,
    existingLink: GuardianConsentLinkRow | undefined
  ) => {
    setEditingGuardianMentorId(mentorId);
    setGuardianNameDraft(existingLink?.guardian_full_name?.trim() || '');
    setGuardianPhoneDraft(existingLink?.guardian_phone?.trim() || '');
    setFeedback(null);
  };

  const handleSaveGuardianContact = async (
    mentor: MentorProfileAdminRow,
    existingLink: GuardianConsentLinkRow | undefined
  ) => {
    if (!supabase) return;

    const cleanName = guardianNameDraft.trim();
    const cleanPhone = guardianPhoneDraft.trim();

    if (cleanName.length < 2) {
      setFeedback({
        type: 'error',
        text: 'Vui lòng nhập đầy đủ Họ tên Phụ huynh (tối thiểu 2 ký tự).',
      });
      return;
    }

    if (!isValidGuardianPhone(cleanPhone)) {
      setFeedback({
        type: 'error',
        text: 'Số điện thoại Phụ huynh không hợp lệ. Vui lòng nhập đúng 9–12 chữ số.',
      });
      return;
    }

    setSavingGuardianContact(true);
    setFeedback(null);

    if (existingLink) {
      const nextToken = existingLink.consent_token || generateGuardianConsentToken();
      const nextExpiresAt =
        existingLink.consent_token_expires_at &&
        new Date(existingLink.consent_token_expires_at).getTime() > Date.now()
          ? existingLink.consent_token_expires_at
          : getSevenDaysFromNowIso();

      const { error } = await supabase
        .from('guardian_links')
        .update({
          guardian_full_name: cleanName,
          guardian_phone: cleanPhone,
          consent_token: nextToken,
          consent_token_expires_at: nextExpiresAt,
          status: 'PENDING',
          legal_consent_confirmed: false,
        })
        .eq('id', existingLink.id);

      setSavingGuardianContact(false);
      if (error) {
        setFeedback({ type: 'error', text: extractSupabaseError('guardian_links', error).message });
        return;
      }

      setGuardianLinkMap((prev) => {
        const next = new Map(prev);
        next.set(mentor.user_id, {
          ...existingLink,
          guardian_full_name: cleanName,
          guardian_phone: cleanPhone,
          consent_token: nextToken,
          consent_token_expires_at: nextExpiresAt,
          status: 'PENDING',
          legal_consent_confirmed: false,
        });
        return next;
      });
      setEditingGuardianMentorId(null);
      showToast(
        mentor.is_under_18
          ? 'Đã lưu Họ tên & SĐT phụ huynh — link xác nhận đã sẵn sàng!'
          : 'Đã lưu thông tin người giám hộ / liên hệ dự phòng của Mentor!'
      );
      return;
    }

    const { error } = await insertPendingGuardianLink({
      mentorId: mentor.user_id,
      guardianFullName: cleanName,
      guardianPhone: cleanPhone,
    });
    setSavingGuardianContact(false);

    if (error) {
      setFeedback({ type: 'error', text: `Không thể lưu thông tin phụ huynh: ${error}` });
      return;
    }

    setEditingGuardianMentorId(null);
    showToast(
      mentor.is_under_18
        ? 'Đã lưu thông tin phụ huynh và tạo link xác nhận mới (hiệu lực 7 ngày)!'
        : 'Đã lưu thông tin người giám hộ / liên hệ dự phòng của Mentor!'
    );
    void loadData();
  };

  const handleCopyConsentLink = async (
    mentorId: string,
    link: GuardianConsentLinkRow | undefined
  ) => {
    if (!link?.guardian_phone?.trim()) {
      openGuardianContactEditor(mentorId, link);
      setFeedback({
        type: 'error',
        text: 'Vui lòng nhập Họ tên & SĐT phụ huynh trước khi gửi link xác nhận để phụ huynh có thể đối chiếu SĐT.',
      });
      return;
    }
    if (!link?.consent_token) {
      setFeedback({
        type: 'error',
        text: 'Chưa có đường dẫn xác nhận cho Mentor này. Hãy bấm "Tạo lại link mới".',
      });
      return;
    }
    const url = buildGuardianConsentUrl(link.consent_token);
    await copyTextToClipboard(url, 'Đã sao chép link xác nhận gửi phụ huynh!');
  };

  const handleCopySampleMessage = async (
    mentorId: string,
    mentorName: string,
    link: GuardianConsentLinkRow | undefined
  ) => {
    if (!link?.guardian_phone?.trim()) {
      openGuardianContactEditor(mentorId, link);
      setFeedback({
        type: 'error',
        text: 'Vui lòng nhập Họ tên & SĐT phụ huynh trước khi gửi tin nhắn xác nhận.',
      });
      return;
    }
    if (!link?.consent_token) {
      setFeedback({
        type: 'error',
        text: 'Chưa có đường dẫn xác nhận cho Mentor này. Hãy bấm "Tạo lại link mới".',
      });
      return;
    }
    const consentUrl = buildGuardianConsentUrl(link.consent_token);
    const message = buildGuardianZaloMessage({
      mentorName,
      guardianName: link.guardian_full_name,
      consentUrl,
    });
    await copyTextToClipboard(message, 'Đã sao chép tin nhắn mẫu gửi Zalo/SMS cho phụ huynh!');
  };

  const handleRegenerateConsentLink = async (
    mentor: MentorProfileAdminRow,
    existingLink: GuardianConsentLinkRow | undefined
  ) => {
    if (!supabase) return;

    if (!existingLink?.guardian_phone?.trim() || !isValidGuardianPhone(existingLink.guardian_phone)) {
      openGuardianContactEditor(mentor.user_id, existingLink);
      setFeedback({
        type: 'error',
        text: 'Cần cập nhật Họ tên & SĐT phụ huynh hợp lệ trước khi tạo link xác nhận (nếu để trống SĐT, phụ huynh mở link sẽ không thể xác thực).',
      });
      return;
    }

    setRegeneratingMentorId(mentor.user_id);
    setFeedback(null);

    const newToken = generateGuardianConsentToken();
    const newExpiresAt = getSevenDaysFromNowIso();

    const { error } = await supabase
      .from('guardian_links')
      .update({
        consent_token: newToken,
        consent_token_expires_at: newExpiresAt,
        status: 'PENDING',
        legal_consent_confirmed: false,
      })
      .eq('id', existingLink.id);

    setRegeneratingMentorId(null);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('guardian_links', error).message });
      return;
    }

    setGuardianLinkMap((prev) => {
      const next = new Map(prev);
      next.set(mentor.user_id, {
        ...existingLink,
        consent_token: newToken,
        consent_token_expires_at: newExpiresAt,
        status: 'PENDING',
        legal_consent_confirmed: false,
      });
      return next;
    });
    showToast('Đã tạo lại link xác nhận mới (gia hạn thêm 7 ngày)!');
  };

  const handleUpdateApproval = async (
    mentor: MentorProfileAdminRow,
    nextStatus: MentorProfileAdminRow['approval_status']
  ) => {
    if (!supabase || !profile) return;

    // Kiểm tra chốt chặn pháp lý <18 tuổi tuyệt đối
    const guardianLink = guardianLinkMap.get(mentor.user_id);
    const hasConsent = guardianLink?.status === 'VERIFIED';
    if (nextStatus === 'APPROVED' && mentor.is_under_18 && !hasConsent) {
      setFeedback({
        type: 'error',
        text: 'KHÔNG THỂ PHÊ DUYỆT: Mentor dưới 18 tuổi chưa có xác nhận đồng thuận từ Phụ huynh.',
      });
      return;
    }

    setActingMentorId(mentor.user_id);
    setFeedback(null);

    const nowIso = new Date().toISOString();
    const { error } =
      mentor.hasProfileRow === false
        ? await supabase.from('mentor_profiles').upsert(
            {
              user_id: mentor.user_id,
              school_or_org: mentor.school_or_org,
              is_under_18: mentor.is_under_18,
              preferred_platform: mentor.preferred_platform || 'GOOGLE_MEET',
              max_sessions_per_day: mentor.max_sessions_per_day || 4,
              payout_rate_per_session: mentor.payout_rate_per_session || 30000,
              approval_status: nextStatus,
              approved_by: profile.id,
              approved_at: nowIso,
            },
            { onConflict: 'user_id' }
          )
        : await supabase
            .from('mentor_profiles')
            .update({
              approval_status: nextStatus,
              approved_by: profile.id,
              approved_at: nowIso,
            })
            .eq('user_id', mentor.user_id);

    setActingMentorId(null);

    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('mentor_profiles', error).message });
      return;
    }

    setMentors((prev) =>
      prev.map((m) =>
        m.user_id === mentor.user_id
          ? { ...m, approval_status: nextStatus, hasProfileRow: true }
          : m
      )
    );

    const actionMessage =
      nextStatus === 'APPROVED'
        ? 'Đã kích hoạt tài khoản Mentor — Mentor đã có thể nhận lớp.'
        : nextStatus === 'SUSPENDED'
          ? 'Đã dừng hoạt động Mentor — Mentor không thể nhận lớp mới cho đến khi được Admin kích hoạt lại.'
          : `Đã cập nhật trạng thái hồ sơ sang "${APPROVAL_LABELS[nextStatus]}".`;

    setFeedback({ type: 'success', text: actionMessage });
    showToast(actionMessage);
  };

  const handleGenerateMonthlyPayouts = async () => {
    if (!supabase) return;
    setGeneratingPayouts(true);
    setFeedback(null);

    const monthStart = `${payoutMonth}-01`;
    const [yearStr, monthStr] = payoutMonth.split('-');
    const nextMonthDate = new Date(Number(yearStr), Number(monthStr), 1);
    const monthEnd = `${nextMonthDate.getFullYear()}-${String(
      nextMonthDate.getMonth() + 1
    ).padStart(2, '0')}-01`;

    // Đếm tất cả các buổi COMPLETED trong tháng đã chọn
    const { data: completedRows, error: bkError } = await supabase
      .from('bookings')
      .select('mentor_id')
      .eq('status', 'COMPLETED')
      .gte('booking_date', monthStart)
      .lt('booking_date', monthEnd);

    if (bkError) {
      setGeneratingPayouts(false);
      setFeedback({ type: 'error', text: extractSupabaseError('bookings', bkError).message });
      return;
    }

    const countByMentor = new Map<string, number>();
    for (const row of (completedRows as Array<{ mentor_id: string }> | null) ?? []) {
      countByMentor.set(row.mentor_id, (countByMentor.get(row.mentor_id) ?? 0) + 1);
    }

    if (countByMentor.size === 0) {
      setGeneratingPayouts(false);
      setFeedback({
        type: 'error',
        text: `Tháng ${payoutMonth} chưa có buổi học nào đã hoàn thành để chốt bảng kê.`,
      });
      return;
    }

    const mentorRateMap = new Map(mentors.map((m) => [m.user_id, m.payout_rate_per_session || 30000]));

    let upsertedCount = 0;
    for (const [mentorId, sessions] of countByMentor.entries()) {
      const rate = mentorRateMap.get(mentorId) ?? 30000;
      const totalAmount = sessions * rate;

      const existing = payouts.find(
        (p) => p.mentor_id === mentorId && p.payout_month.startsWith(payoutMonth)
      );

      if (existing) {
        if (existing.status === 'PAID') continue; // Không ghi đè kỳ đã chi trả
        const { error } = await supabase
          .from('mentor_payouts')
          .update({
            completed_sessions: sessions,
            rate_per_session: rate,
            total_amount: totalAmount,
            status: 'CONFIRMED',
          })
          .eq('id', existing.id);
        if (!error) upsertedCount += 1;
      } else {
        const { error } = await supabase.from('mentor_payouts').insert({
          mentor_id: mentorId,
          payout_month: monthStart,
          completed_sessions: sessions,
          rate_per_session: rate,
          total_amount: totalAmount,
          status: 'CONFIRMED',
        });
        if (!error) upsertedCount += 1;
      }
    }

    setGeneratingPayouts(false);
    setFeedback({
      type: 'success',
      text: `Đã chốt bảng kê thù lao tháng ${payoutMonth} cho ${upsertedCount} Mentor.`,
    });
    void loadData();
  };

  const handleMarkPayoutPaid = async (payout: MentorPayoutAdminRow) => {
    if (!supabase) return;
    setUpdatingPayoutId(payout.id);
    setFeedback(null);

    const refCode = transferRefs[payout.id]?.trim() || `PAY-${payout.payout_month.slice(0, 7)}-${payout.mentor_id.slice(0, 6).toUpperCase()}`;

    const { error } = await supabase
      .from('mentor_payouts')
      .update({
        status: 'PAID',
        transfer_reference: refCode,
        paid_at: new Date().toISOString(),
      })
      .eq('id', payout.id);

    setUpdatingPayoutId(null);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('mentor_payouts', error).message });
      return;
    }

    setFeedback({ type: 'success', text: `Đã đánh dấu chi trả thành công (Mã GD: ${refCode}).` });
    void loadData();
  };

  const handleExportCsv = () => {
    const rowsToExport = monthPayouts;
    if (rowsToExport.length === 0) {
      setFeedback({
        type: 'error',
        text: `Tháng ${payoutMonth} chưa có dữ liệu bảng kê thù lao để xuất file CSV.`,
      });
      return;
    }

    const mentorProfileMap = new Map(mentors.map((m) => [m.user_id, m]));

    const headers = [
      'Thang_Doi_Soat',
      'Ho_Ten_Mentor',
      'Email',
      'So_Dien_Thoai',
      'Ngan_Hang',
      'So_Tai_Khoan',
      'Chu_Tai_Khoan',
      'So_Buoi_Hoan_Thanh',
      'Don_Gia_VND',
      'Tong_Thu_Lao_VND',
      'Trang_Thai',
      'Ma_Giao_Dich',
      'Ngay_Chi_Tra',
    ];

    const lines = [
      headers.join(','),
      ...rowsToExport.map((p) => {
        const user = usersMap.get(p.mentor_id);
        const mp = mentorProfileMap.get(p.mentor_id);
        return [
          p.payout_month.slice(0, 7),
          user?.full_name ?? p.mentor_id,
          user?.email ?? '',
          user?.phone ?? '',
          mp?.bank_name ?? '',
          mp?.bank_account_no ?? '',
          mp?.bank_account_holder ?? '',
          p.completed_sessions,
          p.rate_per_session,
          p.total_amount,
          PAYOUT_STATUS_LABELS[p.status] ?? p.status,
          p.transfer_reference ?? '',
          p.paid_at ? new Date(p.paid_at).toLocaleDateString('vi-VN') : '',
        ]
          .map(escapeCsvCell)
          .join(',');
      }),
    ];

    // Thêm BOM \uFEFF để Excel đọc tiếng Việt UTF-8 chính xác
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `KEMNHAUHOC_DoiSoat_Mentor_${payoutMonth}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Mentor, Pháp lý & Đối soát thù lao</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Phê duyệt hồ sơ Mentor mới với chốt chặn pháp lý bắt buộc cho Mentor dưới 18 tuổi, chốt
          bảng kê tháng và xuất CSV chuyển khoản.
        </p>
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
          <span className="text-sm">Đang tải hồ sơ Mentor và bảng đối soát...</span>
        </div>
      ) : (
        <>
          {/* PHẦN 1: DUYỆT HỒ SƠ MENTOR + CHỐT CHẶN PHÁP LÝ < 18 TUỔI */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Danh sách hồ sơ Mentor ({filteredMentors.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mentor dưới 18 tuổi bắt buộc có xác nhận đồng thuận từ Phụ huynh qua link xác nhận
                  mới mở khóa nút Kích hoạt nhận lớp.
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'PENDING', label: 'Chờ kích hoạt' },
                  { id: 'APPROVED', label: 'Đang hoạt động' },
                  { id: 'SUSPENDED', label: 'Đã dừng' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStatusFilter(item.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                      statusFilter === item.id
                        ? 'bg-white text-sky-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredMentors.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Chưa có hồ sơ Mentor nào trong danh mục lọc này.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredMentors.map((mentor) => {
                  const user = usersMap.get(mentor.user_id);
                  const mentorName = user?.full_name ?? 'Mentor';
                  const guardianLink = guardianLinkMap.get(mentor.user_id);
                  const hasVerifiedConsent = guardianLink?.status === 'VERIFIED';
                  const isBlockedUnder18 = mentor.is_under_18 && !hasVerifiedConsent;
                  const isBusy = actingMentorId === mentor.user_id;
                  const isRegenerating = regeneratingMentorId === mentor.user_id;
                  const expiresAtMs = guardianLink?.consent_token_expires_at
                    ? new Date(guardianLink.consent_token_expires_at).getTime()
                    : null;
                  const isLinkExpired =
                    expiresAtMs !== null && !Number.isNaN(expiresAtMs) && expiresAtMs < Date.now();

                  return (
                    <div
                      key={mentor.user_id}
                      className={`p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4 ${
                        mentor.approval_status === 'SUSPENDED'
                          ? 'bg-red-50/30'
                          : isBlockedUnder18
                            ? 'bg-amber-50/35'
                            : 'bg-white'
                      }`}
                    >
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <p className="text-sm font-bold text-slate-900">{mentorName}</p>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs font-mono text-slate-600">
                            {user?.email ?? mentor.user_id}
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          {user?.phone?.trim() ? (
                            <button
                              type="button"
                              onClick={() =>
                                void copyTextToClipboard(
                                  user.phone!.trim(),
                                  `Đã sao chép SĐT Mentor ${mentorName}: ${user.phone!.trim()}`
                                )
                              }
                              title="Bấm để sao chép SĐT Mentor"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-mono font-semibold tabular-nums transition-colors"
                            >
                              <Phone className="w-3 h-3 text-sky-600 shrink-0" />
                              <span>{user.phone.trim()}</span>
                              <Copy className="w-3 h-3 text-slate-400 shrink-0" />
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                              <Phone className="w-3 h-3 shrink-0" />
                              <span>Chưa có SĐT Mentor</span>
                            </span>
                          )}
                          <span className="text-xs text-slate-400">·</span>
                          <span
                            className={`text-xs font-bold ${
                              mentor.approval_status === 'APPROVED'
                                ? 'text-emerald-700'
                                : mentor.approval_status === 'SUSPENDED' ||
                                    mentor.approval_status === 'REJECTED'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {APPROVAL_LABELS[mentor.approval_status]}
                          </span>
                        </div>

                        <p className="text-xs text-slate-600">
                          Trường: <strong className="text-slate-800">{mentor.school_or_org}</strong> ·
                          Giới hạn {mentor.max_sessions_per_day} buổi/ngày · Ngân hàng:{' '}
                          {mentor.bank_name
                            ? `${mentor.bank_name} (${mentor.bank_account_no ?? '—'})`
                            : 'Chưa cập nhật'}
                        </p>

                        {mentor.achievements && (
                          <p className="text-xs text-slate-600 line-clamp-2">
                            Thành tích: {mentor.achievements}
                          </p>
                        )}

                        {/* THÔNG TIN & HÀNH ĐỘNG XÁC NHẬN PHỤ HUYNH CHO MENTOR DƯỚI 18 TUỔI */}
                        {mentor.is_under_18 && (
                          <div
                            className={`mt-2 p-3.5 rounded-xl border space-y-2.5 ${
                              hasVerifiedConsent
                                ? 'border-emerald-200 bg-emerald-50/70'
                                : 'border-amber-300 bg-amber-50/90'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-800">
                                <span className="inline-flex items-center gap-1.5 font-semibold">
                                  <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                  <span>SĐT phụ huynh:</span>
                                  <span className="font-mono font-bold tabular-nums text-slate-900">
                                    {guardianLink?.guardian_phone || 'Chưa cập nhật'}
                                  </span>
                                </span>
                                {guardianLink?.guardian_full_name && (
                                  <>
                                    <span className="text-slate-400">·</span>
                                    <span>
                                      Phụ huynh:{' '}
                                      <strong className="text-slate-900">
                                        {guardianLink.guardian_full_name}
                                      </strong>
                                    </span>
                                  </>
                                )}
                              </div>

                              {hasVerifiedConsent ? (
                                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
                                  <ShieldCheck className="w-4 h-4 shrink-0" />
                                  <span>Phụ huynh đã xác nhận</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 font-bold text-amber-800">
                                  <Clock className="w-4 h-4 shrink-0 text-amber-600" />
                                  <span>Chờ phụ huynh xác nhận</span>
                                </span>
                              )}
                            </div>

                            {!hasVerifiedConsent && (
                              <>
                                <div className="flex flex-wrap items-center gap-2 text-xs text-amber-900">
                                  <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                  <span>
                                    Nút Phê duyệt bị khóa cứng cho tới khi phụ huynh xác nhận qua
                                    đường dẫn.
                                  </span>
                                  {guardianLink?.consent_token_expires_at && (
                                    <span
                                      className={`font-mono tabular-nums ${
                                        isLinkExpired ? 'text-red-700 font-bold' : 'text-amber-800'
                                      }`}
                                    >
                                      {isLinkExpired
                                        ? '(Link đã hết hạn — vui lòng tạo lại link mới)'
                                        : `(Hạn link: ${new Date(
                                            guardianLink.consent_token_expires_at
                                          ).toLocaleDateString('vi-VN')})`}
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      editingGuardianMentorId === mentor.user_id
                                        ? setEditingGuardianMentorId(null)
                                        : openGuardianContactEditor(mentor.user_id, guardianLink)
                                    }
                                    className={`inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                                      !guardianLink?.guardian_phone?.trim()
                                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                        : 'bg-white hover:bg-slate-50 border border-amber-300 text-slate-900'
                                    }`}
                                  >
                                    <Pencil className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      {!guardianLink?.guardian_phone?.trim()
                                        ? 'Nhập SĐT phụ huynh'
                                        : 'Sửa thông tin phụ huynh'}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={
                                      !guardianLink?.consent_token ||
                                      !guardianLink?.guardian_phone?.trim()
                                    }
                                    onClick={() =>
                                      void handleCopyConsentLink(mentor.user_id, guardianLink)
                                    }
                                    className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg bg-white hover:bg-slate-50 border border-amber-300 disabled:opacity-50 text-slate-900 text-xs font-semibold whitespace-nowrap transition-colors"
                                  >
                                    <Link2 className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                                    <span>Copy link xác nhận</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={
                                      !guardianLink?.consent_token ||
                                      !guardianLink?.guardian_phone?.trim()
                                    }
                                    onClick={() =>
                                      void handleCopySampleMessage(
                                        mentor.user_id,
                                        mentorName,
                                        guardianLink
                                      )
                                    }
                                    className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg bg-white hover:bg-slate-50 border border-amber-300 disabled:opacity-50 text-slate-900 text-xs font-semibold whitespace-nowrap transition-colors"
                                  >
                                    <MessageSquareText className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>Copy tin nhắn mẫu</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isRegenerating}
                                    onClick={() =>
                                      void handleRegenerateConsentLink(mentor, guardianLink)
                                    }
                                    className={`inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                                      guardianLink?.guardian_phone?.trim() &&
                                      (isLinkExpired || !guardianLink?.consent_token)
                                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                        : 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                                    }`}
                                  >
                                    {isRegenerating ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                    ) : (
                                      <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    <span>
                                      {guardianLink?.consent_token
                                        ? 'Tạo lại link mới (+7 ngày)'
                                        : 'Tạo link xác nhận'}
                                    </span>
                                  </button>
                                </div>

                                {editingGuardianMentorId === mentor.user_id && (
                                  <div className="mt-2 p-3 rounded-lg bg-white border border-amber-300 space-y-2.5">
                                    <p className="text-xs font-bold text-slate-800">
                                      Cập nhật thông tin Phụ huynh cho {mentorName}
                                    </p>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                      <div>
                                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                          Họ tên Phụ huynh
                                        </label>
                                        <input
                                          type="text"
                                          value={guardianNameDraft}
                                          onChange={(e) => setGuardianNameDraft(e.target.value)}
                                          placeholder="Ví dụ: Nguyễn Văn Minh"
                                          className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                          Số điện thoại Phụ huynh (dùng để xác thực link)
                                        </label>
                                        <input
                                          type="tel"
                                          value={guardianPhoneDraft}
                                          onChange={(e) => setGuardianPhoneDraft(e.target.value)}
                                          placeholder="Ví dụ: 0912345678"
                                          className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:border-sky-600"
                                        />
                                      </div>
                                    </div>
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        disabled={savingGuardianContact}
                                        onClick={() => setEditingGuardianMentorId(null)}
                                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600"
                                      >
                                        Hủy
                                      </button>
                                      <button
                                        type="button"
                                        disabled={savingGuardianContact}
                                        onClick={() =>
                                          void handleSaveGuardianContact(mentor, guardianLink)
                                        }
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold"
                                      >
                                        {savingGuardianContact && (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        )}
                                        <span>Lưu & Sẵn sàng gửi link</span>
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}

                        {/* THÔNG TIN NGƯỜI GIÁM HỘ / LIÊN HỆ DỰ PHÒNG CHO MENTOR >= 18 TUỔI */}
                        {!mentor.is_under_18 && (
                          <div className="mt-2 p-3 rounded-xl border border-slate-200 bg-slate-50/80 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-700">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                                  <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                  <span>Liên hệ phụ huynh dự phòng (≥18t):</span>
                                </span>
                                {guardianLink?.guardian_full_name?.trim() ||
                                guardianLink?.guardian_phone?.trim() ? (
                                  <>
                                    {guardianLink.guardian_full_name?.trim() && (
                                      <strong className="text-slate-900">
                                        {guardianLink.guardian_full_name.trim()}
                                      </strong>
                                    )}
                                    {guardianLink.guardian_phone?.trim() && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void copyTextToClipboard(
                                            guardianLink.guardian_phone!.trim(),
                                            `Đã sao chép SĐT dự phòng: ${guardianLink.guardian_phone!.trim()}`
                                          )
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:bg-slate-100 font-mono font-semibold text-slate-900 tabular-nums"
                                      >
                                        <span>{guardianLink.guardian_phone.trim()}</span>
                                        <Copy className="w-3 h-3 text-slate-400" />
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-slate-500">
                                    Chưa cung cấp (không bắt buộc xác nhận)
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  editingGuardianMentorId === mentor.user_id
                                    ? setEditingGuardianMentorId(null)
                                    : openGuardianContactEditor(mentor.user_id, guardianLink)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold whitespace-nowrap"
                              >
                                <Pencil className="w-3 h-3 shrink-0" />
                                <span>
                                  {guardianLink?.guardian_phone?.trim()
                                    ? 'Sửa liên hệ dự phòng'
                                    : 'Bổ sung liên hệ dự phòng'}
                                </span>
                              </button>
                            </div>

                            {editingGuardianMentorId === mentor.user_id && (
                              <div className="mt-2 p-3 rounded-lg bg-white border border-slate-300 space-y-2.5">
                                <p className="text-xs font-bold text-slate-800">
                                  Cập nhật người giám hộ / liên hệ dự phòng cho {mentorName}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Họ tên Phụ huynh / Người thân
                                    </label>
                                    <input
                                      type="text"
                                      value={guardianNameDraft}
                                      onChange={(e) => setGuardianNameDraft(e.target.value)}
                                      placeholder="Ví dụ: Nguyễn Văn Minh"
                                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Số điện thoại liên hệ dự phòng
                                    </label>
                                    <input
                                      type="tel"
                                      value={guardianPhoneDraft}
                                      onChange={(e) => setGuardianPhoneDraft(e.target.value)}
                                      placeholder="Ví dụ: 0912345678"
                                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:border-sky-600"
                                    />
                                  </div>
                                </div>
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={savingGuardianContact}
                                    onClick={() => setEditingGuardianMentorId(null)}
                                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600"
                                  >
                                    Hủy
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingGuardianContact}
                                    onClick={() =>
                                      void handleSaveGuardianContact(mentor, guardianLink)
                                    }
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold"
                                  >
                                    {savingGuardianContact && (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    )}
                                    <span>Lưu liên hệ dự phòng</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Cụm nút hành động kích hoạt / dừng hoạt động Mentor */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {mentor.approval_status !== 'APPROVED' && (
                          <button
                            type="button"
                            disabled={isBusy || isBlockedUnder18}
                            onClick={() => void handleUpdateApproval(mentor, 'APPROVED')}
                            title={
                              isBlockedUnder18
                                ? 'Khóa cứng: cần phụ huynh xác nhận đồng thuận trước khi Admin kích hoạt'
                                : mentor.approval_status === 'SUSPENDED'
                                  ? 'Kích hoạt lại quyền nhận lớp cho Mentor'
                                  : 'Kích hoạt tài khoản để Mentor bắt đầu nhận lớp'
                            }
                            className={`inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                              isBlockedUnder18
                                ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                                : 'bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white'
                            }`}
                          >
                            {isBlockedUnder18 ? (
                              <Lock className="w-3.5 h-3.5" />
                            ) : isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isBlockedUnder18
                                ? 'Chờ phụ huynh (<18t)'
                                : mentor.approval_status === 'SUSPENDED'
                                  ? 'Kích hoạt lại'
                                  : 'Kích hoạt nhận lớp'}
                            </span>
                          </button>
                        )}

                        {mentor.approval_status !== 'SUSPENDED' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUpdateApproval(mentor, 'SUSPENDED')}
                            className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold whitespace-nowrap transition-colors"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Ban className="w-3.5 h-3.5" />
                            )}
                            <span>Dừng hoạt động</span>
                          </button>
                        )}

                        {mentor.approval_status === 'PENDING' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUpdateApproval(mentor, 'REJECTED')}
                            className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Từ chối</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* PHẦN 2: CHỐT BẢNG KÊ THÙ LAO MENTOR_PAYOUTS & XUẤT CSV */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Chốt bảng kê thù lao Mentor
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tổng hợp tự động các buổi học đã hoàn thành theo tháng, đánh dấu chi trả và xuất
                  file CSV chuyển khoản ngân hàng.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="month"
                  aria-label="Chọn tháng chốt bảng kê"
                  value={payoutMonth}
                  onChange={(e) => setPayoutMonth(e.target.value)}
                  className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono tabular-nums"
                />
                <button
                  type="button"
                  disabled={generatingPayouts}
                  onClick={() => void handleGenerateMonthlyPayouts()}
                  className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap"
                >
                  {generatingPayouts ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Calculator className="w-3.5 h-3.5" />
                  )}
                  <span>Chốt bảng kê tháng {payoutMonth}</span>
                </button>
                <button
                  type="button"
                  disabled={monthPayouts.length === 0}
                  onClick={handleExportCsv}
                  title={
                    monthPayouts.length === 0
                      ? `Tháng ${payoutMonth} chưa có bảng kê để xuất CSV`
                      : `Xuất bảng kê tháng ${payoutMonth} (${monthPayouts.length} Mentor)`
                  }
                  className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 text-xs font-semibold whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-sky-600" />
                  <span>Xuất CSV tháng {payoutMonth}</span>
                </button>
              </div>
            </div>

            {monthPayouts.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Tháng <strong className="font-mono text-slate-700">{payoutMonth}</strong> chưa có
                bảng kê thù lao nào. Bấm{' '}
                <strong>"Chốt bảng kê tháng {payoutMonth}"</strong> để tổng hợp các buổi đã hoàn
                thành trong tháng này.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                      <th className="py-3 px-4 font-semibold">Tháng</th>
                      <th className="py-3 px-4 font-semibold">Mentor & Ngân hàng</th>
                      <th className="py-3 px-4 font-semibold text-right">Số buổi</th>
                      <th className="py-3 px-4 font-semibold text-right">Tổng thù lao</th>
                      <th className="py-3 px-4 font-semibold">Trạng thái</th>
                      <th className="py-3 px-4 font-semibold">Xác nhận chi trả</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthPayouts.map((p) => {
                      const user = usersMap.get(p.mentor_id);
                      const mp = mentors.find((m) => m.user_id === p.mentor_id);
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono font-semibold tabular-nums text-slate-900">
                            {p.payout_month.slice(0, 7)}
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-semibold text-slate-900">
                              {user?.full_name ?? p.mentor_id.slice(0, 8)}
                            </p>
                            <p className="text-xs text-slate-500 font-mono">
                              {mp?.bank_name
                                ? `${mp.bank_name} · ${mp.bank_account_no ?? '—'} · ${mp.bank_account_holder ?? ''}`
                                : 'Chưa có thông tin ngân hàng'}
                            </p>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-800">
                            {p.completed_sessions}
                          </td>
                          <td className="py-3 px-4 font-mono font-bold tabular-nums text-right text-emerald-700">
                            {formatVND(p.total_amount)}
                          </td>
                          <td className="py-3 px-4 text-xs font-semibold text-slate-700">
                            {PAYOUT_STATUS_LABELS[p.status]}
                          </td>
                          <td className="py-3 px-4">
                            {p.status === 'PAID' ? (
                              <span className="text-xs font-mono text-slate-500 tabular-nums">
                                {p.transfer_reference || 'Đã thanh toán'}
                                {p.paid_at ? ` · ${new Date(p.paid_at).toLocaleDateString('vi-VN')}` : ''}
                              </span>
                            ) : (
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={transferRefs[p.id] ?? ''}
                                  onChange={(e) =>
                                    setTransferRefs((prev) => ({
                                      ...prev,
                                      [p.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Mã GD ngân hàng..."
                                  className="w-36 h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono"
                                />
                                <button
                                  type="button"
                                  disabled={updatingPayoutId === p.id}
                                  onClick={() => void handleMarkPayoutPaid(p)}
                                  className="inline-flex items-center gap-1 min-h-8 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                                >
                                  {updatingPayoutId === p.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <AlertTriangle className="w-3 h-3 hidden" />
                                  )}
                                  <span>Đã chi trả</span>
                                </button>
                              </div>
                            )}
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

      {/* Toast nổi khi Admin sao chép link xác nhận / tin nhắn mẫu */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold shadow-xl border border-slate-700 flex items-center gap-2.5"
        >
          <Copy className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
