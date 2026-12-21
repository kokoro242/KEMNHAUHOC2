import { supabase } from './supabase';

export type MiniQuizStatus =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'LIVE_WAITING'
  | 'LIVE_ACTIVE'
  | 'FINISHED'
  | 'CANCELLED';

export interface MiniQuizSummary {
  id: string;
  quiz_date: string;
  title: string;
  open_prompt_at: string | null;
  start_at: string | null;
  duration_seconds: number;
  coins_per_correct: number;
  status: MiniQuizStatus;
}

/**
 * Trả về ngày hôm nay theo múi giờ Việt Nam (Asia/Ho_Chi_Minh) dạng YYYY-MM-DD
 * để đồng bộ hoàn toàn với lịch thi 20:55 / 21:00 (+07:00) kể cả khi máy người dùng đặt múi giờ khác.
 */
export function getVietnamTodayIso(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    const utcMs = date.getTime() + date.getTimezoneOffset() * 60_000;
    const vn = new Date(utcMs + 7 * 3_600_000);
    const y = vn.getFullYear();
    const m = String(vn.getMonth() + 1).padStart(2, '0');
    const d = String(vn.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

/**
 * Trả về các mốc thời gian cố định hàng ngày theo giờ Việt Nam (+07:00):
 * - waitStartMs: 20:55:00 (mở thông báo nổi & màn hình đồng hồ đếm ngược)
 * - quizStartMs: 21:00:00 (bắt đầu mở đề)
 * - inviteEndMs: 21:01:00 (tự động ẩn thông báo nổi nếu người dùng không nhấn)
 */
export function getDailyVietnamScheduleMs(nowMs: number = Date.now()): {
  todayIso: string;
  waitStartMs: number;
  quizStartMs: number;
  inviteEndMs: number;
} {
  const todayIso = getVietnamTodayIso(new Date(nowMs));
  const waitStartMs = new Date(`${todayIso}T20:55:00+07:00`).getTime();
  const quizStartMs = new Date(`${todayIso}T21:00:00+07:00`).getTime();
  const inviteEndMs = new Date(`${todayIso}T21:01:00+07:00`).getTime();
  return { todayIso, waitStartMs, quizStartMs, inviteEndMs };
}

/**
 * Lấy mốc mở phòng chờ (20:55) và mở đề (21:00) theo múi giờ +07:00,
 * có fallback an toàn nếu bản ghi DB để trống open_prompt_at / start_at.
 */
export function getQuizScheduleTimestamps(quiz: Pick<MiniQuizSummary, 'quiz_date' | 'open_prompt_at' | 'start_at' | 'duration_seconds'>): {
  openWaitMs: number;
  startMs: number;
  joinWindowEndMs: number;
} {
  const fallbackWait = new Date(`${quiz.quiz_date}T20:55:00+07:00`).getTime();
  const fallbackStart = new Date(`${quiz.quiz_date}T21:00:00+07:00`).getTime();

  const parsedWait = quiz.open_prompt_at ? new Date(quiz.open_prompt_at).getTime() : NaN;
  const parsedStart = quiz.start_at ? new Date(quiz.start_at).getTime() : NaN;

  const openWaitMs = Number.isNaN(parsedWait) ? fallbackWait : parsedWait;
  const startMs = Number.isNaN(parsedStart) ? fallbackStart : parsedStart;

  // Cửa sổ mở cho học sinh vào thi tối thiểu 15 phút từ 21:00 (21:00 - 21:15)
  // tránh lỗi khóa ngay lúc 21:01 khiến học sinh vừa vào đã thấy kết thúc.
  const joinWindowSeconds = Math.max(quiz.duration_seconds || 60, 15 * 60);
  const joinWindowEndMs = startMs + joinWindowSeconds * 1000;

  return { openWaitMs, startMs, joinWindowEndMs };
}

/**
 * Phát tín hiệu Realtime Broadcast trên kênh 'quiz:broadcast' an toàn:
 * tái sử dụng kênh đang subscribe (nếu có) để không ngắt kết nối của banner/trang thi.
 */
export async function sendMiniQuizBroadcast(payload: {
  quiz_id: string;
  status: 'LIVE_WAITING' | 'LIVE_ACTIVE' | 'FINISHED';
  title: string;
  duration_seconds: number;
}): Promise<void> {
  const client = supabase;
  if (!client) return;

  const message = {
    type: 'broadcast' as const,
    event: 'quiz_status',
    payload: {
      ...payload,
      sent_at: new Date().toISOString(),
    },
  };

  const existing = client
    .getChannels()
    .find((ch) => ch.topic === 'realtime:quiz:broadcast' && ch.state === 'joined');

  if (existing) {
    await existing.send(message);
    return;
  }

  await new Promise<void>((resolve) => {
    const tempChannel = client.channel('quiz:broadcast', {
      config: { broadcast: { self: true } },
    });
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      void client.removeChannel(tempChannel);
      resolve();
    };

    const timeout = window.setTimeout(finish, 4000);

    tempChannel.subscribe(async (subStatus) => {
      if (subStatus === 'SUBSCRIBED') {
        try {
          await tempChannel.send(message);
        } finally {
          window.clearTimeout(timeout);
          finish();
        }
      } else if (subStatus === 'CHANNEL_ERROR' || subStatus === 'TIMED_OUT') {
        window.clearTimeout(timeout);
        finish();
      }
    });
  });
}

export const QR_OVERLAY_CHANGE_EVENT = 'knh-qr-overlay-change';

let activeQrOverlayCount = 0;

export function hasActiveQrOverlay(): boolean {
  return activeQrOverlayCount > 0;
}

/**
 * Đánh dấu đang có cửa sổ / khung quét mã QR thanh toán mở trên màn hình
 * để tạm ẩn hộp mời Mini-Quiz 21h, tránh bật đè làm gián đoạn thao tác chuyển khoản.
 */
export function registerQrOverlayOpen(): () => void {
  activeQrOverlayCount += 1;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(QR_OVERLAY_CHANGE_EVENT));
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeQrOverlayCount = Math.max(0, activeQrOverlayCount - 1);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(QR_OVERLAY_CHANGE_EVENT));
    }
  };
}
