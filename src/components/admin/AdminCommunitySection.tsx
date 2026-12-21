import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  MessageSquareHeart,
  Radio,
  Sparkles,
  Star,
  Trophy,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { sendMiniQuizBroadcast } from '../../lib/miniQuizBroadcast';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import type { TestimonialItem } from '../../types/database';
import { AdminMiniQuizForm } from './AdminMiniQuizForm';

type CommunityTab = 'testimonials' | 'mini-quiz';

interface MiniQuizRow {
  id: string;
  quiz_date: string;
  title: string;
  duration_seconds: number;
  coins_per_correct: number;
  status: string;
  created_at: string;
}

const QUIZ_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Bản nháp',
  SCHEDULED: 'Đã lên lịch',
  LIVE_WAITING: 'Đang mở phòng chờ (20:55)',
  LIVE_ACTIVE: 'Đang diễn ra (21:00)',
  FINISHED: 'Đã kết thúc',
  CANCELLED: 'Đã hủy',
};

export function AdminCommunitySection() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState<CommunityTab>('testimonials');

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [testimonials, setTestimonials] = useState<TestimonialItem[]>([]);
  const [quizzes, setQuizzes] = useState<MiniQuizRow[]>([]);
  const [filterMode, setFilterMode] = useState<'PENDING' | 'APPROVED' | 'ALL'>('PENDING');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadCommunityData = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const [testRes, quizRes] = await Promise.all([
      supabase.from('testimonials').select('*').order('created_at', { ascending: false }).limit(60),
      supabase
        .from('mini_quizzes')
        .select('id, quiz_date, title, duration_seconds, coins_per_correct, status, created_at')
        .order('quiz_date', { ascending: false })
        .limit(20),
    ]);

    if (testRes.error) {
      setFeedback({ type: 'error', text: extractSupabaseError('testimonials', testRes.error).message });
    } else if (testRes.data) {
      setTestimonials(testRes.data as TestimonialItem[]);
    }

    if (quizRes.data) {
      setQuizzes(quizRes.data as MiniQuizRow[]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadCommunityData();
  }, [loadCommunityData]);

  const filteredTestimonials = useMemo(() => {
    if (filterMode === 'PENDING') return testimonials.filter((t) => !t.is_approved);
    if (filterMode === 'APPROVED') return testimonials.filter((t) => t.is_approved);
    return testimonials;
  }, [testimonials, filterMode]);

  const pendingCount = useMemo(
    () => testimonials.filter((t) => !t.is_approved).length,
    [testimonials]
  );

  const handleModerateTestimonial = async (
    item: TestimonialItem,
    patch: { is_approved?: boolean; is_featured?: boolean }
  ) => {
    if (!supabase || !profile) return;
    setUpdatingId(item.id);
    setFeedback(null);

    const payload: Record<string, unknown> = { ...patch };
    if (patch.is_approved === true) {
      payload.approved_by = profile.id;
      payload.approved_at = new Date().toISOString();
    }

    const { error } = await supabase.from('testimonials').update(payload).eq('id', item.id);

    if (error) {
      setUpdatingId(null);
      setFeedback({ type: 'error', text: extractSupabaseError('testimonials', error).message });
      return;
    }

    let ratingNote = '';
    if (patch.is_approved !== undefined && item.mentor_id) {
      const { data: approvedRatings, error: ratingsErr } = await supabase
        .from('testimonials')
        .select('rating')
        .eq('mentor_id', item.mentor_id)
        .eq('is_approved', true);

      if (!ratingsErr && approvedRatings) {
        const validRatings = (approvedRatings as Array<{ rating: number | null }>)
          .map((r) => Number(r.rating))
          .filter((n) => Number.isFinite(n) && n > 0);
        const avg =
          validRatings.length > 0
            ? Math.round(
                (validRatings.reduce((acc, val) => acc + val, 0) / validRatings.length) * 100
              ) / 100
            : 0;

        const { error: mpErr } = await supabase
          .from('mentor_profiles')
          .update({ rating_avg: avg })
          .eq('user_id', item.mentor_id);

        if (!mpErr) {
          ratingNote =
            validRatings.length > 0
              ? ` Điểm trung bình Mentor đã cập nhật thành ${avg.toFixed(1)}/5 (${validRatings.length} đánh giá).`
              : ' Điểm trung bình Mentor đã đặt lại về 0 (chưa còn đánh giá công khai).';
        }
      }
    }

    setUpdatingId(null);

    setTestimonials((prev) =>
      prev.map((t) => (t.id === item.id ? { ...t, ...patch } : t))
    );
    setFeedback({
      type: 'success',
      text:
        patch.is_approved === true
          ? `Đã duyệt hiển thị Lời cảm ơn lên trang chủ.${ratingNote}`
          : patch.is_approved === false
          ? `Đã ẩn Lời cảm ơn khỏi trang công khai.${ratingNote}`
          : 'Đã cập nhật trạng thái nổi bật.',
    });
  };

  const [broadcastingQuizId, setBroadcastingQuizId] = useState<string | null>(null);

  const handleBroadcastQuizStatus = async (
    quiz: MiniQuizRow,
    nextStatus: 'LIVE_WAITING' | 'LIVE_ACTIVE' | 'FINISHED'
  ) => {
    const client = supabase;
    if (!client) return;
    setBroadcastingQuizId(quiz.id);
    setFeedback(null);

    const updatePayload: { status: 'LIVE_WAITING' | 'LIVE_ACTIVE' | 'FINISHED'; start_at?: string } =
      nextStatus === 'LIVE_ACTIVE'
        ? { status: nextStatus, start_at: new Date().toISOString() }
        : { status: nextStatus };

    const { error } = await client
      .from('mini_quizzes')
      .update(updatePayload)
      .eq('id', quiz.id);

    if (error) {
      setBroadcastingQuizId(null);
      setFeedback({ type: 'error', text: extractSupabaseError('mini_quizzes', error).message });
      return;
    }

    // Phát tín hiệu Realtime Broadcast tới kênh quiz:broadcast an toàn (không làm ngắt kết nối của banner)
    await sendMiniQuizBroadcast({
      quiz_id: quiz.id,
      status: nextStatus,
      title: quiz.title,
      duration_seconds: quiz.duration_seconds,
    });

    setQuizzes((prev) =>
      prev.map((q) => (q.id === quiz.id ? { ...q, status: nextStatus } : q))
    );
    setBroadcastingQuizId(null);
    setFeedback({
      type: 'success',
      text:
        nextStatus === 'LIVE_ACTIVE'
          ? `Đã chuyển "${quiz.title}" sang ${QUIZ_STATUS_LABELS[nextStatus]}, cập nhật giờ bắt đầu theo hiện tại và gửi thông báo tới người chơi.`
          : `Đã chuyển "${quiz.title}" sang ${QUIZ_STATUS_LABELS[nextStatus]} và gửi thông báo tới người chơi.`,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Cộng đồng: Mini-Quiz 21h & Lời cảm ơn</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Kiểm duyệt Lời cảm ơn từ học sinh sau buổi học và quản lý lịch tổ chức Mini-Quiz 21h hàng
          ngày (+1 xu/câu đúng).
        </p>
      </div>

      {/* 2 Tabs của phân hệ Cộng đồng */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('testimonials')}
          className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap ${
            activeTab === 'testimonials'
              ? 'bg-white text-sky-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <MessageSquareHeart className="w-4 h-4" />
          <span>Hàng đợi Lời cảm ơn ({pendingCount} chờ duyệt)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('mini-quiz')}
          className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap ${
            activeTab === 'mini-quiz'
              ? 'bg-white text-sky-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Trophy className="w-4 h-4" />
          <span>Tạo Mini-Quiz 21h</span>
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

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
          <span className="text-sm">Đang tải dữ liệu cộng đồng...</span>
        </div>
      ) : activeTab === 'testimonials' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-900">
              Danh sách Lời cảm ơn từ học sinh ({filteredTestimonials.length})
            </h3>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { id: 'PENDING' as const, label: `Chờ duyệt (${pendingCount})` },
                { id: 'APPROVED' as const, label: 'Đã duyệt' },
                { id: 'ALL' as const, label: 'Tất cả' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilterMode(item.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                    filterMode === item.id
                      ? 'bg-white text-sky-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {filteredTestimonials.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Không có Lời cảm ơn nào trong mục này.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredTestimonials.map((item) => {
                const isBusy = updatingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 max-w-2xl">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-0.5 text-amber-500 font-semibold">
                          {Array.from({ length: 5 }).map((_, idx) => (
                            <Star
                              key={idx}
                              className={`w-3.5 h-3.5 ${
                                idx < item.rating ? 'fill-amber-400 text-amber-500' : 'text-slate-300'
                              }`}
                            />
                          ))}
                          <span className="ml-1 font-mono text-slate-700 tabular-nums">
                            {item.rating}/5
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(item.created_at).toLocaleString('vi-VN')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            item.is_approved ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {item.is_approved ? 'Đang hiển thị công khai' : 'Đang chờ duyệt / ẩn'}
                        </span>
                      </div>

                      <p className="text-sm text-slate-900 leading-relaxed">“{item.content}”</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!item.is_approved ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleModerateTestimonial(item, { is_approved: true })
                          }
                          className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                          <span>Duyệt hiển thị</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleModerateTestimonial(item, {
                              is_approved: false,
                              is_featured: false,
                            })
                          }
                          className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Ẩn khỏi trang chủ</span>
                        </button>
                      )}

                      {item.is_approved && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleModerateTestimonial(item, {
                              is_featured: !item.is_featured,
                            })
                          }
                          className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                            item.is_featured
                              ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{item.is_featured ? 'Đang nổi bật' : 'Ghim nổi bật'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-6">
          <AdminMiniQuizForm onCreated={() => void loadCommunityData()} />

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Các kỳ Mini-Quiz 21h đã lên lịch ({quizzes.length})
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Quản trị viên có thể bấm chủ động{' '}
                  <strong className="text-slate-700">20:55 Chờ</strong> hoặc{' '}
                  <strong className="text-emerald-700">21:00 Mở đề</strong> bên dưới để gửi thông
                  báo và mở khóa 5 câu hỏi ngay lập tức.
                </p>
              </div>
              <Link
                to="/mini-quiz"
                className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-semibold whitespace-nowrap"
              >
                <span>Mở trang thi Mini-Quiz</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>

            {quizzes.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Chưa có kỳ Mini-Quiz 21h nào được lên lịch. Hãy điền biểu mẫu 5 câu hỏi ở trên.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                      <th className="py-3 px-4 font-semibold">Ngày thi</th>
                      <th className="py-3 px-4 font-semibold">Chủ đề Mini-Quiz</th>
                      <th className="py-3 px-4 font-semibold text-right">Thời lượng</th>
                      <th className="py-3 px-4 font-semibold text-right">Thưởng xu</th>
                      <th className="py-3 px-4 font-semibold">Trạng thái</th>
                      <th className="py-3 px-4 font-semibold text-right">Điều khiển đợt thi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {quizzes.map((q) => {
                      const busy = broadcastingQuizId === q.id;
                      return (
                        <tr key={q.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono font-semibold tabular-nums text-slate-900">
                            {q.quiz_date}
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-800">{q.title}</td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-600">
                            {q.duration_seconds} giây
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-emerald-700 font-semibold">
                            +{q.coins_per_correct} xu/câu
                          </td>
                          <td className="py-3 px-4 text-xs font-semibold text-slate-700">
                            {QUIZ_STATUS_LABELS[q.status] ?? q.status}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy || q.status === 'LIVE_WAITING'}
                                onClick={() => void handleBroadcastQuizStatus(q, 'LIVE_WAITING')}
                                className="inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 text-xs font-semibold"
                              >
                                <Radio className="w-3 h-3" />
                                <span>20:55 Chờ</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleBroadcastQuizStatus(q, 'LIVE_ACTIVE')}
                                className="inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                              >
                                <span>
                                  {q.status === 'LIVE_ACTIVE' ? 'Đặt lại giờ mở' : '21:00 Mở đề'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={busy || q.status === 'FINISHED'}
                                onClick={() => void handleBroadcastQuizStatus(q, 'FINISHED')}
                                className="min-h-8 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold"
                              >
                                Chốt đợt
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
