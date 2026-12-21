import { useCallback, useEffect, useMemo, useState } from 'react';
import { extractSupabaseError, supabase } from './supabase';
import { calculateAge, isUnder18Date } from './utils';
import type {
  AdminLevel,
  AdminPermissionKey,
  UserProfile,
  UserRole,
} from '../types/database';

export const ALL_ADMIN_PERMISSIONS: AdminPermissionKey[] = [
  'overview',
  'catalog',
  'mentors',
  'bookings',
  'packages',
  'community',
  'settings',
  'accounts',
];

export const ASSIGNABLE_ADMIN2_PERMISSIONS: AdminPermissionKey[] = [
  'overview',
  'catalog',
  'mentors',
  'bookings',
  'packages',
  'community',
  'settings',
];

export interface AdminPermissionMeta {
  key: AdminPermissionKey;
  label: string;
  shortLabel: string;
  description: string;
  superAdminOnly?: boolean;
}

export const ADMIN_PERMISSION_META: Record<AdminPermissionKey, AdminPermissionMeta> = {
  overview: {
    key: 'overview',
    label: '1. Dashboard Tổng quan',
    shortLabel: 'Tổng quan',
    description: 'Xem thống kê doanh thu, tiến độ buổi học và hoạt động toàn hệ thống.',
  },
  catalog: {
    key: 'catalog',
    label: '2. Môn, Khối (10–12) & Bài học',
    shortLabel: 'Bài học',
    description: 'Tạo, chỉnh sửa môn học, khối lớp, bài học và đánh dấu bài học Hot.',
  },
  mentors: {
    key: 'mentors',
    label: '3. Mentor, Pháp lý & Đối soát',
    shortLabel: 'Mentor & Đối soát',
    description: 'Kích hoạt/dừng Mentor, xử lý link phụ huynh (<18t), chốt bảng kê thù lao.',
  },
  bookings: {
    key: 'bookings',
    label: '4. Đơn đặt lịch & Duyệt QR',
    shortLabel: 'Đơn học & QR',
    description: 'Duyệt thanh toán chuyển khoản QR, theo dõi và xử lý các đơn đặt lịch.',
  },
  packages: {
    key: 'packages',
    label: '5. Gói học & Voucher',
    shortLabel: 'Gói học & Voucher',
    description: 'Quản lý các gói buổi học tiết kiệm và mã giảm giá.',
  },
  community: {
    key: 'community',
    label: '6. Cộng đồng (Quiz 21h & Cảm ơn)',
    shortLabel: 'Cộng đồng',
    description: 'Quản lý câu hỏi Mini-Quiz 21h và duyệt lời cảm ơn của học sinh.',
  },
  settings: {
    key: 'settings',
    label: '7. Cài đặt, QR & Điều khoản',
    shortLabel: 'Cài đặt & Điều khoản',
    description: 'Chỉnh sửa tài khoản nhận QR, nội dung trang chủ, nhạc tự học và điều khoản.',
  },
  accounts: {
    key: 'accounts',
    label: '8. Tài khoản & Phân quyền Admin',
    shortLabel: 'Tài khoản & Admin',
    description: 'Chuyển đổi Học sinh ↔ Mentor, bổ nhiệm Admin và phân cấp quyền hạn (chỉ Admin 1).',
    superAdminOnly: true,
  },
};

export interface AdminRolePreset {
  id: 'SUPER_ADMIN' | 'CONTENT_ADMIN' | 'OPERATIONS_ADMIN' | 'COMMUNITY_ADMIN' | 'CUSTOM';
  label: string;
  badge: string;
  description: string;
  level: AdminLevel;
  permissions: AdminPermissionKey[];
}

export const ADMIN_ROLE_PRESETS: AdminRolePreset[] = [
  {
    id: 'SUPER_ADMIN',
    label: 'Admin 1 — Toàn quyền (Super Admin)',
    badge: 'Admin 1 · Toàn quyền',
    description:
      'Quyền cao nhất: truy cập tất cả 8 phân hệ, quản lý tài khoản, chuyển đổi vai trò và phân quyền cho Admin khác.',
    level: 1,
    permissions: [...ALL_ADMIN_PERMISSIONS],
  },
  {
    id: 'CONTENT_ADMIN',
    label: 'Admin 2 — Quản lý Bài học',
    badge: 'Admin 2 · Bài học',
    description: 'Chuyên phụ trách Môn học, Khối (10–12), Bài học và xem Dashboard Tổng quan.',
    level: 2,
    permissions: ['overview', 'catalog'],
  },
  {
    id: 'OPERATIONS_ADMIN',
    label: 'Admin 2 — Quản lý Mentor & Đơn học',
    badge: 'Admin 2 · Mentor & Đơn học',
    description: 'Chuyên phụ trách duyệt/kích hoạt Mentor, đối soát thù lao, duyệt QR và quản lý đơn đặt lịch.',
    level: 2,
    permissions: ['overview', 'mentors', 'bookings'],
  },
  {
    id: 'COMMUNITY_ADMIN',
    label: 'Admin 2 — Gói học & Cộng đồng',
    badge: 'Admin 2 · Gói học & Cộng đồng',
    description: 'Chuyên phụ trách Gói học, Voucher, Mini-Quiz 21h và duyệt lời cảm ơn.',
    level: 2,
    permissions: ['overview', 'packages', 'community'],
  },
];

export interface AdminRbacAssignment {
  level: AdminLevel;
  permissions: AdminPermissionKey[];
  title?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AdminRbacConfig {
  admins: Record<string, AdminRbacAssignment>;
  updatedAt?: string;
}

export const ADMIN_RBAC_ROW_KEY = 'admin_rbac_config';
const ADMIN_RBAC_STORAGE_KEY = 'knh_admin_rbac_config_v1';
const ADMIN_RBAC_EVENT = 'knh-admin-rbac-updated';

const VALID_PERMISSION_SET = new Set<string>(ALL_ADMIN_PERMISSIONS);

export function sanitizeAdminPermissions(
  raw: unknown,
  level: AdminLevel
): AdminPermissionKey[] {
  if (level === 1) {
    return [...ALL_ADMIN_PERMISSIONS];
  }
  if (!Array.isArray(raw)) {
    return ['overview'];
  }
  const filtered = raw
    .filter((item): item is AdminPermissionKey => typeof item === 'string' && VALID_PERMISSION_SET.has(item))
    // Admin 2 không được tự động cấp quyền quản lý phân quyền Admin ('accounts') để chặn leo thang đặc quyền
    .filter((perm) => perm !== 'accounts');
  const unique = Array.from(new Set(filtered));
  return unique.length > 0 ? unique : ['overview'];
}

export function normalizeAdminLevel(raw: unknown): AdminLevel | null {
  if (raw === 1 || raw === '1') return 1;
  if (raw === 2 || raw === '2') return 2;
  return null;
}

function normalizeRbacConfig(raw: unknown): AdminRbacConfig {
  if (!raw || typeof raw !== 'object') {
    return { admins: {} };
  }
  const obj = raw as Record<string, unknown>;
  const rawAdmins =
    obj.admins && typeof obj.admins === 'object' ? (obj.admins as Record<string, unknown>) : {};
  const admins: Record<string, AdminRbacAssignment> = {};

  for (const [userId, entry] of Object.entries(rawAdmins)) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const level = normalizeAdminLevel(rec.level) ?? 2;
    admins[userId] = {
      level,
      permissions: sanitizeAdminPermissions(rec.permissions, level),
      title: typeof rec.title === 'string' ? rec.title.trim() : undefined,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
      updatedBy: typeof rec.updatedBy === 'string' ? rec.updatedBy : undefined,
    };
  }

  return {
    admins,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
}

export function readCachedAdminRbacConfig(): AdminRbacConfig {
  if (typeof window === 'undefined') return { admins: {} };
  try {
    const raw = window.localStorage.getItem(ADMIN_RBAC_STORAGE_KEY);
    if (!raw) return { admins: {} };
    return normalizeRbacConfig(JSON.parse(raw));
  } catch {
    return { admins: {} };
  }
}

export function writeCachedAdminRbacConfig(config: AdminRbacConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ADMIN_RBAC_STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent(ADMIN_RBAC_EVENT, { detail: config }));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchAdminRbacConfig(): Promise<{
  config: AdminRbacConfig;
  source: 'supabase' | 'local';
}> {
  const cached = readCachedAdminRbacConfig();
  if (!supabase) {
    return { config: cached, source: 'local' };
  }

  const { data, error } = await supabase
    .from('site_settings')
    .select('value')
    .eq('key', ADMIN_RBAC_ROW_KEY)
    .maybeSingle();

  if (error || !data || typeof data !== 'object' || !('value' in data)) {
    return { config: cached, source: 'local' };
  }

  const normalized = normalizeRbacConfig((data as { value?: unknown }).value);
  writeCachedAdminRbacConfig(normalized);
  return { config: normalized, source: 'supabase' };
}

export async function saveAdminRbacConfig(config: AdminRbacConfig): Promise<{
  savedToSupabase: boolean;
  errorMessage: string | null;
}> {
  const normalized: AdminRbacConfig = {
    ...normalizeRbacConfig(config),
    updatedAt: new Date().toISOString(),
  };
  writeCachedAdminRbacConfig(normalized);

  if (!supabase) {
    return { savedToSupabase: false, errorMessage: 'Chưa kết nối Supabase.' };
  }

  const { error } = await supabase.from('site_settings').upsert(
    {
      key: ADMIN_RBAC_ROW_KEY,
      value: normalized,
      updated_at: normalized.updatedAt,
    },
    { onConflict: 'key' }
  );

  if (error) {
    return { savedToSupabase: false, errorMessage: extractSupabaseError('site_settings', error).message };
  }

  return { savedToSupabase: true, errorMessage: null };
}

export interface ResolvedAdminAccess {
  isAdmin: boolean;
  adminLevel: AdminLevel | null;
  isSuperAdmin: boolean;
  permissions: AdminPermissionKey[];
  roleLabel: string;
  canAccess: (moduleId: AdminPermissionKey) => boolean;
}

export function resolveAdminAccess(
  user:
    | Pick<UserProfile, 'id' | 'role' | 'admin_level' | 'admin_permissions'>
    | null
    | undefined,
  rbacConfig?: AdminRbacConfig | null
): ResolvedAdminAccess {
  if (!user || user.role !== 'ADMIN') {
    return {
      isAdmin: false,
      adminLevel: null,
      isSuperAdmin: false,
      permissions: [],
      roleLabel: 'Không có quyền Admin',
      canAccess: () => false,
    };
  }

  // Ưu tiên cột admin_level / admin_permissions trong DB (khi đã chạy migration), sau đó đến cấu hình site_settings
  const dbLevel = normalizeAdminLevel(user.admin_level);
  const cfgEntry = rbacConfig?.admins?.[user.id];

  const effectiveLevel: AdminLevel = dbLevel ?? cfgEntry?.level ?? 1;

  if (effectiveLevel === 1) {
    return {
      isAdmin: true,
      adminLevel: 1,
      isSuperAdmin: true,
      permissions: [...ALL_ADMIN_PERMISSIONS],
      roleLabel: 'Admin 1 · Toàn quyền',
      canAccess: () => true,
    };
  }

  const rawPerms =
    Array.isArray(user.admin_permissions) && user.admin_permissions.length > 0
      ? user.admin_permissions
      : cfgEntry?.permissions ?? ['overview'];

  const permissions = sanitizeAdminPermissions(rawPerms, 2);

  // Đặt nhãn ngắn gọn theo nhóm quyền
  let roleLabel = 'Admin 2 · Phân quyền';
  if (permissions.includes('catalog') && !permissions.includes('mentors') && !permissions.includes('bookings')) {
    roleLabel = 'Admin 2 · Quản lý Bài học';
  } else if (
    (permissions.includes('mentors') || permissions.includes('bookings')) &&
    !permissions.includes('catalog')
  ) {
    roleLabel = 'Admin 2 · Mentor & Đơn học';
  } else if (
    (permissions.includes('packages') || permissions.includes('community')) &&
    !permissions.includes('catalog') &&
    !permissions.includes('mentors')
  ) {
    roleLabel = 'Admin 2 · Gói học & Cộng đồng';
  }

  return {
    isAdmin: true,
    adminLevel: 2,
    isSuperAdmin: false,
    permissions,
    roleLabel,
    canAccess: (moduleId: AdminPermissionKey) => permissions.includes(moduleId),
  };
}

export function useAdminAccess(
  profile: Pick<UserProfile, 'id' | 'role' | 'admin_level' | 'admin_permissions'> | null | undefined
) {
  const [rbacConfig, setRbacConfig] = useState<AdminRbacConfig>(() => readCachedAdminRbacConfig());
  const [loadingRbac, setLoadingRbac] = useState<boolean>(true);

  const reloadRbac = useCallback(async () => {
    setLoadingRbac(true);
    const res = await fetchAdminRbacConfig();
    setRbacConfig(res.config);
    setLoadingRbac(false);
    return res.config;
  }, []);

  useEffect(() => {
    let active = true;
    void fetchAdminRbacConfig().then((res) => {
      if (!active) return;
      setRbacConfig(res.config);
      setLoadingRbac(false);
    });

    const handleCustom = (event: Event) => {
      const detail = (event as CustomEvent<AdminRbacConfig>).detail;
      if (detail) {
        setRbacConfig(normalizeRbacConfig(detail));
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === ADMIN_RBAC_STORAGE_KEY) {
        setRbacConfig(readCachedAdminRbacConfig());
      }
    };

    window.addEventListener(ADMIN_RBAC_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      active = false;
      window.removeEventListener(ADMIN_RBAC_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const access = useMemo(
    () => resolveAdminAccess(profile, rbacConfig),
    [profile, rbacConfig]
  );

  return { access, rbacConfig, loadingRbac, reloadRbac };
}

export interface ManageAccountRoleParams {
  actorId: string;
  targetUser: {
    id: string;
    role: UserRole;
    date_of_birth: string | null;
    status: 'ACTIVE' | 'INACTIVE' | 'BANNED';
  };
  nextRole: UserRole;
  nextStatus?: 'ACTIVE' | 'INACTIVE' | 'BANNED';
  adminLevel?: AdminLevel | null;
  adminPermissions?: AdminPermissionKey[];
  mentorSchoolOrOrg?: string;
  mentorInitialApproval?: 'PENDING' | 'APPROVED';
  currentRbacConfig: AdminRbacConfig;
}

export interface ManageAccountRoleResult {
  ok: boolean;
  error: string | null;
  usedRpc: boolean;
  needsSqlMigration: boolean;
  updatedConfig: AdminRbacConfig;
}

function isMissingRpcOrColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code ?? ''} ${err.message ?? ''}`.toLowerCase();
  return (
    err.code === 'PGRST202' ||
    err.code === '42883' ||
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist') ||
    msg.includes('could not find the')
  );
}

export async function manageAccountRole(
  params: ManageAccountRoleParams
): Promise<ManageAccountRoleResult> {
  const {
    actorId,
    targetUser,
    nextRole,
    nextStatus,
    adminLevel,
    adminPermissions,
    mentorSchoolOrOrg,
    mentorInitialApproval = 'PENDING',
    currentRbacConfig,
  } = params;

  if (!supabase) {
    return {
      ok: false,
      error: 'Chưa kết nối Supabase.',
      usedRpc: false,
      needsSqlMigration: false,
      updatedConfig: currentRbacConfig,
    };
  }

  // Bảo vệ chống tự hạ cấp hoặc tự khóa chính tài khoản Admin đang thao tác
  if (targetUser.id === actorId) {
    if (nextRole !== 'ADMIN' || adminLevel === 2 || (nextStatus && nextStatus !== 'ACTIVE')) {
      return {
        ok: false,
        error: 'Không thể tự hạ quyền hoặc tự khóa tài khoản Admin 1 đang đăng nhập.',
        usedRpc: false,
        needsSqlMigration: false,
        updatedConfig: currentRbacConfig,
      };
    }
  }

  // Chốt chặn cứng < 16 tuổi không được chuyển sang làm Mentor
  if (nextRole === 'MENTOR' && targetUser.date_of_birth) {
    const age = calculateAge(targetUser.date_of_birth);
    if (age !== null && age < 16) {
      return {
        ok: false,
        error: `Tài khoản này mới ${age} tuổi (dưới 16 tuổi) nên không thể chuyển đổi sang tài khoản Mentor.`,
        usedRpc: false,
        needsSqlMigration: false,
        updatedConfig: currentRbacConfig,
      };
    }
  }

  const effectiveAdminLevel: AdminLevel | null =
    nextRole === 'ADMIN' ? adminLevel ?? 2 : null;
  const effectivePermissions: AdminPermissionKey[] =
    nextRole === 'ADMIN'
      ? sanitizeAdminPermissions(adminPermissions, effectiveAdminLevel ?? 2)
      : [];

  const isUnder18 =
    nextRole === 'MENTOR' && targetUser.date_of_birth
      ? isUnder18Date(targetUser.date_of_birth)
      : false;
  // Mentor dưới 18 tuổi bắt buộc PENDING chờ phụ huynh xác nhận
  const safeMentorApproval: 'PENDING' | 'APPROVED' =
    isUnder18 ? 'PENDING' : mentorInitialApproval;

  // Cập nhật bản sao cấu hình RBAC trong site_settings (đồng bộ cho cả 2 chế độ RPC & fallback)
  const nextAdmins = { ...currentRbacConfig.admins };
  // Đảm bảo Admin 1 đang thao tác luôn được ghi nhận là level 1
  if (!nextAdmins[actorId] || nextAdmins[actorId].level !== 1) {
    nextAdmins[actorId] = {
      level: 1,
      permissions: [...ALL_ADMIN_PERMISSIONS],
      updatedAt: new Date().toISOString(),
      updatedBy: actorId,
    };
  }

  if (nextRole === 'ADMIN' && effectiveAdminLevel) {
    nextAdmins[targetUser.id] = {
      level: effectiveAdminLevel,
      permissions: effectivePermissions,
      updatedAt: new Date().toISOString(),
      updatedBy: actorId,
    };
  } else {
    delete nextAdmins[targetUser.id];
  }

  const nextRbacConfig: AdminRbacConfig = {
    admins: nextAdmins,
    updatedAt: new Date().toISOString(),
  };

  // 1. Ưu tiên gọi RPC bảo mật phía Supabase (SECURITY DEFINER)
  const rpcRes = await supabase.rpc('admin_manage_user_role', {
    p_target_user_id: targetUser.id,
    p_next_role: nextRole,
    p_admin_level: effectiveAdminLevel,
    p_admin_permissions: nextRole === 'ADMIN' ? effectivePermissions : null,
    p_next_status: nextStatus ?? targetUser.status,
    p_mentor_school_or_org: mentorSchoolOrOrg?.trim() || null,
    p_mentor_approval_status: nextRole === 'MENTOR' ? safeMentorApproval : null,
  });

  if (!rpcRes.error) {
    await saveAdminRbacConfig(nextRbacConfig);
    return {
      ok: true,
      error: null,
      usedRpc: true,
      needsSqlMigration: false,
      updatedConfig: nextRbacConfig,
    };
  }

  if (!isMissingRpcOrColumnError(rpcRes.error)) {
    return {
      ok: false,
      error: extractSupabaseError('admin_manage_user_role', rpcRes.error).message,
      usedRpc: true,
      needsSqlMigration: false,
      updatedConfig: currentRbacConfig,
    };
  }

  // 2. Fallback an toàn khi chưa chạy SQL migration: cập nhật trực tiếp public.users + mentor_profiles + site_settings
  const userUpdateWithCols: Record<string, unknown> = {
    role: nextRole,
    status: nextStatus ?? targetUser.status,
    admin_level: effectiveAdminLevel,
    admin_permissions: nextRole === 'ADMIN' ? effectivePermissions : null,
    updated_at: new Date().toISOString(),
  };

  let updateRes = await supabase
    .from('users')
    .update(userUpdateWithCols)
    .eq('id', targetUser.id);

  let needsSqlMigration = true;

  if (updateRes.error && isMissingRpcOrColumnError(updateRes.error)) {
    // Bảng users chưa có cột admin_level / admin_permissions -> chỉ update role + status
    updateRes = await supabase
      .from('users')
      .update({
        role: nextRole,
        status: nextStatus ?? targetUser.status,
      })
      .eq('id', targetUser.id);
  }

  if (updateRes.error) {
    return {
      ok: false,
      error: `Không thể cập nhật tài khoản: ${extractSupabaseError('users', updateRes.error).message}`,
      usedRpc: false,
      needsSqlMigration: true,
      updatedConfig: currentRbacConfig,
    };
  }

  // Nếu chuyển sang MENTOR -> tự tạo / kích hoạt hồ sơ mentor_profiles
  if (nextRole === 'MENTOR') {
    const existingMp = await supabase
      .from('mentor_profiles')
      .select('user_id, school_or_org')
      .eq('user_id', targetUser.id)
      .maybeSingle();

    const schoolVal =
      mentorSchoolOrOrg?.trim() ||
      (existingMp.data as { school_or_org?: string } | null)?.school_or_org ||
      'Chưa cập nhật trường/đơn vị';

    const mpPayload = {
      user_id: targetUser.id,
      school_or_org: schoolVal,
      is_under_18: isUnder18,
      preferred_platform: 'GOOGLE_MEET',
      max_sessions_per_day: 4,
      payout_rate_per_session: 30000,
      approval_status: safeMentorApproval,
    };

    const mpRes = await supabase
      .from('mentor_profiles')
      .upsert(mpPayload, { onConflict: 'user_id' });

    if (mpRes.error) {
      return {
        ok: false,
        error: `Đã đổi vai trò sang MENTOR nhưng chưa tạo được hồ sơ Mentor: ${extractSupabaseError('mentor_profiles', mpRes.error).message}`,
        usedRpc: false,
        needsSqlMigration,
        updatedConfig: currentRbacConfig,
      };
    }
  } else if (targetUser.role === 'MENTOR' && nextRole === 'STUDENT') {
    // Hạ từ Mentor về Học sinh -> tạm dừng hồ sơ mentor để không còn nhận lớp
    await supabase
      .from('mentor_profiles')
      .update({ approval_status: 'SUSPENDED' })
      .eq('user_id', targetUser.id);
  }

  // Lưu cấu hình phân quyền Admin 1 / Admin 2 vào site_settings
  const cfgSave = await saveAdminRbacConfig(nextRbacConfig);
  if (!cfgSave.savedToSupabase && nextRole === 'ADMIN') {
    return {
      ok: true,
      error: null,
      usedRpc: false,
      needsSqlMigration: true,
      updatedConfig: nextRbacConfig,
    };
  }

  return {
    ok: true,
    error: null,
    usedRpc: false,
    needsSqlMigration,
    updatedConfig: nextRbacConfig,
  };
}

export const ADMIN_RBAC_SETUP_SQL = `-- ============================================================
-- PHÂN CẤP ADMIN (ADMIN 1 TOÀN QUYỀN & ADMIN 2 PHÂN QUYỀN)
-- VÀ QUẢN LÝ CHUYỂN ĐỔI TÀI KHOẢN (HỌC SINH <-> MENTOR <-> ADMIN)
-- Chạy 1 lần duy nhất trong Supabase SQL Editor
-- ============================================================

-- 1. Thêm cột phân cấp & quyền chi tiết vào public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS admin_level SMALLINT,
  ADD COLUMN IF NOT EXISTS admin_permissions TEXT[];

-- Đảm bảo các tài khoản ADMIN hiện tại là Admin 1 (Toàn quyền)
UPDATE public.users
SET
  admin_level = 1,
  admin_permissions = ARRAY['overview','catalog','mentors','bookings','packages','community','settings','accounts']
WHERE UPPER(role) = 'ADMIN'
  AND admin_level IS NULL;

-- 2. Hàm kiểm tra quyền Admin phía Database (SECURITY DEFINER để tránh đệ quy RLS)
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND UPPER(u.role) = 'ADMIN'
      AND COALESCE(u.admin_level, 1) = 1
      AND COALESCE(u.status, 'ACTIVE') = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.has_admin_permission(p_permission TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND UPPER(u.role) = 'ADMIN'
      AND COALESCE(u.status, 'ACTIVE') = 'ACTIVE'
      AND (
        COALESCE(u.admin_level, 1) = 1
        OR (
          u.admin_level = 2
          AND p_permission <> 'accounts'
          AND p_permission = ANY(COALESCE(u.admin_permissions, ARRAY[]::TEXT[]))
        )
      )
  );
$$;

-- 3. RPC bảo mật: CHỈ Admin 1 (Toàn quyền) mới được chuyển đổi vai trò & phân quyền Admin
CREATE OR REPLACE FUNCTION public.admin_manage_user_role(
  p_target_user_id UUID,
  p_next_role TEXT,
  p_admin_level SMALLINT DEFAULT NULL,
  p_admin_permissions TEXT[] DEFAULT NULL,
  p_next_status TEXT DEFAULT NULL,
  p_mentor_school_or_org TEXT DEFAULT NULL,
  p_mentor_approval_status TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_target RECORD;
  v_role TEXT := UPPER(TRIM(COALESCE(p_next_role, '')));
  v_status TEXT;
  v_age INT;
  v_is_under_18 BOOLEAN := FALSE;
  v_super_count INT;
  v_final_level SMALLINT := NULL;
  v_final_perms TEXT[] := NULL;
  v_final_mentor_status TEXT;
BEGIN
  IF v_actor_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Chỉ Admin 1 (Toàn quyền) mới có quyền thay đổi vai trò và phân quyền tài khoản.';
  END IF;

  IF v_role NOT IN ('STUDENT', 'PARENT', 'MENTOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Vai trò không hợp lệ: %', v_role;
  END IF;

  SELECT * INTO v_target FROM public.users WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy tài khoản mục tiêu.';
  END IF;

  v_status := UPPER(TRIM(COALESCE(p_next_status, v_target.status, 'ACTIVE')));
  IF v_status NOT IN ('ACTIVE', 'INACTIVE', 'BANNED') THEN
    RAISE EXCEPTION 'Trạng thái tài khoản không hợp lệ.';
  END IF;

  -- Chống tự hạ cấp hoặc tự khóa chính Admin 1 đang đăng nhập
  IF p_target_user_id = v_actor_id AND (v_role <> 'ADMIN' OR COALESCE(p_admin_level, 1) <> 1 OR v_status <> 'ACTIVE') THEN
    RAISE EXCEPTION 'Không thể tự hạ quyền hoặc tự khóa tài khoản Admin 1 đang đăng nhập.';
  END IF;

  -- Chống xóa/hạ cấp Admin 1 cuối cùng của hệ thống
  IF UPPER(v_target.role) = 'ADMIN' AND COALESCE(v_target.admin_level, 1) = 1
     AND (v_role <> 'ADMIN' OR COALESCE(p_admin_level, 2) <> 1 OR v_status <> 'ACTIVE') THEN
    SELECT COUNT(*) INTO v_super_count
    FROM public.users
    WHERE UPPER(role) = 'ADMIN' AND COALESCE(admin_level, 1) = 1 AND COALESCE(status, 'ACTIVE') = 'ACTIVE';
    IF v_super_count <= 1 THEN
      RAISE EXCEPTION 'Hệ thống bắt buộc phải có ít nhất 1 tài khoản Admin 1 (Toàn quyền).';
    END IF;
  END IF;

  -- Chốt chặn < 16 tuổi khi chuyển sang MENTOR
  IF v_role = 'MENTOR' AND v_target.date_of_birth IS NOT NULL THEN
    v_age := DATE_PART('year', AGE(CURRENT_DATE, v_target.date_of_birth))::INT;
    IF v_age < 16 THEN
      RAISE EXCEPTION 'Không thể chuyển tài khoản dưới 16 tuổi (% tuổi) sang Mentor.', v_age;
    END IF;
    v_is_under_18 := (v_age < 18);
  END IF;

  -- Chuẩn hóa phân cấp Admin
  IF v_role = 'ADMIN' THEN
    v_final_level := CASE WHEN p_admin_level = 1 THEN 1 ELSE 2 END;
    IF v_final_level = 1 THEN
      v_final_perms := ARRAY['overview','catalog','mentors','bookings','packages','community','settings','accounts'];
    ELSE
      SELECT COALESCE(ARRAY_AGG(DISTINCT p), ARRAY['overview']::TEXT[])
      INTO v_final_perms
      FROM UNNEST(COALESCE(p_admin_permissions, ARRAY['overview']::TEXT[])) AS p
      WHERE p IN ('overview','catalog','mentors','bookings','packages','community','settings');
    END IF;
  END IF;

  UPDATE public.users
  SET
    role = v_role,
    status = v_status,
    admin_level = v_final_level,
    admin_permissions = v_final_perms,
    updated_at = NOW()
  WHERE id = p_target_user_id;

  -- Tạo / đồng bộ mentor_profiles khi chuyển sang MENTOR
  IF v_role = 'MENTOR' THEN
    v_final_mentor_status := CASE
      WHEN v_is_under_18 THEN 'PENDING'
      WHEN UPPER(COALESCE(p_mentor_approval_status, 'PENDING')) = 'APPROVED' THEN 'APPROVED'
      ELSE 'PENDING'
    END;

    INSERT INTO public.mentor_profiles (
      user_id,
      school_or_org,
      is_under_18,
      preferred_platform,
      max_sessions_per_day,
      payout_rate_per_session,
      approval_status
    )
    VALUES (
      p_target_user_id,
      COALESCE(NULLIF(TRIM(p_mentor_school_or_org), ''), 'Chưa cập nhật trường/đơn vị'),
      v_is_under_18,
      'GOOGLE_MEET',
      4,
      30000,
      v_final_mentor_status
    )
    ON CONFLICT (user_id) DO UPDATE
    SET
      school_or_org = COALESCE(NULLIF(TRIM(p_mentor_school_or_org), ''), public.mentor_profiles.school_or_org),
      is_under_18 = EXCLUDED.is_under_18,
      approval_status = v_final_mentor_status;
  ELSIF UPPER(v_target.role) = 'MENTOR' AND v_role = 'STUDENT' THEN
    UPDATE public.mentor_profiles
    SET approval_status = 'SUSPENDED'
    WHERE user_id = p_target_user_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'user_id', p_target_user_id,
    'role', v_role,
    'admin_level', v_final_level,
    'admin_permissions', v_final_perms,
    'status', v_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_manage_user_role(UUID, TEXT, SMALLINT, TEXT[], TEXT, TEXT, TEXT) TO authenticated;

-- 4. Bảo vệ RLS bảng site_settings (tự tạo bảng nếu chưa có): chỉ Admin 1 được sửa admin_rbac_config; Admin có quyền settings được sửa cấu hình chung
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
    CASE
      WHEN key = 'admin_rbac_config' THEN public.is_super_admin()
      WHEN key = 'coin_exchange_config' THEN (public.has_admin_permission('packages') OR public.has_admin_permission('settings'))
      ELSE public.has_admin_permission('settings')
    END
  )
  WITH CHECK (
    CASE
      WHEN key = 'admin_rbac_config' THEN public.is_super_admin()
      WHEN key = 'coin_exchange_config' THEN (public.has_admin_permission('packages') OR public.has_admin_permission('settings'))
      ELSE public.has_admin_permission('settings')
    END
  );

-- 5. Cho phép Admin 1 đọc/cập nhật danh sách tài khoản trong public.users (Admin 2 chỉ được xem)
DROP POLICY IF EXISTS "Admins can view all users" ON public.users;
CREATE POLICY "Admins can view all users"
  ON public.users
  FOR SELECT
  USING (
    auth.uid() = id
    OR public.is_super_admin()
    OR public.has_admin_permission('overview')
    OR public.has_admin_permission('mentors')
    OR public.has_admin_permission('bookings')
  );

DROP POLICY IF EXISTS "Super admin can update users" ON public.users;
CREATE POLICY "Super admin can update users"
  ON public.users
  FOR UPDATE
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 6. Trigger chống tự leo thang đặc quyền trên public.users (ngăn sửa role/admin_level/admin_permissions/status nếu không phải Admin 1)
CREATE OR REPLACE FUNCTION public.protect_user_role_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (
    NEW.role IS DISTINCT FROM OLD.role
    OR NEW.admin_level IS DISTINCT FROM OLD.admin_level
    OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
    OR NEW.status IS DISTINCT FROM OLD.status
  ) THEN
    IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Chỉ Admin 1 (Toàn quyền) mới được thay đổi vai trò, phân cấp Admin hoặc trạng thái tài khoản.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_user_role_columns ON public.users;
CREATE TRIGGER trg_protect_user_role_columns
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_user_role_columns();

NOTIFY pgrst, 'reload schema';`;
