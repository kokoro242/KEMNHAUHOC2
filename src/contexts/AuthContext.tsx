import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { normalizeAdminLevel, sanitizeAdminPermissions } from '../lib/adminRbac';
import {
  insertPendingGuardianLink,
  syncMentorGuardianFromAuthUser,
} from '../lib/guardianConsent';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { calculateAge, isUnder18Date } from '../lib/utils';
import type { PublicSignupRole, UserProfile, UserRole } from '../types/database';

interface SignUpParams {
  email: string;
  password: string;
  fullName: string;
  role: PublicSignupRole;
  dateOfBirth?: string;
  phone?: string;
  gradeId?: number | null;
  guardianFullName?: string;
  guardianPhone?: string;
}

interface AuthResult {
  error: string | null;
  needsEmailConfirmation?: boolean;
  role?: UserRole;
}

interface AuthContextValue {
  session: Session | null;
  authUser: User | null;
  profile: UserProfile | null;
  loading: boolean;
  blockedNotice: string | null;
  profileLoadError: string | null;
  clearBlockedNotice: () => void;
  retryProfileLoad: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (params: SignUpParams) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<UserProfile | null>;
}

function getBlockedAccountMessage(status: UserProfile['status'] | string | null | undefined): string | null {
  if (status === 'BANNED') {
    return 'Tài khoản của bạn đang bị khóa bởi Quản trị viên. Bạn không thể đăng nhập, đặt lịch học hay mua gói học. Vui lòng liên hệ bộ phận hỗ trợ KEMNHAUHOC.';
  }
  if (status === 'INACTIVE') {
    return 'Tài khoản của bạn hiện đang tạm ngưng hoạt động. Vui lòng liên hệ bộ phận hỗ trợ KEMNHAUHOC để được kích hoạt lại.';
  }
  return null;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function normalizeRole(raw: unknown): UserRole {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (
    upper === 'ADMIN' ||
    upper === 'MENTOR' ||
    upper === 'PARENT' ||
    upper === 'STUDENT'
  ) {
    return upper;
  }
  return 'STUDENT';
}

function mapRawUserProfile(row: Record<string, unknown>, authUser?: User | null): UserProfile {
  const meta = authUser?.user_metadata ?? {};
  const appMeta = authUser?.app_metadata ?? {};
  const role = normalizeRole(row.role ?? appMeta.role ?? meta.role);
  const adminLevel = role === 'ADMIN' ? normalizeAdminLevel(row.admin_level) : null;
  const adminPermissions =
    role === 'ADMIN' && adminLevel
      ? sanitizeAdminPermissions(row.admin_permissions, adminLevel)
      : role === 'ADMIN' && Array.isArray(row.admin_permissions)
        ? sanitizeAdminPermissions(row.admin_permissions, 2)
        : null;

  return {
    id: String(row.id ?? authUser?.id ?? ''),
    role,
    admin_level: adminLevel,
    admin_permissions: adminPermissions,
    full_name: String(
      row.full_name ??
        row.name ??
        meta.full_name ??
        authUser?.email?.split('@')[0] ??
        'Người dùng'
    ),
    email: String(row.email ?? authUser?.email ?? ''),
    phone:
      typeof row.phone === 'string'
        ? row.phone
        : typeof meta.phone === 'string'
          ? meta.phone
          : null,
    date_of_birth:
      typeof row.date_of_birth === 'string'
        ? row.date_of_birth
        : typeof meta.date_of_birth === 'string'
          ? meta.date_of_birth
          : null,
    avatar_url:
      typeof row.avatar_url === 'string'
        ? row.avatar_url
        : typeof meta.avatar_url === 'string'
          ? meta.avatar_url
          : null,
    grade_id:
      row.grade_id !== undefined && row.grade_id !== null
        ? Number(row.grade_id)
        : meta.grade_id
          ? Number(meta.grade_id)
          : null,
    coin_balance: Number(row.coin_balance ?? row.coins_balance ?? 0),
    wallet_balance: Number(row.wallet_balance ?? 0),
    status:
      row.status === 'BANNED' || row.status === 'INACTIVE' ? row.status : 'ACTIVE',
    created_at: String(row.created_at ?? authUser?.created_at ?? new Date().toISOString()),
    updated_at: String(
      row.updated_at ?? row.created_at ?? authUser?.created_at ?? new Date().toISOString()
    ),
  };
}

type FetchProfileResult =
  | { kind: 'ok'; profile: UserProfile }
  | { kind: 'not_found' }
  | { kind: 'network_error'; message: string };

async function fetchUserProfile(
  userId: string,
  authUser?: User | null
): Promise<FetchProfileResult> {
  if (!supabase) {
    return { kind: 'network_error', message: 'Chưa kết nối máy chủ.' };
  }

  let lastErrorMessage: string | null = null;

  // Thử tối đa 3 lần với khoảng nghỉ tăng dần để xử lý mạng chập chờn hoặc trigger sau đăng ký
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (!error && data) {
        return {
          kind: 'ok',
          profile: mapRawUserProfile(data as Record<string, unknown>, authUser),
        };
      }

      if (error) {
        lastErrorMessage = error.message || 'Lỗi kết nối cơ sở dữ liệu.';
      } else {
        lastErrorMessage = null;
      }
    } catch (err) {
      lastErrorMessage =
        err instanceof Error ? err.message : 'Không thể kết nối tới máy chủ xác thực.';
    }

    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 350 : 700));
    }
  }

  if (lastErrorMessage) {
    return { kind: 'network_error', message: lastErrorMessage };
  }
  return { kind: 'not_found' };
}

function mapSupabaseAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Email hoặc mật khẩu chưa chính xác. Vui lòng kiểm tra lại.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Tài khoản chưa xác thực Email. Vui lòng mở hộp thư và bấm vào liên kết xác nhận.';
  }
  if (lower.includes('user already registered')) {
    return 'Email này đã được đăng ký trước đó. Vui lòng chuyển sang Đăng nhập.';
  }
  if (lower.includes('password should be at least')) {
    return 'Mật khẩu cần tối thiểu 6 ký tự.';
  }
  if (lower.includes('rate limit')) {
    return 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.';
  }
  return message;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);

  const clearBlockedNotice = useCallback(() => {
    setBlockedNotice(null);
  }, []);

  const loadSessionAndProfile = useCallback(async (nextSession: Session | null) => {
    if (nextSession?.user) {
      const result = await fetchUserProfile(nextSession.user.id, nextSession.user);
      if (result.kind === 'ok') {
        const userProfile = result.profile;
        const blockedMsg = getBlockedAccountMessage(userProfile.status);
        if (blockedMsg) {
          if (supabase) {
            await supabase.auth.signOut();
          }
          setSession(null);
          setAuthUser(null);
          setProfile(null);
          setProfileLoadError(null);
          setBlockedNotice(blockedMsg);
          setLoading(false);
          return;
        }
        setSession(nextSession);
        setAuthUser(nextSession.user);
        setProfile(userProfile);
        setBlockedNotice(null);
        setProfileLoadError(null);
        if (userProfile.role === 'MENTOR') {
          void syncMentorGuardianFromAuthUser(nextSession.user);
        }
      } else {
        // Fail-closed: KHÔNG tự tạo hồ sơ giả trạng thái ACTIVE khi mạng lỗi hoặc chưa xác minh được từ bảng users
        setSession(nextSession);
        setAuthUser(nextSession.user);
        setProfile(null);
        setProfileLoadError(
          result.kind === 'network_error'
            ? 'Không thể xác minh trạng thái tài khoản do lỗi kết nối mạng. Vui lòng kiểm tra mạng và bấm "Thử kết nối lại".'
            : 'Chưa thể tải thông tin tài khoản từ hệ thống. Vui lòng bấm "Thử kết nối lại" hoặc đăng nhập lại.'
        );
      }
    } else {
      setSession(null);
      setAuthUser(null);
      setProfile(null);
      setProfileLoadError(null);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (isMounted) {
          void loadSessionAndProfile(data.session ?? null);
        }
      })
      .catch(() => {
        if (isMounted) {
          setLoading(false);
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (isMounted) {
        void loadSessionAndProfile(nextSession);
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [loadSessionAndProfile]);

  const retryProfileLoad = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setProfileLoadError(null);
    try {
      const { data } = await supabase.auth.getSession();
      await loadSessionAndProfile(data.session ?? null);
    } catch {
      setProfileLoadError(
        'Không thể xác minh trạng thái tài khoản do lỗi kết nối mạng. Vui lòng thử lại sau giây lát.'
      );
      setLoading(false);
    }
  }, [loadSessionAndProfile]);

  const refreshProfile = useCallback(async () => {
    if (!authUser) return null;
    const result = await fetchUserProfile(authUser.id, authUser);
    if (result.kind === 'ok') {
      const latest = result.profile;
      const blockedMsg = getBlockedAccountMessage(latest.status);
      if (blockedMsg) {
        if (supabase) {
          await supabase.auth.signOut();
        }
        setSession(null);
        setAuthUser(null);
        setProfile(null);
        setProfileLoadError(null);
        setBlockedNotice(blockedMsg);
        return null;
      }
      setProfile(latest);
      setProfileLoadError(null);
      return latest;
    }
    if (result.kind === 'network_error') {
      setProfileLoadError(
        'Không thể cập nhật trạng thái tài khoản do lỗi kết nối mạng. Vui lòng thử kết nối lại.'
      );
    }
    return null;
  }, [authUser]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    if (!supabase) {
      return {
        error: 'Hệ thống đang tạm gián đoạn kết nối. Vui lòng thử lại sau ít phút.',
      };
    }

    setBlockedNotice(null);

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      return { error: mapSupabaseAuthError(error.message) };
    }

    if (data.user) {
      const result = await fetchUserProfile(data.user.id, data.user);
      if (result.kind === 'ok') {
        const userProfile = result.profile;
        const blockedMsg = getBlockedAccountMessage(userProfile.status);
        if (blockedMsg) {
          await supabase.auth.signOut();
          setSession(null);
          setAuthUser(null);
          setProfile(null);
          setProfileLoadError(null);
          return { error: blockedMsg };
        }
        setProfile(userProfile);
        setProfileLoadError(null);
        return { error: null, role: userProfile.role };
      }

      // Fail-closed: không cho hoàn tất đăng nhập khi chưa xác minh được trạng thái tài khoản từ CSDL
      await supabase.auth.signOut();
      setSession(null);
      setAuthUser(null);
      setProfile(null);
      return {
        error:
          result.kind === 'network_error'
            ? 'Không thể xác minh trạng thái tài khoản do lỗi kết nối mạng. Vui lòng kiểm tra mạng và thử đăng nhập lại.'
            : 'Tài khoản chưa được đồng bộ hồ sơ trên hệ thống. Vui lòng liên hệ Quản trị viên để được hỗ trợ.',
      };
    }

    return { error: null, role: 'STUDENT' };
  }, []);

  const signUp = useCallback(async (params: SignUpParams): Promise<AuthResult> => {
    if (!supabase) {
      return {
        error: 'Hệ thống đang tạm gián đoạn kết nối. Vui lòng thử lại sau ít phút.',
      };
    }

    if (params.role === 'MENTOR') {
      const mentorAge = params.dateOfBirth ? calculateAge(params.dateOfBirth) : null;
      if (mentorAge === null) {
        return { error: 'Tài khoản Mentor bắt buộc có Ngày sinh hợp lệ.' };
      }
      if (mentorAge < 16) {
        return {
          error:
            'Học sinh dưới 16 tuổi không được phép đăng ký làm Mentor. Bạn cần đủ từ 16 tuổi trở lên.',
        };
      }
    }

    const isUnder18Mentor =
      params.role === 'MENTOR' && Boolean(params.dateOfBirth) && isUnder18Date(params.dateOfBirth!);

    const metadata: Record<string, string | number | boolean> = {
      role: params.role,
      full_name: params.fullName.trim(),
    };

    if (params.dateOfBirth) {
      metadata.date_of_birth = params.dateOfBirth;
    }
    if (params.phone?.trim()) {
      metadata.phone = params.phone.trim();
    }
    if (params.gradeId) {
      metadata.grade_id = params.gradeId;
    }
    if (params.role === 'MENTOR') {
      metadata.is_under_18 = isUnder18Mentor;
      if (params.guardianFullName?.trim()) {
        metadata.guardian_full_name = params.guardianFullName.trim();
      }
      if (params.guardianPhone?.trim()) {
        metadata.guardian_phone = params.guardianPhone.trim();
      }
    }

    const emailRedirectTo =
      typeof window !== 'undefined' ? `${window.location.origin}/auth/activated` : undefined;

    const { data, error } = await supabase.auth.signUp({
      email: params.email.trim(),
      password: params.password,
      options: {
        data: metadata,
        emailRedirectTo,
      },
    });

    if (error) {
      return { error: mapSupabaseAuthError(error.message) };
    }

    // Khi Supabase bật Confirm Email, đăng ký trùng email đã tồn tại sẽ không trả về error
    // mà trả về user có identities = [] và không gửi email xác nhận.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return {
        error:
          'Email này đã được đăng ký tài khoản trước đó. Vui lòng chuyển sang Đăng nhập hoặc chọn Quên mật khẩu nếu bạn không nhớ mật khẩu.',
      };
    }

    // Tự động lưu bản ghi guardian_links cho mọi Mentor có nhập thông tin phụ huynh / người giám hộ (cả <18 và >=18 tuổi)
    if (
      params.role === 'MENTOR' &&
      data.user?.id &&
      (params.guardianFullName?.trim() || params.guardianPhone?.trim())
    ) {
      // Đợi nhẹ để trigger auth.users -> public.users tạo xong bản ghi users trước khi gắn FK mentor_id
      await new Promise((resolve) => setTimeout(resolve, 350));
      await insertPendingGuardianLink({
        mentorId: data.user.id,
        guardianFullName: params.guardianFullName?.trim() ?? '',
        guardianPhone: params.guardianPhone?.trim() ?? '',
      });
    }

    // Nếu dự án Supabase bật Confirm Email thì session sẽ null cho tới khi user xác nhận mail
    if (!data.session) {
      return {
        error: null,
        needsEmailConfirmation: true,
        role: params.role,
      };
    }

    if (data.user) {
      const result = await fetchUserProfile(data.user.id, data.user);
      if (result.kind === 'ok') {
        setProfile(result.profile);
        setProfileLoadError(null);
      }
    }

    return {
      error: null,
      needsEmailConfirmation: false,
      role: params.role,
    };
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setAuthUser(null);
    setProfile(null);
    setProfileLoadError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        authUser,
        profile,
        loading,
        blockedNotice,
        profileLoadError,
        clearBlockedNotice,
        retryProfileLoad,
        signIn,
        signUp,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
