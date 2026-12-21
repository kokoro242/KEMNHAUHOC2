import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  AlertCircle,
  CheckCircle2,
  CloudRain,
  Coins,
  Headphones,
  Loader2,
  Moon,
  Music2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import nightBackdropUrl from '../assets/images/study_station_night_1797049446711.jpg';
import { useAuth } from '../contexts/AuthContext';
import { AmbientAudioEngine, type AmbientTrack } from '../lib/ambientAudio';
import { getVietnamTodayIso } from '../lib/miniQuizBroadcast';
import { useSiteSettings } from '../lib/siteSettings';
import { extractSupabaseError, supabase } from '../lib/supabase';
import { formatVND } from '../lib/utils';

const FOCUS_SECONDS = 25 * 60; // 1500 giây (25 phút)
const BREAK_SECONDS = 5 * 60; // 300 giây (5 phút)
const MIN_VALID_ELAPSED_SECONDS = 24 * 60; // Chống gian lận tua nhanh (tối thiểu 24 phút thực tế)
const MAX_REWARDED_SESSIONS_PER_DAY = 4;
const COINS_PER_SESSION = 2;

type PomodoroMode = 'focus' | 'break';

interface PresencePeer {
  key: string;
  display_name: string;
  mode: PomodoroMode;
  running: boolean;
  joined_at: string;
}

interface WeeklyLeaderRow {
  user_id: string;
  display_name: string;
  sessions_count: number;
  total_minutes: number;
  is_current_user: boolean;
}

function getStartOfTodayIso(): string {
  const todayVn = getVietnamTodayIso();
  return new Date(`${todayVn}T00:00:00+07:00`).toISOString();
}

function getStartOfWeekIso(): string {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const dow = now.getDay();
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  now.setDate(now.getDate() + diffToMonday);
  return now.toISOString();
}

const POMODORO_STORAGE_PREFIX = 'kemnhauhoc_study_pomodoro_v1:';
const POMODORO_STALE_MS = 6 * 60 * 60 * 1000;

interface PersistedPomodoroState {
  mode: PomodoroMode;
  running: boolean;
  targetEndMs: number | null;
  pausedSecondsLeft: number;
  activeSessionId: string | null;
  serverStartedAt: string | null;
  savedAtMs: number;
}

function getPomodoroStorageKey(userId: string | null | undefined): string {
  return `${POMODORO_STORAGE_PREFIX}${userId ?? 'guest'}`;
}

function readPersistedPomodoro(key: string): PersistedPomodoroState | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPomodoroState>;
    if (
      (parsed.mode !== 'focus' && parsed.mode !== 'break') ||
      typeof parsed.running !== 'boolean' ||
      typeof parsed.pausedSecondsLeft !== 'number' ||
      typeof parsed.savedAtMs !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.savedAtMs > POMODORO_STALE_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return {
      mode: parsed.mode,
      running: parsed.running,
      targetEndMs: typeof parsed.targetEndMs === 'number' ? parsed.targetEndMs : null,
      pausedSecondsLeft: parsed.pausedSecondsLeft,
      activeSessionId: typeof parsed.activeSessionId === 'string' ? parsed.activeSessionId : null,
      serverStartedAt: typeof parsed.serverStartedAt === 'string' ? parsed.serverStartedAt : null,
      savedAtMs: parsed.savedAtMs,
    };
  } catch {
    return null;
  }
}

function writePersistedPomodoro(key: string, state: PersistedPomodoroState): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Bỏ qua lỗi quota hoặc chế độ ẩn danh
  }
}

function clearPersistedPomodoro(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Bỏ qua lỗi storage
  }
}

function formatTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = String(Math.floor(safe / 60)).padStart(2, '0');
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function StudyStationPage() {
  const { profile, loading: authLoading, refreshProfile } = useAuth();
  const { settings: siteSettings } = useSiteSettings();
  const isParentAccount = profile?.role === 'PARENT';
  const pomodoroStorageKey = getPomodoroStorageKey(profile?.id);

  const enabledCustomTracks = useMemo(
    () => siteSettings.studyMusicTracks.filter((t) => t.enabled && t.audioUrl.trim().length > 0),
    [siteSettings.studyMusicTracks]
  );
  const showBuiltinTracks = siteSettings.studyMusicAllowBuiltin || enabledCustomTracks.length === 0;

  // Audio engine refs (built-in Web Audio synthesizer + custom HTMLAudioElement for Admin MP3 tracks)
  const audioRef = useRef<AmbientAudioEngine | null>(null);
  const customAudioRef = useRef<HTMLAudioElement | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string>('lofi-rain');
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [volumePct, setVolumePct] = useState(45);
  const [muted, setMuted] = useState(false);

  // Pomodoro states
  const [mode, setMode] = useState<PomodoroMode>('focus');
  const [secondsLeft, setSecondsLeft] = useState(FOCUS_SECONDS);
  const [running, setRunning] = useState(false);
  const [startingSession, setStartingSession] = useState(false);
  const [completingSession, setCompletingSession] = useState(false);

  // Authoritative session refs/state for anti-cheat verification & F5 persistence
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [serverStartedAt, setServerStartedAt] = useState<string | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const targetEndMsRef = useRef<number | null>(null);
  const secondsLeftRef = useRef<number>(FOCUS_SECONDS);
  const completedSessionGuardRef = useRef<string | null>(null);
  const restoredStorageKeyRef = useRef<string | null>(null);
  const [pendingRestoredCompleteId, setPendingRestoredCompleteId] = useState<string | null>(null);

  useEffect(() => {
    secondsLeftRef.current = secondsLeft;
  }, [secondsLeft]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  // Daily cap & live coin feedback
  const [todayRewardedCount, setTodayRewardedCount] = useState(0);
  const [liveCoinBalance, setLiveCoinBalance] = useState<number>(profile?.coin_balance ?? 0);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  // Realtime Presence states (study_room:presence)
  const presenceChannelRef = useRef<RealtimeChannel | null>(null);
  const guestIdRef = useRef<string>(
    `guest-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  );
  const [presenceConnected, setPresenceConnected] = useState(false);
  const [activePeers, setActivePeers] = useState<PresencePeer[]>([]);

  // Weekly Top 10 Leaderboard
  const [leaderboard, setLeaderboard] = useState<WeeklyLeaderRow[]>([]);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(true);

  useEffect(() => {
    setLiveCoinBalance(profile?.coin_balance ?? 0);
  }, [profile?.coin_balance]);

  // Initialize & dispose Web Audio synthesizer + custom audio element cleanly
  useEffect(() => {
    audioRef.current = new AmbientAudioEngine();
    const el = new Audio();
    el.loop = true;
    el.preload = 'none';
    customAudioRef.current = el;

    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
      el.pause();
      el.src = '';
      customAudioRef.current = null;
    };
  }, []);

  // Đồng bộ track mặc định từ Admin Settings khi chưa phát nhạc hoặc track hiện tại bị ẩn/xóa
  useEffect(() => {
    const validIds = new Set<string>([
      ...enabledCustomTracks.map((t) => t.id),
      ...(showBuiltinTracks ? ['lofi', 'rain', 'lofi-rain'] : []),
    ]);

    if (!validIds.has(selectedTrackId)) {
      const preferred = validIds.has(siteSettings.studyMusicDefaultTrackId)
        ? siteSettings.studyMusicDefaultTrackId
        : enabledCustomTracks[0]?.id ?? 'lofi-rain';
      setSelectedTrackId(preferred);
    } else if (!audioPlaying && validIds.has(siteSettings.studyMusicDefaultTrackId)) {
      setSelectedTrackId(siteSettings.studyMusicDefaultTrackId);
    }
  }, [
    audioPlaying,
    enabledCustomTracks,
    selectedTrackId,
    showBuiltinTracks,
    siteSettings.studyMusicDefaultTrackId,
  ]);

  // Load today's rewarded session count (cap 4/day)
  const loadTodayCount = useCallback(async () => {
    if (!supabase || !profile) {
      setTodayRewardedCount(0);
      return;
    }

    const { data, error } = await supabase
      .from('study_room_sessions')
      .select('*')
      .eq('user_id', profile.id)
      .gte('started_at', getStartOfTodayIso());

    if (!error && data) {
      const rewarded = (data as Array<Record<string, unknown>>).filter(
        (row) => Number(row.coins_earned ?? row.coins_awarded ?? 0) > 0
      ).length;
      setTodayRewardedCount(rewarded);
    }
  }, [profile]);

  // Load Top 10 most active learners this week
  const loadWeeklyLeaderboard = useCallback(async () => {
    if (!supabase) {
      setLoadingLeaderboard(false);
      return;
    }

    setLoadingLeaderboard(true);

    // 1. Thử gọi RPC nếu admin đã triển khai get_weekly_study_leaderboard
    const rpcRes = await supabase.rpc('get_weekly_study_leaderboard');
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      const rpcRows = rpcRes.data as Array<Record<string, unknown>>;
      const rpcUserIds = Array.from(
        new Set(rpcRows.map((row) => String(row.user_id ?? '')).filter(Boolean))
      );
      const excludedRoles = new Set<string>();
      if (rpcUserIds.length > 0) {
        const { data: roleRows } = await supabase
          .from('users')
          .select('id, role')
          .in('id', rpcUserIds);
        for (const u of (roleRows as Array<{ id: string; role?: string }> | null) ?? []) {
          if (u.role === 'PARENT' || u.role === 'ADMIN') {
            excludedRoles.add(u.id);
          }
        }
      }

      const mapped: WeeklyLeaderRow[] = rpcRows
        .filter((row) => !excludedRoles.has(String(row.user_id ?? '')))
        .slice(0, 10)
        .map((row, idx) => {
          const uid = String(row.user_id ?? idx);
          return {
            user_id: uid,
            display_name: String(row.full_name ?? row.display_name ?? `Học sinh #${uid.slice(0, 4)}`),
            sessions_count: Number(row.sessions_count ?? row.total_sessions ?? 0),
            total_minutes: Number(row.total_minutes ?? 0),
            is_current_user: Boolean(profile && uid === profile.id),
          };
        });
      setLeaderboard(mapped);
      setLoadingLeaderboard(false);
      return;
    }

    // 2. Fallback: tổng hợp trực tiếp từ study_room_sessions trong tuần hiện tại (từ Thứ 2 00:00)
    const { data: sessionRows, error } = await supabase
      .from('study_room_sessions')
      .select('*')
      .gte('started_at', getStartOfWeekIso())
      .limit(500);

    if (error || !sessionRows) {
      setLeaderboard([]);
      setLoadingLeaderboard(false);
      return;
    }

    const agg = new Map<string, { sessions: number; minutes: number }>();
    for (const row of sessionRows as Array<Record<string, unknown>>) {
      const uid = String(row.user_id ?? '');
      if (!uid) continue;
      const endedAt = typeof row.ended_at === 'string' ? row.ended_at : null;
      const coinsVal = Number(row.coins_earned ?? row.coins_awarded ?? 0);
      const explicitMins = Number(row.duration_minutes ?? 0);
      const mins = explicitMins > 0 ? explicitMins : endedAt || coinsVal > 0 ? 25 : 0;
      if (mins <= 0 && !endedAt && coinsVal <= 0) continue;
      const prev = agg.get(uid) ?? { sessions: 0, minutes: 0 };
      agg.set(uid, {
        sessions: prev.sessions + 1,
        minutes: prev.minutes + (mins > 0 ? mins : 25),
      });
    }

    const sortedCandidates = Array.from(agg.entries())
      .sort((a, b) => b[1].minutes - a[1].minutes || b[1].sessions - a[1].sessions)
      .slice(0, 40);

    const userIds = sortedCandidates.map(([uid]) => uid);
    const nameMap = new Map<string, string>();
    const excludedIds = new Set<string>();
    if (userIds.length > 0) {
      const { data: userRows } = await supabase
        .from('users')
        .select('id, full_name, role')
        .in('id', userIds);

      if (userRows) {
        for (const u of userRows as Array<{ id: string; full_name: string; role?: string }>) {
          nameMap.set(u.id, u.full_name);
          if (u.role === 'PARENT' || u.role === 'ADMIN') {
            excludedIds.add(u.id);
          }
        }
      }
    }

    const sortedTop10 = sortedCandidates
      .filter(([uid]) => !excludedIds.has(uid))
      .slice(0, 10);

    const finalBoard: WeeklyLeaderRow[] = sortedTop10.map(([uid, stats]) => ({
      user_id: uid,
      display_name:
        profile && uid === profile.id
          ? profile.full_name
          : nameMap.get(uid) || `Học sinh #${uid.slice(0, 6).toUpperCase()}`,
      sessions_count: stats.sessions,
      total_minutes: stats.minutes,
      is_current_user: Boolean(profile && uid === profile.id),
    }));

    setLeaderboard(finalBoard);
    setLoadingLeaderboard(false);
  }, [profile]);

  useEffect(() => {
    void loadTodayCount();
    void loadWeeklyLeaderboard();
  }, [loadTodayCount, loadWeeklyLeaderboard]);

  // Supabase Realtime Presence (kênh study_room:presence)
  useEffect(() => {
    const client = supabase;
    if (!client) return;

    const presenceKey = profile?.id ?? guestIdRef.current;
    const displayName = profile?.full_name ?? 'Khách tự học';

    const channel = client.channel('study_room:presence', {
      config: {
        presence: { key: presenceKey },
      },
    });
    presenceChannelRef.current = channel;

    const syncPeers = () => {
      const state = channel.presenceState<Record<string, unknown>>();
      const list: PresencePeer[] = [];

      Object.entries(state).forEach(([key, entries]) => {
        const latest = entries[entries.length - 1];
        if (!latest) return;
        list.push({
          key,
          display_name: String(latest.display_name ?? 'Bạn học'),
          mode: latest.mode === 'break' ? 'break' : 'focus',
          running: Boolean(latest.running),
          joined_at: String(latest.joined_at ?? ''),
        });
      });

      setActivePeers(list);
    };

    channel
      .on('presence', { event: 'sync' }, syncPeers)
      .on('presence', { event: 'join' }, syncPeers)
      .on('presence', { event: 'leave' }, syncPeers)
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          setPresenceConnected(true);
          // Không tính Phụ huynh vào danh sách người đang tự học trong phòng
          if (!isParentAccount) {
            await channel.track({
              user_id: presenceKey,
              display_name: displayName,
              mode: 'focus',
              running: false,
              joined_at: new Date().toISOString(),
            });
          }
        }
      });

    return () => {
      setPresenceConnected(false);
      presenceChannelRef.current = null;
      void client.removeChannel(channel);
    };
  }, [profile?.id, profile?.full_name, isParentAccount]);

  // Update presence payload when Pomodoro running/mode state changes
  useEffect(() => {
    const channel = presenceChannelRef.current;
    if (!channel || !presenceConnected || isParentAccount) return;

    void channel.track({
      user_id: profile?.id ?? guestIdRef.current,
      display_name: profile?.full_name ?? 'Khách tự học',
      mode,
      running,
      joined_at: new Date().toISOString(),
    });
  }, [mode, running, presenceConnected, profile?.id, profile?.full_name, isParentAccount]);

  // Server-verified completion of a 25-minute Focus Pomodoro session
  const handleCompleteFocusSession = useCallback(
    async (sessionIdOverride?: string | null) => {
      if (isParentAccount) return;
      clearPersistedPomodoro(pomodoroStorageKey);
      audioRef.current?.playCompletionChime();

      if (!supabase || !profile) {
        setStatusMessage({
          type: 'info',
          text: 'Hoàn thành 25 phút tập trung! Hãy đăng nhập tài khoản Học sinh để tích +2 xu mỗi phiên.',
        });
        return;
      }

      const targetSessionId = sessionIdOverride ?? activeSessionIdRef.current ?? activeSessionId;
      if (!targetSessionId) {
        setStatusMessage({
          type: 'error',
          text: 'Phiên học này chưa được ghi nhận trên máy chủ lúc bắt đầu nên chưa thể cộng xu. Hãy bấm "Bắt đầu học" phiên mới và kiểm tra thông báo xác nhận bên dưới đồng hồ.',
        });
        return;
      }

      if (completedSessionGuardRef.current === targetSessionId) {
        return;
      }
      completedSessionGuardRef.current = targetSessionId;

      setCompletingSession(true);
      setStatusMessage(null);

      // 1. Gọi RPC complete_study_session trên server (tự xác thực thời gian & giới hạn 4 lượt/ngày)
      const rpcRes = await supabase.rpc('complete_study_session', {
        p_session_id: targetSessionId,
      });

      if (!rpcRes.error) {
        const payload = (rpcRes.data ?? {}) as Record<string, unknown>;
        const coinsAwarded = Number(
          payload.coins_awarded ?? payload.coins_earned ?? COINS_PER_SESSION
        );
        const nextBalance =
          payload.new_coin_balance !== undefined
            ? Number(payload.new_coin_balance)
            : liveCoinBalance + coinsAwarded;

        setLiveCoinBalance(nextBalance);
        setActiveSessionId(null);
        activeSessionIdRef.current = null;
        setServerStartedAt(null);
        setCompletingSession(false);

        await refreshProfile();
        void loadTodayCount();
        void loadWeeklyLeaderboard();

        setStatusMessage({
          type: coinsAwarded > 0 ? 'success' : 'info',
          text:
            coinsAwarded > 0
              ? `Chúc mừng! Hoàn thành phiên 25 phút hợp lệ — đã cộng +${coinsAwarded} xu vào ví xu (Số dư mới: ${nextBalance} xu).`
              : String(
                  payload.message ??
                    `Bạn đã đạt giới hạn tối đa ${MAX_REWARDED_SESSIONS_PER_DAY} lượt tự học cộng xu trong ngày hôm nay.`
                ),
        });
        return;
      }

      const rpcErrCode = String(rpcRes.error.code ?? '');
      const rpcErrMsg = String(rpcRes.error.message ?? '');
      const isMissingRpc =
        rpcErrCode === 'PGRST202' ||
        rpcErrCode === '42883' ||
        rpcErrMsg.toLowerCase().includes('could not find the function');

      if (!isMissingRpc) {
        setCompletingSession(false);
        completedSessionGuardRef.current = null;
        setStatusMessage({
          type: 'error',
          text: `Không thể cộng xu cho phiên học này: ${rpcErrMsg || extractSupabaseError('complete_study_session', rpcRes.error).message}`,
        });
        return;
      }

      // 2. Fallback (chỉ chạy khi DB chưa có RPC complete_study_session)
      const { data: sessionRow, error: fetchErr } = await supabase
        .from('study_room_sessions')
        .select('*')
        .eq('id', targetSessionId)
        .eq('user_id', profile.id)
        .maybeSingle();

      if (fetchErr || !sessionRow) {
        setCompletingSession(false);
        completedSessionGuardRef.current = null;
        setStatusMessage({
          type: 'error',
          text: `Không thể xác thực phiên học trên server: ${
            fetchErr ? extractSupabaseError('study_room_sessions', fetchErr).message : 'Không tìm thấy phiên.'
          }`,
        });
        return;
      }

      const row = sessionRow as {
        id: string;
        started_at: string;
        ended_at: string | null;
      };

      if (row.ended_at) {
        setCompletingSession(false);
        return;
      }

      const dbStartedMs = new Date(row.started_at).getTime();
      const elapsedSeconds = Math.floor((Date.now() - dbStartedMs) / 1000);

      if (elapsedSeconds < MIN_VALID_ELAPSED_SECONDS) {
        setCompletingSession(false);
        completedSessionGuardRef.current = null;
        setStatusMessage({
          type: 'error',
          text: `Phát hiện thời gian thực tế chưa đủ 25 phút (${Math.max(
            0,
            Math.floor(elapsedSeconds / 60)
          )} phút). Hệ thống từ chối cộng xu để chống gian lận tua đồng hồ.`,
        });
        return;
      }

      // Kiểm tra giới hạn tối đa 4 lượt tự học cộng xu/ngày
      const { data: todayRows } = await supabase
        .from('study_room_sessions')
        .select('*')
        .eq('user_id', profile.id)
        .gte('started_at', getStartOfTodayIso());

      const rewardedToday = (
        (todayRows as Array<Record<string, unknown>> | null) ?? []
      ).filter((r) => Number(r.coins_earned ?? r.coins_awarded ?? 0) > 0).length;

      const coinsToAward = rewardedToday < MAX_REWARDED_SESSIONS_PER_DAY ? COINS_PER_SESSION : 0;

      const endedIso = new Date().toISOString();
      let updateSessionErr: { code?: string; message?: string } | null = null;
      const updatePayloads: Array<Record<string, unknown>> = [
        { ended_at: endedIso, coins_earned: coinsToAward, status: 'COMPLETED' },
        { ended_at: endedIso, coins_earned: coinsToAward },
        { ended_at: endedIso, duration_minutes: 25, coins_awarded: coinsToAward },
      ];

      for (const payload of updatePayloads) {
        const res = await supabase
          .from('study_room_sessions')
          .update(payload)
          .eq('id', targetSessionId)
          .eq('user_id', profile.id);
        if (!res.error) {
          updateSessionErr = null;
          break;
        }
        updateSessionErr = res.error;
      }

      if (updateSessionErr) {
        setCompletingSession(false);
        completedSessionGuardRef.current = null;
        setStatusMessage({
          type: 'error',
          text: `Không thể chốt phiên học: ${extractSupabaseError('study_room_sessions', updateSessionErr).message}`,
        });
        return;
      }

      if (coinsToAward > 0) {
        const nextBalance = liveCoinBalance + coinsToAward;

        // Cập nhật số dư ví xu trên bảng users (kiểm tra lỗi rõ ràng)
        const { error: balanceErr } = await supabase
          .from('users')
          .update({ coin_balance: nextBalance })
          .eq('id', profile.id);

        if (balanceErr) {
          setCompletingSession(false);
          completedSessionGuardRef.current = null;
          setStatusMessage({
            type: 'error',
            text: `Phiên học đã kết thúc nhưng không thể tự cộng xu do phân quyền CSDL (${extractSupabaseError('users', balanceErr).message}). Vui lòng cài hàm complete_study_session trong Supabase.`,
          });
          return;
        }

        // Ghi sổ cái coin_ledger
        const { error: ledgerErr } = await supabase.from('coin_ledger').insert({
          user_id: profile.id,
          delta: coinsToAward,
          balance_after: nextBalance,
          source: 'STUDY_ROOM',
          description: 'Hoàn thành 1 phiên Pomodoro 25 phút tại Trạm tự học đêm khuya',
          reference_id: targetSessionId,
        });

        if (ledgerErr) {
          await supabase.from('coin_ledger').insert({
            user_id: profile.id,
            amount: coinsToAward,
            balance_after: nextBalance,
            reason: 'STUDY_ROOM_POMODORO',
          });
        }

        setLiveCoinBalance(nextBalance);
        await refreshProfile();

        setStatusMessage({
          type: 'success',
          text: `Tuyệt vời! Bạn vừa hoàn thành 25 phút tập trung và nhận +${coinsToAward} xu (Số dư mới: ${nextBalance} xu).`,
        });
      } else {
        setStatusMessage({
          type: 'info',
          text: `Bạn đã hoàn thành 25 phút học! Hôm nay bạn đã nhận đủ tối đa ${MAX_REWARDED_SESSIONS_PER_DAY}/${MAX_REWARDED_SESSIONS_PER_DAY} lượt tự học cộng xu (+${MAX_REWARDED_SESSIONS_PER_DAY * COINS_PER_SESSION} xu/ngày).`,
        });
      }

      setActiveSessionId(null);
      activeSessionIdRef.current = null;
      setServerStartedAt(null);
      setCompletingSession(false);
      void loadTodayCount();
      void loadWeeklyLeaderboard();
    },
    [
      activeSessionId,
      isParentAccount,
      liveCoinBalance,
      loadTodayCount,
      loadWeeklyLeaderboard,
      pomodoroStorageKey,
      profile,
      refreshProfile,
    ]
  );

  // Khôi phục tiến độ đồng hồ Pomodoro sau khi F5 hoặc quay lại từ trang khác
  useEffect(() => {
    if (authLoading) return;
    if (isParentAccount) {
      targetEndMsRef.current = null;
      setRunning(false);
      return;
    }
    if (restoredStorageKeyRef.current === pomodoroStorageKey) return;
    restoredStorageKeyRef.current = pomodoroStorageKey;

    const saved = readPersistedPomodoro(pomodoroStorageKey);
    if (!saved) return;

    if (saved.running && saved.targetEndMs) {
      const rem = Math.max(0, Math.ceil((saved.targetEndMs - Date.now()) / 1000));
      if (rem > 0) {
        setMode(saved.mode);
        setActiveSessionId(saved.activeSessionId);
        setServerStartedAt(saved.serverStartedAt);
        setSecondsLeft(rem);
        secondsLeftRef.current = rem;
        targetEndMsRef.current = saved.targetEndMs;
        setRunning(true);
        setStatusMessage({
          type: 'info',
          text: 'Đã tự động khôi phục đồng hồ Pomodoro đang chạy của bạn.',
        });
      } else {
        // Phiên học đã chạy hết 25 phút trong lúc học sinh tải lại trang / chuyển trang
        clearPersistedPomodoro(pomodoroStorageKey);
        targetEndMsRef.current = null;
        setRunning(false);
        if (
          saved.mode === 'focus' &&
          saved.activeSessionId &&
          Date.now() - saved.targetEndMs < 2 * 60 * 60 * 1000
        ) {
          setMode('focus');
          setActiveSessionId(saved.activeSessionId);
          setServerStartedAt(saved.serverStartedAt);
          setSecondsLeft(0);
          secondsLeftRef.current = 0;
          setPendingRestoredCompleteId(saved.activeSessionId);
        } else {
          setMode('focus');
          setSecondsLeft(FOCUS_SECONDS);
          secondsLeftRef.current = FOCUS_SECONDS;
          if (saved.mode === 'break') {
            setStatusMessage({
              type: 'info',
              text: 'Hết 5 phút nghỉ ngơi! Hãy bấm "Bắt đầu học" cho phiên tập trung tiếp theo.',
            });
          }
        }
      }
    } else if (
      !saved.running &&
      saved.pausedSecondsLeft > 0 &&
      saved.pausedSecondsLeft < (saved.mode === 'focus' ? FOCUS_SECONDS : BREAK_SECONDS)
    ) {
      setMode(saved.mode);
      setSecondsLeft(saved.pausedSecondsLeft);
      secondsLeftRef.current = saved.pausedSecondsLeft;
      setActiveSessionId(saved.activeSessionId);
      setServerStartedAt(saved.serverStartedAt);
      targetEndMsRef.current = null;
      setRunning(false);
    }
  }, [authLoading, isParentAccount, pomodoroStorageKey]);

  // Chốt phiên Focus nếu phiên vừa kết thúc trong lúc người dùng chuyển trang / F5
  useEffect(() => {
    if (!pendingRestoredCompleteId) return;
    const sessionId = pendingRestoredCompleteId;
    setPendingRestoredCompleteId(null);
    void handleCompleteFocusSession(sessionId);
  }, [pendingRestoredCompleteId, handleCompleteFocusSession]);

  // Wall-clock accurate countdown ticker (không phụ thuộc secondsLeft để tránh tạo lại interval mỗi giây)
  useEffect(() => {
    if (!running || isParentAccount) return;

    if (!targetEndMsRef.current) {
      targetEndMsRef.current = Date.now() + secondsLeftRef.current * 1000;
    }

    const interval = window.setInterval(() => {
      if (!targetEndMsRef.current) return;
      const remaining = Math.max(0, Math.ceil((targetEndMsRef.current - Date.now()) / 1000));
      setSecondsLeft(remaining);

      if (remaining <= 0) {
        window.clearInterval(interval);
        targetEndMsRef.current = null;
        setRunning(false);
        clearPersistedPomodoro(pomodoroStorageKey);
        if (mode === 'focus') {
          void handleCompleteFocusSession();
        } else {
          audioRef.current?.playCompletionChime();
          setStatusMessage({
            type: 'info',
            text: 'Hết 5 phút nghỉ ngơi! Hãy chuyển sang phiên Tập trung 25 phút để tiếp tục.',
          });
        }
      }
    }, 500);

    return () => window.clearInterval(interval);
  }, [running, mode, isParentAccount, pomodoroStorageKey, handleCompleteFocusSession]);

  const handleStartOrPause = async () => {
    if (isParentAccount) return;

    if (running) {
      // Tạm dừng đồng hồ & lưu tiến độ tạm dừng
      const exactRemaining = targetEndMsRef.current
        ? Math.max(1, Math.ceil((targetEndMsRef.current - Date.now()) / 1000))
        : secondsLeftRef.current;
      targetEndMsRef.current = null;
      setSecondsLeft(exactRemaining);
      secondsLeftRef.current = exactRemaining;
      setRunning(false);
      writePersistedPomodoro(pomodoroStorageKey, {
        mode,
        running: false,
        targetEndMs: null,
        pausedSecondsLeft: exactRemaining,
        activeSessionId,
        serverStartedAt,
        savedAtMs: Date.now(),
      });
      return;
    }

    setStatusMessage(null);
    let sessionIdToPersist = activeSessionId;
    let startedAtToPersist = serverStartedAt;

    // Nếu bắt đầu phiên Focus mới và chưa có bản ghi study_room_sessions -> khởi tạo theo giờ máy chủ
    if (mode === 'focus' && !activeSessionIdRef.current && supabase && profile) {
      setStartingSession(true);
      let created: { id: string; started_at: string } | null = null;
      let startError: { code?: string; message?: string } | null = null;

      // Ưu tiên gọi RPC start_study_session (dùng NOW() trên server, không phụ thuộc đồng hồ máy khách hay RLS)
      const startRpc = await supabase.rpc('start_study_session');
      if (!startRpc.error && startRpc.data) {
        const raw = Array.isArray(startRpc.data)
          ? (startRpc.data[0] as Record<string, unknown> | undefined)
          : (startRpc.data as Record<string, unknown>);
        if (raw && typeof raw.id === 'string') {
          created = {
            id: raw.id,
            started_at:
              typeof raw.started_at === 'string' ? raw.started_at : new Date().toISOString(),
          };
        }
      } else {
        // Fallback: insert trực tiếp (không truyền started_at của máy khách để DB tự gán NOW() nếu có default)
        let directRes = await supabase
          .from('study_room_sessions')
          .insert({ user_id: profile.id })
          .select('id, started_at')
          .single();

        if (directRes.error) {
          directRes = await supabase
            .from('study_room_sessions')
            .insert({
              user_id: profile.id,
              started_at: new Date().toISOString(),
            })
            .select('id, started_at')
            .single();
        }

        if (directRes.error) {
          startError = directRes.error;
        } else if (directRes.data) {
          created = directRes.data as { id: string; started_at: string };
        }
      }

      setStartingSession(false);

      if (created) {
        sessionIdToPersist = created.id;
        startedAtToPersist = created.started_at;
        setActiveSessionId(created.id);
        activeSessionIdRef.current = created.id;
        setServerStartedAt(created.started_at);
        completedSessionGuardRef.current = null;
      } else if (startError) {
        setStatusMessage({
          type: 'error',
          text: `Không thể khởi tạo phiên học trên máy chủ (${extractSupabaseError('study_room_sessions', startError).message}). Đồng hồ vẫn chạy cục bộ nhưng sẽ chưa cộng xu cho phiên này.`,
        });
      }
    }

    const durationToRun =
      secondsLeftRef.current > 0
        ? secondsLeftRef.current
        : mode === 'focus'
          ? FOCUS_SECONDS
          : BREAK_SECONDS;
    const nextTargetEndMs = Date.now() + durationToRun * 1000;
    setSecondsLeft(durationToRun);
    secondsLeftRef.current = durationToRun;
    targetEndMsRef.current = nextTargetEndMs;
    setRunning(true);
    writePersistedPomodoro(pomodoroStorageKey, {
      mode,
      running: true,
      targetEndMs: nextTargetEndMs,
      pausedSecondsLeft: durationToRun,
      activeSessionId: sessionIdToPersist,
      serverStartedAt: startedAtToPersist,
      savedAtMs: Date.now(),
    });
  };

  const handleSwitchMode = (nextMode: PomodoroMode) => {
    if (isParentAccount) return;
    targetEndMsRef.current = null;
    setRunning(false);
    setMode(nextMode);
    const nextSec = nextMode === 'focus' ? FOCUS_SECONDS : BREAK_SECONDS;
    setSecondsLeft(nextSec);
    secondsLeftRef.current = nextSec;
    if (nextMode === 'break') {
      setActiveSessionId(null);
      activeSessionIdRef.current = null;
      setServerStartedAt(null);
    }
    clearPersistedPomodoro(pomodoroStorageKey);
  };

  const handleResetTimer = () => {
    if (isParentAccount) return;
    targetEndMsRef.current = null;
    setRunning(false);
    const nextSec = mode === 'focus' ? FOCUS_SECONDS : BREAK_SECONDS;
    setSecondsLeft(nextSec);
    secondsLeftRef.current = nextSec;
    setActiveSessionId(null);
    activeSessionIdRef.current = null;
    setServerStartedAt(null);
    setStatusMessage(null);
    clearPersistedPomodoro(pomodoroStorageKey);
  };

  // Ambient Audio handlers (supports both Admin custom audio files & built-in synthesizer)
  const isBuiltinTrack = (trackId: string): trackId is AmbientTrack =>
    trackId === 'lofi' || trackId === 'rain' || trackId === 'lofi-rain';

  const startTrackById = async (trackId: string) => {
    setAudioError(null);

    if (isBuiltinTrack(trackId)) {
      if (customAudioRef.current) {
        customAudioRef.current.pause();
      }
      if (!audioRef.current) return;
      await audioRef.current.start(trackId);
      audioRef.current.setVolume(volumePct / 100);
      audioRef.current.setMuted(muted);
      setAudioPlaying(true);
      return;
    }

    const customTrack = enabledCustomTracks.find((t) => t.id === trackId);
    if (!customTrack || !customAudioRef.current) return;

    audioRef.current?.stop();
    const el = customAudioRef.current;
    if (el.src !== customTrack.audioUrl) {
      el.src = customTrack.audioUrl;
    }
    el.volume = Math.max(0, Math.min(1, volumePct / 100));
    el.muted = muted;

    try {
      await el.play();
      setAudioPlaying(true);
    } catch {
      setAudioPlaying(false);
      setAudioError(
        `Không thể phát file nhạc "${customTrack.title}". Hãy kiểm tra lại đường dẫn file âm thanh hoặc chọn bản nhạc khác.`
      );
    }
  };

  const handleToggleAudio = async () => {
    if (audioPlaying) {
      audioRef.current?.stop();
      customAudioRef.current?.pause();
      setAudioPlaying(false);
    } else {
      await startTrackById(selectedTrackId);
    }
  };

  const handleSelectTrack = async (nextTrackId: string) => {
    setSelectedTrackId(nextTrackId);
    await startTrackById(nextTrackId);
  };

  const handleVolumeChange = (nextPct: number) => {
    setVolumePct(nextPct);
    const vol = Math.max(0, Math.min(1, nextPct / 100));
    if (nextPct > 0 && muted) {
      setMuted(false);
      audioRef.current?.setMuted(false);
      if (customAudioRef.current) customAudioRef.current.muted = false;
    }
    audioRef.current?.setVolume(vol);
    if (customAudioRef.current) customAudioRef.current.volume = vol;
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    audioRef.current?.setMuted(nextMuted);
    if (customAudioRef.current) customAudioRef.current.muted = nextMuted;
  };

  const totalDuration = mode === 'focus' ? FOCUS_SECONDS : BREAK_SECONDS;
  const progressPercent = Math.min(
    100,
    Math.max(0, ((totalDuration - secondsLeft) / totalDuration) * 100)
  );
  const coinTarget = Math.max(10, siteSettings.coinExchangeCoinsRequired);
  const coinDiscountVnd = siteSettings.coinExchangeDiscountVnd;
  const coinProgressTo100 = Math.min(100, Math.round((liveCoinBalance / coinTarget) * 100));
  const liveLearnerCount = Math.max(activePeers.length, presenceConnected ? 1 : 0);

  const focusingCount = useMemo(
    () => activePeers.filter((p) => p.running && p.mode === 'focus').length,
    [activePeers]
  );

  return (
    <main className="relative min-h-[calc(100vh-4rem)] bg-slate-950 text-slate-100 overflow-hidden">
      {/* Relaxing Late-Night Study Backdrop Image + Calibrated Dark Scrim */}
      <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
        <img
          src={nightBackdropUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/90 via-slate-950/80 to-slate-950/95" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(56,189,248,0.2),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(249,115,22,0.14),transparent_55%)]" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12 space-y-8">
        {/* Top Header + Live Realtime Presence Counter */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-sky-300">
              <Moon className="w-4 h-4" />
              <span>Trạm tự học đêm khuya · Không gian tập trung sâu</span>
            </p>
            <h1 className="mt-2 text-3xl sm:text-4xl font-extrabold tracking-tight text-white [text-wrap:balance]">
              Học cùng nhau mỗi tối, tích xu đổi học phí
            </h1>
            <p className="mt-2 text-sm sm:text-base text-slate-300 leading-relaxed tracking-[0.01em]">
              Mỗi phiên Pomodoro 25 phút hợp lệ được cộng{' '}
              <strong className="font-semibold text-amber-300">+2 xu</strong> (tối đa{' '}
              {MAX_REWARDED_SESSIONS_PER_DAY} lượt/ngày). Âm thanh Lofi & tiếng mưa đêm dịu nhẹ
              giúp duy trì mạch ôn thi THPT.
            </p>
          </div>

          {/* Bộ đếm trực tiếp Realtime Presence (study_room:presence) */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl px-5 py-4 flex items-center gap-4 shrink-0">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-300 shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full ${
                    presenceConnected ? 'bg-emerald-400' : 'bg-slate-500'
                  }`}
                />
                <span>
                  {presenceConnected
                    ? 'Đang kết nối phòng học trực tuyến'
                    : 'Đang kết nối phòng học...'}
                </span>
              </div>
              <p className="mt-0.5 text-base font-bold text-white tabular-nums">
                Đang có{' '}
                <span className="font-mono text-sky-300">{liveLearnerCount}</span> người cùng học
              </p>
              {focusingCount > 0 && (
                <p className="text-xs text-slate-400 tabular-nums">
                  {focusingCount} bạn đang bật đồng hồ Pomodoro
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT STAGE (7 cols): Pomodoro Timer + Ambient Sound Mixer */}
          <div className="lg:col-span-7 space-y-6">
            {/* Đồng hồ Pomodoro 25/5 */}
            <section className="bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
              {isParentAccount ? (
                <div className="py-8 text-center space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 inline-flex items-center justify-center text-amber-300 mx-auto">
                    <AlertCircle className="w-7 h-7" />
                  </div>
                  <div className="space-y-2 max-w-md mx-auto">
                    <h2 className="text-xl font-bold text-white">
                      Trạm tự học dành cho Học sinh (và Mentor tự học)
                    </h2>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      Tính năng chạy đồng hồ Pomodoro tích +2 xu và Bảng xếp hạng tích cực không áp
                      dụng cho tài khoản Phụ huynh. Phụ huynh có thể theo dõi số xu tích lũy và lịch
                      học của con tại Cổng Phụ huynh.
                    </p>
                  </div>
                  <div className="pt-2">
                    <Link
                      to="/parent"
                      className="inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold transition-colors"
                    >
                      <span>Quay về Cổng Phụ huynh</span>
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
                      <button
                        type="button"
                        onClick={() => handleSwitchMode('focus')}
                        className={`min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                          mode === 'focus'
                            ? 'bg-sky-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Tập trung 25 phút
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwitchMode('break')}
                        className={`min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                          mode === 'break'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Nghỉ ngắn 5 phút
                      </button>
                    </div>

                    {profile && (
                      <p className="text-xs font-mono tabular-nums text-slate-300">
                        Hôm nay:{' '}
                        <strong className="text-amber-300">
                          {todayRewardedCount}/{MAX_REWARDED_SESSIONS_PER_DAY}
                        </strong>{' '}
                        lượt cộng xu
                      </p>
                    )}
                  </div>

                  {/* Digital Clock & Smooth Progress Track */}
                  <div className="py-6 text-center space-y-5">
                    <p className="text-xs font-semibold tracking-wide text-slate-400">
                      {mode === 'focus'
                        ? running
                          ? 'Đang trong phiên tập trung sâu — tiến độ được tự động lưu kể cả khi tải lại trang'
                          : todayRewardedCount >= MAX_REWARDED_SESSIONS_PER_DAY
                            ? `Bạn đã nhận đủ tối đa ${MAX_REWARDED_SESSIONS_PER_DAY}/${MAX_REWARDED_SESSIONS_PER_DAY} lượt cộng xu hôm nay (vẫn có thể học tiếp không cộng xu)`
                            : 'Sẵn sàng cho phiên tập trung 25 phút (+2 xu khi hoàn tất)'
                        : 'Thư giãn mắt, uống nước trong 5 phút trước khi vào phiên tiếp theo'}
                    </p>

                    <div
                      aria-live="off"
                      className="font-mono text-7xl sm:text-8xl font-bold tracking-tight tabular-nums text-white"
                    >
                      {formatTimer(secondsLeft)}
                    </div>

                    {/* Progress bar */}
                    <div className="max-w-md mx-auto">
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            mode === 'focus' ? 'bg-sky-500' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                      {serverStartedAt && mode === 'focus' && (
                        <p className="mt-2 text-xs font-mono text-slate-400 flex items-center justify-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>
                            Đã ghi nhận bắt đầu trên máy chủ lúc{' '}
                            {new Date(serverStartedAt).toLocaleTimeString('vi-VN')}
                          </span>
                        </p>
                      )}
                    </div>

                    {/* Primary Pomodoro Controls */}
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        disabled={startingSession || completingSession}
                        onClick={() => void handleStartOrPause()}
                        className="inline-flex items-center justify-center gap-2 min-h-12 px-7 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                      >
                        {startingSession || completingSession ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : running ? (
                          <Pause className="w-4 h-4" />
                        ) : (
                          <Play className="w-4 h-4" />
                        )}
                        <span>
                          {startingSession
                            ? 'Đang mở phiên...'
                            : completingSession
                            ? 'Đang xác thực +2 xu...'
                            : running
                            ? 'Tạm dừng'
                            : 'Bắt đầu học'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={handleResetTimer}
                        className="inline-flex items-center justify-center gap-2 min-h-12 px-4 py-3 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-slate-200 text-sm font-semibold transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Đặt lại</span>
                      </button>
                    </div>
                  </div>
                </>
              )}

              {statusMessage && (
                <div
                  role="status"
                  className={`p-3.5 rounded-xl border text-sm flex items-start gap-2.5 ${
                    statusMessage.type === 'success'
                      ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                      : statusMessage.type === 'error'
                      ? 'border-red-500/40 bg-red-950/60 text-red-200'
                      : 'border-sky-500/40 bg-sky-950/60 text-sky-200'
                  }`}
                >
                  {statusMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{statusMessage.text}</span>
                </div>
              )}
            </section>

            {/* Trình phát âm thanh nhẹ (Lofi / Tiếng mưa / Lofi + Mưa) */}
            <section className="bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Headphones className="w-5 h-5 text-sky-400 shrink-0" />
                  <div>
                    <h2 className="text-base font-bold text-white">Âm thanh thư giãn ban đêm</h2>
                    <p className="text-xs text-slate-400">
                      Âm thanh tổng hợp không bản quyền — phát mượt không gián đoạn.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleToggleAudio()}
                  className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    audioPlaying
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
                  }`}
                >
                  {audioPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{audioPlaying ? 'Đang phát · Tắt nhạc' : 'Bật âm thanh nền'}</span>
                </button>
              </div>

              {audioError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl border border-amber-500/40 bg-amber-950/50 text-amber-200 text-xs flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>{audioError}</span>
                </div>
              )}

              {/* Chọn chế độ âm thanh (Nhạc tùy chỉnh của Admin + Âm thanh tổng hợp mặc định) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {enabledCustomTracks.map((track) => {
                  const active = selectedTrackId === track.id;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => void handleSelectTrack(track.id)}
                      className={`p-3.5 rounded-xl border text-left transition-colors ${
                        active
                          ? 'border-sky-500 bg-sky-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <Music2 className={`w-4 h-4 shrink-0 ${active ? 'text-sky-300' : 'text-slate-400'}`} />
                        <span className="truncate">{track.title}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400 truncate">
                        {track.subtitle || 'Nhạc nền do Admin chọn'}
                      </p>
                    </button>
                  );
                })}

                {showBuiltinTracks &&
                  [
                    {
                      id: 'lofi' as const,
                      label: 'Nhạc Lofi êm dịu',
                      desc: 'Hợp âm piano ấm nhẹ',
                      icon: Music2,
                    },
                    {
                      id: 'rain' as const,
                      label: 'Tiếng mưa đêm',
                      desc: 'Mưa rơi ngoài cửa sổ',
                      icon: CloudRain,
                    },
                    {
                      id: 'lofi-rain' as const,
                      label: 'Lofi + Mưa đêm',
                      desc: 'Kết hợp thư giãn sâu',
                      icon: Headphones,
                    },
                  ].map((item) => {
                    const Icon = item.icon;
                    const active = selectedTrackId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => void handleSelectTrack(item.id)}
                        className={`p-3.5 rounded-xl border text-left transition-colors ${
                          active
                            ? 'border-sky-500 bg-sky-500/15 text-white'
                            : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-sm font-semibold">
                          <Icon className={`w-4 h-4 ${active ? 'text-sky-300' : 'text-slate-400'}`} />
                          <span>{item.label}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">{item.desc}</p>
                      </button>
                    );
                  })}
              </div>

              {/* Thanh trượt chỉnh âm lượng & nút tắt tiếng */}
              <div className="flex items-center gap-4 pt-1">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? 'Bật lại âm thanh' : 'Tắt tiếng'}
                  className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 shrink-0"
                >
                  {muted || volumePct === 0 ? (
                    <VolumeX className="w-4 h-4 text-amber-400" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-sky-400" />
                  )}
                </button>

                <div className="flex-1 space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <label htmlFor="ambient-volume">Âm lượng nền</label>
                    <span className="font-mono tabular-nums font-semibold">
                      {muted ? '0% (Đã tắt tiếng)' : `${volumePct}%`}
                    </span>
                  </div>
                  <input
                    id="ambient-volume"
                    type="range"
                    min={0}
                    max={100}
                    value={muted ? 0 : volumePct}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>
              </div>
            </section>
          </div>

          {/* RIGHT SIDEBAR (5 cols): Ví xu & Nhắc đổi 100 xu + Top 10 tuần + Bạn đang cùng học */}
          <div className="lg:col-span-5 space-y-6">
            {/* Ví xu & Nhắc nhẹ đổi 100 xu = 10.000đ */}
            <section className="bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins className="w-5 h-5 text-amber-400" />
                  <h2 className="text-base font-bold text-white">Ví xu tích lũy</h2>
                </div>
                {profile ? (
                  <span className="font-mono text-2xl font-bold tabular-nums text-amber-300">
                    {liveCoinBalance} xu
                  </span>
                ) : (
                  <Link
                    to="/login?redirect=/study-station"
                    className="text-xs font-semibold text-sky-300 hover:underline"
                  >
                    Đăng nhập để nhận xu
                  </Link>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
                  <span>Tiến độ đổi ưu đãi buổi lẻ</span>
                  <span>
                    {Math.min(liveCoinBalance, coinTarget)} / {coinTarget} xu
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all duration-300"
                    style={{ width: `${coinProgressTo100}%` }}
                  />
                </div>
              </div>

              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Tích đủ {coinTarget} xu để đổi giảm {formatVND(coinDiscountVnd)} cho 1 buổi học kèm 1-1
              </p>

              {profile && liveCoinBalance >= coinTarget && (
                <Link
                  to="/lessons"
                  className="inline-flex items-center justify-center w-full min-h-10 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-colors"
                >
                  Đủ {coinTarget} xu · Chọn bài học 1-1 để áp dụng giảm {formatVND(coinDiscountVnd)}
                </Link>
              )}

              <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-3">
                <div className="text-xs text-slate-300">
                  <p className="font-semibold text-white">Mini-Quiz 21:00 hàng ngày</p>
                  <p className="text-slate-400 mt-0.5">5 câu trắc nghiệm · +1 xu/câu đúng</p>
                </div>
                <Link
                  to="/mini-quiz"
                  className="inline-flex items-center justify-center min-h-9 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  Vào thi 21h
                </Link>
              </div>
            </section>

            {/* Bảng Top 10 học sinh tích cực nhất trong tuần */}
            <section className="bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-amber-400" />
                  <h2 className="text-base font-bold text-white">
                    Top 10 học sinh tích cực trong tuần
                  </h2>
                </div>
                <span className="text-xs text-slate-400">Tuần này</span>
              </div>

              {loadingLeaderboard ? (
                <div className="py-8 flex items-center justify-center gap-2 text-slate-400 text-sm">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                  <span>Đang tải bảng xếp hạng...</span>
                </div>
              ) : leaderboard.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">
                  Chưa có phiên hoàn thành nào trong tuần này. Hãy là người đầu tiên ghi tên vào Top
                  10 bằng phiên Pomodoro 25 phút ngay hôm nay!
                </p>
              ) : (
                <ol className="divide-y divide-slate-800/80">
                  {leaderboard.map((row, idx) => (
                    <li
                      key={row.user_id}
                      className={`py-2.5 flex items-center justify-between gap-3 ${
                        row.is_current_user ? 'text-sky-300' : 'text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-6 text-center font-mono text-xs font-bold tabular-nums shrink-0 ${
                            idx === 0
                              ? 'text-amber-300'
                              : idx === 1
                              ? 'text-slate-200'
                              : idx === 2
                              ? 'text-amber-500'
                              : 'text-slate-500'
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        <span className="text-sm font-semibold truncate">
                          {row.display_name}
                          {row.is_current_user ? ' (Bạn)' : ''}
                        </span>
                      </div>

                      <div className="text-right font-mono text-xs tabular-nums shrink-0">
                        <span className="font-bold text-white">{row.total_minutes} phút</span>
                        <span className="text-slate-400"> · {row.sessions_count} phiên</span>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {/* Danh sách bạn học đang có mặt trong Trạm (Realtime Presence) */}
            {activePeers.length > 0 && (
              <section className="bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl p-5 space-y-3">
                <h3 className="text-xs font-semibold text-slate-400">
                  Đang học trực tuyến cùng bạn ({activePeers.length})
                </h3>
                <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                  {activePeers.slice(0, 12).map((peer) => (
                    <div
                      key={peer.key}
                      className="flex items-center justify-between gap-2 text-xs text-slate-300"
                    >
                      <span className="font-medium truncate">{peer.display_name}</span>
                      <span className="text-slate-400 shrink-0">
                        {peer.running
                          ? peer.mode === 'focus'
                            ? 'Đang tập trung 25p'
                            : 'Đang nghỉ 5p'
                          : 'Đang ở trong trạm'}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
