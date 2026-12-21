import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  Crown,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Unlock,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  ADMIN_PERMISSION_META,
  ADMIN_ROLE_PRESETS,
  ALL_ADMIN_PERMISSIONS,
  ASSIGNABLE_ADMIN2_PERMISSIONS,
  fetchAdminRbacConfig,
  manageAccountRole,
  normalizeAdminLevel,
  resolveAdminAccess,
  sanitizeAdminPermissions,
  type AdminRbacConfig,
} from '../../lib/adminRbac';
import {
  insertPendingGuardianLink,
  isValidGuardianPhone,
} from '../../lib/guardianConsent';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import {
  calculateAge,
  formatVietnameseDate,
  isUnder18Date,
  normalizeVietnamese,
} from '../../lib/utils';
import type { AdminLevel, AdminPermissionKey, UserRole } from '../../types/database';

interface ManagedAccountRow {
  id: string;
  role: UserRole;
  admin_level: AdminLevel | null;
  admin_permissions: AdminPermissionKey[] | null;
  full_name: string;
  email: string;
  phone: string | null;
  date_of_birth: string | null;
  grade_id: number | null;
  status: 'ACTIVE' | 'INACTIVE' | 'BANNED';
  created_at: string;
}

interface MentorProfileMini {
  user_id: string;
  school_or_org: string | null;
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
}

type RoleFilter = 'ALL' | 'STUDENT' | 'MENTOR' | 'ADMIN' | 'PARENT';

function normalizeUserRole(raw: unknown): UserRole {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (upper === 'ADMIN' || upper === 'MENTOR' || upper === 'PARENT' || upper === 'STUDENT') {
    return upper;
  }
  return 'STUDENT';
}

export function AdminAccountsSection() {
  const { profile, refreshProfile } = useAuth();

  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<ManagedAccountRow[]>([]);
  const [mentorMap, setMentorMap] = useState<Map<string, MentorProfileMini>>(new Map());
  const [rbacConfig, setRbacConfig] = useState<AdminRbacConfig>({ admins: {} });

  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Modal state: Convert Student -> Mentor
  const [mentorModalUser, setMentorModalUser] = useState<ManagedAccountRow | null>(null);
  const [mentorSchoolInput, setMentorSchoolInput] = useState('');
  const [mentorApprovalInput, setMentorApprovalInput] = useState<'PENDING' | 'APPROVED'>('PENDING');
  const [mentorGuardianNameInput, setMentorGuardianNameInput] = useState('');
  const [mentorGuardianPhoneInput, setMentorGuardianPhoneInput] = useState('');
  const [mentorModalError, setMentorModalError] = useState<string | null>(null);

  // Modal state: Promote / Edit Admin permissions
  const [adminModalUser, setAdminModalUser] = useState<ManagedAccountRow | null>(null);
  const [selectedAdminLevel, setSelectedAdminLevel] = useState<AdminLevel>(2);
  const [selectedPermissions, setSelectedPermissions] = useState<AdminPermissionKey[]>([
    'overview',
    'catalog',
  ]);

  // Modal state: Confirm Demote, Lock/Unlock, or Send Reset Password Email
  const [confirmAction, setConfirmAction] = useState<{
    user: ManagedAccountRow;
    kind: 'DEMOTE_TO_STUDENT' | 'DEMOTE_TO_MENTOR' | 'TOGGLE_BAN' | 'SEND_RESET_PASSWORD';
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const [usersRes, mentorsRes, rbacRes] = await Promise.all([
      supabase.from('users').select('*').order('created_at', { ascending: false }),
      supabase.from('mentor_profiles').select('user_id, school_or_org, approval_status'),
      fetchAdminRbacConfig(),
    ]);

    if (usersRes.error) {
      setFeedback({
        type: 'error',
        text: `Không thể tải danh sách tài khoản: ${extractSupabaseError('users', usersRes.error).message}`,
      });
    } else {
      const rawRows = (usersRes.data as Record<string, unknown>[] | null) ?? [];
      const mapped: ManagedAccountRow[] = rawRows.map((row) => {
        const role = normalizeUserRole(row.role);
        const level = role === 'ADMIN' ? normalizeAdminLevel(row.admin_level) : null;
        const perms =
          role === 'ADMIN' && Array.isArray(row.admin_permissions)
            ? sanitizeAdminPermissions(row.admin_permissions, level ?? 2)
            : null;
        return {
          id: String(row.id ?? ''),
          role,
          admin_level: level,
          admin_permissions: perms,
          full_name: String(row.full_name ?? row.name ?? 'Người dùng'),
          email: String(row.email ?? ''),
          phone: typeof row.phone === 'string' ? row.phone : null,
          date_of_birth: typeof row.date_of_birth === 'string' ? row.date_of_birth : null,
          grade_id:
            row.grade_id !== undefined && row.grade_id !== null ? Number(row.grade_id) : null,
          status:
            row.status === 'BANNED' || row.status === 'INACTIVE' ? row.status : 'ACTIVE',
          created_at: String(row.created_at ?? new Date().toISOString()),
        };
      });
      setAccounts(mapped);
    }

    const nextMentorMap = new Map<string, MentorProfileMini>();
    ((mentorsRes.data as MentorProfileMini[] | null) ?? []).forEach((m) => {
      nextMentorMap.set(m.user_id, m);
    });
    setMentorMap(nextMentorMap);
    setRbacConfig(rbacRes.config);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const stats = useMemo(() => {
    let students = 0;
    let mentors = 0;
    let parents = 0;
    let admin1 = 0;
    let admin2 = 0;

    accounts.forEach((acc) => {
      if (acc.role === 'STUDENT') students += 1;
      else if (acc.role === 'MENTOR') mentors += 1;
      else if (acc.role === 'PARENT') parents += 1;
      else if (acc.role === 'ADMIN') {
        const resolved = resolveAdminAccess(acc, rbacConfig);
        if (resolved.isSuperAdmin) admin1 += 1;
        else admin2 += 1;
      }
    });

    return { total: accounts.length, students, mentors, parents, admin1, admin2 };
  }, [accounts, rbacConfig]);

  const filteredAccounts = useMemo(() => {
    const q = normalizeVietnamese(searchQuery);
    return accounts.filter((acc) => {
      if (roleFilter !== 'ALL' && acc.role !== roleFilter) return false;
      if (!q) return true;
      const haystack = normalizeVietnamese(
        `${acc.full_name} ${acc.email} ${acc.phone ?? ''}`
      );
      return haystack.includes(q);
    });
  }, [accounts, roleFilter, searchQuery]);

  const openConvertToMentorModal = (acc: ManagedAccountRow) => {
    setFeedback(null);
    setMentorModalError(null);
    const existingMp = mentorMap.get(acc.id);
    setMentorSchoolInput(existingMp?.school_or_org ?? '');
    const under18 = acc.date_of_birth ? isUnder18Date(acc.date_of_birth) : false;
    setMentorApprovalInput(under18 ? 'PENDING' : 'PENDING');
    setMentorGuardianNameInput('');
    setMentorGuardianPhoneInput('');
    setMentorModalUser(acc);
  };

  const openAdminPermissionModal = (acc: ManagedAccountRow) => {
    setFeedback(null);
    if (acc.role === 'ADMIN') {
      const resolved = resolveAdminAccess(acc, rbacConfig);
      setSelectedAdminLevel(resolved.adminLevel ?? 2);
      setSelectedPermissions(
        resolved.isSuperAdmin ? [...ALL_ADMIN_PERMISSIONS] : [...resolved.permissions]
      );
    } else {
      // Mặc định khi đưa Mentor lên Admin: Admin 2 - Quản lý Bài học (dễ đổi preset ngay trong modal)
      setSelectedAdminLevel(2);
      setSelectedPermissions(['overview', 'catalog']);
    }
    setAdminModalUser(acc);
  };

  const applyPreset = (presetId: string) => {
    const preset = ADMIN_ROLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedAdminLevel(preset.level);
    setSelectedPermissions([...preset.permissions]);
  };

  const togglePermission = (perm: AdminPermissionKey) => {
    if (selectedAdminLevel === 1 || perm === 'accounts') return;
    setSelectedPermissions((prev) => {
      if (prev.includes(perm)) {
        const next = prev.filter((item) => item !== perm);
        return next.length > 0 ? next : ['overview'];
      }
      return [...prev, perm];
    });
  };

  const handleConfirmConvertToMentor = async () => {
    if (!mentorModalUser || !profile) return;

    const isUnder18 = mentorModalUser.date_of_birth
      ? isUnder18Date(mentorModalUser.date_of_birth)
      : false;
    const cleanGuardianName = mentorGuardianNameInput.trim();
    const cleanGuardianPhone = mentorGuardianPhoneInput.trim();

    if (isUnder18) {
      if (cleanGuardianName.length < 2) {
        setMentorModalError(
          'Mentor dưới 18 tuổi bắt buộc nhập Họ tên Phụ huynh để tạo link xác nhận hợp lệ.'
        );
        return;
      }
      if (!isValidGuardianPhone(cleanGuardianPhone)) {
        setMentorModalError(
          'Vui lòng nhập Số điện thoại Phụ huynh hợp lệ (9–12 chữ số) để phụ huynh đối chiếu khi xác nhận.'
        );
        return;
      }
    }

    setSubmitting(true);
    setFeedback(null);
    setMentorModalError(null);

    const res = await manageAccountRole({
      actorId: profile.id,
      targetUser: mentorModalUser,
      nextRole: 'MENTOR',
      mentorSchoolOrOrg: mentorSchoolInput,
      mentorInitialApproval: isUnder18 ? 'PENDING' : mentorApprovalInput,
      currentRbacConfig: rbacConfig,
    });

    if (!res.ok) {
      setSubmitting(false);
      setFeedback({ type: 'error', text: res.error ?? 'Chuyển đổi sang Mentor thất bại.' });
      return;
    }

    let guardianWarning = '';
    if (isUnder18) {
      const guardianRes = await insertPendingGuardianLink({
        mentorId: mentorModalUser.id,
        guardianFullName: cleanGuardianName,
        guardianPhone: cleanGuardianPhone,
      });
      if (guardianRes.error) {
        guardianWarning = ` Lưu ý: chưa tự lưu được SĐT phụ huynh (${guardianRes.error}), bạn có thể bổ sung trực tiếp tại mục 3.`;
      }
    }

    setSubmitting(false);

    setRbacConfig(res.updatedConfig);
    setMentorModalUser(null);
    setFeedback({
      type: 'success',
      text: isUnder18
        ? `Đã chuyển tài khoản "${mentorModalUser.full_name}" (16–17 tuổi) thành Mentor và khởi tạo link xác nhận phụ huynh (${cleanGuardianName} - ${cleanGuardianPhone}). Bạn có thể sao chép link gửi phụ huynh ngay tại mục 3.${guardianWarning}`
        : `Đã chuyển tài khoản "${mentorModalUser.full_name}" thành Mentor thành công. Bạn có thể quản lý hồ sơ và kích hoạt nhận lớp tại mục 3 (Mentor, Pháp lý & Đối soát).`,
    });
    await loadData();
  };

  const handleConfirmAdminUpdate = async () => {
    if (!adminModalUser || !profile) return;
    setSubmitting(true);
    setFeedback(null);

    const res = await manageAccountRole({
      actorId: profile.id,
      targetUser: adminModalUser,
      nextRole: 'ADMIN',
      adminLevel: selectedAdminLevel,
      adminPermissions:
        selectedAdminLevel === 1 ? ALL_ADMIN_PERMISSIONS : selectedPermissions,
      currentRbacConfig: rbacConfig,
    });

    setSubmitting(false);
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Cập nhật phân quyền Admin thất bại.' });
      return;
    }

    setRbacConfig(res.updatedConfig);
    const label =
      selectedAdminLevel === 1
        ? 'Admin 1 (Toàn quyền)'
        : `Admin 2 (${selectedPermissions
            .map((p) => ADMIN_PERMISSION_META[p].shortLabel)
            .join(', ')})`;

    setAdminModalUser(null);
    setFeedback({
      type: 'success',
      text: `Đã cập nhật "${adminModalUser.full_name}" thành ${label}. Tài khoản này sẽ thấy đúng các phân hệ được cấp khi đăng nhập trang Admin.`,
    });
    await Promise.all([loadData(), refreshProfile()]);
  };

  const handleExecuteConfirmAction = async () => {
    if (!confirmAction || !profile) return;
    setSubmitting(true);
    setFeedback(null);

    const { user, kind } = confirmAction;

    if (kind === 'SEND_RESET_PASSWORD') {
      if (!supabase) {
        setSubmitting(false);
        setFeedback({ type: 'error', text: 'Hệ thống đang tạm gián đoạn kết nối, chưa thể gửi email đặt lại mật khẩu.' });
        return;
      }
      const targetEmail = user.email.trim();
      if (!targetEmail) {
        setSubmitting(false);
        setFeedback({ type: 'error', text: 'Tài khoản này chưa có địa chỉ Email hợp lệ.' });
        return;
      }
      const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      setSubmitting(false);
      if (error) {
        const lower = error.message.toLowerCase();
        setFeedback({
          type: 'error',
          text:
            lower.includes('rate limit') || lower.includes('too many requests')
              ? 'Hệ thống vừa gửi email cho tài khoản này quá nhanh. Vui lòng thử lại sau ít phút.'
              : `Không thể gửi email đặt lại mật khẩu: ${error.message}`,
        });
        return;
      }
      setConfirmAction(null);
      setFeedback({
        type: 'success',
        text: `Đã gửi liên kết đặt lại mật khẩu tới email ${targetEmail} (${user.full_name}). Nhắc người dùng kiểm tra cả hộp thư đến và mục Thư rác/Spam.`,
      });
      return;
    }

    let res;
    if (kind === 'DEMOTE_TO_STUDENT') {
      res = await manageAccountRole({
        actorId: profile.id,
        targetUser: user,
        nextRole: 'STUDENT',
        currentRbacConfig: rbacConfig,
      });
    } else if (kind === 'DEMOTE_TO_MENTOR') {
      res = await manageAccountRole({
        actorId: profile.id,
        targetUser: user,
        nextRole: 'MENTOR',
        mentorSchoolOrOrg: mentorMap.get(user.id)?.school_or_org ?? undefined,
        mentorInitialApproval: 'APPROVED',
        currentRbacConfig: rbacConfig,
      });
    } else {
      const nextStatus = user.status === 'BANNED' ? 'ACTIVE' : 'BANNED';
      res = await manageAccountRole({
        actorId: profile.id,
        targetUser: user,
        nextRole: user.role,
        nextStatus,
        adminLevel: user.role === 'ADMIN' ? resolveAdminAccess(user, rbacConfig).adminLevel : null,
        adminPermissions:
          user.role === 'ADMIN' ? resolveAdminAccess(user, rbacConfig).permissions : undefined,
        currentRbacConfig: rbacConfig,
      });
    }

    setSubmitting(false);
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Thao tác không thành công.' });
      return;
    }

    setRbacConfig(res.updatedConfig);
    setConfirmAction(null);
    setFeedback({
      type: 'success',
      text:
        kind === 'DEMOTE_TO_STUDENT'
          ? `Đã chuyển tài khoản "${user.full_name}" về vai trò Học sinh.`
          : kind === 'DEMOTE_TO_MENTOR'
            ? `Đã chuyển tài khoản "${user.full_name}" từ Admin về Mentor.`
            : user.status === 'BANNED'
              ? `Đã mở khóa tài khoản "${user.full_name}".`
              : `Đã khóa tài khoản "${user.full_name}".`,
    });
    await loadData();
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 mb-2">
              <Crown className="w-3.5 h-3.5" />
              <span>Quyền riêng của Admin 1 (Toàn quyền)</span>
            </div>
            <h2 className="text-xl font-extrabold text-slate-900">
              Quản lý Tài khoản Học sinh, Mentor & Phân cấp Admin
            </h2>
            <p className="mt-1 text-sm text-slate-600 max-w-3xl">
              Quản lý toàn bộ tài khoản trên nền tảng, chuyển đổi <strong>Học sinh → Mentor</strong>{' '}
              (tự động chặn học sinh dưới 16 tuổi), và bổ nhiệm <strong>Mentor → Admin</strong> theo
              cấp bậc <strong>Admin 1 (Toàn quyền)</strong> hoặc <strong>Admin 2 (Phân quyền theo từng phân hệ)</strong>.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Làm mới danh sách</span>
          </button>
        </div>

        {/* Stat cards */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <p className="text-xs font-medium text-slate-500">Tổng tài khoản</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums">{stats.total}</p>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5">
            <p className="text-xs font-medium text-sky-700">Học sinh</p>
            <p className="mt-1 text-2xl font-extrabold text-sky-900 tabular-nums">{stats.students}</p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
            <p className="text-xs font-medium text-emerald-700">Mentor</p>
            <p className="mt-1 text-2xl font-extrabold text-emerald-900 tabular-nums">{stats.mentors}</p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
            <p className="text-xs font-medium text-amber-800">Admin 1 (Toàn quyền)</p>
            <p className="mt-1 text-2xl font-extrabold text-amber-950 tabular-nums">{stats.admin1}</p>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5">
            <p className="text-xs font-medium text-indigo-700">Admin 2 (Phân quyền)</p>
            <p className="mt-1 text-2xl font-extrabold text-indigo-900 tabular-nums">{stats.admin2}</p>
          </div>
        </div>
      </div>

      {/* Feedback banners */}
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
            className="text-current opacity-60 hover:opacity-100"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Role tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `Tất cả (${stats.total})` },
                { id: 'STUDENT', label: `Học sinh (${stats.students})` },
                { id: 'MENTOR', label: `Mentor (${stats.mentors})` },
                { id: 'ADMIN', label: `Đội ngũ Admin (${stats.admin1 + stats.admin2})` },
                { id: 'PARENT', label: `Phụ huynh (${stats.parents})` },
              ] as { id: RoleFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRoleFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  roleFilter === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search box */}
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo họ tên, email, số điện thoại..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
            />
          </div>
        </div>

        {/* Accounts List */}
        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
            <p className="text-sm">Đang tải danh sách tài khoản...</p>
          </div>
        ) : filteredAccounts.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-sm">
            Không tìm thấy tài khoản nào phù hợp với bộ lọc hiện tại.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredAccounts.map((acc) => {
              const isSelf = acc.id === profile?.id;
              const age = acc.date_of_birth ? calculateAge(acc.date_of_birth) : null;
              const isUnder16 = age !== null && age < 16;
              const isUnder18 = age !== null && age < 18;
              const mentorInfo = mentorMap.get(acc.id);
              const adminAccess = acc.role === 'ADMIN' ? resolveAdminAccess(acc, rbacConfig) : null;

              return (
                <div
                  key={acc.id}
                  className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  {/* Account identity & badges */}
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{acc.full_name}</span>

                      {isSelf && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-semibold">
                          Bạn đang đăng nhập
                        </span>
                      )}

                      {acc.role === 'STUDENT' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[11px] font-semibold">
                          <GraduationCap className="w-3 h-3" />
                          Học sinh
                        </span>
                      )}

                      {acc.role === 'MENTOR' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                          <UserCheck className="w-3 h-3" />
                          Mentor
                          {mentorInfo?.approval_status === 'APPROVED' && ' · Đang hoạt động'}
                          {mentorInfo?.approval_status === 'PENDING' && ' · Chờ kích hoạt'}
                          {mentorInfo?.approval_status === 'SUSPENDED' && ' · Đã dừng'}
                        </span>
                      )}

                      {acc.role === 'PARENT' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold">
                          <Users className="w-3 h-3" />
                          Phụ huynh
                        </span>
                      )}

                      {acc.role === 'ADMIN' && adminAccess && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                            adminAccess.isSuperAdmin
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          }`}
                        >
                          {adminAccess.isSuperAdmin ? (
                            <Crown className="w-3 h-3" />
                          ) : (
                            <ShieldCheck className="w-3 h-3" />
                          )}
                          {adminAccess.roleLabel}
                        </span>
                      )}

                      {acc.status === 'BANNED' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200 text-[11px] font-bold">
                          <Ban className="w-3 h-3" />
                          Đã khóa
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span>{acc.email}</span>
                      {acc.phone && <span>· SĐT: {acc.phone}</span>}
                      {acc.date_of_birth && (
                        <span
                          className={
                            isUnder16
                              ? 'text-red-600 font-semibold'
                              : isUnder18
                                ? 'text-amber-700 font-semibold'
                                : ''
                          }
                        >
                          · Sinh: {formatVietnameseDate(acc.date_of_birth)}
                          {age !== null ? ` (${age} tuổi)` : ''}
                        </span>
                      )}
                      <span>· Tạo ngày {formatVietnameseDate(acc.created_at)}</span>
                    </div>

                    {/* Show granular permissions for Admin 2 */}
                    {acc.role === 'ADMIN' && adminAccess && !adminAccess.isSuperAdmin && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-medium text-slate-500">Quyền được cấp:</span>
                        {adminAccess.permissions.map((perm) => (
                          <span
                            key={perm}
                            className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                          >
                            {ADMIN_PERMISSION_META[perm]?.shortLabel ?? perm}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Role conversion & status action buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {/* STUDENT -> MENTOR */}
                    {acc.role === 'STUDENT' && (
                      <button
                        type="button"
                        disabled={isUnder16}
                        onClick={() => openConvertToMentorModal(acc)}
                        title={
                          isUnder16
                            ? 'Học sinh dưới 16 tuổi không được phép chuyển sang tài khoản Mentor'
                            : 'Chuyển đổi tài khoản Học sinh này sang Mentor'
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          isUnder16
                            ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                      >
                        {isUnder16 ? (
                          <Lock className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                        )}
                        <span>{isUnder16 ? 'Chặn Mentor (<16t)' : 'Chuyển lên Mentor'}</span>
                      </button>
                    )}

                    {/* MENTOR -> ADMIN or back to STUDENT */}
                    {acc.role === 'MENTOR' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openAdminPermissionModal(acc)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Đưa lên làm Admin</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              user: acc,
                              kind: 'DEMOTE_TO_STUDENT',
                              title: 'Chuyển Mentor về Học sinh?',
                              description: `Tài khoản "${acc.full_name}" sẽ chuyển về vai trò Học sinh và hồ sơ Mentor sẽ được tạm dừng nhận lớp.`,
                              confirmLabel: 'Xác nhận chuyển về Học sinh',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                          <span>Về Học sinh</span>
                        </button>
                      </>
                    )}

                    {/* ADMIN actions (only for other admins, never self) */}
                    {acc.role === 'ADMIN' && !isSelf && (
                      <>
                        <button
                          type="button"
                          onClick={() => openAdminPermissionModal(acc)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Phân quyền Admin</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              user: acc,
                              kind: 'DEMOTE_TO_MENTOR',
                              title: 'Thu hồi quyền Admin & chuyển về Mentor?',
                              description: `Tài khoản "${acc.full_name}" sẽ không còn vào được trang Quản trị Admin và chuyển sang vai trò Mentor.`,
                              confirmLabel: 'Hạ về Mentor',
                              danger: true,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition-colors"
                        >
                          <span>Về Mentor</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              user: acc,
                              kind: 'DEMOTE_TO_STUDENT',
                              title: 'Thu hồi quyền Admin & chuyển về Học sinh?',
                              description: `Tài khoản "${acc.full_name}" sẽ mất quyền Quản trị Admin và quay về vai trò Học sinh.`,
                              confirmLabel: 'Hạ về Học sinh',
                              danger: true,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
                        >
                          <span>Về Học sinh</span>
                        </button>
                      </>
                    )}

                    {/* Send Password Reset Email (for any account with email) */}
                    {acc.email && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            user: acc,
                            kind: 'SEND_RESET_PASSWORD',
                            title: 'Gửi email đặt lại mật khẩu?',
                            description: `Hệ thống sẽ gửi liên kết đặt lại mật khẩu mới tới hộp thư ${acc.email} của "${acc.full_name}". Người dùng chỉ cần mở mail và nhập mật khẩu mới.`,
                            confirmLabel: 'Gửi email đặt lại MK',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Gửi mail đổi MK</span>
                      </button>
                    )}

                    {/* Lock / Unlock account (never self) */}
                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            user: acc,
                            kind: 'TOGGLE_BAN',
                            title:
                              acc.status === 'BANNED'
                                ? 'Mở khóa tài khoản?'
                                : 'Khóa tài khoản này?',
                            description:
                              acc.status === 'BANNED'
                                ? `Tài khoản "${acc.full_name}" sẽ được khôi phục trạng thái hoạt động (ACTIVE).`
                                : `Tài khoản "${acc.full_name}" sẽ bị đánh dấu khóa (BANNED).`,
                            confirmLabel:
                              acc.status === 'BANNED' ? 'Mở khóa tài khoản' : 'Khóa tài khoản',
                            danger: acc.status !== 'BANNED',
                          })
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                          acc.status === 'BANNED'
                            ? 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                            : 'border-red-200 bg-white hover:bg-red-50 text-red-600'
                        }`}
                      >
                        {acc.status === 'BANNED' ? (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Mở khóa</span>
                          </>
                        ) : (
                          <>
                            <Ban className="w-3.5 h-3.5" />
                            <span>Khóa</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal 1: Convert Student -> Mentor */}
      {mentorModalUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !submitting && setMentorModalUser(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  Chuyển Học sinh sang tài khoản Mentor
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {mentorModalUser.full_name} · {mentorModalUser.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !submitting && setMentorModalUser(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {mentorModalUser.date_of_birth && isUnder18Date(mentorModalUser.date_of_birth) && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Tài khoản này thuộc nhóm <strong>16–17 tuổi (dưới 18 tuổi)</strong>. Hệ thống sẽ
                  khởi tạo hồ sơ Mentor ở trạng thái <strong>Chờ kích hoạt (PENDING)</strong> để bắt
                  buộc hoàn tất xác nhận phụ huynh ở mục 3 trước khi nhận lớp.
                </span>
              </div>
            )}

            {mentorModalError && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{mentorModalError}</span>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Trường học / Đơn vị công tác (tuỳ chọn)
                </label>
                <input
                  type="text"
                  value={mentorSchoolInput}
                  onChange={(e) => setMentorSchoolInput(e.target.value)}
                  placeholder="Ví dụ: THPT Chuyên Lê Hồng Phong / ĐH Bách Khoa"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>

              {mentorModalUser.date_of_birth && isUnder18Date(mentorModalUser.date_of_birth) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-3">
                  <p className="text-xs font-bold text-amber-950">
                    Thông tin Phụ huynh xác nhận (Bắt buộc với Mentor 16–17 tuổi)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Họ tên Phụ huynh <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={mentorGuardianNameInput}
                        onChange={(e) => {
                          setMentorGuardianNameInput(e.target.value);
                          setMentorModalError(null);
                        }}
                        placeholder="Ví dụ: Nguyễn Văn Minh"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Số điện thoại Phụ huynh <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="tel"
                        value={mentorGuardianPhoneInput}
                        onChange={(e) => {
                          setMentorGuardianPhoneInput(e.target.value);
                          setMentorModalError(null);
                        }}
                        placeholder="Ví dụ: 0912345678"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-amber-900/90 leading-relaxed">
                    Phụ huynh sẽ nhập đúng SĐT này khi mở đường dẫn xác nhận đồng thuận ở mục 3.
                  </p>
                </div>
              )}

              {!(mentorModalUser.date_of_birth && isUnder18Date(mentorModalUser.date_of_birth)) && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Trạng thái nhận lớp khởi tạo
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setMentorApprovalInput('PENDING')}
                      className={`p-3 rounded-xl border text-left text-xs transition-colors ${
                        mentorApprovalInput === 'PENDING'
                          ? 'border-sky-500 bg-sky-50 text-sky-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="font-bold">Chờ kích hoạt (Khuyên dùng)</p>
                      <p className="text-slate-500 mt-0.5">
                        Mentor hoàn thiện hồ sơ trước, Admin duyệt mở lớp sau.
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMentorApprovalInput('APPROVED')}
                      className={`p-3 rounded-xl border text-left text-xs transition-colors ${
                        mentorApprovalInput === 'APPROVED'
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="font-bold">Kích hoạt nhận lớp ngay</p>
                      <p className="text-slate-500 mt-0.5">
                        Chỉ áp dụng cho Mentor đủ 18+ đã kiểm duyệt hồ sơ.
                      </p>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setMentorModalUser(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmConvertToMentor()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận chuyển lên Mentor</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Promote Mentor -> Admin OR Edit Admin 1 / Admin 2 Permissions */}
      {adminModalUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !submitting && setAdminModalUser(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {adminModalUser.role === 'ADMIN'
                    ? 'Chỉnh sửa cấp bậc & phân quyền Admin'
                    : 'Đưa tài khoản lên làm Admin quản lý trang'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {adminModalUser.full_name} · {adminModalUser.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !submitting && setAdminModalUser(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Presets */}
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                1. Chọn nhanh nhóm quyền mẫu
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ADMIN_ROLE_PRESETS.map((preset) => {
                  const isSelected =
                    selectedAdminLevel === preset.level &&
                    preset.permissions.length === selectedPermissions.length &&
                    preset.permissions.every((p) => selectedPermissions.includes(p));

                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={`p-3.5 rounded-xl border text-left transition-colors ${
                        isSelected
                          ? preset.level === 1
                            ? 'border-amber-400 bg-amber-50/80 ring-2 ring-amber-400/20'
                            : 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500/20'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        {preset.level === 1 ? (
                          <Crown className="w-4 h-4 text-amber-600 shrink-0" />
                        ) : (
                          <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                        )}
                        <span className="text-xs font-bold text-slate-900">{preset.label}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Granular permission checkboxes */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  2. Tùy chỉnh chi tiết từng phân hệ được truy cập
                </p>
                {selectedAdminLevel === 1 && (
                  <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md">
                    Admin 1 mặc định mở toàn bộ 8 phân hệ
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ALL_ADMIN_PERMISSIONS.map((permKey) => {
                  const meta = ADMIN_PERMISSION_META[permKey];
                  const isSuperOnly = Boolean(meta.superAdminOnly);
                  const checked =
                    selectedAdminLevel === 1 || selectedPermissions.includes(permKey);
                  const disabled = selectedAdminLevel === 1 || isSuperOnly;

                  return (
                    <label
                      key={permKey}
                      className={`flex items-start gap-2.5 p-3 rounded-xl border transition-colors ${
                        disabled
                          ? 'bg-slate-50 border-slate-200 opacity-75 cursor-not-allowed'
                          : checked
                            ? 'bg-sky-50/70 border-sky-300 cursor-pointer'
                            : 'bg-white border-slate-200 hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => togglePermission(permKey)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 flex items-center gap-1">
                          <span>{meta.label}</span>
                          {isSuperOnly && <Lock className="w-3 h-3 text-amber-600" />}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {meta.description}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {selectedAdminLevel === 2 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">Chọn nhanh:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedPermissions([...ASSIGNABLE_ADMIN2_PERMISSIONS])}
                    className="text-[11px] font-semibold text-sky-700 hover:underline"
                  >
                    Tất cả trừ mục 8 (Admin 2 mở rộng)
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => setSelectedPermissions(['overview', 'catalog'])}
                    className="text-[11px] font-semibold text-sky-700 hover:underline"
                  >
                    Chỉ Bài học
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => setSelectedPermissions(['overview', 'mentors', 'bookings'])}
                    className="text-[11px] font-semibold text-sky-700 hover:underline"
                  >
                    Chỉ Mentor & Đơn học
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setAdminModalUser(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmAdminUpdate()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Lưu phân quyền Admin</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Confirm Demote / Lock / Unlock */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !submitting && setConfirmAction(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmAction.danger
                    ? 'bg-red-50 text-red-600'
                    : 'bg-amber-50 text-amber-600'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {confirmAction.title}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {confirmAction.description}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleExecuteConfirmAction()}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-60 ${
                  confirmAction.danger
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{confirmAction.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
