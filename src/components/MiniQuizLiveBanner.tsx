import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, BellRing, Clock, Trophy } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  getDailyVietnamScheduleMs,
  getVietnamTodayIso,
  hasActiveQrOverlay,
  QR_OVERLAY_CHANGE_EVENT,
  type MiniQuizSummary,
} from '../lib/miniQuizBroadcast';
import { supabase } from '../lib/supabase';
import { formatCountdown } from '../lib/vietqr';

const ALLOWED_INVITE_ROUTES = new Set(['/', '/lessons', '/study-station', '/my-schedule']);

const DISMISSED_STORAGE_KEY = 'kemnhauhoc_miniquiz_invite_dismissed';

function readDismissedKey(): string | null {
  try {
    return window.sessionStorage.getItem(DISMISSED_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveDismissedKey(key: string): void {
  try {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, key);
  } catch {
    // Bỏ qua nếu sessionStorage bị chặn
  }
}

export function MiniQuizLiveBanner() {
  const { profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [todayQuiz, setTodayQuiz] = useState<MiniQuizSummary | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [dismissedKey, setDismissedKey] = useState<string | null>(() => readDismissedKey());
  // Khi Admin bấm thủ công "20:55 Chờ" ngoài khung giờ thực tế để kiểm thử
  const [manualTriggerUntilMs, setManualTriggerUntilMs] = useState<number | null>(null);
  const [manualTriggerNonce, setManualTriggerNonce] = useState<number>(0);
  const [qrOverlayOpen, setQrOverlayOpen] = useState<boolean>(() => hasActiveQrOverlay());

  useEffect(() => {
    const syncQrOverlay = () => setQrOverlayOpen(hasActiveQrOverlay());
    syncQrOverlay();
    window.addEventListener(QR_OVERLAY_CHANGE_EVENT, syncQrOverlay);
    return () => {
      window.removeEventListener(QR_OVERLAY_CHANGE_EVENT, syncQrOverlay);
    };
  }, []);

  const loadTodayQuiz = useCallback(async () => {
    if (!supabase) return;
    const today = getVietnamTodayIso();

    const { data, error } = await supabase
      .from('mini_quizzes')
      .select(
        'id, quiz_date, title, open_prompt_at, start_at, duration_seconds, coins_per_correct, status'
      )
      .eq('quiz_date', today)
      .neq('status', 'CANCELLED')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      setTodayQuiz(data as MiniQuizSummary);
      return;
    }

    const { data: liveData } = await supabase
      .from('mini_quizzes')
      .select(
        'id, quiz_date, title, open_prompt_at, start_at, duration_seconds, coins_per_correct, status'
      )
      .in('status', ['LIVE_WAITING', 'LIVE_ACTIVE'])
      .order('quiz_date', { ascending: false })
      .limit(1)
      .maybeSingle();

    setTodayQuiz((liveData as MiniQuizSummary | null) ?? null);
  }, []);

  // Cập nhật đồng hồ mỗi 1 giây để tự mở đúng 20:55:00 và tự tắt đúng 21:01:00
  useEffect(() => {
    void loadTodayQuiz();
    const tick = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    const poll = window.setInterval(() => {
      void loadTodayQuiz();
    }, 30_000);

    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [loadTodayQuiz]);

  const isOnMiniQuizPage = location.pathname.startsWith('/mini-quiz');
  const normalizedPath =
    location.pathname.length > 1 && location.pathname.endsWith('/')
      ? location.pathname.slice(0, -1)
      : location.pathname;
  // Chỉ bật hộp mời trên trang duyệt chung của Học sinh/khách, không đè lên Admin, Mentor, Phụ huynh hay màn hình/hộp thoại đang quét mã QR
  const isEligibleRole = !profile || profile.role === 'STUDENT';
  const isEligibleRoute = ALLOWED_INVITE_ROUTES.has(normalizedPath);
  const canShowInviteHere = !isOnMiniQuizPage && isEligibleRole && isEligibleRoute && !qrOverlayOpen;

  // Lắng nghe Realtime Broadcast & thay đổi DB (chỉ khi không ở /mini-quiz để tránh trùng kênh)
  useEffect(() => {
    const client = supabase;
    if (!client || isOnMiniQuizPage || !isEligibleRole) return;

    const triggerManualInvite = (status?: string) => {
      const normalized = String(status ?? '').toUpperCase();
      if (normalized === 'LIVE_WAITING') {
        setManualTriggerUntilMs(Date.now() + 6 * 60 * 1000);
        setManualTriggerNonce((prev) => prev + 1);
      } else if (normalized === 'FINISHED') {
        setManualTriggerUntilMs(null);
      }
      void loadTodayQuiz();
    };

    const channel = client
      .channel('quiz:broadcast', {
        config: { broadcast: { self: true } },
      })
      .on('broadcast', { event: 'quiz_status' }, ({ payload }) => {
        const status =
          payload && typeof payload === 'object'
            ? String((payload as Record<string, unknown>).status ?? '')
            : '';
        triggerManualInvite(status);
      })
      .on('broadcast', { event: 'open_waiting' }, () => {
        triggerManualInvite('LIVE_WAITING');
      })
      .on('broadcast', { event: 'start_quiz' }, () => {
        void loadTodayQuiz();
      })
      .on('broadcast', { event: 'finish_quiz' }, () => {
        triggerManualInvite('FINISHED');
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mini_quizzes' },
        (change) => {
          const next = change.new as Partial<MiniQuizSummary> | null;
          triggerManualInvite(next?.status);
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [isOnMiniQuizPage, isEligibleRole, loadTodayQuiz]);

  const dailySchedule = useMemo(() => getDailyVietnamScheduleMs(nowMs), [nowMs]);

  // Kiểm tra đúng khung giờ tự động 20:55:00 -> 21:01:00 (giờ Việt Nam)
  const isInDailyInviteWindow =
    nowMs >= dailySchedule.waitStartMs && nowMs < dailySchedule.inviteEndMs;

  const isManuallyWaiting =
    manualTriggerUntilMs !== null &&
    nowMs < manualTriggerUntilMs &&
    todayQuiz?.status === 'LIVE_WAITING';

  const isQuizAlreadyFinishedToday =
    todayQuiz?.quiz_date === dailySchedule.todayIso &&
    (todayQuiz.status === 'FINISHED' || todayQuiz.status === 'CANCELLED');

  const shouldShowModal =
    canShowInviteHere &&
    !isQuizAlreadyFinishedToday &&
    (isInDailyInviteWindow || isManuallyWaiting);

  const modalWindowKey = isManuallyWaiting
    ? `manual:${todayQuiz?.id ?? 'quiz'}:${manualTriggerNonce}`
    : `daily:${dailySchedule.todayIso}`;

  if (!shouldShowModal || dismissedKey === modalWindowKey) {
    return null;
  }

  const isPast2100 = nowMs >= dailySchedule.quizStartMs;
  const msUntil2100 = Math.max(0, dailySchedule.quizStartMs - nowMs);
  const msUntilAutoClose = isInDailyInviteWindow
    ? Math.max(0, dailySchedule.inviteEndMs - nowMs)
    : Math.max(0, (manualTriggerUntilMs ?? nowMs) - nowMs);

  const handleAccept = () => {
    setDismissedKey(modalWindowKey);
    saveDismissedKey(modalWindowKey);
    setManualTriggerUntilMs(null);
    navigate('/mini-quiz');
  };

  const handleDecline = () => {
    setDismissedKey(modalWindowKey);
    saveDismissedKey(modalWindowKey);
    setManualTriggerUntilMs(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="miniquiz-invite-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 sm:p-7 space-y-5 text-slate-900">
        {/* Kicker + Biểu tượng */}
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-700">
            <BellRing className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Mini-Quiz 21h hàng ngày</span>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            Tự đóng sau {formatCountdown(msUntilAutoClose)}
          </span>
        </div>

        {/* Nội dung lời mời */}
        <div className="space-y-2">
          <h2
            id="miniquiz-invite-title"
            className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 leading-snug"
          >
            {isPast2100 ? 'Mini-Quiz 21h đã bắt đầu!' : 'Mời bạn tham gia Mini-Quiz 21h!'}
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            {todayQuiz?.title ? (
              <>
                Chủ đề tối nay: <strong className="text-slate-900">{todayQuiz.title}</strong>.{' '}
              </>
            ) : null}
            Hoàn thành nhanh 5 câu trắc nghiệm (mỗi bài chỉ từ{' '}
            <strong className="text-slate-900">1 – 2 phút</strong>) để nhận thưởng{' '}
            <strong className="text-amber-700">
              +{todayQuiz?.coins_per_correct ?? 1} xu/câu đúng
            </strong>{' '}
            và ghi danh Bảng xếp hạng Top 50. Nhớ tham gia đúng giờ{' '}
            <strong className="text-slate-900">21:00</strong> nhé!
          </p>
        </div>

        {/* Đồng hồ đếm ngược ngay trong hộp mời */}
        <div className="rounded-xl bg-sky-50/70 border border-sky-200 px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <Clock className="w-4 h-4 text-sky-600 shrink-0" />
            <span>
              {isPast2100 ? 'Đề thi 21:00 đang mở — vào ngay!' : 'Mở đề chính thức lúc 21:00'}
            </span>
          </div>
          <span className="font-mono text-xl font-extrabold tabular-nums text-amber-600">
            {isPast2100 ? 'LIVE' : formatCountdown(msUntil2100)}
          </span>
        </div>

        {/* 2 nút nhấn: Tham gia & Từ chối */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={handleDecline}
            className="inline-flex items-center justify-center min-h-11 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors whitespace-nowrap"
          >
            Từ chối
          </button>

          <button
            type="button"
            onClick={handleAccept}
            className="inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-sky-500 hover:from-sky-700 hover:to-sky-600 text-white text-sm font-semibold shadow-sm shadow-sky-600/25 transition-all whitespace-nowrap"
          >
            <Trophy className="w-4 h-4 shrink-0" />
            <span>Tham gia</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
}
