import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { cancelStudentBooking, completeBooking } from '../../lib/packageOrders';
import { useSiteSettings } from '../../lib/siteSettings';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import { formatVND, normalizeVietnamese } from '../../lib/utils';

interface UserContactInfo {
  id: string;
  full_name: string;
  phone: string | null;
  email: string;
}

interface AdminBookingRow {
  id: string;
  booking_code: string;
  student_id: string;
  booked_by: string | null;
  mentor_id: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  status:
    | 'PENDING_PAYMENT'
    | 'PENDING_MENTOR'
    | 'CONFIRMED'
    | 'COMPLETED'
    | 'REJECTED_OR_EXPIRED'
    | 'CANCELLED';
  payment_method: string | null;
  discount_type: string | null;
  discount_amount: number | null;
  final_price: number;
  payment_deadline_at: string | null;
  mentor_deadline_at: string | null;
  lesson_id: string | null;
  user_package_id: string | null;
  created_at: string;
  lesson: { title: string } | { title: string }[] | null;
}

const STATUS_LABELS: Record<AdminBookingRow['status'], string> = {
  PENDING_PAYMENT: 'Chờ duyệt QR',
  PENDING_MENTOR: 'Chờ Mentor 24h',
  CONFIRMED: 'Đã xác nhận',
  COMPLETED: 'Hoàn thành',
  REJECTED_OR_EXPIRED: 'Từ chối / Hết hạn',
  CANCELLED: 'Đã hủy',
};

const DISCOUNT_LABELS: Record<string, string> = {
  NONE: 'Không giảm',
  VOUCHER: 'Mã Voucher',
  COINS_100: 'Đổi xu học tập',
};

export function AdminBookingsSection() {
  const { profile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();

  const BOOKINGS_PAGE_SIZE = 50;
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [bookings, setBookings] = useState<AdminBookingRow[]>([]);
  const [totalBookingsCount, setTotalBookingsCount] = useState<number>(0);
  const [hasMoreBookings, setHasMoreBookings] = useState<boolean>(false);
  const [userContactMap, setUserContactMap] = useState<Map<string, UserContactInfo>>(new Map());
  const [copiedPhoneKey, setCopiedPhoneKey] = useState<string | null>(null);

  // Search & Filter (debounced server-side search across full bookings table)
  const [codeQuery, setCodeQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(codeQuery.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [codeQuery]);

  // Confirm QR Edge Function action state
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Modal "Khớp thủ công"
  const [manualBooking, setManualBooking] = useState<AdminBookingRow | null>(null);
  const [actualAmount, setActualAmount] = useState<string>('');
  const [bankReference, setBankReference] = useState<string>('');
  const [manualNote, setManualNote] = useState<string>('');
  const [adjustWalletDiff, setAdjustWalletDiff] = useState<boolean>(false);
  const [savingManual, setSavingManual] = useState<boolean>(false);

  // Modal "Hoàn thành buổi học" & "Hủy đơn"
  const [completeTargetBooking, setCompleteTargetBooking] = useState<AdminBookingRow | null>(null);
  const [completingBooking, setCompletingBooking] = useState(false);
  const [cancelTargetBooking, setCancelTargetBooking] = useState<AdminBookingRow | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [cancellingBooking, setCancellingBooking] = useState(false);

  const handleCopyPhone = async (key: string, phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhoneKey(key);
      window.setTimeout(() => setCopiedPhoneKey(null), 1800);
    } catch {
      setCopiedPhoneKey(null);
    }
  };

  const loadBookings = useCallback(
    async (options?: {
      append?: boolean;
      offset?: number;
      statusOverride?: string;
      searchOverride?: string;
    }) => {
      if (!supabase) {
        setLoading(false);
        return;
      }

      const append = Boolean(options?.append);
      const offset = Math.max(0, options?.offset ?? 0);
      const activeStatus = options?.statusOverride ?? statusFilter;
      const rawSearch = (options?.searchOverride ?? debouncedQuery).trim();

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }

      let query = supabase
        .from('bookings')
        .select('*, lesson:lessons(title)', { count: 'exact' })
        .order('created_at', { ascending: false });

      if (activeStatus !== 'ALL') {
        query = query.eq('status', activeStatus);
      }

      // Truy vấn tìm kiếm trực tiếp trên toàn bộ CSDL (không chỉ lọc trong 50 đơn đã tải)
      if (rawSearch) {
        const sanitized = rawSearch.replace(/[%_,()*]/g, '').trim();
        const pattern = `%${sanitized}%`;
        const normSearch = normalizeVietnamese(rawSearch);

        const [matchedUsersRes, matchedLessonsRes] = await Promise.all([
          sanitized
            ? supabase
                .from('users')
                .select('id')
                .or(`full_name.ilike.${pattern},phone.ilike.${pattern},email.ilike.${pattern}`)
                .limit(100)
            : Promise.resolve({ data: [] }),
          sanitized
            ? supabase.from('lessons').select('id').ilike('title', pattern).limit(100)
            : Promise.resolve({ data: [] }),
        ]);

        const matchedUserIds = new Set<string>(
          ((matchedUsersRes.data as Array<{ id: string }> | null) ?? []).map((u) => u.id)
        );
        const matchedLessonIds = new Set<string>(
          ((matchedLessonsRes.data as Array<{ id: string }> | null) ?? []).map((l) => l.id)
        );

        // Hỗ trợ tìm kiếm tên người dùng / tên bài học không dấu tiếng Việt trên toàn CSDL
        const looksLikeCodeOrDigits = /^knh/i.test(sanitized) || /^\d+$/.test(sanitized);
        if (!looksLikeCodeOrDigits && normSearch.length >= 2) {
          if (matchedUserIds.size === 0) {
            const { data: allUsersLight } = await supabase
              .from('users')
              .select('id, full_name, phone, email')
              .limit(1000);
            ((allUsersLight as Array<UserContactInfo> | null) ?? []).forEach((u) => {
              const hay = normalizeVietnamese(`${u.full_name} ${u.phone ?? ''} ${u.email ?? ''}`);
              if (hay.includes(normSearch)) {
                matchedUserIds.add(u.id);
              }
            });
          }
          if (matchedLessonIds.size === 0) {
            const { data: allLessonsLight } = await supabase
              .from('lessons')
              .select('id, title')
              .limit(500);
            ((allLessonsLight as Array<{ id: string; title: string }> | null) ?? []).forEach((l) => {
              if (normalizeVietnamese(l.title).includes(normSearch)) {
                matchedLessonIds.add(l.id);
              }
            });
          }
        }

        // Nếu người khớp tìm kiếm là Phụ huynh, tra cứu thêm ID con liên kết để ra đơn của con
        const studentAndUserIds = new Set<string>(matchedUserIds);
        if (matchedUserIds.size > 0) {
          const { data: wardLinks } = await supabase
            .from('guardian_links')
            .select('ward_id')
            .in('guardian_id', Array.from(matchedUserIds).slice(0, 100))
            .eq('link_type', 'STUDENT_PARENT')
            .eq('status', 'VERIFIED');
          ((wardLinks as Array<{ ward_id: string }> | null) ?? []).forEach((w) => {
            if (w.ward_id) studentAndUserIds.add(w.ward_id);
          });
        }

        const orClauses: string[] = [];
        if (sanitized) {
          orClauses.push(`booking_code.ilike.${pattern}`);
        }
        if (studentAndUserIds.size > 0) {
          const ids = Array.from(studentAndUserIds).slice(0, 100).join(',');
          orClauses.push(`student_id.in.(${ids})`);
        }
        if (matchedUserIds.size > 0) {
          const ids = Array.from(matchedUserIds).slice(0, 100).join(',');
          orClauses.push(`mentor_id.in.(${ids})`);
        }
        if (matchedLessonIds.size > 0) {
          const ids = Array.from(matchedLessonIds).slice(0, 100).join(',');
          orClauses.push(`lesson_id.in.(${ids})`);
        }

        if (orClauses.length > 0) {
          query = query.or(orClauses.join(','));
        }
      }

      const { data, count, error } = await query.range(offset, offset + BOOKINGS_PAGE_SIZE - 1);

      if (error) {
        setFeedback({ type: 'error', text: extractSupabaseError('bookings', error).message });
      } else if (data) {
        const rawRows = data as unknown as Array<
          AdminBookingRow & {
            booked_by?: string | null;
            booked_by_user_id?: string | null;
            created_by?: string | null;
            parent_id?: string | null;
          }
        >;

        // Tra cứu thêm Phụ huynh đã liên kết của học sinh từ guardian_links (phòng trường hợp bảng bookings không có cột booked_by)
        const studentIds = Array.from(
          new Set(rawRows.map((r) => r.student_id).filter((id): id is string => Boolean(id)))
        );
        const studentParentMap = new Map<string, string>();
        if (studentIds.length > 0) {
          const { data: linksData } = await supabase
            .from('guardian_links')
            .select('guardian_id, ward_id')
            .in('ward_id', studentIds)
            .eq('link_type', 'STUDENT_PARENT')
            .eq('status', 'VERIFIED');

          ((linksData as Array<{ guardian_id: string; ward_id: string }> | null) ?? []).forEach(
            (l) => {
              if (l.ward_id && l.guardian_id && !studentParentMap.has(l.ward_id)) {
                studentParentMap.set(l.ward_id, l.guardian_id);
              }
            }
          );
        }

        const rows: AdminBookingRow[] = rawRows.map((r) => {
          const explicitBooker =
            r.booked_by ?? r.booked_by_user_id ?? r.parent_id ?? r.created_by ?? null;
          const resolvedParentOrBooker =
            explicitBooker && explicitBooker !== r.student_id
              ? explicitBooker
              : studentParentMap.get(r.student_id) ?? null;
          return {
            ...r,
            booked_by: resolvedParentOrBooker,
          };
        });

        setBookings((prev) => {
          if (!append) return rows;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...rows.filter((item) => !seen.has(item.id))];
        });

        const total = typeof count === 'number' ? count : offset + rows.length;
        setTotalBookingsCount(total);
        setHasMoreBookings(offset + rows.length < total);

        const userIds = Array.from(
          new Set(
            rows
              .flatMap((r) => [r.student_id, r.booked_by, r.mentor_id])
              .filter((id): id is string => Boolean(id))
          )
        );

        if (userIds.length > 0) {
          const { data: usersData } = await supabase
            .from('users')
            .select('id, full_name, phone, email')
            .in('id', userIds);

          setUserContactMap((prev) => {
            const nextMap = append ? new Map(prev) : new Map<string, UserContactInfo>();
            ((usersData as UserContactInfo[] | null) ?? []).forEach((u) => {
              nextMap.set(u.id, u);
            });
            return nextMap;
          });
        } else if (!append) {
          setUserContactMap(new Map());
        }
      }

      setLoading(false);
      setLoadingMore(false);
    },
    [statusFilter, debouncedQuery]
  );

  useEffect(() => {
    void loadBookings({
      append: false,
      offset: 0,
      statusOverride: statusFilter,
      searchOverride: debouncedQuery,
    });
  }, [loadBookings, statusFilter, debouncedQuery]);

  const filteredBookings = useMemo(() => {
    // Khi đã đồng bộ xong với truy vấn từ CSDL, hiển thị trực tiếp danh sách trả về;
    // khi đang gõ chưa kịp debounce xong, lọc tạm mượt mà trên danh sách hiện có.
    const liveQuery = codeQuery.trim();
    if (!liveQuery || liveQuery === debouncedQuery) {
      return bookings;
    }
    const q = normalizeVietnamese(liveQuery);
    return bookings.filter((b) => {
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      const lessonObj = Array.isArray(b.lesson) ? b.lesson[0] : b.lesson;
      const student = userContactMap.get(b.student_id);
      const parent =
        b.booked_by && b.booked_by !== b.student_id ? userContactMap.get(b.booked_by) : undefined;
      const mentor = userContactMap.get(b.mentor_id);
      const haystack = normalizeVietnamese(
        [
          b.booking_code,
          lessonObj?.title ?? '',
          student?.full_name ?? '',
          student?.phone ?? '',
          student?.email ?? '',
          parent?.full_name ?? '',
          parent?.phone ?? '',
          mentor?.full_name ?? '',
          mentor?.phone ?? '',
        ].join(' ')
      );
      return haystack.includes(q);
    });
  }, [bookings, codeQuery, debouncedQuery, statusFilter, userContactMap]);

  const handleConfirmPaymentEdgeFn = async (booking: AdminBookingRow) => {
    if (!supabase || !profile) return;
    setConfirmingId(booking.id);
    setFeedback(null);

    const { data, error } = await supabase.functions.invoke('confirm-payment', {
      body: { booking_id: booking.id },
    });

    if (!error) {
      setConfirmingId(null);
      setFeedback({
        type: 'success',
        text: `Đã xác nhận thanh toán QR cho đơn ${booking.booking_code} và chuyển sang Chờ Mentor xác nhận.${
          data && typeof data === 'object' && 'message' in data ? ` (${String(data.message)})` : ''
        }`,
      });
      void loadBookings();
      return;
    }

    // Dự phòng duyệt trực tiếp trên Supabase khi chưa triển khai Edge Function /confirm-payment
    // Khóa điều kiện status = PENDING_PAYMENT trước để tránh 2 Admin duyệt chồng
    const slotStart = new Date(`${booking.booking_date}T${booking.start_time}`);
    const plus24h = Date.now() + 24 * 60 * 60 * 1000;
    const minus2h = slotStart.getTime() - 2 * 60 * 60 * 1000;
    const deadlineIso = new Date(
      Number.isNaN(minus2h) ? plus24h : Math.min(plus24h, minus2h)
    ).toISOString();

    const { data: updatedBookings, error: bkError } = await supabase
      .from('bookings')
      .update({
        status: 'PENDING_MENTOR',
        mentor_deadline_at: deadlineIso,
      })
      .eq('id', booking.id)
      .eq('status', 'PENDING_PAYMENT')
      .select('id');

    if (bkError) {
      setConfirmingId(null);
      setFeedback({
        type: 'error',
        text: `Không thể duyệt thanh toán đơn ${booking.booking_code}: ${extractSupabaseError('bookings', bkError).message}`,
      });
      return;
    }

    if (!updatedBookings || updatedBookings.length === 0) {
      setConfirmingId(null);
      setFeedback({
        type: 'error',
        text: `Đơn ${booking.booking_code} đã được duyệt hoặc đổi trạng thái trước đó. Đang tải lại danh sách mới nhất.`,
      });
      void loadBookings();
      return;
    }

    const { error: txQuickErr } = await supabase
      .from('payment_transactions')
      .update({
        status: 'SUCCESS',
        actual_amount: booking.final_price,
        verified_by: profile.id,
        verified_at: new Date().toISOString(),
        notes: `Admin (${profile.email}) xác nhận đã nhận tiền QR`,
      })
      .eq('booking_id', booking.id)
      .eq('status', 'PENDING');

    if (txQuickErr) {
      await supabase
        .from('payment_transactions')
        .update({
          status: 'SUCCESS',
          verified_by: profile.id,
          verified_at: new Date().toISOString(),
          notes: `Admin (${profile.email}) xác nhận đã nhận tiền QR`,
        })
        .eq('booking_id', booking.id)
        .eq('status', 'PENDING');
    }

    setConfirmingId(null);
    setFeedback({
      type: 'success',
      text: `Đã xác nhận nhận tiền QR cho đơn ${booking.booking_code} — trạng thái đã tự động chuyển sang Chờ Mentor xác nhận (24h).`,
    });
    void loadBookings();
  };

  const openManualModal = (booking: AdminBookingRow) => {
    setManualBooking(booking);
    setActualAmount(String(booking.final_price));
    setBankReference(booking.booking_code);
    setManualNote('');
    setAdjustWalletDiff(false);
  };

  const handleSubmitManualMatch = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !profile || !manualBooking) return;

    const received = Math.max(0, Number(actualAmount) || 0);
    if (!bankReference.trim()) {
      setFeedback({
        type: 'error',
        text: 'Vui lòng nhập mã giao dịch ngân hàng hoặc nội dung chuyển khoản thực tế.',
      });
      return;
    }

    setSavingManual(true);
    setFeedback(null);

    const diff = received - manualBooking.final_price;
    const summaryNote = [
      `Khớp thủ công bởi Admin (${profile.email})`,
      `Thực nhận: ${formatVND(received)} (Yêu cầu: ${formatVND(manualBooking.final_price)}, Chênh lệch: ${diff >= 0 ? '+' : ''}${formatVND(diff)})`,
      `Nội dung/Mã GD: ${bankReference.trim()}`,
      manualNote.trim() ? `Ghi chú: ${manualNote.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    // 1. Kiểm tra lại trạng thái thực tế trên CSDL để chặn 2 Admin khớp thủ công trùng nhau
    const { data: freshBk } = await supabase
      .from('bookings')
      .select('status')
      .eq('id', manualBooking.id)
      .maybeSingle();

    if (freshBk && (freshBk as { status?: string }).status !== 'PENDING_PAYMENT') {
      setSavingManual(false);
      setManualBooking(null);
      setFeedback({
        type: 'error',
        text: `Đơn ${manualBooking.booking_code} đã được duyệt hoặc đổi trạng thái trước đó. Hệ thống đang tải lại danh sách mới nhất.`,
      });
      void loadBookings();
      return;
    }

    // 2. Gọi Edge Function /confirm-payment để đồng bộ gửi Email 1 chạm; nếu chưa deploy thì khóa cập nhật trực tiếp PENDING_PAYMENT -> PENDING_MENTOR
    let usedFallback = false;
    const fnRes = await supabase.functions.invoke('confirm-payment', {
      body: {
        booking_id: manualBooking.id,
        manual_override: true,
        actual_amount: received,
        note: summaryNote,
      },
    });

    if (fnRes.error) {
      usedFallback = true;
      const slotStart = new Date(`${manualBooking.booking_date}T${manualBooking.start_time}`);
      const plus24h = Date.now() + 24 * 60 * 60 * 1000;
      const minus2h = slotStart.getTime() - 2 * 60 * 60 * 1000;
      const deadlineIso = new Date(
        Number.isNaN(minus2h) ? plus24h : Math.min(plus24h, minus2h)
      ).toISOString();

      const { data: updatedRows, error: bkError } = await supabase
        .from('bookings')
        .update({
          status: 'PENDING_MENTOR',
          mentor_deadline_at: deadlineIso,
        })
        .eq('id', manualBooking.id)
        .eq('status', 'PENDING_PAYMENT')
        .select('id');

      if (bkError) {
        setSavingManual(false);
        setFeedback({ type: 'error', text: extractSupabaseError('bookings', bkError).message });
        return;
      }

      if (!updatedRows || updatedRows.length === 0) {
        setSavingManual(false);
        setManualBooking(null);
        setFeedback({
          type: 'error',
          text: `Đơn ${manualBooking.booking_code} đã được xử lý trước đó. Hệ thống đang tải lại danh sách mới nhất.`,
        });
        void loadBookings();
        return;
      }
    }

    // 3. Ghi nhật ký xử lý thủ công vào admin_audit_logs
    await supabase.from('admin_audit_logs').insert({
      admin_id: profile.id,
      action: 'MANUAL_QR_MATCH',
      target_table: 'bookings',
      target_id: manualBooking.id,
      details: {
        booking_code: manualBooking.booking_code,
        expected_amount: manualBooking.final_price,
        actual_amount: received,
        difference: diff,
        bank_reference: bankReference.trim(),
        adjust_wallet_diff: adjustWalletDiff,
        note: manualNote.trim(),
      },
    });

    // 4. Cập nhật payment_transactions theo đúng cột thực tế (actual_amount / bank_reference / admin_note)
    const { error: txManualErr } = await supabase
      .from('payment_transactions')
      .update({
        status: 'SUCCESS',
        actual_amount: received,
        bank_reference: bankReference.trim(),
        verified_by: profile.id,
        verified_at: new Date().toISOString(),
        admin_note: summaryNote,
        notes: summaryNote,
      })
      .eq('booking_id', manualBooking.id);

    if (txManualErr) {
      await supabase
        .from('payment_transactions')
        .update({
          status: 'SUCCESS',
          verified_by: profile.id,
          verified_at: new Date().toISOString(),
          notes: summaryNote,
        })
        .eq('booking_id', manualBooking.id);
    }

    // 5. Nếu học sinh chuyển dư và Admin tích hoàn phần dư vào ví học sinh
    if (adjustWalletDiff && diff > 0) {
      const { data: studentRow } = await supabase
        .from('users')
        .select('wallet_balance')
        .eq('id', manualBooking.student_id)
        .maybeSingle();

      const currentWallet = Number((studentRow as { wallet_balance?: number } | null)?.wallet_balance ?? 0);
      await supabase
        .from('users')
        .update({ wallet_balance: currentWallet + diff })
        .eq('id', manualBooking.student_id);
    }

    setSavingManual(false);
    setManualBooking(null);
    setFeedback({
      type: 'success',
      text: usedFallback
        ? `Đã khớp thủ công đơn ${manualBooking.booking_code} (thực nhận ${formatVND(received)}) sang trạng thái Chờ Mentor 24h.`
        : `Đã khớp thủ công đơn ${manualBooking.booking_code} (thực nhận ${formatVND(received)}) và gửi Email 1 chạm tới Mentor.`,
    });
    void loadBookings();
  };

  const handleConfirmCompleteBooking = async () => {
    if (!completeTargetBooking) return;
    setCompletingBooking(true);
    setFeedback(null);

    const res = await completeBooking({
      bookingId: completeTargetBooking.id,
      mentorId: completeTargetBooking.mentor_id,
      lessonId: completeTargetBooking.lesson_id,
    });

    setCompletingBooking(false);
    if (!res.ok) {
      setFeedback({
        type: 'error',
        text: `Không thể đánh dấu hoàn thành đơn ${completeTargetBooking.booking_code}: ${res.error ?? 'Lỗi hệ thống'}`,
      });
      return;
    }

    const doneCode = completeTargetBooking.booking_code;
    setCompleteTargetBooking(null);
    setFeedback({
      type: 'success',
      text: `Đã đánh dấu hoàn thành buổi học ${doneCode}. Buổi học đã được tính vào đối soát thù lao Mentor và mở đánh giá cho học sinh.`,
    });
    void loadBookings();
  };

  const handleConfirmCancelBooking = async (e: FormEvent) => {
    e.preventDefault();
    if (!cancelTargetBooking || !profile) return;
    setCancellingBooking(true);
    setFeedback(null);

    const res = await cancelStudentBooking({
      bookingId: cancelTargetBooking.id,
      actorId: profile.id,
      paymentMethod: cancelTargetBooking.payment_method,
      userPackageId: cancelTargetBooking.user_package_id,
      currentStatus: cancelTargetBooking.status,
      cancelReason: cancelReasonInput.trim() || 'Admin hủy đơn trên trang quản trị',
      studentId: cancelTargetBooking.student_id,
      finalPrice: cancelTargetBooking.final_price,
      discountType: cancelTargetBooking.discount_type,
      coinsToRefund: siteSettings.coinExchangeCoinsRequired,
    });

    setCancellingBooking(false);
    if (!res.ok) {
      setFeedback({
        type: 'error',
        text: `Không thể hủy đơn ${cancelTargetBooking.booking_code}: ${res.error ?? 'Lỗi hệ thống'}`,
      });
      return;
    }

    const cancelledCode = cancelTargetBooking.booking_code;
    setCancelTargetBooking(null);
    setCancelReasonInput('');

    const refundParts: string[] = [];
    if (res.refundedPackage) refundParts.push('1 lượt vào Gói học');
    if (res.refundedWallet && res.refundedWalletAmount > 0) {
      refundParts.push(`${formatVND(res.refundedWalletAmount)} vào Ví nội bộ`);
    }
    if (res.refundedCoins > 0) refundParts.push(`${res.refundedCoins} xu`);
    if (res.refundedVoucher) refundParts.push('1 lượt mã Voucher');

    setFeedback({
      type: 'success',
      text:
        refundParts.length > 0
          ? `Đã hủy đơn ${cancelledCode} và tự động hoàn ${refundParts.join(' + ')} cho học sinh.`
          : `Đã hủy đơn ${cancelledCode} thành công.`,
    });
    void loadBookings();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Đơn đặt lịch & Duyệt thanh toán QR</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Tra cứu theo mã <code className="font-mono">KNH...</code>, duyệt nhận tiền QR tự động
            gửi Email 1 chạm tới Mentor hoặc khớp thủ công khi học sinh chuyển sai số tiền/nội dung.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadBookings()}
          disabled={loading}
          className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-600' : ''}`} />
          <span>Tải lại đơn</span>
        </button>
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

      {/* Bộ lọc tra cứu */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={codeQuery}
            onChange={(e) => setCodeQuery(e.target.value)}
            placeholder="Tìm toàn hệ thống: mã KNH..., tên/SĐT Học sinh, Phụ huynh, Mentor..."
            className="w-full h-10 pl-9 pr-8 rounded-lg border border-slate-300 text-sm"
          />
          {codeQuery && (
            <button
              type="button"
              onClick={() => setCodeQuery('')}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'ALL', label: 'Tất cả' },
            { id: 'PENDING_PAYMENT', label: 'Chờ duyệt QR' },
            { id: 'PENDING_MENTOR', label: 'Chờ Mentor' },
            { id: 'CONFIRMED', label: 'Đã nhận' },
            { id: 'COMPLETED', label: 'Hoàn thành' },
            { id: 'REJECTED_OR_EXPIRED', label: 'Từ chối/Hết hạn' },
            { id: 'CANCELLED', label: 'Đã hủy' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white text-sky-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Bảng đơn đặt lịch */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-slate-600">
            <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
            <span className="text-sm">Đang tải danh sách đơn đặt lịch...</span>
          </div>
        ) : filteredBookings.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Không tìm thấy đơn đặt lịch nào khớp bộ lọc.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 px-4 font-semibold">Mã đơn</th>
                  <th className="py-3 px-4 font-semibold">Bài học & Lịch học</th>
                  <th className="py-3 px-4 font-semibold">Học sinh & Mentor (SĐT)</th>
                  <th className="py-3 px-4 font-semibold text-right">Số tiền & Ưu đãi</th>
                  <th className="py-3 px-4 font-semibold">Trạng thái</th>
                  <th className="py-3 px-4 font-semibold text-right">Xử lý QR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBookings.map((b) => {
                  const lesson = Array.isArray(b.lesson) ? b.lesson[0] : b.lesson;
                  const student = userContactMap.get(b.student_id);
                  const parent =
                    b.booked_by && b.booked_by !== b.student_id
                      ? userContactMap.get(b.booked_by)
                      : undefined;
                  const mentor = userContactMap.get(b.mentor_id);
                  const isPendingPayment = b.status === 'PENDING_PAYMENT';
                  const isBusy = confirmingId === b.id;

                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-mono font-bold text-slate-900">{b.booking_code}</p>
                        <p className="text-xs text-slate-500 font-mono tabular-nums">
                          {new Date(b.created_at).toLocaleDateString('vi-VN')}
                        </p>
                      </td>
                      <td className="py-3 px-4 max-w-[230px]">
                        <p className="font-semibold text-slate-900 truncate">
                          {lesson?.title ?? 'Buổi học 1-1'}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                          {b.booking_date} · {b.start_time.slice(0, 5)}–{b.end_time.slice(0, 5)}
                        </p>
                      </td>
                      <td className="py-3 px-4 min-w-[220px]">
                        <div className="space-y-1.5 text-xs">
                          {/* Học sinh */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-bold text-[10px]">
                              HS
                            </span>
                            <span className="font-semibold text-slate-900">
                              {student?.full_name ?? 'Chưa rõ học sinh'}
                            </span>
                            {student?.phone ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopyPhone(`st-${b.id}`, student.phone!)
                                }
                                title="Bấm để sao chép SĐT Học sinh"
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-sky-100 text-slate-700 hover:text-sky-800 font-mono text-[11px] transition-colors"
                              >
                                <Phone className="w-3 h-3 shrink-0" />
                                <span>{student.phone}</span>
                                {copiedPhoneKey === `st-${b.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 opacity-60" />
                                )}
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {student?.email ? `(${student.email})` : '(Chưa có SĐT)'}
                              </span>
                            )}
                          </div>

                          {/* Phụ huynh đặt hộ (nếu có) */}
                          {parent && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-bold text-[10px]">
                                PH
                              </span>
                              <span className="font-medium text-slate-800">{parent.full_name}</span>
                              {parent.phone ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyPhone(`ph-${b.id}`, parent.phone!)
                                  }
                                  title="Bấm để sao chép SĐT Phụ huynh"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-800 font-mono text-[11px] transition-colors"
                                >
                                  <Phone className="w-3 h-3 shrink-0" />
                                  <span>{parent.phone}</span>
                                  {copiedPhoneKey === `ph-${b.id}` ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-2.5 h-2.5 opacity-60" />
                                  )}
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">
                                  {parent.email ? `(${parent.email})` : '(Chưa có SĐT)'}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Mentor */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                              MT
                            </span>
                            <span className="font-medium text-slate-700">
                              {mentor?.full_name ?? 'Chưa rõ Mentor'}
                            </span>
                            {mentor?.phone ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopyPhone(`mt-${b.id}`, mentor.phone!)
                                }
                                title="Bấm để sao chép SĐT Mentor"
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-800 font-mono text-[11px] transition-colors"
                              >
                                <Phone className="w-3 h-3 shrink-0" />
                                <span>{mentor.phone}</span>
                                {copiedPhoneKey === `mt-${b.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 opacity-60" />
                                )}
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">(Chưa có SĐT)</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <p className="font-mono font-bold tabular-nums text-slate-900">
                          {formatVND(b.final_price)}
                        </p>
                        <p className="text-xs text-slate-500">
                          {b.payment_method === 'PACKAGE'
                            ? 'Lượt gói học'
                            : b.payment_method === 'WALLET'
                              ? 'Ví nội bộ'
                              : DISCOUNT_LABELS[b.discount_type ?? 'NONE'] ?? 'Mua lẻ'}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p
                          className={`text-xs font-semibold ${
                            isPendingPayment
                              ? 'text-amber-700'
                              : b.status === 'CONFIRMED' || b.status === 'COMPLETED'
                              ? 'text-emerald-700'
                              : b.status === 'REJECTED_OR_EXPIRED' || b.status === 'CANCELLED'
                              ? 'text-red-700'
                              : 'text-sky-700'
                          }`}
                        >
                          {STATUS_LABELS[b.status] ?? b.status}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isPendingPayment ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmPaymentEdgeFn(b)}
                              className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CreditCard className="w-3.5 h-3.5" />
                              )}
                              <span>Xác nhận đã nhận tiền QR</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openManualModal(b)}
                              className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap"
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              <span>Khớp thủ công</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setCancelTargetBooking(b);
                                setCancelReasonInput('Quá hạn 24h chưa chuyển khoản QR');
                              }}
                              className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-semibold whitespace-nowrap"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Hủy đơn</span>
                            </button>
                          </div>
                        ) : b.status === 'CONFIRMED' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setCompleteTargetBooking(b)}
                              className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Hoàn thành</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setCancelTargetBooking(b);
                                setCancelReasonInput('');
                              }}
                              className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-semibold whitespace-nowrap"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Hủy đơn</span>
                            </button>
                          </div>
                        ) : b.status === 'PENDING_MENTOR' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelTargetBooking(b);
                              setCancelReasonInput('');
                            }}
                            className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-semibold whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Hủy đơn</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Đang hiển thị{' '}
                <strong className="text-slate-900">{filteredBookings.length}</strong> /{' '}
                <strong className="text-slate-900">{totalBookingsCount}</strong>{' '}
                {debouncedQuery
                  ? `đơn khớp từ khóa "${debouncedQuery}" trên toàn hệ thống`
                  : 'đơn đặt lịch'}
              </span>
              {hasMoreBookings && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() =>
                    void loadBookings({
                      append: true,
                      offset: bookings.length,
                      statusOverride: statusFilter,
                      searchOverride: debouncedQuery,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Tải thêm đơn ({Math.max(0, totalBookingsCount - bookings.length)} còn lại)</span>
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* HỘP THOẠI KHỚP THỦ CÔNG GIAO DỊCH QR */}
      {manualBooking && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-match-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSubmitManualMatch}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 id="manual-match-title" className="text-base font-bold text-slate-900">
                  Khớp thủ công giao dịch QR · {manualBooking.booking_code}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dùng khi học sinh chuyển sai số tiền hoặc ghi thiếu/sai mã nội dung chuyển khoản.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualBooking(null)}
                aria-label="Đóng hộp thoại"
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5 tabular-nums">
              <p className="text-slate-600">
                Học sinh:{' '}
                <strong className="text-slate-900">
                  {userContactMap.get(manualBooking.student_id)?.full_name ?? 'Chưa rõ'}
                </strong>
                {userContactMap.get(manualBooking.student_id)?.phone && (
                  <>
                    {' · '}
                    <span className="font-mono font-semibold text-sky-700">
                      {userContactMap.get(manualBooking.student_id)?.phone}
                    </span>
                  </>
                )}
              </p>
              <p className="text-slate-600">
                Mentor:{' '}
                <strong className="text-slate-900">
                  {userContactMap.get(manualBooking.mentor_id)?.full_name ?? 'Chưa rõ'}
                </strong>
                {userContactMap.get(manualBooking.mentor_id)?.phone && (
                  <>
                    {' · '}
                    <span className="font-mono font-semibold text-emerald-700">
                      {userContactMap.get(manualBooking.mentor_id)?.phone}
                    </span>
                  </>
                )}
              </p>
              <p className="text-slate-600">
                Số tiền hệ thống yêu cầu:{' '}
                <strong className="font-mono text-sm text-slate-900">
                  {formatVND(manualBooking.final_price)}
                </strong>
              </p>
              <p className="text-slate-600">
                Lịch học: <strong className="font-mono">{manualBooking.booking_date}</strong> (
                {manualBooking.start_time.slice(0, 5)}–{manualBooking.end_time.slice(0, 5)})
              </p>
            </div>

            <div>
              <label
                htmlFor="manual-amount"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Số tiền thực nhận trên sao kê (VND) <span className="text-red-600">*</span>
              </label>
              <input
                id="manual-amount"
                type="number"
                required
                min={0}
                step={1000}
                value={actualAmount}
                onChange={(e) => setActualAmount(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
              />
              {Number(actualAmount) !== manualBooking.final_price && (
                <p className="mt-1 text-xs font-medium text-amber-800 tabular-nums">
                  Chênh lệch:{' '}
                  {Number(actualAmount) - manualBooking.final_price > 0
                    ? `Dư +${formatVND(Number(actualAmount) - manualBooking.final_price)}`
                    : `Thiếu ${formatVND(Math.abs(Number(actualAmount) - manualBooking.final_price))}`}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="manual-ref"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Mã giao dịch ngân hàng / Nội dung thực chuyển <span className="text-red-600">*</span>
              </label>
              <input
                id="manual-ref"
                type="text"
                required
                value={bankReference}
                onChange={(e) => setBankReference(e.target.value)}
                placeholder="VD: FT2634500192 - NGUYEN VAN A chuyen tien hoc"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>

            <div>
              <label
                htmlFor="manual-note"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Ghi chú đối soát của Admin
              </label>
              <textarea
                id="manual-note"
                rows={2}
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                placeholder="VD: Đã liên hệ phụ huynh xác nhận giao dịch chuyển nhầm nội dung..."
                className="w-full p-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            {Number(actualAmount) > manualBooking.final_price && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-emerald-200 bg-emerald-50/70 text-xs text-emerald-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={adjustWalletDiff}
                  onChange={(e) => setAdjustWalletDiff(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded text-emerald-600"
                />
                <span>
                  Tự động cộng phần tiền chuyển dư (
                  <strong className="font-mono">
                    +{formatVND(Number(actualAmount) - manualBooking.final_price)}
                  </strong>
                  ) vào Ví học phí của học sinh.
                </span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setManualBooking(null)}
                className="min-h-10 px-4 py-2 rounded-lg border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingManual}
                className="inline-flex items-center gap-2 min-h-10 px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold"
              >
                {savingManual ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>Xác nhận khớp thủ công</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* HỘP THOẠI XÁC NHẬN HOÀN THÀNH BUỔI HỌC (COMPLETED) */}
      {completeTargetBooking && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-complete-booking-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !completingBooking && setCompleteTargetBooking(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-emerald-700">Xác nhận hoàn thành buổi học</p>
                <h3
                  id="admin-complete-booking-title"
                  className="text-base font-bold text-slate-900 mt-0.5"
                >
                  Hoàn thành đơn {completeTargetBooking.booking_code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !completingBooking && setCompleteTargetBooking(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              <p className="font-bold text-slate-900">
                {(Array.isArray(completeTargetBooking.lesson)
                  ? completeTargetBooking.lesson[0]?.title
                  : completeTargetBooking.lesson?.title) ?? 'Buổi học 1-1'}
              </p>
              <p className="font-mono text-slate-600">
                {completeTargetBooking.booking_date} ·{' '}
                {completeTargetBooking.start_time.slice(0, 5)}–
                {completeTargetBooking.end_time.slice(0, 5)}
              </p>
              <p>
                Học sinh:{' '}
                <strong>
                  {userContactMap.get(completeTargetBooking.student_id)?.full_name ?? '—'}
                </strong>{' '}
                · Mentor:{' '}
                <strong>
                  {userContactMap.get(completeTargetBooking.mentor_id)?.full_name ?? '—'}
                </strong>
              </p>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Sau khi chuyển sang <strong>Hoàn thành</strong>, buổi học sẽ tự động được tính vào
              bảng kê thù lao 30.000đ/buổi của Mentor và học sinh/phụ huynh có thể gửi đánh giá 1–5
              sao.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={completingBooking}
                onClick={() => setCompleteTargetBooking(null)}
                className="min-h-10 px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={completingBooking}
                onClick={() => void handleConfirmCompleteBooking()}
                className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {completingBooking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Xác nhận hoàn thành</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HỘP THOẠI ADMIN HỦY ĐƠN ĐẶT LỊCH */}
      {cancelTargetBooking && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-cancel-booking-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !cancellingBooking && setCancelTargetBooking(null)}
        >
          <form
            onSubmit={handleConfirmCancelBooking}
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-red-700">Hủy đơn đặt lịch</p>
                <h3
                  id="admin-cancel-booking-title"
                  className="text-base font-bold text-slate-900 mt-0.5"
                >
                  Hủy đơn {cancelTargetBooking.booking_code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !cancellingBooking && setCancelTargetBooking(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              <p className="font-bold text-slate-900">
                {(Array.isArray(cancelTargetBooking.lesson)
                  ? cancelTargetBooking.lesson[0]?.title
                  : cancelTargetBooking.lesson?.title) ?? 'Buổi học 1-1'}
              </p>
              <p>
                Trạng thái hiện tại:{' '}
                <strong>{STATUS_LABELS[cancelTargetBooking.status] ?? cancelTargetBooking.status}</strong>
                {' · '}
                {cancelTargetBooking.payment_method === 'PACKAGE'
                  ? 'Thanh toán bằng Gói học (sẽ tự động hoàn lại 1 lượt)'
                  : cancelTargetBooking.payment_method === 'WALLET'
                    ? `Thanh toán bằng Ví nội bộ (sẽ tự động hoàn lại ${formatVND(cancelTargetBooking.final_price)} vào ví)`
                    : cancelTargetBooking.status === 'PENDING_MENTOR' ||
                        cancelTargetBooking.status === 'CONFIRMED'
                      ? `Đã duyệt QR (${formatVND(cancelTargetBooking.final_price)} — sẽ tự động hoàn vào Ví nội bộ)`
                      : `Chờ duyệt QR (${formatVND(cancelTargetBooking.final_price)} — chưa thu tiền)`}
                {cancelTargetBooking.discount_type === 'COINS_100'
                  ? ' · Hoàn lại xu đã đổi'
                  : cancelTargetBooking.discount_type === 'VOUCHER'
                    ? ' · Khôi phục lượt Voucher'
                    : ''}
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="admin-cancel-reason"
                className="block text-xs font-semibold text-slate-700"
              >
                Lý do hủy đơn
              </label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Quá hạn 24h chưa chuyển khoản QR',
                  'Học sinh đặt nhầm lịch',
                  'Phụ huynh yêu cầu hủy',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCancelReasonInput(preset)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <textarea
                id="admin-cancel-reason"
                rows={2}
                value={cancelReasonInput}
                onChange={(e) => setCancelReasonInput(e.target.value)}
                placeholder="Nhập lý do hủy đơn để lưu lịch sử..."
                className="w-full p-2.5 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-sky-600"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={cancellingBooking}
                onClick={() => setCancelTargetBooking(null)}
                className="min-h-10 px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={cancellingBooking}
                className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {cancellingBooking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <XCircle className="w-3.5 h-3.5" />
                )}
                <span>Xác nhận hủy đơn</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
