import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export const isSupabaseConfigured =
  supabaseUrl.length > 0 &&
  supabaseAnonKey.length > 0 &&
  !supabaseUrl.includes('your-project-id') &&
  !supabaseAnonKey.includes('your-supabase-anon-key');

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export interface SupabaseErrorDetail {
  source: string;
  message: string;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

export function extractSupabaseError(source: string, err: unknown): SupabaseErrorDetail {
  if (err && typeof err === 'object') {
    const e = err as {
      message?: unknown;
      code?: unknown;
      details?: unknown;
      hint?: unknown;
    };
    return {
      source,
      message: typeof e.message === 'string' && e.message.trim() ? e.message : String(err),
      code: typeof e.code === 'string' ? e.code : null,
      details: typeof e.details === 'string' ? e.details : null,
      hint: typeof e.hint === 'string' ? e.hint : null,
    };
  }
  return {
    source,
    message: typeof err === 'string' && err.trim() ? err : 'Lỗi không xác định khi truy vấn Supabase.',
  };
}

/**
 * Đọc mã HTTP status và nội dung lỗi chi tiết (JSON / text) từ response bên trong
 * FunctionsHttpError của Supabase Edge Functions thay vì câu chung chung "non-2xx status code".
 */
export async function extractEdgeFunctionError(
  err: unknown
): Promise<{ status: number | null; message: string }> {
  const fallback = extractSupabaseError('edge-function', err).message;

  if (!err || typeof err !== 'object') {
    return { status: null, message: fallback };
  }

  const context = (err as { context?: unknown }).context;
  if (context && typeof context === 'object' && 'status' in context) {
    const res = context as Response;
    const status = typeof res.status === 'number' ? res.status : null;

    let rawBody = '';
    try {
      const target = typeof res.clone === 'function' ? res.clone() : res;
      rawBody = (await target.text()).trim();
    } catch {
      rawBody = '';
    }

    let serverMessage = '';
    if (rawBody) {
      try {
        const parsed = JSON.parse(rawBody) as Record<string, unknown>;
        const candidate =
          parsed.error ?? parsed.message ?? parsed.detail ?? parsed.msg ?? parsed.reason;
        if (typeof candidate === 'string' && candidate.trim()) {
          serverMessage = candidate.trim();
        } else if (candidate && typeof candidate === 'object') {
          const nested = (candidate as { message?: unknown }).message;
          serverMessage = typeof nested === 'string' ? nested.trim() : JSON.stringify(candidate);
        }
      } catch {
        serverMessage = rawBody;
      }
    }

    if (serverMessage) {
      return { status, message: serverMessage };
    }

    if (status === 401) {
      return { status, message: 'Phiên đăng nhập chưa hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' };
    }
    if (status === 403) {
      return { status, message: 'Tài khoản hiện tại không có quyền nộp bài (hãy dùng tài khoản Học sinh).' };
    }
    if (status === 404) {
      return { status, message: 'Không tìm thấy Edge Function submit-quiz trên Supabase.' };
    }
    if (status === 409) {
      return { status, message: 'Bạn đã nộp bài cho đợt Mini-Quiz này trước đó.' };
    }

    return { status, message: fallback };
  }

  return { status: null, message: fallback };
}

