import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Award,
  BellRing,
  CheckCircle2,
  Clock,
  Coins,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Send,
  Settings,
  Timer,
  Trophy,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  getDailyVietnamScheduleMs,
  getQuizScheduleTimestamps,
  getVietnamTodayIso,
  sendMiniQuizBroadcast,
} from '../lib/miniQuizBroadcast';
import { extractEdgeFunctionError, extractSupabaseError, supabase } from '../lib/supabase';

type OptionKey = 'A' | 'B' | 'C' | 'D';
type QuizPhase = 'UPCOMING' | 'WAITING_2055' | 'ACTIVE_2100' | 'SUBMITTED_OR_FINISHED';

interface MiniQuizRecord {
  id: string;
  quiz_date: string;
  title: string;
  open_prompt_at: string;
  start_at: string;
  duration_seconds: number;
  coins_per_correct: number;
  status: 'DRAFT' | 'SCHEDULED' | 'LIVE_WAITING' | 'LIVE_ACTIVE' | 'FINISHED' | 'CANCELLED';
}

interface PublicQuizQuestion {
  id: string;
  quiz_id: string;
  question_order: number;
  content: string;
  image_url: string | null;
  options_json: Record<OptionKey, string>;
}

interface QuizResultSummary {
  correct_count: number;
  coins_earned: number;
  total_time_ms: number;
}

interface LeaderboardEntry {
  rank: number;
  user_id: string;
  display_name: string;
  correct_count: number;
  coins_earned: number;
  total_time_ms: number;
  is_me: boolean;
}

interface SubmitQuizLeaderboardItem {
  rank?: number;
  user_id?: string;
  full_name?: string;
  student_name?: string;
  display_name?: string;
  name?: string;
  correct_count?: number;
  coins_earned?: number;
  coins_awarded?: number;
  total_time_ms?: number;
  time_taken_ms?: number;
  is_me?: boolean;
}

interface SubmitQuizResponse {
  result?: {
    correct_count?: number;
    coins_earned?: number;
    total_time_ms?: number;
  };
  leaderboard?: SubmitQuizLeaderboardItem[];
}

const OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const seconds = (safe / 1000).toFixed(2);
  return `${seconds}s (${new Intl.NumberFormat('vi-VN').format(safe)} ms)`;
}

function formatSecClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function formatVietnamClock(ms: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleTimeString('vi-VN', { hour12: false });
  }
}

const QUIZ_ATTEMPT_STORAGE_PREFIX = 'kemnhauhoc_miniquiz_attempt_v1:';

interface StoredQuizAttempt {
  startedAtMs: number;
  answers: Record<string, OptionKey>;
}

function getQuizAttemptStorageKey(
  quizId: string,
  startAt: string | null | undefined,
  userId: string | null
): string {
  return `${QUIZ_ATTEMPT_STORAGE_PREFIX}${quizId}:${startAt ?? 'default'}:${userId ?? 'guest'}`;
}

function readStoredQuizAttempt(key: string): StoredQuizAttempt | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredQuizAttempt>;
    if (typeof parsed.startedAtMs !== 'number' || !Number.isFinite(parsed.startedAtMs)) {
      return null;
    }
    const answers =
      parsed.answers && typeof parsed.answers === 'object'
        ? (parsed.answers as Record<string, OptionKey>)
        : {};
    return { startedAtMs: parsed.startedAtMs, answers };
  } catch {
    return null;
  }
}

function writeStoredQuizAttempt(key: string, attempt: StoredQuizAttempt): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(attempt));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function clearStoredQuizAttempt(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function MiniQuizPage() {
  const { profile, refreshProfile } = useAuth();

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [broadcastConnected, setBroadcastConnected] = useState(false);
  const [broadcastNotice, setBroadcastNotice] = useState<string | null>(null);

  const [quiz, setQuiz] = useState<MiniQuizRecord | null>(null);
  const [questions, setQuestions] = useState<PublicQuizQuestion[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [adminActionBusy, setAdminActionBusy] = useState(false);
  const [adminForcePreview, setAdminForcePreview] = useState(false);
  const fetchedQuestionsKeyRef = useRef<string | null>(null);

  // Student answers & countdown states
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, OptionKey>>({});
  const [remainingSeconds, setRemainingSeconds] = useState<number>(60);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const quizOpenedAtMsRef = useRef<number | null>(null);
  const autoSubmittedRef = useRef<boolean>(false);

  // Submission result & Top 50 leaderboard
  const [submitting, setSubmitting] = useState(false);
  const [myResult, setMyResult] = useState<QuizResultSummary | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false);

  const profileId = profile?.id ?? null;
  const isAdmin = profile?.role === 'ADMIN';
  const isParent = profile?.role === 'PARENT';
  const profileFullNameRef = useRef<string>(profile?.full_name ?? '');
  useEffect(() => {
    profileFullNameRef.current = profile?.full_name ?? '';
  }, [profile?.full_name]);

  // 1-second clock tick for 20:55 waiting room, 21:00 open, and active countdown
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Load 5 questions strictly from SQL View public_quiz_questions (NEVER exposing correct_option)
  const loadPublicQuestions = useCallback(async (quizId: string) => {
    if (!supabase) return;
    setLoadingQuestions(true);
    setErrorMsg(null);

    const { data, error } = await supabase
      .from('public_quiz_questions')
      .select('id, quiz_id, question_order, content, image_url, options_json')
      .eq('quiz_id', quizId)
      .order('question_order', { ascending: true });

    setLoadingQuestions(false);

    if (error) {
      setErrorMsg(
        `Không thể tải đề từ View public_quiz_questions: ${extractSupabaseError('public_quiz_questions', error).message}`
      );
      return;
    }

    if (data) {
      const loaded = data as PublicQuizQuestion[];
      setQuestions(loaded);
      if (loaded.length > 0 && !quizOpenedAtMsRef.current) {
        quizOpenedAtMsRef.current = Date.now();
      }
    }
  }, []);

  // Load Top 50 Leaderboard sorted by correct_count DESC, total_time_ms ASC (fallback on page reload)
  const loadLeaderboard = useCallback(
    async (quizId: string) => {
      if (!supabase) return;
      setLoadingLeaderboard(true);

      const { data: attemptsData, error } = await supabase
        .from('quiz_attempts')
        .select('*')
        .eq('quiz_id', quizId)
        .order('correct_count', { ascending: false })
        .limit(100);

      if (error || !attemptsData) {
        setLoadingLeaderboard(false);
        return;
      }

      const rawRows = attemptsData as Array<Record<string, unknown>>;
      const sortedCandidates = rawRows
        .map((row) => ({
          user_id: String(row.user_id ?? ''),
          correct_count: Number(row.correct_count ?? 0),
          coins_earned: Number(row.coins_earned ?? row.coins_awarded ?? 0),
          total_time_ms: Number(row.total_time_ms ?? row.time_taken_ms ?? 0),
        }))
        .sort((a, b) => {
          if (b.correct_count !== a.correct_count) return b.correct_count - a.correct_count;
          return a.total_time_ms - b.total_time_ms;
        });

      const userIds = Array.from(new Set(sortedCandidates.map((r) => r.user_id).filter(Boolean)));
      const nameMap = new Map<string, string>();
      const excludedIds = new Set<string>();

      if (userIds.length > 0) {
        const { data: usersData } = await supabase
          .from('users')
          .select('id, full_name, role')
          .in('id', userIds);

        if (usersData) {
          for (const u of usersData as Array<{ id: string; full_name: string; role?: string }>) {
            nameMap.set(u.id, u.full_name);
            if (u.role === 'PARENT' || u.role === 'ADMIN') {
              excludedIds.add(u.id);
            }
          }
        }
      }

      const normalized = sortedCandidates
        .filter((row) => !excludedIds.has(row.user_id))
        .slice(0, 50);

      const entries: LeaderboardEntry[] = normalized.map((row, idx) => {
        const isMe = Boolean(profileId && row.user_id === profileId);
        return {
          rank: idx + 1,
          user_id: row.user_id,
          display_name:
            isMe && profileFullNameRef.current
              ? profileFullNameRef.current
              : nameMap.get(row.user_id) || `Học sinh #${row.user_id.slice(0, 6).toUpperCase()}`,
          correct_count: row.correct_count,
          coins_earned: row.coins_earned,
          total_time_ms: row.total_time_ms,
          is_me: isMe,
        };
      });

      setLeaderboard(entries);
      setLoadingLeaderboard(false);
    },
    [profileId]
  );

  // Load today's / latest active Mini-Quiz 21h
  const loadActiveQuiz = useCallback(async () => {
    if (!supabase) {
      setErrorMsg('Chưa cấu hình kết nối Supabase.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    const today = getVietnamTodayIso();

    // 1. Ưu tiên đợt thi của NGÀY HÔM NAY (theo giờ Việt Nam) để không bị đề cũ ngày trước ghi đè màn hình chờ 21:00
    let { data: quizRow, error: quizErr } = await supabase
      .from('mini_quizzes')
      .select(
        'id, quiz_date, title, open_prompt_at, start_at, duration_seconds, coins_per_correct, status'
      )
      .eq('quiz_date', today)
      .neq('status', 'CANCELLED')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // 2. Fallback: nếu hôm nay chưa có bản ghi, lấy đợt thi mới nhất đã lên lịch hoặc vừa kết thúc để tham chiếu
    if (!quizRow && !quizErr) {
      const latestRes = await supabase
        .from('mini_quizzes')
        .select(
          'id, quiz_date, title, open_prompt_at, start_at, duration_seconds, coins_per_correct, status'
        )
        .in('status', ['SCHEDULED', 'LIVE_WAITING', 'LIVE_ACTIVE', 'FINISHED'])
        .order('quiz_date', { ascending: false })
        .limit(1)
        .maybeSingle();
      quizRow = latestRes.data;
      quizErr = latestRes.error;
    }

    if (quizErr) {
      setErrorMsg(extractSupabaseError('mini_quizzes', quizErr).message);
      setLoading(false);
      return;
    }

    if (!quizRow) {
      setQuiz(null);
      setQuestions([]);
      setMyResult(null);
      fetchedQuestionsKeyRef.current = null;
      setLoading(false);
      return;
    }

    const active = quizRow as MiniQuizRecord;
    setQuiz(active);
    setRemainingSeconds(active.duration_seconds || 60);

    // Chỉ kiểm tra kết quả đã nộp của chính đợt thi HÔM NAY (tránh kết quả ngày cũ che màn hình chờ trước 21:00)
    if (profileId && active.quiz_date === today) {
      const { data: attemptRow } = await supabase
        .from('quiz_attempts')
        .select('*')
        .eq('quiz_id', active.id)
        .eq('user_id', profileId)
        .maybeSingle();

      if (attemptRow) {
        const raw = attemptRow as Record<string, unknown>;
        clearStoredQuizAttempt(getQuizAttemptStorageKey(active.id, active.start_at, profileId));
        setMyResult({
          correct_count: Number(raw.correct_count ?? 0),
          coins_earned: Number(raw.coins_earned ?? raw.coins_awarded ?? 0),
          total_time_ms: Number(raw.total_time_ms ?? raw.time_taken_ms ?? 0),
        });
      } else {
        setMyResult(null);
      }
    } else {
      setMyResult(null);
    }

    void loadLeaderboard(active.id);
    setLoading(false);
  }, [loadLeaderboard, profileId]);

  useEffect(() => {
    void loadActiveQuiz();
  }, [loadActiveQuiz]);

  // Lắng nghe cả Supabase Realtime Broadcast (quiz:broadcast) lẫn thay đổi DB trên bảng mini_quizzes
  useEffect(() => {
    const client = supabase;
    if (!client) return;

    const channel = client.channel('quiz:broadcast', {
      config: { broadcast: { self: true } },
    });

    const handleBroadcastPayload = (payload: Record<string, unknown>) => {
      const nextStatus = String(payload.status ?? '').toUpperCase();
      const targetQuizId = payload.quiz_id ? String(payload.quiz_id) : null;

      if (nextStatus === 'LIVE_WAITING') {
        setBroadcastNotice('Đã đến 20:55! Mời bạn vào phòng chờ Mini-Quiz 21h.');
        setQuiz((prev) => (prev ? { ...prev, status: 'LIVE_WAITING' } : prev));
        if (!targetQuizId) void loadActiveQuiz();
      } else if (nextStatus === 'LIVE_ACTIVE') {
        setBroadcastNotice('Đã đúng 21:00! Đề thi 5 câu đã mở — bắt đầu tính giờ!');
        fetchedQuestionsKeyRef.current = null;
        const nextStartAt = typeof payload.start_at === 'string' ? payload.start_at : undefined;
        setQuiz((prev) => {
          if (prev && (!targetQuizId || prev.id === targetQuizId)) {
            return {
              ...prev,
              status: 'LIVE_ACTIVE',
              ...(nextStartAt ? { start_at: nextStartAt } : {}),
            };
          }
          return prev;
        });
        if (!targetQuizId) {
          void loadActiveQuiz();
        }
      } else if (nextStatus === 'FINISHED') {
        setBroadcastNotice('Đợt thi Mini-Quiz 21h đã chốt kết quả và Bảng xếp hạng Top 50.');
        setQuiz((prev) => (prev ? { ...prev, status: 'FINISHED' } : prev));
        if (targetQuizId) {
          void loadLeaderboard(targetQuizId);
        }
      }
    };

    channel
      .on('broadcast', { event: 'quiz_status' }, ({ payload }) => {
        if (payload && typeof payload === 'object') {
          handleBroadcastPayload(payload as Record<string, unknown>);
        }
      })
      .on('broadcast', { event: 'open_waiting' }, ({ payload }) => {
        handleBroadcastPayload({ ...(payload as Record<string, unknown>), status: 'LIVE_WAITING' });
      })
      .on('broadcast', { event: 'start_quiz' }, ({ payload }) => {
        handleBroadcastPayload({ ...(payload as Record<string, unknown>), status: 'LIVE_ACTIVE' });
      })
      .on('broadcast', { event: 'finish_quiz' }, ({ payload }) => {
        handleBroadcastPayload({ ...(payload as Record<string, unknown>), status: 'FINISHED' });
      })
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'mini_quizzes' },
        (change) => {
          const updated = change.new as Partial<MiniQuizRecord> | null;
          if (!updated?.id || !updated.status) return;
          fetchedQuestionsKeyRef.current = null;
          handleBroadcastPayload({
            quiz_id: updated.id,
            status: updated.status,
            start_at: updated.start_at,
          });
        }
      )
      .subscribe((status) => {
        setBroadcastConnected(status === 'SUBSCRIBED');
      });

    return () => {
      setBroadcastConnected(false);
      void client.removeChannel(channel);
    };
  }, [loadActiveQuiz, loadLeaderboard, loadPublicQuestions]);

  const dailySchedule = useMemo(() => getDailyVietnamScheduleMs(nowMs), [nowMs]);
  const isBefore2100 = nowMs < dailySchedule.quizStartMs;
  const isInDailyCountdownWindow =
    nowMs >= dailySchedule.waitStartMs && nowMs < dailySchedule.quizStartMs;
  const isTodayQuiz = Boolean(quiz && quiz.quiz_date === dailySchedule.todayIso);

  // Tự động tải lại đề đúng thời khắc chuyển từ trước 21:00 sang 21:00:00 (giờ Việt Nam)
  const wasBefore2100Ref = useRef<boolean>(isBefore2100);
  useEffect(() => {
    if (wasBefore2100Ref.current && !isBefore2100) {
      fetchedQuestionsKeyRef.current = null;
      void loadActiveQuiz();
    }
    wasBefore2100Ref.current = isBefore2100;
  }, [isBefore2100, loadActiveQuiz]);

  // Xác định giai đoạn hiện tại theo đúng khung giờ 21:00 hàng ngày (giờ Việt Nam):
  // - Trước 21:00: luôn hiện thông báo "Chưa đến giờ — Mini-Quiz bắt đầu lúc 21:00 hàng ngày";
  //   riêng từ 20:55 đến 21:00 hiện thêm đồng hồ đếm ngược đến 21:00 ngay bên dưới.
  //   (Quản trị viên chỉ xem trước đề sớm khi bấm chủ động vào chế độ mở đề thử.)
  // - Từ 21:00 trở đi: mở đề thi (ACTIVE_2100) hoặc hiển thị kết quả / bảng xếp hạng nếu đã nộp / đã chốt.
  const phase: QuizPhase = useMemo(() => {
    if (isBefore2100) {
      if (isAdmin && adminForcePreview && quiz) {
        return 'ACTIVE_2100';
      }
      return isInDailyCountdownWindow ? 'WAITING_2055' : 'UPCOMING';
    }

    if (isTodayQuiz && myResult) {
      return 'SUBMITTED_OR_FINISHED';
    }

    if (isTodayQuiz && quiz) {
      if (quiz.status === 'LIVE_ACTIVE') return 'ACTIVE_2100';
      if (quiz.status === 'FINISHED') return 'SUBMITTED_OR_FINISHED';
      if (quiz.status === 'SCHEDULED' || quiz.status === 'LIVE_WAITING') {
        const { startMs, joinWindowEndMs } = getQuizScheduleTimestamps(quiz);
        if (!Number.isNaN(startMs) && nowMs >= startMs && nowMs < joinWindowEndMs) {
          return 'ACTIVE_2100';
        }
      }
    }

    return 'UPCOMING';
  }, [
    isBefore2100,
    isAdmin,
    adminForcePreview,
    quiz,
    isInDailyCountdownWindow,
    isTodayQuiz,
    myResult,
    nowMs,
  ]);

  // Tự động tải đề 5 câu từ View public_quiz_questions 1 lần mỗi khi vào ACTIVE_2100 hoặc khi trạng thái/giờ mở đề đổi
  // Đồng thời khôi phục mốc thời gian bắt đầu & đáp án đã chọn từ localStorage nếu học sinh tải lại trang (F5)
  useEffect(() => {
    if (phase !== 'ACTIVE_2100' || !quiz) return;
    const fetchKey = `${quiz.id}:${quiz.status}:${quiz.start_at ?? ''}:${profileId ?? 'guest'}`;
    if (fetchedQuestionsKeyRef.current === fetchKey) return;

    fetchedQuestionsKeyRef.current = fetchKey;
    autoSubmittedRef.current = false;

    const storageKey = getQuizAttemptStorageKey(quiz.id, quiz.start_at, profileId);
    const stored = readStoredQuizAttempt(storageKey);
    const durationSec = quiz.duration_seconds || 60;

    if (stored) {
      quizOpenedAtMsRef.current = stored.startedAtMs;
      setSelectedAnswers(stored.answers);
      const elapsedSec = Math.floor((Date.now() - stored.startedAtMs) / 1000);
      setRemainingSeconds(Math.max(0, durationSec - elapsedSec));
    } else {
      const startedAtMs = Date.now();
      quizOpenedAtMsRef.current = startedAtMs;
      setSelectedAnswers({});
      setRemainingSeconds(durationSec);
      writeStoredQuizAttempt(storageKey, { startedAtMs, answers: {} });
    }

    void loadPublicQuestions(quiz.id);
  }, [phase, quiz, profileId, loadPublicQuestions]);

  // Nếu đã tới 21:00 nhưng DB vẫn là SCHEDULED và chưa có câu hỏi, tự động kiểm tra lại DB mỗi 10 giây
  useEffect(() => {
    if (phase !== 'ACTIVE_2100' || !quiz || questions.length > 0 || quiz.status === 'LIVE_ACTIVE') {
      return;
    }
    const timer = window.setInterval(() => {
      fetchedQuestionsKeyRef.current = null;
      void loadActiveQuiz();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [phase, quiz, questions.length, loadActiveQuiz]);

  const handleManualReloadQuestions = useCallback(async () => {
    fetchedQuestionsKeyRef.current = null;
    await loadActiveQuiz();
    if (quiz) {
      await loadPublicQuestions(quiz.id);
    }
  }, [loadActiveQuiz, loadPublicQuestions, quiz]);

  // Cho phép Admin kích hoạt trực tiếp phòng chờ 20:55 / mở đề 21:00 / chốt đợt ngay trên trang thi
  const handleAdminQuickStatus = useCallback(
    async (nextStatus: 'LIVE_WAITING' | 'LIVE_ACTIVE' | 'FINISHED') => {
      if (!supabase || !quiz || !isAdmin || adminActionBusy) return;
      setAdminActionBusy(true);
      setErrorMsg(null);

      const nowIso = new Date().toISOString();
      const updatePayload: { status: 'LIVE_WAITING' | 'LIVE_ACTIVE' | 'FINISHED'; start_at?: string } =
        nextStatus === 'LIVE_ACTIVE'
          ? { status: nextStatus, start_at: nowIso }
          : { status: nextStatus };

      const { error } = await supabase
        .from('mini_quizzes')
        .update(updatePayload)
        .eq('id', quiz.id);

      if (error) {
        setAdminActionBusy(false);
        setErrorMsg(extractSupabaseError('mini_quizzes', error).message);
        return;
      }

      await sendMiniQuizBroadcast({
        quiz_id: quiz.id,
        status: nextStatus,
        title: quiz.title,
        duration_seconds: quiz.duration_seconds || 60,
      });

      fetchedQuestionsKeyRef.current = null;
      setQuiz((prev) =>
        prev
          ? {
              ...prev,
              status: nextStatus,
              ...(nextStatus === 'LIVE_ACTIVE' ? { start_at: nowIso } : {}),
            }
          : prev
      );

      if (nextStatus === 'LIVE_ACTIVE') {
        const freshStartMs = Date.now();
        quizOpenedAtMsRef.current = freshStartMs;
        autoSubmittedRef.current = false;
        setSelectedAnswers({});
        setRemainingSeconds(quiz.duration_seconds || 60);
        writeStoredQuizAttempt(getQuizAttemptStorageKey(quiz.id, nowIso, profileId), {
          startedAtMs: freshStartMs,
          answers: {},
        });
        setAdminForcePreview(true);
        setBroadcastNotice('Đã mở đề thi và cập nhật giờ bắt đầu theo thời điểm hiện tại!');
        await loadPublicQuestions(quiz.id);
      } else if (nextStatus === 'FINISHED') {
        setAdminForcePreview(false);
        await loadLeaderboard(quiz.id);
      } else {
        setAdminForcePreview(false);
      }

      setAdminActionBusy(false);
    },
    [adminActionBusy, isAdmin, loadLeaderboard, loadPublicQuestions, profileId, quiz]
  );

  // Gửi 5 đáp án lên Edge Function POST /submit-quiz với body { quiz_id, answers }
  const handleSubmitQuiz = useCallback(async () => {
    if (!supabase || !quiz || !profileId || submitting || myResult || isParent) return;

    setSubmitting(true);
    setErrorMsg(null);

    // Đóng gói đúng định dạng answers: { [question_id]: 'A' | 'B' | 'C' | 'D' }
    const answers: Record<string, OptionKey> = {};
    for (const q of questions) {
      const pick = selectedAnswers[q.id];
      if (pick) {
        answers[q.id] = pick;
      }
    }

    const { data, error } = await supabase.functions.invoke<SubmitQuizResponse>('submit-quiz', {
      body: {
        quiz_id: quiz.id,
        answers,
      },
    });

    setSubmitting(false);

    if (error) {
      const { status, message } = await extractEdgeFunctionError(error);
      const adminHint =
        isAdmin && (status === 400 || status === 403)
          ? ' (Lưu ý: Bạn đang đăng nhập bằng tài khoản Quản trị viên — hãy dùng tài khoản Học sinh để nộp bài thử.)'
          : '';
      setErrorMsg(`Không thể nộp bài: ${message}${adminHint}`);
      return;
    }

    let parsed: SubmitQuizResponse = {};
    if (typeof data === 'string') {
      try {
        parsed = JSON.parse(data) as SubmitQuizResponse;
      } catch {
        parsed = {};
      }
    } else if (data && typeof data === 'object') {
      parsed = data;
    }

    const resultPayload = parsed.result;
    const correctCount = Number(resultPayload?.correct_count ?? 0);
    const coinsEarned = Number(resultPayload?.coins_earned ?? 0);
    const totalTimeMs = Number(resultPayload?.total_time_ms ?? 0);

    clearStoredQuizAttempt(getQuizAttemptStorageKey(quiz.id, quiz.start_at, profileId));
    setMyResult({
      correct_count: correctCount,
      coins_earned: coinsEarned,
      total_time_ms: totalTimeMs,
    });

    if (Array.isArray(parsed.leaderboard)) {
      const mappedLeaderboard: LeaderboardEntry[] = parsed.leaderboard
        .slice(0, 50)
        .map((item, idx) => {
          const isMe = item.is_me === true;
          const uid = String(item.user_id ?? `rank-${idx + 1}`);
          const fallbackName =
            isMe && profileFullNameRef.current
              ? profileFullNameRef.current
              : `Học sinh #${uid.slice(0, 6).toUpperCase()}`;

          return {
            rank: Number(item.rank ?? idx + 1),
            user_id: uid,
            display_name:
              item.full_name ||
              item.student_name ||
              item.display_name ||
              item.name ||
              fallbackName,
            correct_count: Number(item.correct_count ?? 0),
            coins_earned: Number(
              item.coins_earned ??
                item.coins_awarded ??
                (isMe ? coinsEarned : item.correct_count ?? 0)
            ),
            total_time_ms: Number(item.total_time_ms ?? item.time_taken_ms ?? 0),
            is_me: isMe,
          };
        });

      setLeaderboard(mappedLeaderboard);
    } else {
      void loadLeaderboard(quiz.id);
    }

    await refreshProfile();
  }, [
    isParent,
    loadLeaderboard,
    myResult,
    profileId,
    questions,
    quiz,
    refreshProfile,
    selectedAnswers,
    submitting,
  ]);

  // Đếm ngược 60s / 120s khi đang ở giai đoạn ACTIVE_2100 và đã tải đề
  useEffect(() => {
    if (phase !== 'ACTIVE_2100' || !quiz || questions.length === 0 || myResult) return;

    const openedAt = quizOpenedAtMsRef.current ?? Date.now();
    const elapsedSec = Math.floor((nowMs - openedAt) / 1000);
    const left = Math.max(0, (quiz.duration_seconds || 60) - elapsedSec);
    setRemainingSeconds(left);

    if (left <= 0 && !autoSubmittedRef.current && profileId && !isAdmin && !isParent) {
      autoSubmittedRef.current = true;
      void handleSubmitQuiz();
    }
  }, [phase, quiz, questions.length, nowMs, myResult, profileId, isAdmin, isParent, handleSubmitQuiz]);

  const myLeaderboardEntry = useMemo(
    () => leaderboard.find((entry) => entry.is_me === true) ?? null,
    [leaderboard]
  );

  const msUntil2100 = Math.max(0, dailySchedule.quizStartMs - nowMs);
  const secondsUntil2100 = Math.ceil(msUntil2100 / 1000);
  const answeredCount = Object.keys(selectedAnswers).length;

  return (
    <main className="min-h-[calc(100vh-4rem)] bg-slate-950 bg-[radial-gradient(ellipse_at_top,rgba(37,99,235,0.28),transparent_60%),radial-gradient(ellipse_at_bottom_right,rgba(249,115,22,0.14),transparent_55%)] text-slate-100 py-8 lg:py-12">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Header & Realtime Broadcast Connection Status */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-amber-300">
              <Trophy className="w-4 h-4" />
              <span>Thử Thách 60 Giây · Mini-Quiz 21h hàng ngày</span>
            </p>
            <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {quiz ? quiz.title : 'Đấu trường Mini-Quiz 21:00'}
            </h1>
            <p className="mt-1.5 text-sm text-slate-300">
              Mở phòng chờ đúng 20:55 · Mở đề đúng 21:00 (mỗi bài chỉ 1 – 2 phút) · Thưởng{' '}
              <strong className="text-amber-300">+1 xu/câu đúng (tối đa +5 xu)</strong>.
            </p>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-xs shrink-0">
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full ${
                broadcastConnected ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            <Radio className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-slate-300 font-medium">
              {broadcastConnected ? 'Kết nối trực tiếp · Đang lắng nghe' : 'Đang kết nối phòng thi...'}
            </span>
          </div>
        </div>

        {/* Thông báo từ Realtime Broadcast (20:55 / 21:00) */}
        {broadcastNotice && (
          <div
            role="status"
            className="p-4 rounded-xl border border-amber-500/40 bg-amber-950/50 text-amber-100 text-sm flex items-center gap-3"
          >
            <BellRing className="w-5 h-5 text-amber-400 shrink-0" />
            <span className="font-semibold">{broadcastNotice}</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="p-4 rounded-xl border border-red-500/40 bg-red-950/60 text-red-200 text-sm flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {!profile && (
          <div className="p-4 rounded-xl border border-sky-500/40 bg-sky-950/50 text-sky-100 text-sm flex flex-wrap items-center justify-between gap-3">
            <span>
              Hãy đăng nhập tài khoản Học sinh để nộp bài, nhận +1 xu/câu đúng và ghi tên vào Bảng
              xếp hạng Top 50.
            </span>
            <Link
              to="/login?redirect=/mini-quiz"
              className="inline-flex items-center justify-center min-h-9 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap"
            >
              Đăng nhập ngay
            </Link>
          </div>
        )}

        {isParent && (
          <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-950/50 text-amber-100 text-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 max-w-2xl">
              <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Đấu trường Mini-Quiz 21h chỉ dành cho Học sinh (và Mentor) tham gia tích xu. Tài
                khoản Phụ huynh không thể làm bài hoặc nộp bài thi — bạn có thể xem kết quả hoặc về
                Cổng Phụ huynh để theo dõi con.
              </span>
            </div>
            <Link
              to="/parent"
              className="inline-flex items-center justify-center min-h-9 px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap"
            >
              Về Cổng Phụ huynh
            </Link>
          </div>
        )}

        {/* Bảng điều khiển nhanh dành riêng cho Admin */}
        {isAdmin && quiz && (
          <div className="p-4 rounded-xl border border-amber-500/35 bg-slate-900 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-300">
                <span className="font-bold text-amber-300">Điều khiển nhanh Quản trị viên:</span>{' '}
                Trạng thái hiện tại:{' '}
                <span className="font-bold text-white">
                  {quiz.status === 'DRAFT'
                    ? 'Bản nháp'
                    : quiz.status === 'SCHEDULED'
                      ? 'Đã lên lịch'
                      : quiz.status === 'LIVE_WAITING'
                        ? 'Đang mở phòng chờ (20:55)'
                        : quiz.status === 'LIVE_ACTIVE'
                          ? 'Đang diễn ra (21:00)'
                          : quiz.status === 'FINISHED'
                            ? 'Đã kết thúc'
                            : 'Đã hủy'}
                </span>{' '}
                · Ngày thi <span className="font-mono text-white">{quiz.quiz_date}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={adminActionBusy || quiz.status === 'LIVE_WAITING'}
                  onClick={() => void handleAdminQuickStatus('LIVE_WAITING')}
                  className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg border border-amber-500/40 bg-amber-950/60 hover:bg-amber-900/60 disabled:opacity-45 text-amber-200 text-xs font-semibold"
                >
                  <BellRing className="w-3.5 h-3.5" />
                  <span>Mở phòng chờ 20:55</span>
                </button>
                <button
                  type="button"
                  disabled={adminActionBusy}
                  onClick={() => void handleAdminQuickStatus('LIVE_ACTIVE')}
                  className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {quiz.status === 'LIVE_ACTIVE'
                      ? 'Đặt lại giờ mở đề ngay'
                      : 'Mở đề 21:00 ngay'}
                  </span>
                </button>
                {isBefore2100 && adminForcePreview && (
                  <button
                    type="button"
                    onClick={() => setAdminForcePreview(false)}
                    className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg border border-sky-500/40 bg-sky-950/60 hover:bg-sky-900/60 text-sky-200 text-xs font-semibold"
                  >
                    <span>Về màn hình chờ</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={adminActionBusy || quiz.status === 'FINISHED'}
                  onClick={() => void handleAdminQuickStatus('FINISHED')}
                  className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-slate-200 text-xs font-semibold"
                >
                  <span>Chốt kết quả</span>
                </button>
                <Link
                  to="/admin/community"
                  className="inline-flex items-center gap-1 min-h-8 px-3 py-1 rounded-lg border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Quản lý đề</span>
                </Link>
              </div>
            </div>
            <p className="text-xs text-amber-200/80">
              Lưu ý: Bấm <strong>Mở đề ngay</strong> sẽ tự cập nhật giờ bắt đầu theo hiện tại để mở
              cửa sổ làm bài mới. Tài khoản Quản trị viên dùng để điều khiển và xem đề — nếu muốn
              thử nộp bài và nhận xu, hãy đăng nhập bằng tài khoản <strong>Học sinh</strong>.
            </p>
          </div>
        )}

        {loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            <span className="text-sm">Đang tải lịch thi Mini-Quiz 21h...</span>
          </div>
        ) : (
          <>
            {/* GIAI ĐOẠN CHƯA ĐẾN 21:00 (TRƯỚC 20:55 CHỈ BÁO CHƯA ĐẾN GIỜ; TỪ 20:55 HIỆN THÊM ĐỒNG HỒ ĐẾM NGƯỢC ĐẾN 21:00 BÊN DƯỚI) */}
            {(phase === 'UPCOMING' || phase === 'WAITING_2055') && (
              <section
                className={`bg-slate-900 rounded-2xl p-8 sm:p-12 text-center space-y-6 border ${
                  phase === 'WAITING_2055' ? 'border-amber-500/45' : 'border-slate-800'
                }`}
              >
                <div
                  className={`inline-flex items-center justify-center w-14 h-14 rounded-2xl border mx-auto ${
                    phase === 'WAITING_2055'
                      ? 'bg-amber-500/15 border-amber-400/40'
                      : 'bg-slate-950 border-slate-800'
                  }`}
                >
                  {phase === 'WAITING_2055' ? (
                    <BellRing className="w-7 h-7 text-amber-300" />
                  ) : (
                    <Clock className="w-7 h-7 text-amber-300" />
                  )}
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                    {phase === 'WAITING_2055'
                      ? 'Sắp đến giờ mở đề · Phòng chờ 20:55 đang mở'
                      : 'Thông báo lịch thi Mini-Quiz'}
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                    {isBefore2100
                      ? 'Chưa đến giờ thi Mini-Quiz'
                      : 'Đợt thi Mini-Quiz hôm nay đã kết thúc'}
                  </h2>
                  <p className="text-base sm:text-lg font-semibold text-sky-300">
                    Mini-Quiz bắt đầu lúc <span className="font-mono text-amber-300">21:00</span>{' '}
                    hàng ngày.
                  </p>
                  <p className="text-sm text-slate-300 max-w-lg mx-auto leading-relaxed">
                    {phase === 'WAITING_2055' ? (
                      <>
                        Giữ nguyên màn hình này — đúng{' '}
                        <strong className="font-mono text-white">21:00</strong> hệ thống sẽ tự động
                        mở 5 câu hỏi trắc nghiệm ({quiz?.duration_seconds ?? 60} giây), thưởng{' '}
                        <strong className="text-amber-300">
                          +{quiz?.coins_per_correct ?? 1} xu/câu đúng
                        </strong>
                        .
                      </>
                    ) : (
                      <>
                        Từ <strong className="text-amber-300 font-mono">20:55</strong> mỗi tối,
                        đồng hồ đếm ngược đến <strong className="text-white font-mono">21:00</strong>{' '}
                        sẽ tự động xuất hiện ngay bên dưới. Đúng{' '}
                        <strong className="text-white font-mono">21:00</strong> hệ thống mở đề 5
                        câu trắc nghiệm nhanh, thưởng{' '}
                        <strong className="text-amber-300">+1 xu/câu đúng</strong>.
                      </>
                    )}
                  </p>
                  <div className="max-w-lg mx-auto mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-100 leading-relaxed flex items-start justify-center gap-2.5 text-left">
                    <Timer className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-amber-300">Lưu ý:</strong> Mỗi bài Mini-Quiz chỉ diễn
                      ra từ <strong className="text-white">1 – 2 phút</strong>. Các bạn học sinh nhớ
                      tham gia đúng giờ <strong className="font-mono text-white">21:00</strong> để
                      không bỏ lỡ lượt thi và cơ hội nhận xu nhé!
                    </span>
                  </div>
                </div>

                {isTodayQuiz && quiz && (
                  <p className="text-xs text-slate-400">
                    Chủ đề tối nay ({quiz.quiz_date}):{' '}
                    <span className="font-semibold text-slate-200">{quiz.title}</span>
                  </p>
                )}

                {/* TỪ 20:55 ĐẾN 21:00: HIỂN THỊ ĐỒNG HỒ ĐẾM NGƯỢC ĐẾN 21:00 NGAY BÊN DƯỚI THÔNG BÁO */}
                {phase === 'WAITING_2055' ? (
                  <div className="max-w-md mx-auto rounded-2xl bg-slate-950/90 border border-amber-500/40 px-6 py-6 space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-300 flex items-center justify-center gap-2">
                      <Timer className="w-4 h-4" />
                      <span>Đếm ngược đến 21:00</span>
                    </p>
                    <p className="font-mono text-6xl sm:text-7xl font-extrabold tabular-nums text-amber-300 tracking-tight">
                      {formatSecClock(secondsUntil2100)}
                    </p>
                    <p className="text-xs text-slate-400 font-mono tabular-nums">
                      Giờ hiện tại: {formatVietnamClock(nowMs)} (GMT+7)
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 font-mono tabular-nums">
                    Giờ hiện tại: {formatVietnamClock(nowMs)} (GMT+7) · Đồng hồ đếm ngược mở lúc
                    20:55
                  </p>
                )}

                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  <Link
                    to="/study-station"
                    className="inline-flex items-center justify-center min-h-11 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    Vào Trạm tự học đêm khuya
                  </Link>
                  <Link
                    to="/"
                    className="inline-flex items-center justify-center min-h-11 px-5 py-2.5 rounded-xl border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    Về trang chủ
                  </Link>
                </div>
              </section>
            )}

            {/* GIAI ĐOẠN 3: ĐANG THI 21:00 (ĐỌC TỪ VIEW public_quiz_questions) */}
            {phase === 'ACTIVE_2100' && quiz && isParent && (
              <section className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-4">
                <Trophy className="w-10 h-10 text-amber-400 mx-auto" />
                <h2 className="text-xl font-bold text-white">
                  Đợt thi Mini-Quiz 21h đang diễn ra cho Học sinh
                </h2>
                <p className="text-sm text-slate-300 max-w-lg mx-auto leading-relaxed">
                  Tài khoản Phụ huynh không tham gia làm bài hay nộp bài thi Mini-Quiz 21h. Khi đợt
                  thi kết thúc, bảng xếp hạng sẽ hiển thị công khai tại đây.
                </p>
                <div className="pt-1">
                  <Link
                    to="/parent"
                    className="inline-flex items-center justify-center min-h-10 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold"
                  >
                    Quay về Cổng Phụ huynh
                  </Link>
                </div>
              </section>
            )}

            {phase === 'ACTIVE_2100' && quiz && !isParent && (
              <section className="space-y-5">
                {/* Thanh đếm ngược 60s / 120s cố định trên đầu khu làm bài */}
                <div className="sticky top-16 z-30 bg-slate-900/95 backdrop-blur-md border border-sky-500/40 rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-sky-300">
                      Đang tính giờ thi · Chọn A/B/C/D cho 5 câu
                    </p>
                    <p className="text-sm font-bold text-white tabular-nums">
                      Đã chọn {answeredCount} / {questions.length || 5} câu
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <div
                      className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl border font-mono text-xl font-bold tabular-nums ${
                        remainingSeconds <= 15
                          ? 'border-red-500/50 bg-red-950/70 text-red-300'
                          : 'border-amber-500/40 bg-slate-950 text-amber-300'
                      }`}
                    >
                      <Timer className="w-5 h-5" />
                      <span>{formatSecClock(remainingSeconds)}</span>
                    </div>

                    <button
                      type="button"
                      disabled={submitting || !profile}
                      onClick={() => void handleSubmitQuiz()}
                      className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold whitespace-nowrap"
                    >
                      {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      <span>{submitting ? 'Đang chấm điểm...' : 'Nộp bài'}</span>
                    </button>
                  </div>
                </div>

                {loadingQuestions ? (
                  <div className="py-16 flex items-center justify-center gap-2 text-slate-300">
                    <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                    <span className="text-sm">Đang tải 5 câu hỏi cho đợt thi...</span>
                  </div>
                ) : questions.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-slate-900 border border-slate-800 text-center space-y-4">
                    <p className="text-sm font-semibold text-white">
                      {quiz.status === 'SCHEDULED'
                        ? 'Đã đến khung giờ 21:00 nhưng đợt thi đang chờ Quản trị viên mở đề.'
                        : 'Chưa tải được câu hỏi cho đợt thi này.'}
                    </p>
                    <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
                      {quiz.status === 'SCHEDULED'
                        ? 'Hệ thống chỉ mở khóa 5 câu hỏi khi kỳ thi chuyển sang trạng thái Đang diễn ra. Trang sẽ tự kiểm tra lại mỗi 10 giây hoặc bạn có thể bấm nút tải lại bên dưới.'
                        : 'Hãy kiểm tra lại xem kỳ thi này đã có đủ 5 câu hỏi chưa, sau đó bấm tải lại.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleManualReloadQuestions()}
                        className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Tải lại đề thi</span>
                      </button>

                      {isAdmin && quiz.status !== 'LIVE_ACTIVE' && (
                        <button
                          type="button"
                          disabled={adminActionBusy}
                          onClick={() => void handleAdminQuickStatus('LIVE_ACTIVE')}
                          className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold"
                        >
                          {adminActionBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>Kích hoạt mở đề 21:00 ngay</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {questions.map((q) => (
                      <article
                        key={q.id}
                        className="bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-bold text-sky-400">
                            Câu {q.question_order} / {questions.length}
                          </span>
                          <span className="text-slate-400">
                            {selectedAnswers[q.id]
                              ? `Đã chọn đáp án ${selectedAnswers[q.id]}`
                              : 'Chưa chọn'}
                          </span>
                        </div>

                        <h3 className="text-base sm:text-lg font-semibold text-white leading-relaxed">
                          {q.content}
                        </h3>

                        {q.image_url && (
                          <div className="inline-block p-2 rounded-xl bg-white/95 border border-slate-700">
                            <img
                              src={q.image_url}
                              alt={`Hình công thức Câu ${q.question_order}`}
                              referrerPolicy="no-referrer"
                              className="max-h-56 object-contain rounded-lg"
                            />
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          {OPTION_KEYS.map((optKey) => {
                            const isSelected = selectedAnswers[q.id] === optKey;
                            return (
                              <button
                                key={optKey}
                                type="button"
                                onClick={() =>
                                  setSelectedAnswers((prev) => {
                                    const next = { ...prev, [q.id]: optKey };
                                    if (quiz) {
                                      writeStoredQuizAttempt(
                                        getQuizAttemptStorageKey(quiz.id, quiz.start_at, profileId),
                                        {
                                          startedAtMs: quizOpenedAtMsRef.current ?? Date.now(),
                                          answers: next,
                                        }
                                      );
                                    }
                                    return next;
                                  })
                                }
                                className={`min-h-12 px-4 py-3 rounded-xl border text-left text-sm transition-colors flex items-start gap-3 ${
                                  isSelected
                                    ? 'border-sky-400 bg-sky-500/20 text-white font-semibold'
                                    : 'border-slate-800 bg-slate-950/70 text-slate-200 hover:border-slate-700'
                                }`}
                              >
                                <span
                                  className={`font-mono font-bold shrink-0 ${
                                    isSelected ? 'text-sky-300' : 'text-slate-400'
                                  }`}
                                >
                                  {optKey}.
                                </span>
                                <span className="leading-snug">{q.options_json?.[optKey] ?? ''}</span>
                              </button>
                            );
                          })}
                        </div>
                      </article>
                    ))}

                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        disabled={submitting || !profile}
                        onClick={() => void handleSubmitQuiz()}
                        className="inline-flex items-center gap-2 min-h-12 px-7 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold"
                      >
                        {submitting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        <span>{submitting ? 'Đang gửi bài...' : 'Nộp bài ngay'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* GIAI ĐOẠN 4: KẾT QUẢ CÁ NHÂN + BẢNG XẾP HẠNG TOP 50 (THEO MILI-GIÂY) */}
            {phase === 'SUBMITTED_OR_FINISHED' && quiz && (
              <div className="space-y-6">
                {/* Thẻ kết quả của học sinh hiện tại từ data.result */}
                {myResult && (
                  <section className="bg-slate-900 border border-emerald-500/40 rounded-2xl p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                        <h2 className="text-lg font-bold text-white">
                          Kết quả bài thi Mini-Quiz 21h của bạn
                        </h2>
                      </div>
                      <span className="text-xs font-mono text-slate-400">
                        +1 xu / câu đúng · tối đa +5 xu
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                        <p className="text-xs text-slate-400">Số câu trả lời đúng</p>
                        <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-white">
                          {myResult.correct_count}{' '}
                          <span className="text-base text-slate-400">/ 5 câu</span>
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                        <p className="text-xs text-slate-400 flex items-center gap-1.5">
                          <Coins className="w-3.5 h-3.5 text-amber-400" />
                          <span>Số xu nhận được</span>
                        </p>
                        <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-300">
                          +{myResult.coins_earned} xu
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                        <p className="text-xs text-slate-400 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-sky-400" />
                          <span>Tổng thời gian hoàn thành</span>
                        </p>
                        <p className="mt-1 font-mono text-xl font-bold tabular-nums text-sky-300">
                          {formatMs(myResult.total_time_ms)}
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Bảng xếp hạng Top 50 đúng và nhanh nhất (từ data.leaderboard, ghim is_me === true) */}
                <section className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Award className="w-5 h-5 text-amber-400" />
                      <h2 className="text-base font-bold text-white">
                        Bảng xếp hạng Top 50 đúng & nhanh nhất (mili-giây)
                      </h2>
                    </div>
                    <span className="text-xs text-slate-400 font-mono tabular-nums">
                      {leaderboard.length} học sinh đã nộp bài
                    </span>
                  </div>

                  {/* GHIM NỔI BẬT DÒNG CÓ is_me === true */}
                  {myLeaderboardEntry && (
                    <div className="px-6 py-3.5 bg-sky-500/15 border-b border-sky-500/30 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-lg font-extrabold tabular-nums text-sky-300">
                          Hạng #{myLeaderboardEntry.rank}
                        </span>
                        <span className="text-sm font-bold text-white">
                          {myLeaderboardEntry.display_name} (Vị trí của bạn)
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                        <span className="font-bold text-white">
                          {myLeaderboardEntry.correct_count}/5 câu đúng
                        </span>
                        <span className="text-sky-300">
                          {formatMs(myLeaderboardEntry.total_time_ms)}
                        </span>
                        <span className="font-bold text-amber-300">
                          +{myLeaderboardEntry.coins_earned} xu
                        </span>
                      </div>
                    </div>
                  )}

                  {loadingLeaderboard ? (
                    <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-sm">
                      <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                      <span>Đang tải Bảng xếp hạng Top 50...</span>
                    </div>
                  ) : leaderboard.length === 0 ? (
                    <p className="py-12 text-center text-sm text-slate-400">
                      Chưa có bài nộp nào cho đợt thi này.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-800 bg-slate-950/60 text-xs text-slate-400">
                            <th className="py-3 px-5 font-semibold">Hạng</th>
                            <th className="py-3 px-5 font-semibold">Học sinh</th>
                            <th className="py-3 px-5 font-semibold text-right">Câu đúng</th>
                            <th className="py-3 px-5 font-semibold text-right">Thời gian (ms)</th>
                            <th className="py-3 px-5 font-semibold text-right">Xu thưởng</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/80">
                          {leaderboard.map((row) => (
                            <tr
                              key={`${row.rank}-${row.user_id}`}
                              className={
                                row.is_me === true
                                  ? 'bg-sky-500/20 text-white font-semibold'
                                  : 'hover:bg-slate-800/40 text-slate-200'
                              }
                            >
                              <td className="py-3 px-5 font-mono font-bold tabular-nums">
                                <span
                                  className={
                                    row.rank === 1
                                      ? 'text-amber-300'
                                      : row.rank === 2
                                      ? 'text-slate-200'
                                      : row.rank === 3
                                      ? 'text-amber-500'
                                      : 'text-slate-400'
                                  }
                                >
                                  #{row.rank}
                                </span>
                              </td>
                              <td className="py-3 px-5">
                                {row.display_name}
                                {row.is_me === true ? ' (Bạn)' : ''}
                              </td>
                              <td className="py-3 px-5 font-mono font-bold tabular-nums text-right">
                                {row.correct_count}/5
                              </td>
                              <td className="py-3 px-5 font-mono text-xs tabular-nums text-right text-sky-300">
                                {formatMs(row.total_time_ms)}
                              </td>
                              <td className="py-3 px-5 font-mono font-bold tabular-nums text-right text-amber-300">
                                +{row.coins_earned} xu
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
          </>
        )}
      </div>
    </main>
  );
}
