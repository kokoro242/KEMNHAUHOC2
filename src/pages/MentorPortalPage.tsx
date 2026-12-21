import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  BookOpen,
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  Inbox,
  Loader2,
  Lock,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { insertPendingGuardianLink } from '../lib/guardianConsent';
import { completeBooking, mentorRejectBooking } from '../lib/packageOrders';
import { useSiteSettings } from '../lib/siteSettings';
import { extractSupabaseError, supabase } from '../lib/supabase';
import { calculateAge, formatVND, isUnder18Date } from '../lib/utils';
import { formatCountdown } from '../lib/vietqr';

type MentorTab = 'inbox' | 'schedule' | 'profile';

interface MentorProfileRow {
  user_id: string;
  school_or_org: string;
  is_under_18: boolean;
  achievements: string | null;
  bio: string | null;
  preferred_platform: 'ZOOM' | 'GOOGLE_MEET' | 'BOTH';
  default_meeting_url: string | null;
  max_sessions_per_day: number;
  payout_rate_per_session: number;
  bank_name: string | null;
  bank_account_no: string | null;
  bank_account_holder: string | null;
  rating_avg: number;
  total_completed: number;
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
}

interface AvailabilityRow {
  id: string;
  day_of_week: number | null;
  specific_date: string | null;
  start_time: string;
  end_time: string;
  is_recurring: boolean;
  is_available: boolean;
}

interface MentorBookingRow {
  id: string;
  booking_code: string;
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
  mentor_deadline_at: string | null;
  meeting_url: string | null;
  lesson_id?: string | null;
  student_id?: string | null;
  payment_method?: string | null;
  user_package_id?: string | null;
  final_price?: number | null;
  discount_type?: string | null;
  lesson: { title: string; subject?: { name: string } | { name: string }[] | null; grade?: { name: string } | { name: string }[] | null }
    | { title: string; subject?: { name: string } | { name: string }[] | null; grade?: { name: string } | { name: string }[] | null }[]
    | null;
}

interface LessonOption {
  id: string;
  title: string;
  subject_id: number;
  grade_id: number;
  subject: { id: number; name: string } | { id: number; name: string }[] | null;
  grade: { id: number; grade_number: number; name: string } | { id: number; grade_number: number; name: string }[] | null;
}

interface PayoutRow {
  id: string;
  payout_month: string;
  completed_sessions: number;
  rate_per_session: number;
  total_amount: number;
  status: 'DRAFT' | 'CONFIRMED' | 'PAID';
  transfer_reference: string | null;
  paid_at: string | null;
}

const WEEKDAYS = [
  { value: 1, label: 'Thứ 2' },
  { value: 2, label: 'Thứ 3' },
  { value: 3, label: 'Thứ 4' },
  { value: 4, label: 'Thứ 5' },
  { value: 5, label: 'Thứ 6' },
  { value: 6, label: 'Thứ 7' },
  { value: 0, label: 'Chủ nhật' },
];

const APPROVAL_LABELS: Record<MentorProfileRow['approval_status'], string> = {
  PENDING: 'Chờ Admin kích hoạt',
  APPROVED: 'Đang hoạt động',
  REJECTED: 'Hồ sơ bị từ chối',
  SUSPENDED: 'Đã dừng hoạt động',
};

const PAYOUT_LABELS: Record<PayoutRow['status'], string> = {
  DRAFT: 'Đang tổng hợp',
  CONFIRMED: 'Đã chốt bảng kê',
  PAID: 'Đã chuyển khoản',
};

const ACTIVE_DAILY_STATUSES = new Set([
  'PENDING_PAYMENT',
  'PENDING_MENTOR',
  'CONFIRMED',
  'COMPLETED',
]);

function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getTabFromPathname(pathname: string): MentorTab {
  if (pathname.startsWith('/mentor/profile')) return 'profile';
  if (pathname.startsWith('/mentor/schedule')) return 'schedule';
  return 'inbox';
}

function getSingleRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

function toMinutesOfDay(timeStr: string | null | undefined): number | null {
  if (!timeStr) return null;
  const parts = timeStr.trim().split(':');
  if (parts.length < 2) return null;
  const hh = Number(parts[0]);
  const mm = Number(parts[1]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

function hasTimeSlotOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  const sA = toMinutesOfDay(startA);
  const eA = toMinutesOfDay(endA);
  const sB = toMinutesOfDay(startB);
  const eB = toMinutesOfDay(endB);
  if (sA === null || sB === null) {
    return startA.slice(0, 5) === startB.slice(0, 5);
  }
  const effectiveEndA = eA !== null && eA > sA ? eA : sA + 60;
  const effectiveEndB = eB !== null && eB > sB ? eB : sB + 60;
  return sA < effectiveEndB && sB < effectiveEndA;
}

function normalizeTimeHms(timeStr: string): string {
  const trimmed = timeStr.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`;
  if (/^\d{2}:\d{2}:\d{2}/.test(trimmed)) return trimmed.slice(0, 8);
  return '00:00:00';
}

function getBookingEndTimestampMs(
  bookingDate: string,
  startTime: string,
  endTime: string
): number | null {
  if (!bookingDate) return null;
  const startIso = `${bookingDate}T${normalizeTimeHms(startTime)}+07:00`;
  const endIso = `${bookingDate}T${normalizeTimeHms(endTime)}+07:00`;
  const startMs = new Date(startIso).getTime();
  let endMs = new Date(endIso).getTime();
  if (Number.isNaN(endMs)) {
    return Number.isNaN(startMs) ? null : startMs + 60 * 60 * 1000;
  }
  if (!Number.isNaN(startMs) && endMs <= startMs) {
    endMs = startMs + 60 * 60 * 1000;
  }
  return endMs;
}

export function MentorPortalPage() {
  const { authUser, profile, refreshProfile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const guardianSyncAttemptedRef = useRef(false);

  const activeTab = getTabFromPathname(location.pathname);

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [mentorProfile, setMentorProfile] = useState<MentorProfileRow | null>(null);
  const [hasVerifiedConsent, setHasVerifiedConsent] = useState(false);
  const [bookings, setBookings] = useState<MentorBookingRow[]>([]);
  const [availabilities, setAvailabilities] = useState<AvailabilityRow[]>([]);
  const [allLessons, setAllLessons] = useState<LessonOption[]>([]);
  const [selectedLessonIds, setSelectedLessonIds] = useState<Set<string>>(new Set());
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);

  // Avatar upload states
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);

  // Profile form fields
  const [schoolOrOrg, setSchoolOrOrg] = useState('');
  const [achievements, setAchievements] = useState('');
  const [bio, setBio] = useState('');
  const [preferredPlatform, setPreferredPlatform] = useState<'ZOOM' | 'GOOGLE_MEET' | 'BOTH'>(
    'GOOGLE_MEET'
  );
  const [defaultMeetingUrl, setDefaultMeetingUrl] = useState('');
  const [maxPerDay, setMaxPerDay] = useState(4);
  const [bankName, setBankName] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [bankAccountHolder, setBankAccountHolder] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Lesson filter (Grades 10-12 & Subject)
  const [gradeFilter, setGradeFilter] = useState<number | 'ALL'>('ALL');
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');

  // Availability slot form
  const [newDayOfWeek, setNewDayOfWeek] = useState(1);
  const [newStartTime, setNewStartTime] = useState('19:00');
  const [newEndTime, setNewEndTime] = useState('22:00');
  const [addingSlot, setAddingSlot] = useState(false);

  // Booking response states (Accept / Reject / Complete on web)
  const [respondingBookingId, setRespondingBookingId] = useState<string | null>(null);
  const [rejectingBookingId, setRejectingBookingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [completingBookingModal, setCompletingBookingModal] = useState<MentorBookingRow | null>(null);
  const [markingComplete, setMarkingComplete] = useState(false);
  const [payoutMonthFilter, setPayoutMonthFilter] = useState<string>('ALL');

  const dob = profile?.date_of_birth ?? '';
  const age = calculateAge(dob);
  const under18 = mentorProfile?.is_under_18 ?? isUnder18Date(dob);
  const approvalStatus = mentorProfile?.approval_status ?? 'PENDING';
  const isMentorApproved = approvalStatus === 'APPROVED';
  const isMentorSuspended = approvalStatus === 'SUSPENDED';
  const isMentorRejected = approvalStatus === 'REJECTED';
  const canAcceptClasses = isMentorApproved && (!under18 || hasVerifiedConsent);

  const todayIso = toLocalIsoDate(new Date());
  const maxAllowedPerDay = Math.min(4, Math.max(1, mentorProfile?.max_sessions_per_day ?? 4));

  // Realtime 1-second tick for 24h PENDING_MENTOR countdowns
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setAvatarLoadError(false);
  }, [profile?.avatar_url]);

  const loadMentorData = useCallback(async () => {
    if (!supabase || !profile) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const [mpRes, glResPrimary, bkRes, avRes, lessonsRes, mlRes, payRes] = await Promise.all([
      supabase.from('mentor_profiles').select('*').eq('user_id', profile.id).maybeSingle(),
      supabase
        .from('guardian_links')
        .select('id, status, legal_consent_confirmed')
        .eq('mentor_id', profile.id),
      supabase
        .from('bookings')
        .select(
          'id, booking_code, booking_date, start_time, end_time, status, mentor_deadline_at, meeting_url, lesson_id, student_id, payment_method, user_package_id, final_price, discount_type, lesson:lessons(title, subject:subjects(name), grade:grades(name))'
        )
        .eq('mentor_id', profile.id)
        .order('booking_date', { ascending: false })
        .order('start_time', { ascending: false })
        .limit(60),
      supabase
        .from('mentor_availabilities')
        .select('id, day_of_week, specific_date, start_time, end_time, is_recurring, is_available')
        .eq('mentor_id', profile.id)
        .order('day_of_week', { ascending: true })
        .order('start_time', { ascending: true }),
      supabase
        .from('lessons')
        .select(
          'id, title, subject_id, grade_id, subject:subjects(id, name), grade:grades(id, grade_number, name)'
        )
        .eq('is_active', true)
        .order('title', { ascending: true }),
      supabase
        .from('mentor_lessons')
        .select('lesson_id')
        .eq('mentor_id', profile.id)
        .eq('is_active', true),
      supabase
        .from('mentor_payouts')
        .select(
          'id, payout_month, completed_sessions, rate_per_session, total_amount, status, transfer_reference, paid_at'
        )
        .eq('mentor_id', profile.id)
        .order('payout_month', { ascending: false }),
    ]);

    if (mpRes.data) {
      const mp = mpRes.data as MentorProfileRow;
      setMentorProfile(mp);
      setSchoolOrOrg(mp.school_or_org);
      setAchievements(mp.achievements ?? '');
      setBio(mp.bio ?? '');
      setPreferredPlatform(mp.preferred_platform);
      setDefaultMeetingUrl(mp.default_meeting_url ?? '');
      setMaxPerDay(mp.max_sessions_per_day);
      setBankName(mp.bank_name ?? '');
      setBankAccountNo(mp.bank_account_no ?? '');
      setBankAccountHolder(mp.bank_account_holder ?? '');
    }

    let guardianRows = (glResPrimary.data as Array<{
      id: string;
      status: string;
      legal_consent_confirmed?: boolean;
    }> | null) ?? [];

    if (
      glResPrimary.error &&
      (glResPrimary.error.code === '42703' ||
        glResPrimary.error.code === 'PGRST204' ||
        glResPrimary.error.message.toLowerCase().includes('mentor_id'))
    ) {
      const legacyGl = await supabase
        .from('guardian_links')
        .select('id, status, legal_consent_confirmed')
        .eq('ward_id', profile.id);
      if (legacyGl.data) {
        guardianRows = legacyGl.data as Array<{
          id: string;
          status: string;
          legal_consent_confirmed?: boolean;
        }>;
      }
    }

    const verified = guardianRows.some((g) => g.status === 'VERIFIED');
    setHasVerifiedConsent(verified);

    // Nếu Mentor (<18 hoặc >=18 tuổi có nhập liên hệ dự phòng) đăng ký khi bật Confirm Email nên chưa kịp ghi guardian_links, tự đồng bộ ngay khi vào Cổng Mentor
    if (
      guardianRows.length === 0 &&
      !guardianSyncAttemptedRef.current &&
      authUser?.user_metadata
    ) {
      const metaName = String(authUser.user_metadata.guardian_full_name ?? '').trim();
      const metaPhone = String(authUser.user_metadata.guardian_phone ?? '').trim();
      if (metaName || metaPhone) {
        guardianSyncAttemptedRef.current = true;
        await insertPendingGuardianLink({
          mentorId: profile.id,
          guardianFullName: metaName,
          guardianPhone: metaPhone,
        });
      }
    }

    if (bkRes.data) setBookings(bkRes.data as unknown as MentorBookingRow[]);
    if (avRes.data) setAvailabilities(avRes.data as AvailabilityRow[]);
    if (lessonsRes.data) setAllLessons(lessonsRes.data as unknown as LessonOption[]);
    if (mlRes.data) {
      setSelectedLessonIds(
        new Set((mlRes.data as Array<{ lesson_id: string }>).map((r) => r.lesson_id))
      );
    }
    if (payRes.data) setPayouts(payRes.data as PayoutRow[]);

    setLoading(false);
  }, [profile]);

  useEffect(() => {
    void loadMentorData();
  }, [loadMentorData]);

  // Count active sessions by date (for daily 4-session limit)
  const activeCountByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of bookings) {
      if (ACTIVE_DAILY_STATUSES.has(b.status)) {
        map.set(b.booking_date, (map.get(b.booking_date) ?? 0) + 1);
      }
    }
    return map;
  }, [bookings]);

  const todayActiveCount = activeCountByDate.get(todayIso) ?? 0;

  // Rolling 7-day daily limit breakdown
  const next7Days = useMemo(() => {
    const base = new Date();
    return Array.from({ length: 7 }, (_, index) => {
      const d = new Date(base);
      d.setDate(base.getDate() + index);
      const iso = toLocalIsoDate(d);
      const count = activeCountByDate.get(iso) ?? 0;
      const dowLabel = WEEKDAYS.find((w) => w.value === d.getDay())?.label ?? '';
      return {
        iso,
        shortDate: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
        dayLabel: index === 0 ? 'Hôm nay' : dowLabel,
        count,
        isFull: count >= maxAllowedPerDay,
      };
    });
  }, [activeCountByDate, maxAllowedPerDay]);

  // Only active high school Grades 10-12 lessons for Môn-Khối selection
  const highSchoolLessons = useMemo(() => {
    return allLessons.filter((lesson) => {
      const grade = getSingleRelation(lesson.grade);
      if (!grade) return true;
      return grade.grade_number >= 10 && grade.grade_number <= 12;
    });
  }, [allLessons]);

  const availableSubjects = useMemo(() => {
    const map = new Map<string, string>();
    for (const lesson of highSchoolLessons) {
      const subj = getSingleRelation(lesson.subject);
      if (subj) map.set(String(subj.id), subj.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [highSchoolLessons]);

  const filteredLessons = useMemo(() => {
    return highSchoolLessons.filter((lesson) => {
      const grade = getSingleRelation(lesson.grade);
      const subj = getSingleRelation(lesson.subject);
      if (gradeFilter !== 'ALL' && grade?.grade_number !== gradeFilter) return false;
      if (subjectFilter !== 'ALL' && String(subj?.id ?? '') !== subjectFilter) return false;
      return true;
    });
  }, [highSchoolLessons, gradeFilter, subjectFilter]);

  const pendingBookings = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'PENDING_MENTOR')
        .sort((a, b) => a.booking_date.localeCompare(b.booking_date)),
    [bookings]
  );

  const confirmedBookings = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'CONFIRMED')
        .sort((a, b) => `${a.booking_date}${a.start_time}`.localeCompare(`${b.booking_date}${b.start_time}`)),
    [bookings]
  );

  const currentMonthPrefix = todayIso.slice(0, 7);
  const completedThisMonthCount = useMemo(
    () =>
      bookings.filter(
        (b) => b.status === 'COMPLETED' && b.booking_date.startsWith(currentMonthPrefix)
      ).length,
    [bookings, currentMonthPrefix]
  );

  const ratePerSession = mentorProfile?.payout_rate_per_session ?? 30000;
  const estimatedIncomeThisMonth = completedThisMonthCount * ratePerSession;

  const filteredPayouts = useMemo(() => {
    if (payoutMonthFilter === 'ALL') return payouts;
    return payouts.filter((p) => p.payout_month.startsWith(payoutMonthFilter));
  }, [payouts, payoutMonthFilter]);

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !supabase || !profile) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFeedback({
        type: 'error',
        text: 'Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WebP.',
      });
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setFeedback({
        type: 'error',
        text: 'Dung lượng ảnh đại diện không được vượt quá 2MB.',
      });
      return;
    }

    setUploadingAvatar(true);
    setFeedback(null);

    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const filePath = `${profile.id}/avatar-${Date.now()}.${ext}`;

    const { error: uploadError } = await supabase.storage.from('avatars').upload(filePath, file, {
      cacheControl: '3600',
      upsert: true,
    });

    if (uploadError) {
      setUploadingAvatar(false);
      setFeedback({
        type: 'error',
        text: `Không thể tải ảnh lên bucket avatars: ${extractSupabaseError('storage.avatars', uploadError).message}`,
      });
      return;
    }

    const { data: publicUrlData } = supabase.storage.from('avatars').getPublicUrl(filePath);
    const publicUrl = publicUrlData.publicUrl;

    const { error: updateUserError } = await supabase
      .from('users')
      .update({ avatar_url: publicUrl })
      .eq('id', profile.id);

    setUploadingAvatar(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    if (updateUserError) {
      setFeedback({
        type: 'error',
        text: `Đã tải ảnh lên Storage nhưng chưa lưu được vào hồ sơ: ${extractSupabaseError('users', updateUserError).message}`,
      });
      return;
    }

    await refreshProfile();
    setFeedback({ type: 'success', text: 'Đã cập nhật ảnh đại diện thành công.' });
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !profile) return;
    if (!schoolOrOrg.trim()) {
      setFeedback({ type: 'error', text: 'Vui lòng nhập tên Trường THPT hoặc Đại học.' });
      return;
    }

    setSavingProfile(true);
    setFeedback(null);

    const payload = {
      user_id: profile.id,
      school_or_org: schoolOrOrg.trim(),
      is_under_18: isUnder18Date(profile.date_of_birth ?? ''),
      achievements: achievements.trim() || null,
      bio: bio.trim() || null,
      preferred_platform: preferredPlatform,
      default_meeting_url: defaultMeetingUrl.trim() || null,
      max_sessions_per_day: Math.min(4, Math.max(1, maxPerDay)),
      bank_name: bankName.trim() || null,
      bank_account_no: bankAccountNo.trim() || null,
      bank_account_holder: bankAccountHolder.trim() || null,
    };

    const { error } = mentorProfile
      ? await supabase.from('mentor_profiles').update(payload).eq('user_id', profile.id)
      : await supabase.from('mentor_profiles').insert({ ...payload, approval_status: 'PENDING' });

    setSavingProfile(false);

    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('mentor_profiles', error).message });
      return;
    }

    setFeedback({ type: 'success', text: 'Đã lưu hồ sơ Mentor và thông tin chuyên môn thành công.' });
    void loadMentorData();
  };

  const handleToggleLesson = async (lessonId: string) => {
    if (!supabase || !profile) return;
    if (!mentorProfile) {
      setFeedback({
        type: 'error',
        text: 'Hãy bấm "Lưu hồ sơ Mentor" trước khi đăng ký danh sách Môn–Khối giảng dạy.',
      });
      return;
    }

    const exists = selectedLessonIds.has(lessonId);
    setFeedback(null);

    if (exists) {
      const { error } = await supabase
        .from('mentor_lessons')
        .delete()
        .eq('mentor_id', profile.id)
        .eq('lesson_id', lessonId);
      if (error) {
        setFeedback({ type: 'error', text: extractSupabaseError('mentor_lessons', error).message });
        return;
      }
      setSelectedLessonIds((prev) => {
        const next = new Set(prev);
        next.delete(lessonId);
        return next;
      });
    } else {
      const { error } = await supabase
        .from('mentor_lessons')
        .upsert(
          { mentor_id: profile.id, lesson_id: lessonId, is_active: true },
          { onConflict: 'mentor_id,lesson_id' }
        );
      if (error) {
        setFeedback({ type: 'error', text: extractSupabaseError('mentor_lessons', error).message });
        return;
      }
      setSelectedLessonIds((prev) => new Set(prev).add(lessonId));
    }
  };

  const handleAddAvailability = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !profile) return;
    if (!mentorProfile) {
      setFeedback({
        type: 'error',
        text: 'Vui lòng hoàn thiện và lưu Hồ sơ Mentor trước khi mở lịch rảnh hàng tuần.',
      });
      return;
    }
    if (newEndTime <= newStartTime) {
      setFeedback({ type: 'error', text: 'Giờ kết thúc phải lớn hơn giờ bắt đầu.' });
      return;
    }

    setAddingSlot(true);
    setFeedback(null);

    const { error } = await supabase.from('mentor_availabilities').insert({
      mentor_id: profile.id,
      day_of_week: newDayOfWeek,
      start_time: `${newStartTime}:00`,
      end_time: `${newEndTime}:00`,
      is_recurring: true,
      is_available: true,
    });

    setAddingSlot(false);
    if (error) {
      setFeedback({
        type: 'error',
        text: extractSupabaseError('mentor_availabilities', error).message,
      });
      return;
    }

    setFeedback({ type: 'success', text: 'Đã thêm khung giờ rảnh lặp lại hàng tuần.' });
    void loadMentorData();
  };

  const handleToggleAvailability = async (slot: AvailabilityRow) => {
    if (!supabase) return;
    const nextValue = !slot.is_available;
    const { error } = await supabase
      .from('mentor_availabilities')
      .update({ is_available: nextValue })
      .eq('id', slot.id);
    if (error) {
      setFeedback({
        type: 'error',
        text: extractSupabaseError('mentor_availabilities', error).message,
      });
      return;
    }
    setAvailabilities((prev) =>
      prev.map((item) => (item.id === slot.id ? { ...item, is_available: nextValue } : item))
    );
  };

  const handleDeleteAvailability = async (slotId: string) => {
    if (!supabase) return;
    const { error } = await supabase.from('mentor_availabilities').delete().eq('id', slotId);
    if (error) {
      setFeedback({
        type: 'error',
        text: extractSupabaseError('mentor_availabilities', error).message,
      });
      return;
    }
    setAvailabilities((prev) => prev.filter((item) => item.id !== slotId));
  };

  const handleUpdateDailyCap = async (nextCap: number) => {
    if (!supabase || !profile || !mentorProfile) {
      setFeedback({
        type: 'error',
        text: 'Vui lòng lưu Hồ sơ Mentor ở tab Hồ sơ & Chuyên môn trước.',
      });
      return;
    }
    const safeCap = Math.min(4, Math.max(1, nextCap));
    const { error } = await supabase
      .from('mentor_profiles')
      .update({ max_sessions_per_day: safeCap })
      .eq('user_id', profile.id);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('mentor_profiles', error).message });
      return;
    }
    setMaxPerDay(safeCap);
    setMentorProfile((prev) => (prev ? { ...prev, max_sessions_per_day: safeCap } : prev));
    setFeedback({
      type: 'success',
      text: `Đã cập nhật giới hạn tối đa ${safeCap} buổi/ngày.`,
    });
  };

  const handleAcceptBooking = async (booking: MentorBookingRow) => {
    if (!supabase || !profile) return;

    if (!canAcceptClasses) {
      const blockReason = isMentorSuspended
        ? 'Tài khoản Mentor của bạn đang bị Admin dừng hoạt động nên không thể nhận lớp.'
        : isMentorRejected
          ? 'Hồ sơ Mentor chưa được phê duyệt nên không thể nhận lớp.'
          : under18 && !hasVerifiedConsent
            ? 'Bạn chưa có xác nhận đồng thuận từ Phụ huynh và kích hoạt từ Admin nên chưa thể nhận lớp.'
            : 'Tài khoản Mentor đang chờ Admin kích hoạt. Sau khi Admin kích hoạt, bạn mới có thể nhận lớp.';
      setFeedback({ type: 'error', text: blockReason });
      return;
    }

    if (booking.mentor_deadline_at && new Date(booking.mentor_deadline_at).getTime() <= Date.now()) {
      setFeedback({
        type: 'error',
        text: `Đơn ${booking.booking_code} đã quá thời hạn phản hồi 24 giờ.`,
      });
      return;
    }

    setRespondingBookingId(booking.id);
    setFeedback(null);

    // Kiểm tra trực tiếp trên CSDL toàn bộ buổi đã nhận/hoàn thành trong ngày này (không phụ thuộc giới hạn 60 đơn trên trình duyệt)
    const { data: sameDayRows, error: sameDayErr } = await supabase
      .from('bookings')
      .select('id, booking_code, start_time, end_time, status')
      .eq('mentor_id', profile.id)
      .eq('booking_date', booking.booking_date)
      .in('status', ['CONFIRMED', 'COMPLETED'])
      .neq('id', booking.id);

    if (sameDayErr) {
      setRespondingBookingId(null);
      setFeedback({
        type: 'error',
        text: `Không thể kiểm tra lịch trùng trong ngày ${booking.booking_date}: ${extractSupabaseError('bookings', sameDayErr).message}`,
      });
      return;
    }

    const existingSameDay =
      (sameDayRows as Array<{
        id: string;
        booking_code: string;
        start_time: string;
        end_time: string;
        status: string;
      }> | null) ?? [];

    // 1. Chặn vượt giới hạn tối đa buổi/ngày
    if (existingSameDay.length >= maxAllowedPerDay) {
      setRespondingBookingId(null);
      setFeedback({
        type: 'error',
        text: `Ngày ${booking.booking_date} bạn đã đủ giới hạn ${maxAllowedPerDay}/${maxAllowedPerDay} buổi (Kín lịch). Không thể nhận thêm.`,
      });
      return;
    }

    // 2. Chặn nhận 2 buổi trùng khung giờ
    const overlapping = existingSameDay.find((other) =>
      hasTimeSlotOverlap(booking.start_time, booking.end_time, other.start_time, other.end_time)
    );
    if (overlapping) {
      setRespondingBookingId(null);
      setFeedback({
        type: 'error',
        text: `Khung giờ ${booking.start_time.slice(0, 5)}–${booking.end_time.slice(0, 5)} ngày ${booking.booking_date} bị trùng với buổi học ${overlapping.booking_code} (${overlapping.start_time.slice(0, 5)}–${overlapping.end_time.slice(0, 5)}) bạn đã nhận.`,
      });
      return;
    }

    const meetingUrl = booking.meeting_url || mentorProfile?.default_meeting_url || null;
    const meetingPlatform =
      mentorProfile?.preferred_platform === 'ZOOM' ? 'ZOOM' : 'GOOGLE_MEET';

    const { data: updatedRows, error } = await supabase
      .from('bookings')
      .update({
        status: 'CONFIRMED',
        responded_at: new Date().toISOString(),
        response_channel: 'WEB_PORTAL',
        meeting_url: meetingUrl,
        meeting_platform: meetingPlatform,
      })
      .eq('id', booking.id)
      .eq('mentor_id', profile.id)
      .eq('status', 'PENDING_MENTOR')
      .select('id');

    setRespondingBookingId(null);

    if (error) {
      setFeedback({
        type: 'error',
        text: `Không thể nhận buổi học ${booking.booking_code}: ${extractSupabaseError('bookings', error).message}`,
      });
      return;
    }

    if (!updatedRows || updatedRows.length === 0) {
      setFeedback({
        type: 'error',
        text: `Đơn ${booking.booking_code} đã thay đổi trạng thái hoặc bị hủy trước đó. Hệ thống đang tải lại danh sách mới nhất.`,
      });
      void loadMentorData();
      return;
    }

    setFeedback({
      type: 'success',
      text: `Đã xác nhận nhận buổi học ${booking.booking_code}. Lịch dạy đã chuyển sang danh sách Sắp dạy.`,
    });
    void loadMentorData();
  };

  const handleConfirmRejectBooking = async (booking: MentorBookingRow) => {
    if (!supabase || !profile) return;

    setRespondingBookingId(booking.id);
    setFeedback(null);

    const res = await mentorRejectBooking({
      bookingId: booking.id,
      mentorId: profile.id,
      reason: rejectReason,
      paymentMethod: booking.payment_method,
      userPackageId: booking.user_package_id,
      studentId: booking.student_id ?? undefined,
      finalPrice: booking.final_price ?? undefined,
      discountType: booking.discount_type ?? undefined,
      coinsToRefund: siteSettings.coinExchangeCoinsRequired,
    });

    setRespondingBookingId(null);
    setRejectingBookingId(null);
    setRejectReason('');

    if (!res.ok) {
      setFeedback({
        type: 'error',
        text: `Không thể từ chối đơn ${booking.booking_code}: ${res.error ?? 'Lỗi hệ thống'}`,
      });
      return;
    }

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
          ? `Đã từ chối yêu cầu ${booking.booking_code} và tự động hoàn lại ${refundParts.join(' + ')} cho học sinh.`
          : `Đã từ chối yêu cầu ${booking.booking_code}. Hệ thống đã giải phóng lịch dạy của bạn.`,
    });
    void loadMentorData();
  };

  const handleConfirmCompleteBooking = async () => {
    if (!completingBookingModal || !profile) return;

    const endMs = getBookingEndTimestampMs(
      completingBookingModal.booking_date,
      completingBookingModal.start_time,
      completingBookingModal.end_time
    );
    if (endMs !== null && Date.now() < endMs) {
      setFeedback({
        type: 'error',
        text: `Buổi học ${completingBookingModal.booking_code} chưa kết thúc (${completingBookingModal.booking_date} lúc ${completingBookingModal.end_time.slice(0, 5)}). Bạn chỉ có thể xác nhận hoàn thành sau khi kết thúc giờ học.`,
      });
      setCompletingBookingModal(null);
      return;
    }

    setMarkingComplete(true);
    setFeedback(null);

    const res = await completeBooking({
      bookingId: completingBookingModal.id,
      mentorId: profile.id,
      lessonId: completingBookingModal.lesson_id ?? null,
      bookingDate: completingBookingModal.booking_date,
      startTime: completingBookingModal.start_time,
      endTime: completingBookingModal.end_time,
      enforceEndedTime: true,
    });

    setMarkingComplete(false);

    if (!res.ok) {
      setFeedback({
        type: 'error',
        text: `Không thể đánh dấu hoàn thành đơn ${completingBookingModal.booking_code}: ${res.error ?? 'Lỗi hệ thống'}`,
      });
      return;
    }

    const doneCode = completingBookingModal.booking_code;
    setCompletingBookingModal(null);
    setFeedback({
      type: 'success',
      text: `Đã xác nhận hoàn thành buổi học ${doneCode}! Buổi học đã được cộng vào thống kê thù lao tháng và mở đánh giá cho học sinh.`,
    });
    void loadMentorData();
  };

  const initials = (profile?.full_name ?? 'M')
    .split(' ')
    .filter(Boolean)
    .slice(-2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-10 space-y-6">
      {/* Header + Daily 4-Session Progress */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="flex items-start gap-4">
          {profile?.avatar_url && !avatarLoadError ? (
            <img
              src={profile.avatar_url}
              alt={`Ảnh đại diện của Mentor ${profile.full_name}`}
              referrerPolicy="no-referrer"
              onError={() => setAvatarLoadError(true)}
              className="w-14 h-14 rounded-2xl object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-sky-100 text-sky-800 border border-sky-200 flex items-center justify-center font-bold text-lg shrink-0">
              {initials}
            </div>
          )}
          <div>
            <p className="text-xs font-semibold text-sky-700">Cổng thông tin Mentor</p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
              Xin chào, {profile?.full_name}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Trạng thái:{' '}
              <strong className="font-semibold text-slate-900">
                {mentorProfile ? APPROVAL_LABELS[mentorProfile.approval_status] : 'Chưa tạo hồ sơ'}
              </strong>
              {mentorProfile && (
                <span className="tabular-nums">
                  {' '}
                  · Đánh giá {Number(mentorProfile.rating_avg).toFixed(1)}/5 ·{' '}
                  {mentorProfile.total_completed} buổi hoàn thành
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Thanh tiến độ giới hạn 4 buổi/ngày hôm nay */}
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 min-w-[260px]">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-medium text-slate-600">Tiến độ hôm nay ({todayIso})</span>
            <span
              className={`font-mono font-bold tabular-nums ${
                todayActiveCount >= maxAllowedPerDay ? 'text-amber-700' : 'text-sky-700'
              }`}
            >
              {todayActiveCount}/{maxAllowedPerDay} buổi
              {todayActiveCount >= maxAllowedPerDay ? ' · Kín lịch' : ''}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full transition-all ${
                todayActiveCount >= maxAllowedPerDay ? 'bg-amber-500' : 'bg-sky-600'
              }`}
              style={{ width: `${Math.min(100, (todayActiveCount / maxAllowedPerDay) * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Biểu ngữ Trạng thái Kích hoạt Admin & Đồng thuận Phụ huynh */}
      {isMentorSuspended ? (
        <div
          role="alert"
          className="p-5 rounded-2xl border border-red-300 bg-red-50 text-red-950 flex items-start gap-3"
        >
          <Ban className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <p className="font-bold text-red-900">
              Tài khoản Mentor đang bị Admin dừng hoạt động
            </p>
            <p className="mt-1 text-red-900/90">
              Bạn hiện không thể nhận lớp mới và hồ sơ đã được ẩn khỏi danh sách đặt lịch cho đến
              khi Quản trị viên kích hoạt lại tài khoản.
            </p>
          </div>
        </div>
      ) : isMentorRejected ? (
        <div
          role="alert"
          className="p-5 rounded-2xl border border-red-300 bg-red-50 text-red-950 flex items-start gap-3"
        >
          <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <p className="font-bold text-red-900">Hồ sơ Mentor chưa được phê duyệt</p>
            <p className="mt-1 text-red-900/90">
              Vui lòng cập nhật đầy đủ thông tin ở mục Hồ sơ & Chuyên môn hoặc liên hệ Quản trị viên
              KEMNHAUHOC để được hỗ trợ kích hoạt.
            </p>
          </div>
        </div>
      ) : under18 && !hasVerifiedConsent ? (
        <div
          role="alert"
          className="p-5 rounded-2xl border border-amber-300 bg-amber-50 text-amber-950 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <p className="font-bold text-amber-950">
              Chờ phụ huynh xác nhận đồng thuận pháp lý ({age !== null ? `${age} tuổi` : 'dưới 18 tuổi'})
            </p>
            <p className="mt-1 text-amber-900">
              Tài khoản đang chờ phụ huynh xác nhận qua đường dẫn do Admin gửi. Sau khi phụ huynh xác
              nhận, bạn sẽ có thể nhận lớp.
            </p>
            <p className="mt-1 text-xs text-amber-800">
              Lưu ý: Sau khi phụ huynh xác nhận xong, Quản trị viên sẽ kiểm tra và bấm kích hoạt để
              mở quyền nhận lớp chính thức.
            </p>
          </div>
        </div>
      ) : !isMentorApproved ? (
        <div
          role="status"
          className="p-5 rounded-2xl border border-amber-300 bg-amber-50 text-amber-950 flex items-start gap-3"
        >
          <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <p className="font-bold text-amber-950">
              {under18 && hasVerifiedConsent
                ? 'Phụ huynh đã xác nhận — Đang chờ Admin kích hoạt tài khoản'
                : 'Tài khoản Mentor đang chờ Admin kích hoạt'}
            </p>
            <p className="mt-1 text-amber-900">
              {under18 && hasVerifiedConsent
                ? 'Đồng thuận của phụ huynh đã hợp lệ (VERIFIED). Tuy nhiên, bạn cần đợi Quản trị viên kích hoạt tài khoản thì mới có thể bắt đầu nhận lớp.'
                : 'Hãy hoàn thiện hồ sơ chuyên môn và chờ Quản trị viên kích hoạt tài khoản trước khi nhận lớp.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 flex items-center gap-2.5 text-sm">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            {under18
              ? 'Phụ huynh đã xác nhận đồng thuận (VERIFIED) và Admin đã kích hoạt — Tài khoản Mentor đang hoạt động, sẵn sàng nhận lớp.'
              : 'Admin đã kích hoạt tài khoản Mentor — Bạn đang hoạt động và có thể nhận lớp bình thường.'}
          </span>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-sm flex items-center gap-2.5 ${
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

      {/* 3 Main Sub-Route Tabs */}
      <nav
        aria-label="Điều hướng Cổng Mentor"
        className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit"
      >
        {[
          {
            id: 'inbox' as const,
            path: '/mentor/inbox',
            label: `Hộp thư Yêu cầu & Thu nhập (${pendingBookings.length})`,
            icon: Inbox,
          },
          {
            id: 'schedule' as const,
            path: '/mentor/schedule',
            label: 'Lịch rảnh & Giới hạn 4 buổi/ngày',
            icon: CalendarClock,
          },
          {
            id: 'profile' as const,
            path: '/mentor/profile',
            label: 'Hồ sơ & Chuyên môn',
            icon: UserCheck,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigate(tab.path)}
              className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-white text-sky-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
          <span className="text-sm">Đang tải dữ liệu Cổng Mentor...</span>
        </div>
      ) : (
        <>
          {/* TAB 1: HỘP THƯ YÊU CẦU & THU NHẬP */}
          {activeTab === 'inbox' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {/* Yêu cầu PENDING_MENTOR + Đếm ngược 24h + [Nhận] / [Từ chối] */}
                <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Yêu cầu chờ phản hồi ({pendingBookings.length})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Phản hồi trực tiếp trên web hoặc qua Email 1 chạm trong vòng 24 giờ kể từ lúc
                      Admin xác nhận thanh toán.
                    </p>
                  </div>

                  {pendingBookings.length === 0 ? (
                    <p className="py-10 text-center text-sm text-slate-500">
                      Hiện chưa có yêu cầu dạy kèm mới nào đang chờ bạn xác nhận.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {pendingBookings.map((b) => {
                        const lessonObj = getSingleRelation(b.lesson);
                        const subjObj = getSingleRelation(lessonObj?.subject);
                        const gradeObj = getSingleRelation(lessonObj?.grade);
                        const deadlineMs = b.mentor_deadline_at
                          ? new Date(b.mentor_deadline_at).getTime()
                          : null;
                        const remainingMs = deadlineMs ? Math.max(0, deadlineMs - nowMs) : null;
                        const isExpired = remainingMs !== null && remainingMs <= 0;
                        const isBusy = respondingBookingId === b.id;
                        const isRejectOpen = rejectingBookingId === b.id;
                        const conflictingConfirmed = confirmedBookings.find(
                          (c) =>
                            c.id !== b.id &&
                            c.booking_date === b.booking_date &&
                            hasTimeSlotOverlap(b.start_time, b.end_time, c.start_time, c.end_time)
                        );

                        return (
                          <div
                            key={b.id}
                            className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
                                  {b.booking_code} · {b.booking_date} ({b.start_time.slice(0, 5)}–
                                  {b.end_time.slice(0, 5)})
                                </p>
                                <p className="text-sm font-bold text-slate-900 mt-0.5">
                                  {lessonObj?.title ?? 'Buổi học kèm 1-1'}
                                </p>
                                {(subjObj || gradeObj) && (
                                  <p className="text-xs text-slate-500 mt-0.5">
                                    {[subjObj?.name, gradeObj?.name].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                              </div>

                              <div className="text-right">
                                <p className="text-xs text-slate-500">Hạn phản hồi 24h</p>
                                <p
                                  className={`font-mono text-sm font-bold tabular-nums flex items-center justify-end gap-1 ${
                                    isExpired ? 'text-red-700' : 'text-amber-800'
                                  }`}
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>
                                    {remainingMs !== null
                                      ? isExpired
                                        ? 'Đã hết hạn'
                                        : formatCountdown(remainingMs)
                                      : '24:00:00'}
                                  </span>
                                </p>
                              </div>
                            </div>

                            {conflictingConfirmed && (
                              <div className="p-2.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 flex items-start gap-2">
                                <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                                <span>
                                  Trùng khung giờ với buổi học{' '}
                                  <strong className="font-mono">
                                    {conflictingConfirmed.booking_code}
                                  </strong>{' '}
                                  ({conflictingConfirmed.start_time.slice(0, 5)}–
                                  {conflictingConfirmed.end_time.slice(0, 5)}) bạn đã nhận. Vui lòng
                                  từ chối để giải phóng lịch cho học sinh.
                                </span>
                              </div>
                            )}

                            {!isRejectOpen ? (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={
                                    isBusy ||
                                    isExpired ||
                                    !canAcceptClasses ||
                                    Boolean(conflictingConfirmed)
                                  }
                                  onClick={() => void handleAcceptBooking(b)}
                                  title={
                                    conflictingConfirmed
                                      ? `Trùng giờ với đơn ${conflictingConfirmed.booking_code} đã nhận`
                                      : !canAcceptClasses
                                        ? isMentorSuspended
                                          ? 'Tài khoản đang bị Admin dừng hoạt động'
                                          : 'Cần phụ huynh xác nhận (nếu <18t) và Admin kích hoạt để nhận lớp'
                                        : 'Nhận buổi học này'
                                  }
                                  className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors whitespace-nowrap"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : !canAcceptClasses || conflictingConfirmed ? (
                                    <Lock className="w-3.5 h-3.5" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {conflictingConfirmed
                                      ? 'Trùng khung giờ đã nhận'
                                      : !canAcceptClasses
                                        ? isMentorSuspended
                                          ? 'Đang bị dừng hoạt động'
                                          : 'Chờ Admin kích hoạt'
                                        : 'Nhận buổi học'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRejectingBookingId(b.id);
                                    setRejectReason('');
                                  }}
                                  className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-red-200 bg-white hover:bg-red-50 disabled:opacity-50 text-red-700 text-xs font-semibold transition-colors whitespace-nowrap"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>Từ chối</span>
                                </button>
                              </div>
                            ) : (
                              <div className="p-3 rounded-lg bg-white border border-red-200 space-y-2.5">
                                <label
                                  htmlFor={`reject-${b.id}`}
                                  className="block text-xs font-semibold text-slate-700"
                                >
                                  Lý do từ chối (tùy chọn)
                                </label>
                                <input
                                  id={`reject-${b.id}`}
                                  type="text"
                                  value={rejectReason}
                                  onChange={(e) => setRejectReason(e.target.value)}
                                  placeholder="VD: Trùng lịch thi đột xuất trên trường"
                                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleConfirmRejectBooking(b)}
                                    className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                                  >
                                    {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                    <span>Xác nhận từ chối</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRejectingBookingId(null)}
                                    className="min-h-9 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Lịch sắp dạy CONFIRMED + Nút [Vào lớp] */}
                <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Lịch sắp dạy đã xác nhận ({confirmedBookings.length})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Các buổi học đã khóa cứng slot kèm đường dẫn Zoom / Google Meet cố định.
                    </p>
                  </div>

                  {confirmedBookings.length === 0 ? (
                    <p className="py-10 text-center text-sm text-slate-500">
                      Chưa có buổi dạy nào sắp diễn ra.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {confirmedBookings.map((b) => {
                        const lessonObj = getSingleRelation(b.lesson);
                        const joinUrl = b.meeting_url || mentorProfile?.default_meeting_url;
                        const endMs = getBookingEndTimestampMs(
                          b.booking_date,
                          b.start_time,
                          b.end_time
                        );
                        const canMarkComplete = endMs === null || nowMs >= endMs;

                        return (
                          <div
                            key={b.id}
                            className="p-4 rounded-xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div>
                              <p className="text-xs font-mono tabular-nums text-slate-500">
                                {b.booking_code} · {b.booking_date} ({b.start_time.slice(0, 5)}–
                                {b.end_time.slice(0, 5)})
                              </p>
                              <p className="text-sm font-bold text-slate-900 mt-0.5">
                                {lessonObj?.title ?? 'Buổi học kèm 1-1'}
                              </p>
                              {!joinUrl && (
                                <p className="text-xs text-amber-700 mt-1">
                                  Chưa có link phòng học — hãy cập nhật ở tab Hồ sơ & Chuyên môn.
                                </p>
                              )}
                              {!canMarkComplete && (
                                <p className="text-xs text-slate-500 mt-1">
                                  Nút Hoàn thành mở sau {b.end_time.slice(0, 5)} ngày {b.booking_date}.
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {joinUrl ? (
                                <a
                                  href={joinUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
                                >
                                  <span>Vào lớp</span>
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => navigate('/mentor/profile')}
                                  className="inline-flex items-center justify-center min-h-10 px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  Cập nhật link lớp
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={!canMarkComplete}
                                onClick={() => setCompletingBookingModal(b)}
                                title={
                                  canMarkComplete
                                    ? 'Xác nhận đã dạy xong buổi học này'
                                    : `Chỉ có thể xác nhận hoàn thành sau khi kết thúc buổi học (${b.booking_date} lúc ${b.end_time.slice(0, 5)})`
                                }
                                className="inline-flex items-center justify-center gap-1.5 min-h-10 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-semibold whitespace-nowrap transition-colors"
                              >
                                {canMarkComplete ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <Clock className="w-3.5 h-3.5" />
                                )}
                                <span>{canMarkComplete ? 'Hoàn thành' : 'Chờ hết giờ học'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Bảng đối soát thu nhập theo tháng */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-sky-600" />
                      <span>Bảng đối soát thu nhập theo tháng</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      Đơn giá thù lao hiện tại: {formatVND(ratePerSession)}/buổi · Tháng{' '}
                      {currentMonthPrefix}: {completedThisMonthCount} buổi hoàn thành (dự kiến{' '}
                      <strong className="text-emerald-700">
                        {formatVND(estimatedIncomeThisMonth)}
                      </strong>
                      )
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <label htmlFor="mentor-payout-filter" className="text-xs font-medium text-slate-600">
                      Lọc tháng:
                    </label>
                    <select
                      id="mentor-payout-filter"
                      value={payoutMonthFilter}
                      onChange={(e) => setPayoutMonthFilter(e.target.value)}
                      className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                    >
                      <option value="ALL">Tất cả các kỳ</option>
                      {Array.from(new Set(payouts.map((p) => p.payout_month.slice(0, 7)))).map(
                        (month) => (
                          <option key={month} value={month}>
                            Tháng {month}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                </div>

                {filteredPayouts.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    Chưa có kỳ đối soát thù lao nào được Admin tạo.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs text-slate-500">
                          <th className="py-3 pr-4 font-semibold">Tháng</th>
                          <th className="py-3 pr-4 font-semibold">Số buổi hoàn thành</th>
                          <th className="py-3 pr-4 font-semibold">Đơn giá</th>
                          <th className="py-3 pr-4 font-semibold">Tổng thù lao</th>
                          <th className="py-3 pr-4 font-semibold">Trạng thái</th>
                          <th className="py-3 font-semibold">Mã giao dịch / Ngày chi trả</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredPayouts.map((p) => (
                          <tr key={p.id}>
                            <td className="py-3 pr-4 font-mono font-semibold tabular-nums text-slate-900">
                              {p.payout_month.slice(0, 7)}
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums text-slate-800">
                              {p.completed_sessions}
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums text-slate-600">
                              {formatVND(p.rate_per_session)}
                            </td>
                            <td className="py-3 pr-4 font-mono font-bold tabular-nums text-emerald-700">
                              {formatVND(p.total_amount)}
                            </td>
                            <td className="py-3 pr-4 text-xs font-semibold text-slate-800">
                              {PAYOUT_LABELS[p.status]}
                            </td>
                            <td className="py-3 text-xs font-mono tabular-nums text-slate-500">
                              {p.transfer_reference || '—'}
                              {p.paid_at
                                ? ` · ${new Date(p.paid_at).toLocaleDateString('vi-VN')}`
                                : ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: LỊCH RẢNH & GIỚI HẠN 4 BUỔI/NGÀY */}
          {activeTab === 'schedule' && (
            <div className="space-y-6">
              {/* Thanh tiến độ 7 ngày tới — tự động hiển thị "Kín lịch" khi đạt 4/4 */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Theo dõi giới hạn 4 buổi/ngày (7 ngày tới)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Khi số buổi trong ngày đạt {maxAllowedPerDay}/{maxAllowedPerDay}, hệ thống tự
                      chuyển sang trạng thái <strong className="text-slate-700">Kín lịch</strong> và
                      khóa đặt thêm để bảo vệ sức khỏe học tập.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <label htmlFor="schedule-daily-cap" className="text-xs font-semibold text-slate-700">
                      Trần buổi/ngày:
                    </label>
                    <select
                      id="schedule-daily-cap"
                      value={maxAllowedPerDay}
                      onChange={(e) => void handleUpdateDailyCap(Number(e.target.value))}
                      className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                    >
                      {[1, 2, 3, 4].map((n) => (
                        <option key={n} value={n}>
                          Tối đa {n} buổi/ngày
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
                  {next7Days.map((day) => (
                    <div
                      key={day.iso}
                      className={`p-3.5 rounded-xl border ${
                        day.isFull
                          ? 'border-amber-300 bg-amber-50/70'
                          : 'border-slate-200 bg-slate-50/50'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900">{day.dayLabel}</p>
                      <p className="text-xs font-mono tabular-nums text-slate-500">
                        {day.shortDate}
                      </p>

                      <div className="mt-3 flex items-baseline justify-between gap-1">
                        <span className="font-mono text-sm font-bold tabular-nums text-slate-900">
                          {day.count}/{maxAllowedPerDay} buổi
                        </span>
                      </div>

                      <div className="mt-1.5 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full ${day.isFull ? 'bg-amber-600' : 'bg-sky-600'}`}
                          style={{
                            width: `${Math.min(100, (day.count / maxAllowedPerDay) * 100)}%`,
                          }}
                        />
                      </div>

                      <p
                        className={`mt-2 text-xs font-semibold flex items-center gap-1 ${
                          day.isFull ? 'text-amber-800' : 'text-emerald-700'
                        }`}
                      >
                        {day.isFull ? (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>Kín lịch</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Còn {maxAllowedPerDay - day.count} suất</span>
                          </>
                        )}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Cài đặt khung giờ rảnh lặp lại hàng tuần */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <form
                  onSubmit={handleAddAvailability}
                  className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
                >
                  <h2 className="text-base font-bold text-slate-900">
                    Thêm khung giờ rảnh lặp hàng tuần
                  </h2>
                  <div>
                    <label
                      htmlFor="slot-dow"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Thứ trong tuần
                    </label>
                    <select
                      id="slot-dow"
                      value={newDayOfWeek}
                      onChange={(e) => setNewDayOfWeek(Number(e.target.value))}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      {WEEKDAYS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="slot-start"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Từ giờ
                      </label>
                      <input
                        id="slot-start"
                        type="time"
                        value={newStartTime}
                        onChange={(e) => setNewStartTime(e.target.value)}
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="slot-end"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Đến giờ
                      </label>
                      <input
                        id="slot-end"
                        type="time"
                        value={newEndTime}
                        onChange={(e) => setNewEndTime(e.target.value)}
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={addingSlot}
                    className="w-full inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                  >
                    {addingSlot ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span>Thêm khung giờ rảnh</span>
                  </button>
                </form>

                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                  <h2 className="text-base font-bold text-slate-900">
                    Khung giờ rảnh đã cài đặt ({availabilities.length})
                  </h2>

                  {availabilities.length === 0 ? (
                    <p className="py-10 text-center text-sm text-slate-500">
                      Chưa có khung giờ rảnh nào. Hãy thêm lịch rảnh để học sinh tìm thấy bạn ở Bước
                      2 khi đặt lịch.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {availabilities.map((slot) => {
                        const dayLabel = slot.is_recurring
                          ? WEEKDAYS.find((d) => d.value === slot.day_of_week)?.label ?? 'Hàng tuần'
                          : slot.specific_date ?? 'Ngày cụ thể';
                        return (
                          <div key={slot.id} className="py-3.5 flex items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-semibold text-slate-900">{dayLabel}</p>
                              <p className="text-xs font-mono tabular-nums text-slate-600">
                                {slot.start_time.slice(0, 5)} – {slot.end_time.slice(0, 5)} ·{' '}
                                {slot.is_available ? 'Đang mở nhận lớp' : 'Đang tạm tắt'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleToggleAvailability(slot)}
                                className="min-h-9 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap"
                              >
                                {slot.is_available ? 'Tạm tắt' : 'Mở lại'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteAvailability(slot.id)}
                                aria-label="Xóa khung giờ"
                                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: HỒ SƠ & CHUYÊN MÔN */}
          {activeTab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-6">
                {/* Ảnh đại diện (tải lên bucket avatars) */}
                <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    {profile?.avatar_url && !avatarLoadError ? (
                      <img
                        src={profile.avatar_url}
                        alt={`Ảnh đại diện của ${profile.full_name}`}
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarLoadError(true)}
                        className="w-16 h-16 rounded-2xl object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-2xl bg-sky-100 text-sky-800 border border-sky-200 flex items-center justify-center font-bold text-xl shrink-0">
                        {initials}
                      </div>
                    )}
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Ảnh đại diện Mentor</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tải ảnh chân dung rõ mặt lên kho lưu trữ (PNG/JPG/WebP, tối đa 2MB).
                      </p>
                    </div>
                  </div>

                  <div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleAvatarUpload(e)}
                      className="sr-only"
                      id="mentor-avatar-upload"
                    />
                    <label
                      htmlFor="mentor-avatar-upload"
                      className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-800 cursor-pointer whitespace-nowrap ${
                        uploadingAvatar ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      {uploadingAvatar ? (
                        <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                      ) : (
                        <Camera className="w-4 h-4 text-sky-600" />
                      )}
                      <span>{uploadingAvatar ? 'Đang tải ảnh...' : 'Đổi ảnh đại diện'}</span>
                    </label>
                  </div>
                </section>

                {/* Form Hồ sơ & Link Zoom/Meet + Ngân hàng */}
                <form
                  onSubmit={handleSaveProfile}
                  className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
                >
                  <h2 className="text-base font-bold text-slate-900">
                    Thông tin học thuật, phòng học & nhận thù lao
                  </h2>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="mp-school"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Trường THPT / Đại học <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="mp-school"
                        type="text"
                        required
                        value={schoolOrOrg}
                        onChange={(e) => setSchoolOrOrg(e.target.value)}
                        placeholder="VD: ĐH Bách Khoa Hà Nội / THPT Chuyên..."
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="mp-max"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Giới hạn buổi/ngày (tối đa 4)
                      </label>
                      <select
                        id="mp-max"
                        value={maxPerDay}
                        onChange={(e) => setMaxPerDay(Number(e.target.value))}
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                      >
                        {[1, 2, 3, 4].map((n) => (
                          <option key={n} value={n}>
                            Tối đa {n} buổi / ngày
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="mp-platform"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Nền tảng dạy mặc định
                      </label>
                      <select
                        id="mp-platform"
                        value={preferredPlatform}
                        onChange={(e) =>
                          setPreferredPlatform(e.target.value as 'ZOOM' | 'GOOGLE_MEET' | 'BOTH')
                        }
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                      >
                        <option value="GOOGLE_MEET">Google Meet</option>
                        <option value="ZOOM">Zoom</option>
                        <option value="BOTH">Cả Zoom & Google Meet</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="mp-url"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Link Zoom / Google Meet cố định
                      </label>
                      <input
                        id="mp-url"
                        type="url"
                        value={defaultMeetingUrl}
                        onChange={(e) => setDefaultMeetingUrl(e.target.value)}
                        placeholder="https://meet.google.com/xxx-yyyy-zzz"
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="mp-achievements"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Thành tích học thuật nổi bật
                    </label>
                    <textarea
                      id="mp-achievements"
                      rows={2}
                      value={achievements}
                      onChange={(e) => setAchievements(e.target.value)}
                      placeholder="VD: Giải Nhì HSG Quốc gia Toán, 9.6 điểm Toán THPTQG..."
                      className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="mp-bio"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Giới thiệu phong cách giảng dạy
                    </label>
                    <textarea
                      id="mp-bio"
                      rows={2}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Chia sẻ ngắn gọn cách bạn giúp học sinh hiểu nhanh và nắm chắc gốc..."
                      className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>

                  <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label
                        htmlFor="mp-bank"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Ngân hàng nhận thù lao
                      </label>
                      <input
                        id="mp-bank"
                        type="text"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        placeholder="VD: MB Bank"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="mp-acc"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Số tài khoản
                      </label>
                      <input
                        id="mp-acc"
                        type="text"
                        value={bankAccountNo}
                        onChange={(e) => setBankAccountNo(e.target.value)}
                        placeholder="0123456789"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="mp-holder"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Chủ tài khoản
                      </label>
                      <input
                        id="mp-holder"
                        type="text"
                        value={bankAccountHolder}
                        onChange={(e) => setBankAccountHolder(e.target.value)}
                        placeholder="NGUYEN VAN A"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm uppercase"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                  >
                    {savingProfile ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    <span>Lưu hồ sơ Mentor</span>
                  </button>
                </form>
              </div>

              {/* Danh sách Môn–Khối (10–12) đăng ký dạy */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-sky-600" />
                    <h2 className="text-base font-bold text-slate-900">
                      Môn–Khối (10–12) đăng ký dạy ({selectedLessonIds.size})
                    </h2>
                  </div>
                </div>
                <p className="text-xs text-slate-500">
                  Chọn các bài học thuộc chương trình THPT (Khối 10, 11, 12) mà bạn đảm nhận dạy kèm
                  1-1.
                </p>

                {/* Bộ lọc Khối 10-12 & Môn */}
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {[
                      { value: 'ALL' as const, label: 'Tất cả khối' },
                      { value: 10 as const, label: 'Khối 10' },
                      { value: 11 as const, label: 'Khối 11' },
                      { value: 12 as const, label: 'Khối 12' },
                    ].map((g) => (
                      <button
                        key={String(g.value)}
                        type="button"
                        onClick={() => setGradeFilter(g.value)}
                        className={`flex-1 py-1.5 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                          gradeFilter === g.value
                            ? 'bg-white text-sky-700 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>

                  {availableSubjects.length > 0 && (
                    <select
                      aria-label="Lọc theo môn học"
                      value={subjectFilter}
                      onChange={(e) => setSubjectFilter(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium"
                    >
                      <option value="ALL">Tất cả các môn học</option>
                      {availableSubjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {filteredLessons.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    Không có bài học nào khớp bộ lọc Khối/Môn đã chọn.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                    {filteredLessons.map((lesson) => {
                      const subj = getSingleRelation(lesson.subject);
                      const grade = getSingleRelation(lesson.grade);
                      const checked = selectedLessonIds.has(lesson.id);

                      return (
                        <label
                          key={lesson.id}
                          className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                            checked
                              ? 'border-sky-600 bg-sky-50/50'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => void handleToggleLesson(lesson.id)}
                            className="mt-1 w-4 h-4 rounded text-sky-600"
                          />
                          <div className="min-w-0">
                            <p className="text-xs text-slate-500">
                              {subj?.name ?? 'Môn học'} · {grade?.name ?? 'THPT'}
                            </p>
                            <p className="text-sm font-semibold text-slate-900 leading-snug">
                              {lesson.title}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal Xác nhận hoàn thành buổi học */}
      {completingBookingModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mentor-complete-booking-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !markingComplete && setCompletingBookingModal(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-emerald-700">Xác nhận dạy xong</p>
                <h3
                  id="mentor-complete-booking-title"
                  className="text-base font-bold text-slate-900 mt-0.5"
                >
                  Đánh dấu hoàn thành đơn {completingBookingModal.booking_code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !markingComplete && setCompletingBookingModal(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              <p className="font-bold text-slate-900">
                {getSingleRelation(completingBookingModal.lesson)?.title ?? 'Buổi học kèm 1-1'}
              </p>
              <p className="font-mono text-slate-600">
                {completingBookingModal.booking_date} ·{' '}
                {completingBookingModal.start_time.slice(0, 5)}–
                {completingBookingModal.end_time.slice(0, 5)}
              </p>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Vui lòng chỉ bấm xác nhận sau khi bạn đã hoàn tất đầy đủ buổi dạy kèm 1-1 (60 phút).
              Buổi học sẽ được tính vào bảng đối soát thù lao <strong>{formatVND(ratePerSession)}/buổi</strong> và mở nút gửi đánh giá 1–5 sao cho học sinh.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={markingComplete}
                onClick={() => setCompletingBookingModal(null)}
                className="min-h-10 px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Chưa xong
              </button>
              <button
                type="button"
                disabled={markingComplete}
                onClick={() => void handleConfirmCompleteBooking()}
                className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {markingComplete ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Xác nhận đã hoàn thành</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
