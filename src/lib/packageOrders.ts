import { fetchSiteSettings } from './siteSettings';
import { extractSupabaseError, supabase } from './supabase';
import type {
  ActiveUserPackage,
  CoursePackage,
  CreateBookingResult,
  LinkedStudent,
} from '../types/database';

export interface PackageOrderItem {
  id: string;
  payment_transaction_id: string | null;
  user_package_id: string | null;
  user_id: string; // Student receiving sessions
  buyer_id: string; // Student or Parent who created order
  package_id: string;
  package_name: string;
  total_sessions: number;
  validity_days: number;
  amount: number;
  transfer_code: string;
  status: 'PENDING' | 'SUCCESS' | 'CANCELLED' | 'FAILED';
  created_at: string;
  verified_at?: string | null;
  student_name?: string;
  student_email?: string;
  student_phone?: string | null;
  buyer_name?: string;
  buyer_email?: string;
  buyer_phone?: string | null;
}

const PKG_META_PREFIX = 'PKG_ORDER::';

export function generatePackageTransferCode(): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  for (let i = 0; i < 4; i += 1) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  return `KNHG${yy}${mm}${dd}${rand}`;
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function encodePackageOrderMeta(meta: {
  package_id: string;
  package_name: string;
  total_sessions: number;
  validity_days: number;
  recipient_user_id: string;
  buyer_id: string;
  transfer_code: string;
}): string {
  return `${PKG_META_PREFIX}${JSON.stringify(meta)}`;
}

export function parsePackageOrderMeta(notes: string | null | undefined): {
  package_id?: string;
  package_name?: string;
  total_sessions?: number;
  validity_days?: number;
  recipient_user_id?: string;
  buyer_id?: string;
  transfer_code?: string;
} | null {
  if (!notes || typeof notes !== 'string') return null;
  const idx = notes.indexOf(PKG_META_PREFIX);
  if (idx === -1) return null;
  try {
    const raw = notes.slice(idx + PKG_META_PREFIX.length);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      package_id: typeof parsed.package_id === 'string' ? parsed.package_id : undefined,
      package_name: typeof parsed.package_name === 'string' ? parsed.package_name : undefined,
      total_sessions: typeof parsed.total_sessions === 'number' ? parsed.total_sessions : undefined,
      validity_days: typeof parsed.validity_days === 'number' ? parsed.validity_days : undefined,
      recipient_user_id:
        typeof parsed.recipient_user_id === 'string' ? parsed.recipient_user_id : undefined,
      buyer_id: typeof parsed.buyer_id === 'string' ? parsed.buyer_id : undefined,
      transfer_code: typeof parsed.transfer_code === 'string' ? parsed.transfer_code : undefined,
    };
  } catch {
    return null;
  }
}

function isMissingFunctionOrColumn(err: { code?: string; message?: string } | null): boolean {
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

/**
 * Tạo đơn mua gói học (5/10/20 buổi) với mã chuyển khoản riêng KNHG...
 * Ưu tiên gọi RPC create_package_order; dự phòng ghi trực tiếp user_packages + payment_transactions.
 */
export async function createPackageOrder(params: {
  buyerId: string;
  recipientStudentId: string;
  pkg: CoursePackage;
}): Promise<{ order: PackageOrderItem | null; error: string | null; needsSqlSetup?: boolean }> {
  if (!supabase) {
    return { order: null, error: 'Chưa kết nối Supabase.' };
  }

  const { buyerId, recipientStudentId, pkg } = params;
  const transferCode = generatePackageTransferCode();

  // 1. Thử RPC server-authoritative nếu đã cài
  const rpcRes = await supabase.rpc('create_package_order', {
    p_buyer_id: buyerId,
    p_student_id: recipientStudentId,
    p_package_id: pkg.id,
    p_transfer_code: transferCode,
  });

  if (!rpcRes.error && rpcRes.data) {
    const d = rpcRes.data as Record<string, unknown>;
    return {
      order: {
        id: String(d.payment_transaction_id ?? d.user_package_id ?? transferCode),
        payment_transaction_id:
          typeof d.payment_transaction_id === 'string' ? d.payment_transaction_id : null,
        user_package_id: typeof d.user_package_id === 'string' ? d.user_package_id : null,
        user_id: recipientStudentId,
        buyer_id: buyerId,
        package_id: pkg.id,
        package_name: pkg.name,
        total_sessions: pkg.total_sessions,
        validity_days: pkg.validity_days,
        amount: pkg.sale_price,
        transfer_code: String(d.transfer_code ?? transferCode),
        status: 'PENDING',
        created_at: new Date().toISOString(),
      },
      error: null,
    };
  }

  if (rpcRes.error && !isMissingFunctionOrColumn(rpcRes.error)) {
    return {
      order: null,
      error: extractSupabaseError('create_package_order', rpcRes.error).message,
    };
  }

  // 2. Dự phòng ghi trực tiếp bảng user_packages (PENDING_PAYMENT) + payment_transactions (PENDING)
  let userPackageId: string | null = null;

  const upPayloads: Array<Record<string, unknown>> = [
    {
      user_id: recipientStudentId,
      purchased_by: buyerId,
      package_id: pkg.id,
      total_sessions: pkg.total_sessions,
      remaining_sessions: pkg.total_sessions,
      price_paid: pkg.sale_price,
      status: 'PENDING_PAYMENT',
    },
    {
      user_id: recipientStudentId,
      package_id: pkg.id,
      total_sessions: pkg.total_sessions,
      remaining_sessions: pkg.total_sessions,
      price_paid: pkg.sale_price,
      status: 'PENDING_PAYMENT',
    },
    {
      user_id: recipientStudentId,
      package_id: pkg.id,
      total_sessions: pkg.total_sessions,
      remaining_sessions: pkg.total_sessions,
      status: 'PENDING_PAYMENT',
    },
  ];

  for (const upPayload of upPayloads) {
    const upAttempt = await supabase
      .from('user_packages')
      .insert(upPayload)
      .select('id')
      .maybeSingle();

    if (!upAttempt.error && upAttempt.data) {
      userPackageId = String((upAttempt.data as { id: string }).id);
      break;
    }
    if (
      upAttempt.error &&
      !isMissingFunctionOrColumn(upAttempt.error) &&
      upAttempt.error.code !== '23502' &&
      upAttempt.error.code !== '23514'
    ) {
      break;
    }
  }

  const metaNotes = encodePackageOrderMeta({
    package_id: pkg.id,
    package_name: pkg.name,
    total_sessions: pkg.total_sessions,
    validity_days: pkg.validity_days,
    recipient_user_id: recipientStudentId,
    buyer_id: buyerId,
    transfer_code: transferCode,
  });

  const expiresAtIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  // Thử insert payment_transactions theo đúng cột thực tế (expected_amount / target_type) trước;
  // nếu cơ sở dữ liệu dùng tên cột cũ (amount) thì tự động thử dự phòng.
  const txPayloads: Array<Record<string, unknown>> = [
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      target_type: 'PACKAGE',
      transfer_code: transferCode,
      expected_amount: pkg.sale_price,
      status: 'PENDING',
      expires_at: expiresAtIso,
      notes: metaNotes,
    },
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      target_type: 'COURSE_PACKAGE',
      transfer_code: transferCode,
      expected_amount: pkg.sale_price,
      status: 'PENDING',
      expires_at: expiresAtIso,
      notes: metaNotes,
    },
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      target_type: 'PACKAGE_PURCHASE',
      transfer_code: transferCode,
      expected_amount: pkg.sale_price,
      status: 'PENDING',
      expires_at: expiresAtIso,
      notes: metaNotes,
    },
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      transfer_code: transferCode,
      expected_amount: pkg.sale_price,
      status: 'PENDING',
      expires_at: expiresAtIso,
      notes: metaNotes,
    },
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      transfer_code: transferCode,
      expected_amount: pkg.sale_price,
      status: 'PENDING',
      notes: metaNotes,
    },
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      transaction_type: 'PACKAGE_PURCHASE',
      transfer_code: transferCode,
      amount: pkg.sale_price,
      status: 'PENDING',
      notes: metaNotes,
    },
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      payment_type: 'PACKAGE_PURCHASE',
      transfer_code: transferCode,
      amount: pkg.sale_price,
      status: 'PENDING',
      notes: metaNotes,
    },
    {
      user_id: recipientStudentId,
      user_package_id: userPackageId,
      amount: pkg.sale_price,
      status: 'PENDING',
      notes: metaNotes,
    },
  ];

  let txId: string | null = null;
  let lastTxError: { code?: string; message?: string } | null = null;

  for (const payload of txPayloads) {
    const txRes = await supabase.from('payment_transactions').insert(payload).select('id').maybeSingle();
    if (!txRes.error && txRes.data) {
      txId = String((txRes.data as { id: string }).id);
      lastTxError = null;
      break;
    }
    lastTxError = txRes.error;
    const retryableCode =
      txRes.error?.code === '23514' ||
      txRes.error?.code === '22P02' ||
      txRes.error?.code === '23502';
    if (txRes.error && !isMissingFunctionOrColumn(txRes.error) && !retryableCode) {
      break;
    }
  }

  if (!txId && !userPackageId) {
    const rawMsg = lastTxError
      ? extractSupabaseError('payment_transactions', lastTxError).message
      : 'Không thể tạo đơn mua gói học lúc này.';
    const friendlyMsg =
      lastTxError?.code === '42501'
        ? 'Tài khoản chưa được cấp quyền tạo giao dịch mua gói trực tiếp. Quản trị viên vui lòng cập nhật lại hàm create_package_order trên hệ thống.'
        : `${rawMsg} — Vui lòng thử lại sau hoặc liên hệ Quản trị viên để được hỗ trợ.`;
    return {
      order: null,
      error: friendlyMsg,
      needsSqlSetup: true,
    };
  }

  return {
    order: {
      id: txId ?? userPackageId ?? transferCode,
      payment_transaction_id: txId,
      user_package_id: userPackageId,
      user_id: recipientStudentId,
      buyer_id: buyerId,
      package_id: pkg.id,
      package_name: pkg.name,
      total_sessions: pkg.total_sessions,
      validity_days: pkg.validity_days,
      amount: pkg.sale_price,
      transfer_code: transferCode,
      status: 'PENDING',
      created_at: new Date().toISOString(),
    },
    error: null,
  };
}

/**
 * Tải danh sách gói học đang hoạt động của 1 học sinh.
 */
export async function fetchStudentActivePackages(studentId: string): Promise<ActiveUserPackage[]> {
  if (!supabase || !studentId) return [];

  const { data, error } = await supabase
    .from('user_packages')
    .select('id, remaining_sessions, total_sessions, expires_at, status, package:course_packages(name)')
    .eq('user_id', studentId)
    .eq('status', 'ACTIVE')
    .gt('remaining_sessions', 0)
    .order('expires_at', { ascending: true, nullsFirst: false });

  if (error || !data) return [];

  const now = Date.now();
  return (
    data as unknown as Array<{
      id: string;
      remaining_sessions: number;
      total_sessions: number;
      expires_at: string | null;
      package: { name: string } | { name: string }[] | null;
    }>
  )
    .filter((p) => !p.expires_at || new Date(p.expires_at).getTime() > now)
    .map((p) => {
      const pkgObj = Array.isArray(p.package) ? p.package[0] : p.package;
      return {
        id: p.id,
        remaining_sessions: Number(p.remaining_sessions ?? 0),
        total_sessions: Number(p.total_sessions ?? 0),
        expires_at: p.expires_at,
        package_name: pkgObj?.name ?? 'Gói học tiết kiệm',
      };
    });
}

/**
 * Tải các đơn mua gói học (cho trang Admin hoặc cho người dùng tự xem đơn đang chờ của mình).
 * Lọc trực tiếp các giao dịch gói học ở tầng CSDL kèm phân trang để không bị đơn lẻ đẩy khuất.
 */
export async function fetchPackageOrders(options?: {
  studentIds?: string[];
  packagesList?: CoursePackage[];
  statusFilter?: 'PENDING' | 'ALL';
  limit?: number;
  offset?: number;
}): Promise<{
  orders: PackageOrderItem[];
  totalCount: number;
  hasMore: boolean;
  error: string | null;
}> {
  if (!supabase) return { orders: [], totalCount: 0, hasMore: false, error: null };

  const pageSize = Math.max(1, Math.min(200, options?.limit ?? 50));
  const offset = Math.max(0, options?.offset ?? 0);

  const pkgById = new Map<string, CoursePackage>();
  (options?.packagesList ?? []).forEach((p) => pkgById.set(p.id, p));

  if (pkgById.size === 0) {
    const { data: allPkgs } = await supabase.from('course_packages').select('*');
    ((allPkgs as CoursePackage[] | null) ?? []).forEach((p) => pkgById.set(p.id, p));
  }

  const runQuery = async (mode: 'FULL_OR' | 'CODE_ONLY' | 'UNFILTERED') => {
    let q = supabase!
      .from('payment_transactions')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (options?.studentIds && options.studentIds.length > 0) {
      q = q.in('user_id', options.studentIds);
    }

    if (options?.statusFilter === 'PENDING') {
      q = q.eq('status', 'PENDING');
    }

    if (mode === 'FULL_OR') {
      q = q.or(
        `user_package_id.not.is.null,transfer_code.ilike.KNHG%,notes.ilike.%${PKG_META_PREFIX}%`
      );
    } else if (mode === 'CODE_ONLY') {
      q = q.ilike('transfer_code', 'KNHG%');
    }

    return q.range(offset, offset + pageSize - 1);
  };

  let usedServerPackageFilter = true;
  let queryRes = await runQuery('FULL_OR');

  if (queryRes.error && isMissingFunctionOrColumn(queryRes.error)) {
    queryRes = await runQuery('CODE_ONLY');
  }

  if (queryRes.error && isMissingFunctionOrColumn(queryRes.error)) {
    usedServerPackageFilter = false;
    queryRes = await runQuery('UNFILTERED');
  }

  if (queryRes.error) {
    return {
      orders: [],
      totalCount: 0,
      hasMore: false,
      error: extractSupabaseError('payment_transactions', queryRes.error).message,
    };
  }

  const rawRows = (queryRes.data as Array<Record<string, unknown>> | null) ?? [];
  const packageRows = rawRows.filter((row) => {
    const txType = String(
      row.target_type ?? row.transaction_type ?? row.payment_type ?? ''
    ).toUpperCase();
    const notes = typeof row.notes === 'string' ? row.notes : '';
    const transferCode = String(row.transfer_code ?? '').toUpperCase();
    return (
      Boolean(row.user_package_id) ||
      txType.includes('PACKAGE') ||
      notes.includes(PKG_META_PREFIX) ||
      transferCode.startsWith('KNHG')
    );
  });

  // Lấy thêm thông tin user_packages & users (cả Học sinh nhận gói và Phụ huynh mua hộ)
  const userIds = Array.from(
    new Set(
      packageRows
        .flatMap((r) => {
          const meta = parsePackageOrderMeta(typeof r.notes === 'string' ? r.notes : null);
          return [
            String(meta?.recipient_user_id ?? r.user_id ?? ''),
            String(meta?.buyer_id ?? ''),
          ];
        })
        .filter(Boolean)
    )
  );

  const upIds = Array.from(
    new Set(packageRows.map((r) => String(r.user_package_id ?? '')).filter(Boolean))
  );

  const [usersRes, upRes] = await Promise.all([
    userIds.length > 0
      ? supabase.from('users').select('id, full_name, email, phone').in('id', userIds)
      : Promise.resolve({ data: [] }),
    upIds.length > 0
      ? supabase
          .from('user_packages')
          .select('id, package_id, total_sessions, status')
          .in('id', upIds)
      : Promise.resolve({ data: [] }),
  ]);

  const userMap = new Map<string, { full_name: string; email: string; phone: string | null }>();
  ((usersRes.data as Array<{ id: string; full_name: string; email: string; phone: string | null }> | null) ?? []).forEach(
    (u) => userMap.set(u.id, u)
  );

  const upMap = new Map<string, { package_id: string; total_sessions: number; status: string }>();
  ((upRes.data as Array<{ id: string; package_id: string; total_sessions: number; status: string }> | null) ?? []).forEach(
    (up) => upMap.set(up.id, up)
  );

  const orders: PackageOrderItem[] = packageRows.map((row) => {
    const meta = parsePackageOrderMeta(typeof row.notes === 'string' ? row.notes : null);
    const upId = typeof row.user_package_id === 'string' ? row.user_package_id : null;
    const upInfo = upId ? upMap.get(upId) : undefined;
    const packageId = meta?.package_id ?? upInfo?.package_id ?? '';
    const pkgObj = packageId ? pkgById.get(packageId) : undefined;
    const studentId = String(meta?.recipient_user_id ?? row.user_id ?? '');
    const buyerId = String(meta?.buyer_id ?? studentId);
    const studentInfo = userMap.get(studentId);
    const buyerInfo = userMap.get(buyerId);
    const rawStatus = String(row.status ?? 'PENDING').toUpperCase();
    const normalizedStatus: PackageOrderItem['status'] =
      rawStatus === 'SUCCESS' || rawStatus === 'CONFIRMED' || rawStatus === 'PAID' || rawStatus === 'COMPLETED'
        ? 'SUCCESS'
        : rawStatus === 'CANCELLED'
          ? 'CANCELLED'
          : rawStatus === 'FAILED'
            ? 'FAILED'
            : 'PENDING';

    return {
      id: String(row.id ?? ''),
      payment_transaction_id: String(row.id ?? ''),
      user_package_id: upId,
      user_id: studentId,
      buyer_id: buyerId,
      package_id: packageId,
      package_name: meta?.package_name ?? pkgObj?.name ?? 'Gói học tiết kiệm',
      total_sessions: meta?.total_sessions ?? upInfo?.total_sessions ?? pkgObj?.total_sessions ?? 5,
      validity_days: meta?.validity_days ?? pkgObj?.validity_days ?? 90,
      amount: Number(row.actual_amount ?? row.expected_amount ?? row.amount ?? pkgObj?.sale_price ?? 0),
      transfer_code:
        typeof row.transfer_code === 'string' && row.transfer_code.trim()
          ? row.transfer_code.trim()
          : meta?.transfer_code ?? `KNHG-${String(row.id ?? '').slice(0, 6).toUpperCase()}`,
      status: normalizedStatus,
      created_at: String(row.created_at ?? new Date().toISOString()),
      verified_at: typeof row.verified_at === 'string' ? row.verified_at : null,
      student_name: studentInfo?.full_name,
      student_email: studentInfo?.email,
      student_phone: studentInfo?.phone ?? null,
      buyer_name: buyerInfo?.full_name,
      buyer_email: buyerInfo?.email,
      buyer_phone: buyerInfo?.phone ?? null,
    };
  });

  const serverTotal =
    usedServerPackageFilter && typeof queryRes.count === 'number'
      ? queryRes.count
      : offset + orders.length;
  const hasMore = usedServerPackageFilter
    ? offset + rawRows.length < serverTotal
    : rawRows.length === pageSize;

  return { orders, totalCount: serverTotal, hasMore, error: null };
}

/**
 * Admin duyệt đơn mua gói học -> kích hoạt user_packages (ACTIVE) & đánh dấu payment_transactions = SUCCESS.
 */
export async function approvePackageOrder(params: {
  order: PackageOrderItem;
  adminId: string;
}): Promise<{ ok: boolean; error: string | null }> {
  if (!supabase) return { ok: false, error: 'Chưa kết nối Supabase.' };
  const { order, adminId } = params;

  // 1. Ưu tiên gọi RPC bảo mật approve_package_order
  const rpcRes = await supabase.rpc('approve_package_order', {
    p_payment_transaction_id: order.payment_transaction_id,
    p_user_package_id: order.user_package_id,
    p_student_id: order.user_id,
    p_package_id: order.package_id || null,
    p_total_sessions: order.total_sessions,
    p_validity_days: order.validity_days,
  });

  if (!rpcRes.error) {
    return { ok: true, error: null };
  }

  if (!isMissingFunctionOrColumn(rpcRes.error)) {
    return { ok: false, error: extractSupabaseError('approve_package_order', rpcRes.error).message };
  }

  // 2. Dự phòng trực tiếp
  const expiresAt = new Date(
    Date.now() + Math.max(7, order.validity_days || 90) * 24 * 60 * 60 * 1000
  ).toISOString();

  let activeUserPackageId = order.user_package_id;

  if (activeUserPackageId) {
    const { error: upErr } = await supabase
      .from('user_packages')
      .update({
        status: 'ACTIVE',
        remaining_sessions: order.total_sessions,
        expires_at: expiresAt,
      })
      .eq('id', activeUserPackageId);

    if (upErr) {
      return { ok: false, error: extractSupabaseError('user_packages', upErr).message };
    }
  } else {
    const baseInsertPayload: Record<string, unknown> = {
      user_id: order.user_id,
      total_sessions: order.total_sessions,
      remaining_sessions: order.total_sessions,
      status: 'ACTIVE',
      expires_at: expiresAt,
    };
    if (order.package_id) {
      baseInsertPayload.package_id = order.package_id;
    }

    let upRes = await supabase
      .from('user_packages')
      .insert({
        ...baseInsertPayload,
        purchased_by: order.buyer_id || order.user_id,
        price_paid: order.amount,
        activated_at: new Date().toISOString(),
      })
      .select('id')
      .maybeSingle();

    if (upRes.error && isMissingFunctionOrColumn(upRes.error)) {
      upRes = await supabase
        .from('user_packages')
        .insert(baseInsertPayload)
        .select('id')
        .maybeSingle();
    }

    if (upRes.error) {
      return { ok: false, error: extractSupabaseError('user_packages', upRes.error).message };
    }
    activeUserPackageId = (upRes.data as { id?: string } | null)?.id ?? null;
  }

  if (order.payment_transaction_id) {
    const txUpdate: Record<string, unknown> = {
      status: 'SUCCESS',
      verified_by: adminId,
      verified_at: new Date().toISOString(),
    };
    if (activeUserPackageId) {
      txUpdate.user_package_id = activeUserPackageId;
    }

    let txRes = await supabase
      .from('payment_transactions')
      .update({ ...txUpdate, actual_amount: order.amount })
      .eq('id', order.payment_transaction_id);

    if (txRes.error && isMissingFunctionOrColumn(txRes.error)) {
      txRes = await supabase
        .from('payment_transactions')
        .update(txUpdate)
        .eq('id', order.payment_transaction_id);
    }

    if (txRes.error) {
      return { ok: false, error: extractSupabaseError('payment_transactions', txRes.error).message };
    }
  }

  return { ok: true, error: null };
}

/**
 * Admin hủy/từ chối đơn mua gói học đang chờ.
 */
export async function rejectPackageOrder(params: {
  order: PackageOrderItem;
  adminId: string;
}): Promise<{ ok: boolean; error: string | null }> {
  if (!supabase) return { ok: false, error: 'Chưa kết nối Supabase.' };
  const { order, adminId } = params;

  if (order.payment_transaction_id) {
    const { error: txErr } = await supabase
      .from('payment_transactions')
      .update({
        status: 'CANCELLED',
        verified_by: adminId,
        verified_at: new Date().toISOString(),
      })
      .eq('id', order.payment_transaction_id);

    if (txErr) {
      return { ok: false, error: extractSupabaseError('payment_transactions', txErr).message };
    }
  }

  if (order.user_package_id) {
    await supabase
      .from('user_packages')
      .update({ status: 'CANCELLED', remaining_sessions: 0 })
      .eq('id', order.user_package_id);
  }

  return { ok: true, error: null };
}

/**
 * Hủy buổi học (Học sinh, Phụ huynh đã liên kết hoặc Admin)
 * kèm hoàn lượt gói học (PACKAGE), hoàn tiền vào Ví nội bộ (WALLET hoặc SINGLE_QR đã duyệt),
 * hoàn xu (COINS_100) và khôi phục lượt mã Voucher (nếu có).
 */
export async function cancelStudentBooking(params: {
  bookingId: string;
  actorId: string;
  paymentMethod?: string | null;
  userPackageId?: string | null;
  currentStatus: string;
  cancelReason?: string;
  studentId?: string;
  finalPrice?: number;
  discountType?: string | null;
  coinsToRefund?: number;
}): Promise<{
  ok: boolean;
  refundedPackage: boolean;
  refundedWallet: boolean;
  refundedWalletAmount: number;
  refundedCoins: number;
  refundedVoucher: boolean;
  error: string | null;
}> {
  if (!supabase) {
    return {
      ok: false,
      error: 'Chưa kết nối Supabase.',
      refundedPackage: false,
      refundedWallet: false,
      refundedWalletAmount: 0,
      refundedCoins: 0,
      refundedVoucher: false,
    };
  }

  const {
    bookingId,
    paymentMethod,
    userPackageId,
    currentStatus,
    cancelReason,
    studentId,
    finalPrice,
    discountType,
    coinsToRefund,
  } = params;
  const trimmedReason = cancelReason?.trim();

  // 1. Thử RPC cancel_student_booking trên Supabase (server-authoritative, SECURITY DEFINER)
  const rpcRes = await supabase.rpc('cancel_student_booking', {
    p_booking_id: bookingId,
  });

  if (!rpcRes.error) {
    if (trimmedReason) {
      await supabase
        .from('bookings')
        .update({ cancel_reason: trimmedReason })
        .eq('id', bookingId);
    }
    const rpcData = rpcRes.data as {
      refunded_package?: boolean;
      refunded_wallet?: boolean;
      refunded_wallet_amount?: number;
      refunded_coins?: number;
      refunded_voucher?: boolean;
    } | null;
    return {
      ok: true,
      refundedPackage: Boolean(rpcData?.refunded_package),
      refundedWallet: Boolean(rpcData?.refunded_wallet),
      refundedWalletAmount: Number(rpcData?.refunded_wallet_amount ?? 0),
      refundedCoins: Number(rpcData?.refunded_coins ?? 0),
      refundedVoucher: Boolean(rpcData?.refunded_voucher),
      error: null,
    };
  }

  if (!isMissingFunctionOrColumn(rpcRes.error)) {
    return {
      ok: false,
      refundedPackage: false,
      refundedWallet: false,
      refundedWalletAmount: 0,
      refundedCoins: 0,
      refundedVoucher: false,
      error: extractSupabaseError('cancel_student_booking', rpcRes.error).message,
    };
  }

  // 2. Dự phòng trực tiếp khi RPC chưa cài đặt
  const updatePayload: Record<string, unknown> = { status: 'CANCELLED' };
  if (trimmedReason) {
    updatePayload.cancel_reason = trimmedReason;
  }

  const { error: bkErr } = await supabase
    .from('bookings')
    .update(updatePayload)
    .eq('id', bookingId);

  if (bkErr) {
    return {
      ok: false,
      refundedPackage: false,
      refundedWallet: false,
      refundedWalletAmount: 0,
      refundedCoins: 0,
      refundedVoucher: false,
      error: extractSupabaseError('bookings', bkErr).message,
    };
  }

  if (currentStatus === 'PENDING_PAYMENT') {
    await supabase
      .from('payment_transactions')
      .update({ status: 'CANCELLED' })
      .eq('booking_id', bookingId)
      .eq('status', 'PENDING');
  } else if (paymentMethod === 'WALLET') {
    await supabase
      .from('payment_transactions')
      .update({ status: 'CANCELLED' })
      .eq('booking_id', bookingId)
      .ilike('transfer_code', 'KNHW%');
  }

  // Hoàn 1 lượt về user_packages nếu đặt bằng Gói học
  let refundedPackage = false;
  if (
    paymentMethod === 'PACKAGE' &&
    userPackageId &&
    (currentStatus === 'PENDING_MENTOR' || currentStatus === 'CONFIRMED')
  ) {
    const { data: upRow } = await supabase
      .from('user_packages')
      .select('remaining_sessions')
      .eq('id', userPackageId)
      .maybeSingle();

    if (upRow) {
      const nextRem = Number((upRow as { remaining_sessions?: number }).remaining_sessions ?? 0) + 1;
      const { error: refundErr } = await supabase
        .from('user_packages')
        .update({ remaining_sessions: nextRem, status: 'ACTIVE' })
        .eq('id', userPackageId);
      if (!refundErr) {
        refundedPackage = true;
      }
    }
  }

  // Hoàn tiền vào Ví nội bộ cho cả đơn WALLET và đơn SINGLE_QR đã thanh toán (PENDING_MENTOR / CONFIRMED)
  let refundedWallet = false;
  let refundedWalletAmount = 0;
  let refundedCoins = 0;

  const shouldRefundWallet =
    (paymentMethod === 'WALLET' || paymentMethod === 'SINGLE_QR') &&
    Boolean(studentId) &&
    (currentStatus === 'PENDING_MENTOR' || currentStatus === 'CONFIRMED') &&
    Number(finalPrice ?? 0) > 0;

  let resolvedCoinsToRefund = coinsToRefund;
  if (discountType === 'COINS_100' && resolvedCoinsToRefund === undefined) {
    const { settings } = await fetchSiteSettings();
    resolvedCoinsToRefund = settings.coinExchangeCoinsRequired;
  }

  const shouldRefundCoins =
    discountType === 'COINS_100' &&
    Boolean(studentId) &&
    Number(resolvedCoinsToRefund ?? 100) > 0;

  if ((shouldRefundWallet || shouldRefundCoins) && studentId) {
    const { data: userRow } = await supabase
      .from('users')
      .select('wallet_balance, coin_balance')
      .eq('id', studentId)
      .maybeSingle();

    if (userRow) {
      const currentWallet = Number((userRow as { wallet_balance?: number }).wallet_balance ?? 0);
      const currentCoins = Number((userRow as { coin_balance?: number }).coin_balance ?? 0);
      const userUpdate: Record<string, number> = {};
      const walletAdd = shouldRefundWallet ? Number(finalPrice ?? 0) : 0;
      const coinsAdd = shouldRefundCoins
        ? Math.max(0, Math.round(Number(resolvedCoinsToRefund ?? 100)))
        : 0;

      if (walletAdd > 0) userUpdate.wallet_balance = currentWallet + walletAdd;
      if (coinsAdd > 0) userUpdate.coin_balance = currentCoins + coinsAdd;

      const { error: userUpdateErr } = await supabase
        .from('users')
        .update(userUpdate)
        .eq('id', studentId);

      if (!userUpdateErr) {
        if (walletAdd > 0) {
          refundedWallet = true;
          refundedWalletAmount = walletAdd;
        }
        if (coinsAdd > 0) {
          refundedCoins = coinsAdd;
        }
      }
    }
  }

  return {
    ok: true,
    refundedPackage,
    refundedWallet,
    refundedWalletAmount,
    refundedCoins,
    refundedVoucher: false,
    error: null,
  };
}

/**
 * Đặt lịch 1-1 thanh toán ngay bằng Ví nội bộ (số dư hoàn tiền).
 * Ưu tiên gọi RPC bảo mật create_wallet_booking (khóa dòng users FOR UPDATE chống trừ trùng),
 * sau đó thử create_booking với p_payment_mode = 'WALLET' nếu DB đã hỗ trợ sẵn.
 */
export async function createWalletBooking(params: {
  studentId: string;
  bookedBy: string;
  mentorId: string;
  lessonId: string;
  date: string;
  startTime: string;
  voucherCode: string | null;
  useCoins: boolean;
}): Promise<{ data: CreateBookingResult | null; error: string | null }> {
  if (!supabase) return { data: null, error: 'Chưa kết nối Supabase.' };

  // 1. Ưu tiên gọi RPC create_wallet_booking
  const walletRpc = await supabase.rpc('create_wallet_booking', {
    p_student_id: params.studentId,
    p_booked_by: params.bookedBy,
    p_mentor_id: params.mentorId,
    p_lesson_id: params.lessonId,
    p_date: params.date,
    p_start_time: params.startTime,
    p_voucher_code: params.voucherCode,
    p_use_coins: params.useCoins,
  });

  if (!walletRpc.error && walletRpc.data) {
    return { data: walletRpc.data as CreateBookingResult, error: null };
  }

  if (walletRpc.error && !isMissingFunctionOrColumn(walletRpc.error)) {
    return {
      data: null,
      error: extractSupabaseError('create_wallet_booking', walletRpc.error).message,
    };
  }

  // 2. Thử gọi create_booking sẵn có với p_payment_mode = 'WALLET'
  const fallbackRpc = await supabase.rpc('create_booking', {
    p_student_id: params.studentId,
    p_booked_by: params.bookedBy,
    p_mentor_id: params.mentorId,
    p_lesson_id: params.lessonId,
    p_date: params.date,
    p_start_time: params.startTime,
    p_payment_mode: 'WALLET',
    p_voucher_code: params.voucherCode,
    p_use_coins: params.useCoins,
  });

  if (!fallbackRpc.error && fallbackRpc.data) {
    return { data: fallbackRpc.data as CreateBookingResult, error: null };
  }

  return {
    data: null,
    error:
      'Chức năng thanh toán bằng Ví nội bộ cần được Quản trị viên đồng bộ hàm create_wallet_booking trên Supabase.',
  };
}

/**
 * Đánh dấu buổi học đã hoàn thành (CONFIRMED -> COMPLETED) bởi Mentor phụ trách hoặc Admin.
 * Ưu tiên gọi RPC complete_booking để đồng thời tăng total_completed của Mentor & completed_count của bài học.
 */
export async function completeBooking(params: {
  bookingId: string;
  mentorId?: string;
  lessonId?: string | null;
  bookingDate?: string;
  startTime?: string;
  endTime?: string;
  enforceEndedTime?: boolean;
}): Promise<{ ok: boolean; error: string | null }> {
  if (!supabase) return { ok: false, error: 'Chưa kết nối Supabase.' };

  const { bookingId, mentorId, lessonId, bookingDate, startTime, endTime, enforceEndedTime } = params;

  if (enforceEndedTime && bookingDate && endTime) {
    const normStart = /^\d{2}:\d{2}$/.test(startTime?.trim() ?? '')
      ? `${startTime!.trim()}:00`
      : (startTime?.trim() ?? '00:00:00').slice(0, 8);
    const normEnd = /^\d{2}:\d{2}$/.test(endTime.trim())
      ? `${endTime.trim()}:00`
      : endTime.trim().slice(0, 8);
    const startMs = new Date(`${bookingDate}T${normStart}+07:00`).getTime();
    let endMs = new Date(`${bookingDate}T${normEnd}+07:00`).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs <= startMs) {
      endMs = startMs + 60 * 60 * 1000;
    }
    if (!Number.isNaN(endMs) && Date.now() < endMs) {
      return {
        ok: false,
        error: `Chỉ có thể xác nhận hoàn thành sau khi buổi học kết thúc (${bookingDate} lúc ${endTime.slice(0, 5)}).`,
      };
    }
  }

  // 1. Ưu tiên gọi RPC bảo mật complete_booking
  const rpcRes = await supabase.rpc('complete_booking', {
    p_booking_id: bookingId,
  });

  if (!rpcRes.error) {
    return { ok: true, error: null };
  }

  if (!isMissingFunctionOrColumn(rpcRes.error)) {
    return {
      ok: false,
      error: extractSupabaseError('complete_booking', rpcRes.error).message,
    };
  }

  // 2. Dự phòng trực tiếp cập nhật bookings -> COMPLETED
  const { error: bkErr } = await supabase
    .from('bookings')
    .update({ status: 'COMPLETED' })
    .eq('id', bookingId)
    .eq('status', 'CONFIRMED');

  if (bkErr) {
    return {
      ok: false,
      error: extractSupabaseError('bookings', bkErr).message,
    };
  }

  // Cố gắng cập nhật thêm thống kê Mentor & bài học nếu RLS cho phép (không chặn luồng chính)
  if (mentorId) {
    const { data: mpRow } = await supabase
      .from('mentor_profiles')
      .select('total_completed')
      .eq('user_id', mentorId)
      .maybeSingle();
    if (mpRow) {
      const nextTotal = Number((mpRow as { total_completed?: number }).total_completed ?? 0) + 1;
      await supabase
        .from('mentor_profiles')
        .update({ total_completed: nextTotal })
        .eq('user_id', mentorId);
    }
  }

  if (lessonId) {
    const { data: lRow } = await supabase
      .from('lessons')
      .select('completed_count')
      .eq('id', lessonId)
      .maybeSingle();
    if (lRow) {
      const nextCount = Number((lRow as { completed_count?: number }).completed_count ?? 0) + 1;
      await supabase
        .from('lessons')
        .update({ completed_count: nextCount })
        .eq('id', lessonId);
    }
  }

  return { ok: true, error: null };
}

/**
 * Mentor từ chối yêu cầu buổi học (PENDING_MENTOR -> REJECTED_OR_EXPIRED)
 * kèm tự động hoàn lượt gói học (PACKAGE), hoàn tiền về Ví nội bộ (WALLET & SINGLE_QR đã duyệt),
 * hoàn xu (COINS_100) và khôi phục lượt mã Voucher (nếu có).
 */
export async function mentorRejectBooking(params: {
  bookingId: string;
  mentorId: string;
  reason?: string;
  paymentMethod?: string | null;
  userPackageId?: string | null;
  studentId?: string;
  finalPrice?: number;
  discountType?: string | null;
  coinsToRefund?: number;
}): Promise<{
  ok: boolean;
  refundedPackage: boolean;
  refundedWallet: boolean;
  refundedWalletAmount: number;
  refundedCoins: number;
  refundedVoucher: boolean;
  error: string | null;
}> {
  if (!supabase) {
    return {
      ok: false,
      refundedPackage: false,
      refundedWallet: false,
      refundedWalletAmount: 0,
      refundedCoins: 0,
      refundedVoucher: false,
      error: 'Chưa kết nối Supabase.',
    };
  }

  const {
    bookingId,
    mentorId,
    reason,
    paymentMethod,
    userPackageId,
    studentId,
    finalPrice,
    discountType,
    coinsToRefund,
  } = params;
  const finalReason = reason?.trim() || 'Mentor từ chối trực tiếp trên Cổng Mentor';

  // 1. Ưu tiên gọi RPC bảo mật mentor_reject_booking (SECURITY DEFINER để hoàn lượt gói / ví / xu xuyên RLS)
  const rpcRes = await supabase.rpc('mentor_reject_booking', {
    p_booking_id: bookingId,
    p_reason: finalReason,
  });

  if (!rpcRes.error) {
    const rpcData = rpcRes.data as {
      refunded_package?: boolean;
      refunded_wallet?: boolean;
      refunded_wallet_amount?: number;
      refunded_coins?: number;
      refunded_voucher?: boolean;
    } | null;
    return {
      ok: true,
      refundedPackage: Boolean(rpcData?.refunded_package),
      refundedWallet: Boolean(rpcData?.refunded_wallet),
      refundedWalletAmount: Number(rpcData?.refunded_wallet_amount ?? 0),
      refundedCoins: Number(rpcData?.refunded_coins ?? 0),
      refundedVoucher: Boolean(rpcData?.refunded_voucher),
      error: null,
    };
  }

  if (!isMissingFunctionOrColumn(rpcRes.error)) {
    return {
      ok: false,
      refundedPackage: false,
      refundedWallet: false,
      refundedWalletAmount: 0,
      refundedCoins: 0,
      refundedVoucher: false,
      error: extractSupabaseError('mentor_reject_booking', rpcRes.error).message,
    };
  }

  // 2. Dự phòng trực tiếp
  const { error: bkErr } = await supabase
    .from('bookings')
    .update({
      status: 'REJECTED_OR_EXPIRED',
      responded_at: new Date().toISOString(),
      response_channel: 'WEB_PORTAL',
      cancel_reason: finalReason,
    })
    .eq('id', bookingId)
    .eq('mentor_id', mentorId)
    .eq('status', 'PENDING_MENTOR');

  if (bkErr) {
    return {
      ok: false,
      refundedPackage: false,
      refundedWallet: false,
      refundedWalletAmount: 0,
      refundedCoins: 0,
      refundedVoucher: false,
      error: extractSupabaseError('bookings', bkErr).message,
    };
  }

  let refundedPackage = false;
  if (paymentMethod === 'PACKAGE' && userPackageId) {
    const { data: upRow } = await supabase
      .from('user_packages')
      .select('remaining_sessions')
      .eq('id', userPackageId)
      .maybeSingle();

    if (upRow) {
      const nextRem = Number((upRow as { remaining_sessions?: number }).remaining_sessions ?? 0) + 1;
      const { error: refundErr } = await supabase
        .from('user_packages')
        .update({ remaining_sessions: nextRem, status: 'ACTIVE' })
        .eq('id', userPackageId);
      if (!refundErr) {
        refundedPackage = true;
      }
    }
  }

  let refundedWallet = false;
  let refundedWalletAmount = 0;
  let refundedCoins = 0;

  const shouldRefundWallet =
    (paymentMethod === 'WALLET' || paymentMethod === 'SINGLE_QR') &&
    Boolean(studentId) &&
    Number(finalPrice ?? 0) > 0;
  let resolvedCoinsToRefund = coinsToRefund;
  if (discountType === 'COINS_100' && resolvedCoinsToRefund === undefined) {
    const { settings } = await fetchSiteSettings();
    resolvedCoinsToRefund = settings.coinExchangeCoinsRequired;
  }

  const shouldRefundCoins =
    discountType === 'COINS_100' &&
    Boolean(studentId) &&
    Number(resolvedCoinsToRefund ?? 100) > 0;

  if ((shouldRefundWallet || shouldRefundCoins) && studentId) {
    const { data: userRow } = await supabase
      .from('users')
      .select('wallet_balance, coin_balance')
      .eq('id', studentId)
      .maybeSingle();

    if (userRow) {
      const currentWallet = Number((userRow as { wallet_balance?: number }).wallet_balance ?? 0);
      const currentCoins = Number((userRow as { coin_balance?: number }).coin_balance ?? 0);
      const userUpdate: Record<string, number> = {};
      const walletAdd = shouldRefundWallet ? Number(finalPrice ?? 0) : 0;
      const coinsAdd = shouldRefundCoins
        ? Math.max(0, Math.round(Number(resolvedCoinsToRefund ?? 100)))
        : 0;

      if (walletAdd > 0) userUpdate.wallet_balance = currentWallet + walletAdd;
      if (coinsAdd > 0) userUpdate.coin_balance = currentCoins + coinsAdd;

      const { error: userErr } = await supabase
        .from('users')
        .update(userUpdate)
        .eq('id', studentId);

      if (!userErr) {
        if (walletAdd > 0) {
          refundedWallet = true;
          refundedWalletAmount = walletAdd;
        }
        if (coinsAdd > 0) {
          refundedCoins = coinsAdd;
        }
      }
    }
  }

  return {
    ok: true,
    refundedPackage,
    refundedWallet,
    refundedWalletAmount,
    refundedCoins,
    refundedVoucher: false,
    error: null,
  };
}

export interface ParentLinkItem {
  link_id: string;
  status: 'PENDING' | 'VERIFIED';
  created_at: string;
  counterpart_id: string;
  full_name: string;
  email: string;
  phone: string | null;
}

/**
 * Phụ huynh gửi lời mời liên kết tới tài khoản Học sinh (con) bằng Email.
 * Luôn tạo trạng thái PENDING chờ Học sinh xác nhận đồng ý trước khi cấp quyền xem/đặt lịch/dùng gói.
 */
export async function linkParentToStudentByEmail(params: {
  parentId: string;
  studentEmail: string;
}): Promise<{
  student: LinkedStudent | null;
  status?: 'PENDING' | 'VERIFIED';
  error: string | null;
}> {
  if (!supabase) return { student: null, error: 'Chưa kết nối Supabase.' };
  const cleanEmail = params.studentEmail.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { student: null, error: 'Vui lòng nhập địa chỉ Email hợp lệ của tài khoản Học sinh.' };
  }

  // 1. Ưu tiên gọi RPC bảo mật link_parent_student_by_email
  const rpcRes = await supabase.rpc('link_parent_student_by_email', {
    p_student_email: cleanEmail,
  });

  if (!rpcRes.error && rpcRes.data) {
    const d = rpcRes.data as Record<string, unknown>;
    const linkStatus = String(d.status ?? 'PENDING').toUpperCase() === 'VERIFIED' ? 'VERIFIED' : 'PENDING';
    return {
      student: {
        id: String(d.id ?? ''),
        full_name: String(d.full_name ?? 'Học sinh'),
        email: String(d.email ?? cleanEmail),
        coin_balance: Number(d.coin_balance ?? 0),
      },
      status: linkStatus,
      error: null,
    };
  }

  if (rpcRes.error && !isMissingFunctionOrColumn(rpcRes.error)) {
    return {
      student: null,
      error: extractSupabaseError('link_parent_student_by_email', rpcRes.error).message,
    };
  }

  // 2. Dự phòng truy vấn trực tiếp public.users + guardian_links
  const { data: studentRow, error: userErr } = await supabase
    .from('users')
    .select('id, role, status, full_name, email, coin_balance')
    .ilike('email', cleanEmail)
    .maybeSingle();

  if (userErr) {
    return {
      student: null,
      error: `Không thể tra cứu tài khoản học sinh: ${extractSupabaseError('users', userErr).message}. Vui lòng báo Quản trị viên đồng bộ hàm liên kết Phụ huynh – Học sinh trên Supabase.`,
    };
  }

  if (!studentRow) {
    return {
      student: null,
      error: 'Không tìm thấy tài khoản Học sinh nào dùng Email này. Vui lòng kiểm tra lại chính tả hoặc tạo tài khoản Học sinh cho con trước.',
    };
  }

  const row = studentRow as {
    id: string;
    role: string;
    status?: string;
    full_name: string;
    email: string;
    coin_balance: number;
  };

  if (String(row.role).toUpperCase() !== 'STUDENT') {
    return {
      student: null,
      error: 'Email này không phải là tài khoản Học sinh (STUDENT). Chỉ có thể liên kết với tài khoản Học sinh.',
    };
  }

  if (row.status && row.status !== 'ACTIVE') {
    return {
      student: null,
      error: 'Tài khoản Học sinh này hiện đang bị khóa hoặc tạm ngưng hoạt động.',
    };
  }

  // Kiểm tra đã có bản ghi liên kết chưa
  const { data: existing } = await supabase
    .from('guardian_links')
    .select('id, status')
    .eq('guardian_id', params.parentId)
    .eq('ward_id', row.id)
    .eq('link_type', 'STUDENT_PARENT')
    .maybeSingle();

  if (existing) {
    const existingStatus = String((existing as { status?: string }).status ?? '').toUpperCase();
    if (existingStatus === 'VERIFIED') {
      return {
        student: {
          id: row.id,
          full_name: row.full_name,
          email: row.email,
          coin_balance: Number(row.coin_balance ?? 0),
        },
        status: 'VERIFIED',
        error: null,
      };
    }

    if (existingStatus !== 'PENDING') {
      await supabase
        .from('guardian_links')
        .update({ status: 'PENDING' })
        .eq('id', (existing as { id: string }).id);
    }

    return {
      student: {
        id: row.id,
        full_name: row.full_name,
        email: row.email,
        coin_balance: Number(row.coin_balance ?? 0),
      },
      status: 'PENDING',
      error: null,
    };
  }

  const { error: insertErr } = await supabase.from('guardian_links').insert({
    guardian_id: params.parentId,
    ward_id: row.id,
    link_type: 'STUDENT_PARENT',
    status: 'PENDING',
  });

  if (insertErr) {
    return {
      student: null,
      error: `Không thể gửi lời mời liên kết Phụ huynh – Học sinh: ${extractSupabaseError('guardian_links', insertErr).message}`,
    };
  }

  return {
    student: {
      id: row.id,
      full_name: row.full_name,
      email: row.email,
      coin_balance: Number(row.coin_balance ?? 0),
    },
    status: 'PENDING',
    error: null,
  };
}

/**
 * Tải danh sách lời mời liên kết ĐANG CHỜ HỌC SINH XÁC NHẬN cho Phụ huynh.
 */
export async function fetchParentPendingLinks(parentId: string): Promise<ParentLinkItem[]> {
  if (!supabase || !parentId) return [];

  const { data: links, error } = await supabase
    .from('guardian_links')
    .select('id, ward_id, status, created_at')
    .eq('guardian_id', parentId)
    .eq('link_type', 'STUDENT_PARENT')
    .eq('status', 'PENDING')
    .order('created_at', { ascending: false });

  if (error || !links || links.length === 0) return [];

  const rows = links as Array<{ id: string; ward_id: string; status: string; created_at: string }>;
  const wardIds = rows.map((r) => r.ward_id).filter(Boolean);

  const { data: usersData } = await supabase
    .from('users')
    .select('id, full_name, email, phone')
    .in('id', wardIds);

  const userMap = new Map<string, { full_name: string; email: string; phone: string | null }>();
  ((usersData as Array<{ id: string; full_name: string; email: string; phone: string | null }> | null) ?? []).forEach(
    (u) => userMap.set(u.id, u)
  );

  return rows.map((r) => {
    const info = userMap.get(r.ward_id);
    return {
      link_id: r.id,
      status: 'PENDING',
      created_at: r.created_at,
      counterpart_id: r.ward_id,
      full_name: info?.full_name ?? 'Tài khoản Học sinh',
      email: info?.email ?? '',
      phone: info?.phone ?? null,
    };
  });
}

/**
 * Phụ huynh hủy lời mời liên kết đang chờ con xác nhận.
 */
export async function cancelParentLinkRequest(linkId: string): Promise<{ ok: boolean; error: string | null }> {
  if (!supabase || !linkId) return { ok: false, error: 'Thiếu mã yêu cầu liên kết.' };

  const { error } = await supabase
    .from('guardian_links')
    .delete()
    .eq('id', linkId)
    .eq('status', 'PENDING');

  if (error) {
    return { ok: false, error: extractSupabaseError('guardian_links', error).message };
  }
  return { ok: true, error: null };
}

/**
 * Học sinh tải danh sách lời mời liên kết (PENDING) và Phụ huynh đang liên kết (VERIFIED).
 * Ưu tiên gọi RPC get_student_parent_links (SECURITY DEFINER để đọc tên/email Phụ huynh xuyên RLS).
 */
export async function fetchStudentParentLinks(studentId: string): Promise<ParentLinkItem[]> {
  if (!supabase || !studentId) return [];

  const rpcRes = await supabase.rpc('get_student_parent_links');
  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    return (rpcRes.data as Array<Record<string, unknown>>).map((row) => ({
      link_id: String(row.link_id ?? row.id ?? ''),
      status: String(row.status ?? 'PENDING').toUpperCase() === 'VERIFIED' ? 'VERIFIED' : 'PENDING',
      created_at: String(row.created_at ?? new Date().toISOString()),
      counterpart_id: String(row.guardian_id ?? ''),
      full_name: String(row.parent_name ?? row.full_name ?? 'Phụ huynh'),
      email: String(row.parent_email ?? row.email ?? ''),
      phone: typeof row.parent_phone === 'string' ? row.parent_phone : null,
    }));
  }

  // Fallback trực tiếp nếu RPC chưa được đồng bộ
  const { data: links, error } = await supabase
    .from('guardian_links')
    .select('id, guardian_id, status, created_at')
    .eq('ward_id', studentId)
    .eq('link_type', 'STUDENT_PARENT')
    .in('status', ['PENDING', 'VERIFIED'])
    .order('created_at', { ascending: false });

  if (error || !links || links.length === 0) return [];

  const rows = links as Array<{ id: string; guardian_id: string; status: string; created_at: string }>;
  const guardianIds = rows.map((r) => r.guardian_id).filter(Boolean);
  const { data: usersData } = await supabase
    .from('users')
    .select('id, full_name, email, phone')
    .in('id', guardianIds);

  const userMap = new Map<string, { full_name: string; email: string; phone: string | null }>();
  ((usersData as Array<{ id: string; full_name: string; email: string; phone: string | null }> | null) ?? []).forEach(
    (u) => userMap.set(u.id, u)
  );

  return rows.map((r) => {
    const info = userMap.get(r.guardian_id);
    return {
      link_id: r.id,
      status: r.status === 'VERIFIED' ? 'VERIFIED' : 'PENDING',
      created_at: r.created_at,
      counterpart_id: r.guardian_id,
      full_name: info?.full_name ?? 'Tài khoản Phụ huynh',
      email: info?.email ?? '',
      phone: info?.phone ?? null,
    };
  });
}

/**
 * Học sinh phản hồi lời mời liên kết Phụ huynh: Đồng ý (APPROVE), Từ chối (REJECT) hoặc Gỡ liên kết (UNLINK).
 */
export async function respondParentLinkRequest(params: {
  linkId: string;
  action: 'APPROVE' | 'REJECT' | 'UNLINK';
}): Promise<{ ok: boolean; error: string | null }> {
  if (!supabase || !params.linkId) return { ok: false, error: 'Thiếu thông tin liên kết.' };

  const rpcRes = await supabase.rpc('respond_parent_link_request', {
    p_link_id: params.linkId,
    p_action: params.action,
  });

  if (!rpcRes.error) {
    return { ok: true, error: null };
  }

  if (!isMissingFunctionOrColumn(rpcRes.error)) {
    return { ok: false, error: extractSupabaseError('respond_parent_link_request', rpcRes.error).message };
  }

  // Fallback trực tiếp nếu RPC chưa cài đặt
  if (params.action === 'APPROVE') {
    const { error } = await supabase
      .from('guardian_links')
      .update({ status: 'VERIFIED' })
      .eq('id', params.linkId);
    if (error) {
      return { ok: false, error: extractSupabaseError('guardian_links', error).message };
    }
    return { ok: true, error: null };
  }

  const { error } = await supabase.from('guardian_links').delete().eq('id', params.linkId);
  if (error) {
    return { ok: false, error: extractSupabaseError('guardian_links', error).message };
  }
  return { ok: true, error: null };
}

export const COMMERCE_AND_PARENT_SETUP_SQL = `-- ============================================================
-- ĐỒNG BỘ LUỒNG MUA GÓI HỌC QR, HỦY BUỔI HỌC, ĐÁNH GIÁ MENTOR
-- VÀ LIÊN KẾT PHỤ HUYNH - HỌC SINH (CHẠY 1 LẦN TRÊN SUPABASE)
-- ============================================================

-- 1. RPC tạo đơn mua gói học (Học sinh tự mua hoặc Phụ huynh mua hộ con)
CREATE OR REPLACE FUNCTION public.create_package_order(
  p_buyer_id UUID,
  p_student_id UUID,
  p_package_id UUID,
  p_transfer_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_pkg RECORD;
  v_up_id UUID;
  v_tx_id UUID;
  v_notes TEXT;
  v_can_buy BOOLEAN := FALSE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để mua gói học.';
  END IF;

  IF v_actor = p_student_id THEN
    v_can_buy := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_actor AND UPPER(u.role) = 'ADMIN'
  ) THEN
    v_can_buy := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.guardian_links gl
    WHERE gl.guardian_id = v_actor
      AND gl.ward_id = p_student_id
      AND gl.link_type = 'STUDENT_PARENT'
      AND gl.status = 'VERIFIED'
  ) THEN
    v_can_buy := TRUE;
  END IF;

  IF NOT v_can_buy THEN
    RAISE EXCEPTION 'Bạn chỉ có thể mua gói cho chính mình hoặc cho tài khoản con đã liên kết.';
  END IF;

  SELECT * INTO v_pkg FROM public.course_packages WHERE id = p_package_id AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gói học không tồn tại hoặc đang tạm ngưng.';
  END IF;

  v_notes := 'PKG_ORDER::' || jsonb_build_object(
    'package_id', v_pkg.id,
    'package_name', v_pkg.name,
    'total_sessions', v_pkg.total_sessions,
    'validity_days', v_pkg.validity_days,
    'recipient_user_id', p_student_id,
    'buyer_id', v_actor,
    'transfer_code', p_transfer_code
  )::TEXT;

  BEGIN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_packages' AND column_name = 'price_paid'
    ) THEN
      EXECUTE
        'INSERT INTO public.user_packages (user_id, package_id, total_sessions, remaining_sessions, price_paid, status) VALUES ($1, $2, $3, $4, $5, ''PENDING_PAYMENT'') RETURNING id'
      INTO v_up_id
      USING p_student_id, v_pkg.id, v_pkg.total_sessions, v_pkg.total_sessions, v_pkg.sale_price;
    ELSE
      EXECUTE
        'INSERT INTO public.user_packages (user_id, package_id, total_sessions, remaining_sessions, status) VALUES ($1, $2, $3, $4, ''PENDING_PAYMENT'') RETURNING id'
      INTO v_up_id
      USING p_student_id, v_pkg.id, v_pkg.total_sessions, v_pkg.total_sessions;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_up_id := NULL;
  END;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payment_transactions' AND column_name = 'expected_amount'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'payment_transactions' AND column_name = 'target_type'
    ) THEN
      EXECUTE
        'INSERT INTO public.payment_transactions (user_id, user_package_id, target_type, expected_amount, status, transfer_code, expires_at, notes) VALUES ($1, $2, ''PACKAGE'', $3, ''PENDING'', $4, NOW() + INTERVAL ''24 hours'', $5) RETURNING id'
      INTO v_tx_id
      USING p_student_id, v_up_id, v_pkg.sale_price, p_transfer_code, v_notes;
    ELSE
      EXECUTE
        'INSERT INTO public.payment_transactions (user_id, user_package_id, expected_amount, status, transfer_code, notes) VALUES ($1, $2, $3, ''PENDING'', $4, $5) RETURNING id'
      INTO v_tx_id
      USING p_student_id, v_up_id, v_pkg.sale_price, p_transfer_code, v_notes;
    END IF;
  ELSE
    EXECUTE
      'INSERT INTO public.payment_transactions (user_id, user_package_id, amount, status, transfer_code, notes) VALUES ($1, $2, $3, ''PENDING'', $4, $5) RETURNING id'
    INTO v_tx_id
    USING p_student_id, v_up_id, v_pkg.sale_price, p_transfer_code, v_notes;
  END IF;

  RETURN jsonb_build_object(
    'payment_transaction_id', v_tx_id,
    'user_package_id', v_up_id,
    'transfer_code', p_transfer_code,
    'amount', v_pkg.sale_price
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_package_order(UUID, UUID, UUID, TEXT) TO authenticated;

-- 2. RPC Admin duyệt đơn mua gói -> Kích hoạt gói ACTIVE ngay cho học sinh
CREATE OR REPLACE FUNCTION public.approve_package_order(
  p_payment_transaction_id UUID,
  p_user_package_id UUID,
  p_student_id UUID,
  p_package_id UUID,
  p_total_sessions INT,
  p_validity_days INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_is_admin BOOLEAN;
  v_up_id UUID := p_user_package_id;
  v_expires TIMESTAMPTZ := NOW() + make_interval(days => GREATEST(7, COALESCE(p_validity_days, 90)));
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_actor
      AND UPPER(u.role) = 'ADMIN'
      AND (
        COALESCE(u.admin_level, 1) = 1
        OR 'packages' = ANY(COALESCE(u.admin_permissions, ARRAY[]::TEXT[]))
      )
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Bạn không có quyền duyệt kích hoạt gói học.';
  END IF;

  IF v_up_id IS NOT NULL THEN
    UPDATE public.user_packages
    SET status = 'ACTIVE',
        remaining_sessions = GREATEST(1, COALESCE(p_total_sessions, total_sessions)),
        expires_at = v_expires
    WHERE id = v_up_id;
  ELSE
    INSERT INTO public.user_packages (
      user_id, package_id, total_sessions, remaining_sessions, status, expires_at
    )
    VALUES (
      p_student_id, p_package_id, GREATEST(1, p_total_sessions), GREATEST(1, p_total_sessions), 'ACTIVE', v_expires
    )
    RETURNING id INTO v_up_id;
  END IF;

  IF p_payment_transaction_id IS NOT NULL THEN
    UPDATE public.payment_transactions
    SET status = 'SUCCESS',
        user_package_id = v_up_id,
        verified_by = v_actor,
        verified_at = NOW()
    WHERE id = p_payment_transaction_id;
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'user_package_id', v_up_id, 'expires_at', v_expires);
END;
$$;

GRANT EXECUTE ON FUNCTION public.approve_package_order(UUID, UUID, UUID, UUID, INT, INT) TO authenticated;

-- 3. RPC Hủy buổi học an toàn (kiểm tra đúng chủ đơn & hoàn lượt gói học nếu thanh toán bằng PACKAGE)
CREATE OR REPLACE FUNCTION public.cancel_student_booking(p_booking_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bk RECORD;
  v_allowed BOOLEAN := FALSE;
  v_refunded BOOLEAN := FALSE;
  v_refunded_wallet BOOLEAN := FALSE;
  v_refunded_wallet_amount INT := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để hủy buổi học.';
  END IF;

  SELECT * INTO v_bk FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy đơn đặt lịch.';
  END IF;

  IF v_bk.status NOT IN ('PENDING_PAYMENT', 'PENDING_MENTOR', 'CONFIRMED') THEN
    RAISE EXCEPTION 'Đơn ở trạng thái % không thể hủy.', v_bk.status;
  END IF;

  IF v_actor = v_bk.student_id THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.guardian_links gl
    WHERE gl.guardian_id = v_actor AND gl.ward_id = v_bk.student_id
      AND gl.link_type = 'STUDENT_PARENT' AND gl.status = 'VERIFIED'
  ) THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_actor AND UPPER(u.role) = 'ADMIN'
  ) THEN
    v_allowed := TRUE;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Bạn không có quyền hủy buổi học này.';
  END IF;

  UPDATE public.bookings SET status = 'CANCELLED' WHERE id = p_booking_id;

  IF v_bk.status = 'PENDING_PAYMENT' THEN
    UPDATE public.payment_transactions
    SET status = 'CANCELLED'
    WHERE booking_id = p_booking_id AND status = 'PENDING';
  END IF;

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'PACKAGE' AND v_bk.user_package_id IS NOT NULL THEN
    UPDATE public.user_packages
    SET remaining_sessions = remaining_sessions + 1,
        status = 'ACTIVE'
    WHERE id = v_bk.user_package_id;
    v_refunded := TRUE;
  END IF;

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'WALLET'
     AND v_bk.status IN ('PENDING_MENTOR', 'CONFIRMED')
     AND COALESCE(v_bk.final_price, 0) > 0 THEN
    UPDATE public.users
    SET wallet_balance = COALESCE(wallet_balance, 0) + v_bk.final_price
    WHERE id = v_bk.student_id;
    v_refunded_wallet := TRUE;
    v_refunded_wallet_amount := v_bk.final_price;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'refunded_package', v_refunded,
    'refunded_wallet', v_refunded_wallet,
    'refunded_wallet_amount', v_refunded_wallet_amount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_student_booking(UUID) TO authenticated;

-- 4. RPC Phụ huynh liên kết tài khoản con bằng Email Học sinh
CREATE OR REPLACE FUNCTION public.link_parent_student_by_email(p_student_email TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id UUID := auth.uid();
  v_parent_role TEXT;
  v_student RECORD;
BEGIN
  IF v_parent_id IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập bằng tài khoản Phụ huynh.';
  END IF;

  SELECT UPPER(role) INTO v_parent_role FROM public.users WHERE id = v_parent_id;
  IF v_parent_role NOT IN ('PARENT', 'ADMIN') THEN
    RAISE EXCEPTION 'Chỉ tài khoản Phụ huynh mới có thể liên kết học sinh.';
  END IF;

  SELECT id, full_name, email, coin_balance, role
  INTO v_student
  FROM public.users
  WHERE LOWER(email) = LOWER(TRIM(p_student_email))
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy tài khoản nào với email này.';
  END IF;

  IF UPPER(v_student.role) <> 'STUDENT' THEN
    RAISE EXCEPTION 'Email này không phải là tài khoản Học sinh.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.guardian_links
    WHERE guardian_id = v_parent_id
      AND ward_id = v_student.id
      AND link_type = 'STUDENT_PARENT'
  ) THEN
    INSERT INTO public.guardian_links (guardian_id, ward_id, link_type, status)
    VALUES (v_parent_id, v_student.id, 'STUDENT_PARENT', 'VERIFIED');
  ELSE
    UPDATE public.guardian_links
    SET status = 'VERIFIED'
    WHERE guardian_id = v_parent_id
      AND ward_id = v_student.id
      AND link_type = 'STUDENT_PARENT';
  END IF;

  RETURN jsonb_build_object(
    'id', v_student.id,
    'full_name', v_student.full_name,
    'email', v_student.email,
    'coin_balance', COALESCE(v_student.coin_balance, 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.link_parent_student_by_email(TEXT) TO authenticated;

-- 5. Cho phép Học sinh / Phụ huynh gửi đánh giá Mentor (mặc định is_approved = false để Admin duyệt)
DROP POLICY IF EXISTS "Users can insert own testimonials" ON public.testimonials;
CREATE POLICY "Users can insert own testimonials"
  ON public.testimonials
  FOR INSERT
  WITH CHECK (
    auth.uid() = author_id
    AND COALESCE(is_approved, FALSE) = FALSE
    AND COALESCE(is_featured, FALSE) = FALSE
  );

-- 6. RPC Hoàn thành buổi học (Mentor phụ trách hoặc Admin) -> cập nhật COMPLETED + tổng buổi Mentor + lượt đã học
CREATE OR REPLACE FUNCTION public.complete_booking(p_booking_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bk RECORD;
  v_allowed BOOLEAN := FALSE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để thực hiện thao tác này.';
  END IF;

  SELECT * INTO v_bk FROM public.bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy đơn đặt lịch.';
  END IF;

  IF v_bk.status <> 'CONFIRMED' THEN
    RAISE EXCEPTION 'Chỉ buổi học ở trạng thái Đã xác nhận (CONFIRMED) mới có thể đánh dấu hoàn thành.';
  END IF;

  IF v_actor = v_bk.mentor_id THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_actor
      AND UPPER(u.role) = 'ADMIN'
      AND (
        COALESCE(u.admin_level, 1) = 1
        OR 'bookings' = ANY(COALESCE(u.admin_permissions, ARRAY[]::TEXT[]))
      )
  ) THEN
    v_allowed := TRUE;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Bạn không có quyền đánh dấu hoàn thành buổi học này.';
  END IF;

  UPDATE public.bookings
  SET status = 'COMPLETED'
  WHERE id = p_booking_id AND status = 'CONFIRMED';

  IF v_bk.mentor_id IS NOT NULL THEN
    UPDATE public.mentor_profiles
    SET total_completed = COALESCE(total_completed, 0) + 1
    WHERE user_id = v_bk.mentor_id;
  END IF;

  IF v_bk.lesson_id IS NOT NULL THEN
    UPDATE public.lessons
    SET completed_count = COALESCE(completed_count, 0) + 1
    WHERE id = v_bk.lesson_id;
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'booking_id', p_booking_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_booking(UUID) TO authenticated;

-- 7. RPC Mentor từ chối buổi học -> chuyển REJECTED_OR_EXPIRED + tự động hoàn 1 lượt Gói học nếu thanh toán bằng PACKAGE
CREATE OR REPLACE FUNCTION public.mentor_reject_booking(
  p_booking_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bk RECORD;
  v_allowed BOOLEAN := FALSE;
  v_refunded BOOLEAN := FALSE;
  v_refunded_wallet BOOLEAN := FALSE;
  v_refunded_wallet_amount INT := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để thực hiện thao tác này.';
  END IF;

  SELECT * INTO v_bk FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy đơn đặt lịch.';
  END IF;

  IF v_bk.status <> 'PENDING_MENTOR' THEN
    RAISE EXCEPTION 'Đơn ở trạng thái % không thể từ chối.', v_bk.status;
  END IF;

  IF v_actor = v_bk.mentor_id THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_actor AND UPPER(u.role) = 'ADMIN'
  ) THEN
    v_allowed := TRUE;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Bạn không có quyền từ chối buổi học này.';
  END IF;

  UPDATE public.bookings
  SET status = 'REJECTED_OR_EXPIRED',
      responded_at = NOW(),
      response_channel = 'WEB_PORTAL',
      cancel_reason = COALESCE(NULLIF(TRIM(p_reason), ''), 'Mentor từ chối trực tiếp trên Cổng Mentor')
  WHERE id = p_booking_id AND status = 'PENDING_MENTOR';

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'PACKAGE' AND v_bk.user_package_id IS NOT NULL THEN
    UPDATE public.user_packages
    SET remaining_sessions = remaining_sessions + 1,
        status = 'ACTIVE'
    WHERE id = v_bk.user_package_id;
    v_refunded := TRUE;
  END IF;

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'WALLET' AND COALESCE(v_bk.final_price, 0) > 0 THEN
    UPDATE public.users
    SET wallet_balance = COALESCE(wallet_balance, 0) + v_bk.final_price
    WHERE id = v_bk.student_id;
    v_refunded_wallet := TRUE;
    v_refunded_wallet_amount := v_bk.final_price;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'refunded_package', v_refunded,
    'refunded_wallet', v_refunded_wallet,
    'refunded_wallet_amount', v_refunded_wallet_amount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.mentor_reject_booking(UUID, TEXT) TO authenticated;

-- 8. RPC Đặt lịch 1-1 thanh toán bằng Ví nội bộ (trừ số dư hoàn tiền an toàn & chuyển ngay sang PENDING_MENTOR)
CREATE OR REPLACE FUNCTION public.create_wallet_booking(
  p_student_id UUID,
  p_booked_by UUID,
  p_mentor_id UUID,
  p_lesson_id UUID,
  p_date DATE,
  p_start_time TIME,
  p_voucher_code TEXT DEFAULT NULL,
  p_use_coins BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_can_book BOOLEAN := FALSE;
  v_lesson RECORD;
  v_student RECORD;
  v_voucher RECORD;
  v_base_price INT;
  v_discount_type TEXT := 'NONE';
  v_discount_amount INT := 0;
  v_final_price INT;
  v_end_time TIME;
  v_booking_code TEXT;
  v_booking_id UUID;
  v_tx_id UUID := NULL;
  v_mentor_deadline TIMESTAMPTZ := NOW() + INTERVAL '24 hours';
  v_student_daily_count INT;
  v_has_base_price_col BOOLEAN := FALSE;
  v_booker_col TEXT := NULL;
  v_insert_cols TEXT := 'booking_code, student_id, mentor_id, lesson_id, booking_date, start_time, end_time, status, payment_method, discount_type, discount_amount, final_price, mentor_deadline_at';
  v_insert_vals TEXT := '$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13';
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để đặt lịch học.';
  END IF;

  IF v_actor = p_student_id THEN
    v_can_book := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_actor AND UPPER(u.role) = 'ADMIN'
  ) THEN
    v_can_book := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.guardian_links gl
    WHERE gl.guardian_id = v_actor
      AND gl.ward_id = p_student_id
      AND gl.link_type = 'STUDENT_PARENT'
      AND gl.status = 'VERIFIED'
  ) THEN
    v_can_book := TRUE;
  END IF;

  IF NOT v_can_book THEN
    RAISE EXCEPTION 'Bạn không có quyền đặt lịch cho tài khoản học sinh này.';
  END IF;

  IF COALESCE(TRIM(p_voucher_code), '') <> '' AND COALESCE(p_use_coins, FALSE) = TRUE THEN
    RAISE EXCEPTION 'Không thể dùng đồng thời mã Voucher và đổi 100 xu.';
  END IF;

  SELECT id, title, base_price, duration_minutes
  INTO v_lesson
  FROM public.lessons
  WHERE id = p_lesson_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy bài học đã chọn.';
  END IF;

  v_base_price := COALESCE(v_lesson.base_price, 40000);
  v_end_time := p_start_time + make_interval(mins => COALESCE(v_lesson.duration_minutes, 60));

  -- Khóa dòng tài khoản học sinh để tránh trừ trùng ví / xu khi bấm đồng thời
  SELECT id, coin_balance, wallet_balance
  INTO v_student
  FROM public.users
  WHERE id = p_student_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy tài khoản học sinh.';
  END IF;

  -- Kiểm tra giới hạn tối đa 4 buổi/ngày của học sinh
  SELECT COUNT(*) INTO v_student_daily_count
  FROM public.bookings
  WHERE student_id = p_student_id
    AND booking_date = p_date
    AND status IN ('PENDING_PAYMENT', 'PENDING_MENTOR', 'CONFIRMED', 'COMPLETED');

  IF v_student_daily_count >= 4 THEN
    RAISE EXCEPTION 'Học sinh đã đạt giới hạn tối đa 4 buổi học trong ngày %.', p_date;
  END IF;

  -- Kiểm tra trùng khung giờ của Mentor
  IF EXISTS (
    SELECT 1 FROM public.bookings
    WHERE mentor_id = p_mentor_id
      AND booking_date = p_date
      AND start_time = p_start_time
      AND status IN ('PENDING_PAYMENT', 'PENDING_MENTOR', 'CONFIRMED')
  ) THEN
    RAISE EXCEPTION 'Mentor vừa có học sinh khác đặt khung giờ này. Vui lòng chọn Mentor hoặc giờ khác.';
  END IF;

  -- Áp dụng tối đa 1 ưu đãi (Voucher hoặc 100 xu)
  IF COALESCE(TRIM(p_voucher_code), '') <> '' THEN
    SELECT * INTO v_voucher
    FROM public.vouchers
    WHERE UPPER(code) = UPPER(TRIM(p_voucher_code))
      AND COALESCE(is_active, TRUE) = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
      AND (max_uses IS NULL OR COALESCE(used_count, 0) < max_uses)
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Mã Voucher không hợp lệ, đã hết lượt hoặc hết hạn.';
    END IF;

    v_discount_type := 'VOUCHER';
    v_discount_amount := LEAST(v_base_price, COALESCE(v_voucher.discount_amount, 10000));

    UPDATE public.vouchers
    SET used_count = COALESCE(used_count, 0) + 1
    WHERE id = v_voucher.id;
  ELSIF COALESCE(p_use_coins, FALSE) = TRUE THEN
    IF COALESCE(v_student.coin_balance, 0) < 100 THEN
      RAISE EXCEPTION 'Số dư xu hiện tại chưa đủ 100 xu để đổi ưu đãi.';
    END IF;
    v_discount_type := 'COINS_100';
    v_discount_amount := LEAST(v_base_price, 10000);
  END IF;

  v_final_price := GREATEST(0, v_base_price - v_discount_amount);

  IF COALESCE(v_student.wallet_balance, 0) < v_final_price THEN
    RAISE EXCEPTION 'Số dư Ví nội bộ (%đ) chưa đủ để thanh toán %đ.', COALESCE(v_student.wallet_balance, 0), v_final_price;
  END IF;

  -- Trừ Ví nội bộ (và 100 xu nếu có chọn)
  UPDATE public.users
  SET wallet_balance = COALESCE(wallet_balance, 0) - v_final_price,
      coin_balance = CASE
        WHEN v_discount_type = 'COINS_100' THEN GREATEST(0, COALESCE(coin_balance, 0) - 100)
        ELSE COALESCE(coin_balance, 0)
      END
  WHERE id = p_student_id;

  v_booking_code := 'KNHW' || to_char(NOW(), 'YYMMDD') || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 4));

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'base_price'
  ) INTO v_has_base_price_col;

  SELECT column_name INTO v_booker_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'bookings'
    AND column_name IN ('booked_by', 'booked_by_user_id')
  ORDER BY CASE column_name WHEN 'booked_by' THEN 1 ELSE 2 END
  LIMIT 1;

  IF v_has_base_price_col THEN
    v_insert_cols := v_insert_cols || ', base_price';
    v_insert_vals := v_insert_vals || ', $14';
  END IF;

  IF v_booker_col IS NOT NULL THEN
    v_insert_cols := v_insert_cols || ', ' || quote_ident(v_booker_col);
    v_insert_vals := v_insert_vals || ', $15';
  END IF;

  EXECUTE
    'INSERT INTO public.bookings (' || v_insert_cols || ') VALUES (' || v_insert_vals || ') RETURNING id'
  INTO v_booking_id
  USING v_booking_code, p_student_id, p_mentor_id, p_lesson_id,
        p_date, p_start_time, v_end_time, 'PENDING_MENTOR', 'WALLET',
        v_discount_type, v_discount_amount, v_final_price, v_mentor_deadline,
        v_base_price, v_actor;

  BEGIN
    INSERT INTO public.payment_transactions (
      user_id, booking_id, amount, status, transfer_code, notes
    ) VALUES (
      p_student_id, v_booking_id, v_final_price, 'SUCCESS', v_booking_code, 'Thanh toán bằng Ví nội bộ'
    ) RETURNING id INTO v_tx_id;
  EXCEPTION WHEN OTHERS THEN
    v_tx_id := NULL;
  END;

  RETURN jsonb_build_object(
    'booking_id', v_booking_id,
    'booking_code', v_booking_code,
    'transfer_code', v_booking_code,
    'payment_transaction_id', v_tx_id,
    'lesson_title', v_lesson.title,
    'booking_date', p_date::TEXT,
    'start_time', p_start_time::TEXT,
    'end_time', v_end_time::TEXT,
    'payment_method', 'WALLET',
    'base_price', v_base_price,
    'discount_type', v_discount_type,
    'discount_amount', v_discount_amount,
    'final_price', v_final_price,
    'status', 'PENDING_MENTOR',
    'payment_deadline_at', NULL,
    'mentor_deadline_at', v_mentor_deadline,
    'meeting_url', NULL,
    'meeting_platform', NULL
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_wallet_booking(UUID, UUID, UUID, UUID, DATE, TIME, TEXT, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';`;

export const BOOKING_LIFECYCLE_SQL = `-- Chạy 1 lần trong Supabase → SQL Editor để bật:
-- (1) Thanh toán đặt lịch bằng Ví nội bộ (trừ số dư hoàn tiền & tự hoàn lại ví khi hủy / Mentor từ chối)
-- (2) Hoàn thành buổi học (tự cộng tổng buổi Mentor & lượt học bài học)
-- (3) Tự động hoàn 1 lượt Gói học / hoàn Ví nội bộ khi Học sinh/Admin hủy đơn hoặc Mentor từ chối

CREATE OR REPLACE FUNCTION public.create_wallet_booking(
  p_student_id UUID,
  p_booked_by UUID,
  p_mentor_id UUID,
  p_lesson_id UUID,
  p_date DATE,
  p_start_time TIME,
  p_voucher_code TEXT DEFAULT NULL,
  p_use_coins BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_can_book BOOLEAN := FALSE;
  v_lesson RECORD;
  v_student RECORD;
  v_voucher RECORD;
  v_base_price INT;
  v_discount_type TEXT := 'NONE';
  v_discount_amount INT := 0;
  v_final_price INT;
  v_end_time TIME;
  v_booking_code TEXT;
  v_booking_id UUID;
  v_tx_id UUID := NULL;
  v_mentor_deadline TIMESTAMPTZ := NOW() + INTERVAL '24 hours';
  v_student_daily_count INT;
  v_has_base_price_col BOOLEAN := FALSE;
  v_booker_col TEXT := NULL;
  v_insert_cols TEXT := 'booking_code, student_id, mentor_id, lesson_id, booking_date, start_time, end_time, status, payment_method, discount_type, discount_amount, final_price, mentor_deadline_at';
  v_insert_vals TEXT := '$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13';
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để đặt lịch học.';
  END IF;

  IF v_actor = p_student_id THEN
    v_can_book := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_actor AND UPPER(u.role) = 'ADMIN'
  ) THEN
    v_can_book := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.guardian_links gl
    WHERE gl.guardian_id = v_actor
      AND gl.ward_id = p_student_id
      AND gl.link_type = 'STUDENT_PARENT'
      AND gl.status = 'VERIFIED'
  ) THEN
    v_can_book := TRUE;
  END IF;

  IF NOT v_can_book THEN
    RAISE EXCEPTION 'Bạn không có quyền đặt lịch cho tài khoản học sinh này.';
  END IF;

  IF COALESCE(TRIM(p_voucher_code), '') <> '' AND COALESCE(p_use_coins, FALSE) = TRUE THEN
    RAISE EXCEPTION 'Không thể dùng đồng thời mã Voucher và đổi 100 xu.';
  END IF;

  SELECT id, title, base_price, duration_minutes
  INTO v_lesson
  FROM public.lessons
  WHERE id = p_lesson_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy bài học đã chọn.';
  END IF;

  v_base_price := COALESCE(v_lesson.base_price, 40000);
  v_end_time := p_start_time + make_interval(mins => COALESCE(v_lesson.duration_minutes, 60));

  SELECT id, coin_balance, wallet_balance
  INTO v_student
  FROM public.users
  WHERE id = p_student_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy tài khoản học sinh.';
  END IF;

  SELECT COUNT(*) INTO v_student_daily_count
  FROM public.bookings
  WHERE student_id = p_student_id
    AND booking_date = p_date
    AND status IN ('PENDING_PAYMENT', 'PENDING_MENTOR', 'CONFIRMED', 'COMPLETED');

  IF v_student_daily_count >= 4 THEN
    RAISE EXCEPTION 'Học sinh đã đạt giới hạn tối đa 4 buổi học trong ngày %.', p_date;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bookings
    WHERE mentor_id = p_mentor_id
      AND booking_date = p_date
      AND start_time = p_start_time
      AND status IN ('PENDING_PAYMENT', 'PENDING_MENTOR', 'CONFIRMED')
  ) THEN
    RAISE EXCEPTION 'Mentor vừa có học sinh khác đặt khung giờ này. Vui lòng chọn Mentor hoặc giờ khác.';
  END IF;

  IF COALESCE(TRIM(p_voucher_code), '') <> '' THEN
    SELECT * INTO v_voucher
    FROM public.vouchers
    WHERE UPPER(code) = UPPER(TRIM(p_voucher_code))
      AND COALESCE(is_active, TRUE) = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
      AND (max_uses IS NULL OR COALESCE(used_count, 0) < max_uses)
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Mã Voucher không hợp lệ, đã hết lượt hoặc hết hạn.';
    END IF;

    v_discount_type := 'VOUCHER';
    v_discount_amount := LEAST(v_base_price, COALESCE(v_voucher.discount_amount, 10000));

    UPDATE public.vouchers
    SET used_count = COALESCE(used_count, 0) + 1
    WHERE id = v_voucher.id;
  ELSIF COALESCE(p_use_coins, FALSE) = TRUE THEN
    IF COALESCE(v_student.coin_balance, 0) < 100 THEN
      RAISE EXCEPTION 'Số dư xu hiện tại chưa đủ 100 xu để đổi ưu đãi.';
    END IF;
    v_discount_type := 'COINS_100';
    v_discount_amount := LEAST(v_base_price, 10000);
  END IF;

  v_final_price := GREATEST(0, v_base_price - v_discount_amount);

  IF COALESCE(v_student.wallet_balance, 0) < v_final_price THEN
    RAISE EXCEPTION 'Số dư Ví nội bộ (%đ) chưa đủ để thanh toán %đ.', COALESCE(v_student.wallet_balance, 0), v_final_price;
  END IF;

  UPDATE public.users
  SET wallet_balance = COALESCE(wallet_balance, 0) - v_final_price,
      coin_balance = CASE
        WHEN v_discount_type = 'COINS_100' THEN GREATEST(0, COALESCE(coin_balance, 0) - 100)
        ELSE COALESCE(coin_balance, 0)
      END
  WHERE id = p_student_id;

  v_booking_code := 'KNHW' || to_char(NOW(), 'YYMMDD') || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 4));

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'base_price'
  ) INTO v_has_base_price_col;

  SELECT column_name INTO v_booker_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'bookings'
    AND column_name IN ('booked_by', 'booked_by_user_id')
  ORDER BY CASE column_name WHEN 'booked_by' THEN 1 ELSE 2 END
  LIMIT 1;

  IF v_has_base_price_col THEN
    v_insert_cols := v_insert_cols || ', base_price';
    v_insert_vals := v_insert_vals || ', $14';
  END IF;

  IF v_booker_col IS NOT NULL THEN
    v_insert_cols := v_insert_cols || ', ' || quote_ident(v_booker_col);
    v_insert_vals := v_insert_vals || ', $15';
  END IF;

  EXECUTE
    'INSERT INTO public.bookings (' || v_insert_cols || ') VALUES (' || v_insert_vals || ') RETURNING id'
  INTO v_booking_id
  USING v_booking_code, p_student_id, p_mentor_id, p_lesson_id,
        p_date, p_start_time, v_end_time, 'PENDING_MENTOR', 'WALLET',
        v_discount_type, v_discount_amount, v_final_price, v_mentor_deadline,
        v_base_price, v_actor;

  BEGIN
    INSERT INTO public.payment_transactions (
      user_id, booking_id, amount, status, transfer_code, notes
    ) VALUES (
      p_student_id, v_booking_id, v_final_price, 'SUCCESS', v_booking_code, 'Thanh toán bằng Ví nội bộ'
    ) RETURNING id INTO v_tx_id;
  EXCEPTION WHEN OTHERS THEN
    v_tx_id := NULL;
  END;

  RETURN jsonb_build_object(
    'booking_id', v_booking_id,
    'booking_code', v_booking_code,
    'transfer_code', v_booking_code,
    'payment_transaction_id', v_tx_id,
    'lesson_title', v_lesson.title,
    'booking_date', p_date::TEXT,
    'start_time', p_start_time::TEXT,
    'end_time', v_end_time::TEXT,
    'payment_method', 'WALLET',
    'base_price', v_base_price,
    'discount_type', v_discount_type,
    'discount_amount', v_discount_amount,
    'final_price', v_final_price,
    'status', 'PENDING_MENTOR',
    'payment_deadline_at', NULL,
    'mentor_deadline_at', v_mentor_deadline,
    'meeting_url', NULL,
    'meeting_platform', NULL
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_wallet_booking(UUID, UUID, UUID, UUID, DATE, TIME, TEXT, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_student_booking(p_booking_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bk RECORD;
  v_allowed BOOLEAN := FALSE;
  v_refunded BOOLEAN := FALSE;
  v_refunded_wallet BOOLEAN := FALSE;
  v_refunded_wallet_amount INT := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để hủy buổi học.';
  END IF;

  SELECT * INTO v_bk FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy đơn đặt lịch.';
  END IF;

  IF v_bk.status NOT IN ('PENDING_PAYMENT', 'PENDING_MENTOR', 'CONFIRMED') THEN
    RAISE EXCEPTION 'Đơn ở trạng thái % không thể hủy.', v_bk.status;
  END IF;

  IF v_actor = v_bk.student_id THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.guardian_links gl
    WHERE gl.guardian_id = v_actor AND gl.ward_id = v_bk.student_id
      AND gl.link_type = 'STUDENT_PARENT' AND gl.status = 'VERIFIED'
  ) THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_actor AND UPPER(u.role) = 'ADMIN'
  ) THEN
    v_allowed := TRUE;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Bạn không có quyền hủy buổi học này.';
  END IF;

  UPDATE public.bookings SET status = 'CANCELLED' WHERE id = p_booking_id;

  IF v_bk.status = 'PENDING_PAYMENT' THEN
    UPDATE public.payment_transactions
    SET status = 'CANCELLED'
    WHERE booking_id = p_booking_id AND status = 'PENDING';
  END IF;

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'PACKAGE' AND v_bk.user_package_id IS NOT NULL THEN
    UPDATE public.user_packages
    SET remaining_sessions = remaining_sessions + 1,
        status = 'ACTIVE'
    WHERE id = v_bk.user_package_id;
    v_refunded := TRUE;
  END IF;

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'WALLET'
     AND v_bk.status IN ('PENDING_MENTOR', 'CONFIRMED')
     AND COALESCE(v_bk.final_price, 0) > 0 THEN
    UPDATE public.users
    SET wallet_balance = COALESCE(wallet_balance, 0) + v_bk.final_price
    WHERE id = v_bk.student_id;
    v_refunded_wallet := TRUE;
    v_refunded_wallet_amount := v_bk.final_price;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'refunded_package', v_refunded,
    'refunded_wallet', v_refunded_wallet,
    'refunded_wallet_amount', v_refunded_wallet_amount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_student_booking(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_booking(p_booking_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bk RECORD;
  v_allowed BOOLEAN := FALSE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để thực hiện thao tác này.';
  END IF;

  SELECT * INTO v_bk FROM public.bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy đơn đặt lịch.';
  END IF;

  IF v_bk.status <> 'CONFIRMED' THEN
    RAISE EXCEPTION 'Chỉ buổi học ở trạng thái Đã xác nhận (CONFIRMED) mới có thể đánh dấu hoàn thành.';
  END IF;

  IF v_actor = v_bk.mentor_id THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_actor
      AND UPPER(u.role) = 'ADMIN'
      AND (
        COALESCE(u.admin_level, 1) = 1
        OR 'bookings' = ANY(COALESCE(u.admin_permissions, ARRAY[]::TEXT[]))
      )
  ) THEN
    v_allowed := TRUE;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Bạn không có quyền đánh dấu hoàn thành buổi học này.';
  END IF;

  UPDATE public.bookings
  SET status = 'COMPLETED'
  WHERE id = p_booking_id AND status = 'CONFIRMED';

  IF v_bk.mentor_id IS NOT NULL THEN
    UPDATE public.mentor_profiles
    SET total_completed = COALESCE(total_completed, 0) + 1
    WHERE user_id = v_bk.mentor_id;
  END IF;

  IF v_bk.lesson_id IS NOT NULL THEN
    UPDATE public.lessons
    SET completed_count = COALESCE(completed_count, 0) + 1
    WHERE id = v_bk.lesson_id;
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'booking_id', p_booking_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_booking(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.mentor_reject_booking(
  p_booking_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bk RECORD;
  v_allowed BOOLEAN := FALSE;
  v_refunded BOOLEAN := FALSE;
  v_refunded_wallet BOOLEAN := FALSE;
  v_refunded_wallet_amount INT := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để thực hiện thao tác này.';
  END IF;

  SELECT * INTO v_bk FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy đơn đặt lịch.';
  END IF;

  IF v_bk.status <> 'PENDING_MENTOR' THEN
    RAISE EXCEPTION 'Đơn ở trạng thái % không thể từ chối.', v_bk.status;
  END IF;

  IF v_actor = v_bk.mentor_id THEN
    v_allowed := TRUE;
  ELSIF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_actor AND UPPER(u.role) = 'ADMIN'
  ) THEN
    v_allowed := TRUE;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Bạn không có quyền từ chối buổi học này.';
  END IF;

  UPDATE public.bookings
  SET status = 'REJECTED_OR_EXPIRED',
      responded_at = NOW(),
      response_channel = 'WEB_PORTAL',
      cancel_reason = COALESCE(NULLIF(TRIM(p_reason), ''), 'Mentor từ chối trực tiếp trên Cổng Mentor')
  WHERE id = p_booking_id AND status = 'PENDING_MENTOR';

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'PACKAGE' AND v_bk.user_package_id IS NOT NULL THEN
    UPDATE public.user_packages
    SET remaining_sessions = remaining_sessions + 1,
        status = 'ACTIVE'
    WHERE id = v_bk.user_package_id;
    v_refunded := TRUE;
  END IF;

  IF UPPER(COALESCE(v_bk.payment_method, '')) = 'WALLET' AND COALESCE(v_bk.final_price, 0) > 0 THEN
    UPDATE public.users
    SET wallet_balance = COALESCE(wallet_balance, 0) + v_bk.final_price
    WHERE id = v_bk.student_id;
    v_refunded_wallet := TRUE;
    v_refunded_wallet_amount := v_bk.final_price;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'refunded_package', v_refunded,
    'refunded_wallet', v_refunded_wallet,
    'refunded_wallet_amount', v_refunded_wallet_amount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.mentor_reject_booking(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';`;
