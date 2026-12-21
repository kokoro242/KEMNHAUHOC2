import { useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Loader2, MessageSquareHeart, Star, X } from 'lucide-react';
import { extractSupabaseError, supabase } from '../lib/supabase';

interface ReviewMentorModalProps {
  bookingId: string;
  bookingCode: string;
  lessonTitle: string;
  mentorId: string;
  mentorName: string;
  authorId: string;
  onClose: () => void;
  onSubmitted: (bookingId: string, rating: number) => void;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Chưa hài lòng',
  2: 'Cần cải thiện',
  3: 'Ổn, dễ hiểu',
  4: 'Rất tốt, nhiệt tình',
  5: 'Xuất sắc! Rất cảm ơn Mentor',
};

export function ReviewMentorModal({
  bookingId,
  bookingCode,
  lessonTitle,
  mentorId,
  mentorName,
  authorId,
  onClose,
  onSubmitted,
}: ReviewMentorModalProps) {
  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmed = content.trim();
    if (trimmed.length < 10) {
      setErrorMsg('Vui lòng viết lời cảm ơn hoặc nhận xét ít nhất 10 ký tự.');
      return;
    }
    if (trimmed.length > 1000) {
      setErrorMsg('Nội dung đánh giá tối đa 1.000 ký tự.');
      return;
    }

    const safeRating = Math.min(5, Math.max(1, Math.round(rating)));
    if (!supabase) {
      setErrorMsg('Chưa kết nối Supabase.');
      return;
    }

    setSubmitting(true);
    const { error } = await supabase.from('testimonials').insert({
      booking_id: bookingId,
      author_id: authorId,
      mentor_id: mentorId,
      rating: safeRating,
      content: trimmed,
      is_approved: false,
      is_featured: false,
    });
    setSubmitting(false);

    if (error) {
      setErrorMsg(extractSupabaseError('testimonials', error).message);
      return;
    }

    setSuccess(true);
    onSubmitted(bookingId, safeRating);
  };

  const activeStar = hoverRating || rating;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700">
              <MessageSquareHeart className="w-3.5 h-3.5" />
              <span>Đánh giá & Lời cảm ơn Mentor</span>
            </p>
            <h3 className="mt-1 text-lg font-extrabold text-slate-900">{lessonTitle}</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Mentor: <strong className="text-slate-700">{mentorName}</strong> · Mã buổi:{' '}
              <span className="font-mono">{bookingCode}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => !submitting && onClose()}
            className="p-1 text-slate-400 hover:text-slate-600"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {success ? (
          <div className="py-4 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 inline-flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h4 className="text-base font-bold text-slate-900">
              Đã gửi đánh giá & lời cảm ơn thành công!
            </h4>
            <p className="text-sm text-slate-600">
              Cảm ơn bạn đã chia sẻ trải nghiệm. Đánh giá của bạn sẽ hiển thị công khai trên Trang
              chủ ngay khi Admin kiểm duyệt.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold"
            >
              Đóng cửa sổ
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">
                Mức độ hài lòng (1 – 5 sao)
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    onClick={() => setRating(star)}
                    aria-label={`Chọn ${star} sao`}
                    className="p-1.5 rounded-lg hover:bg-amber-50 transition-colors"
                  >
                    <Star
                      className={`w-7 h-7 transition-colors ${
                        star <= activeStar
                          ? 'text-amber-500 fill-amber-400'
                          : 'text-slate-200 fill-slate-100'
                      }`}
                    />
                  </button>
                ))}
                <span className="ml-2 text-xs font-semibold text-amber-700">
                  {activeStar}/5 · {RATING_LABELS[activeStar]}
                </span>
              </div>
            </div>

            <div>
              <label
                htmlFor="mentor-review-content"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Lời cảm ơn / Nhận xét về buổi học
              </label>
              <textarea
                id="mentor-review-content"
                rows={4}
                required
                minLength={10}
                maxLength={1000}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Ví dụ: Anh/chị Mentor giảng rất dễ hiểu, chỉ kỹ từng bước giải bài tập và cho thêm ví dụ thực tế..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
              />
              <p className="mt-1 text-[11px] text-slate-500 text-right tabular-nums">
                {content.trim().length}/1000 ký tự
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Gửi đánh giá Mentor</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
