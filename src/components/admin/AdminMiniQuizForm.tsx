import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  ImagePlus,
  Loader2,
  Radio,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getVietnamTodayIso } from '../../lib/miniQuizBroadcast';
import { extractSupabaseError, supabase } from '../../lib/supabase';

type OptionKey = 'A' | 'B' | 'C' | 'D';

interface DraftQuestion {
  question_order: number;
  content: string;
  image_url: string;
  options: Record<OptionKey, string>;
  correct_option: OptionKey;
}

interface AdminMiniQuizFormProps {
  onCreated: () => void;
}

const OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

function createInitialQuestions(): DraftQuestion[] {
  return [1, 2, 3, 4, 5].map((order) => ({
    question_order: order,
    content: '',
    image_url: '',
    options: { A: '', B: '', C: '', D: '' },
    correct_option: 'A',
  }));
}

export function AdminMiniQuizForm({ onCreated }: AdminMiniQuizFormProps) {
  const { profile } = useAuth();
  const fileRefs = useRef<Array<HTMLInputElement | null>>([]);

  const [quizDate, setQuizDate] = useState<string>(() => getVietnamTodayIso());
  const [title, setTitle] = useState<string>('');
  const [durationSeconds, setDurationSeconds] = useState<60 | 120>(60);
  const [questions, setQuestions] = useState<DraftQuestion[]>(() => createInitialQuestions());

  const [uploadingIndex, setUploadingIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Student-view preview modal state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<Record<number, OptionKey>>({});

  const updateQuestion = (index: number, patch: Partial<DraftQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  };

  const updateOption = (index: number, key: OptionKey, value: string) => {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === index ? { ...q, options: { ...q.options, [key]: value } } : q
      )
    );
  };

  const handleUploadQuestionImage = async (index: number, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !supabase) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFeedback({ type: 'error', text: 'Ảnh minh họa chỉ hỗ trợ định dạng PNG, JPG hoặc WebP.' });
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setFeedback({ type: 'error', text: 'Dung lượng ảnh minh họa tối đa 3MB.' });
      return;
    }

    setUploadingIndex(index);
    setFeedback(null);

    const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
    const filePath = `${quizDate}/q${index + 1}-${Date.now()}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('quiz-images')
      .upload(filePath, file, { cacheControl: '3600', upsert: true });

    setUploadingIndex(null);
    const inputEl = fileRefs.current[index];
    if (inputEl) inputEl.value = '';

    if (uploadError) {
      setFeedback({
        type: 'error',
        text: `Không thể tải ảnh minh họa lên hệ thống: ${extractSupabaseError('storage.quiz-images', uploadError).message}`,
      });
      return;
    }

    const { data } = supabase.storage.from('quiz-images').getPublicUrl(filePath);
    updateQuestion(index, { image_url: data.publicUrl });
    setFeedback({
      type: 'success',
      text: `Đã tải ảnh công thức cho Câu ${index + 1} thành công.`,
    });
  };

  const validateForm = (): string | null => {
    if (!quizDate) return 'Vui lòng chọn Ngày thi.';
    if (!title.trim()) return 'Vui lòng nhập Tiêu đề đợt thi Mini-Quiz 21h.';

    for (const q of questions) {
      if (!q.content.trim()) {
        return `Câu ${q.question_order} chưa có nội dung câu hỏi.`;
      }
      for (const key of OPTION_KEYS) {
        if (!q.options[key].trim()) {
          return `Câu ${q.question_order} đang thiếu nội dung đáp án ${key}.`;
        }
      }
      if (!OPTION_KEYS.includes(q.correct_option)) {
        return `Câu ${q.question_order} chưa chọn đáp án đúng.`;
      }
    }
    return null;
  };

  const handleSaveAndSchedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !profile) return;

    const validationError = validateForm();
    if (validationError) {
      setFeedback({ type: 'error', text: validationError });
      return;
    }

    setSaving(true);
    setFeedback(null);

    const openPromptAt = `${quizDate}T20:55:00+07:00`;
    const startAt = `${quizDate}T21:00:00+07:00`;

    // 1. Lưu đợt thi vào bảng mini_quizzes với status = 'SCHEDULED'
    const { data: createdQuiz, error: quizErr } = await supabase
      .from('mini_quizzes')
      .insert({
        quiz_date: quizDate,
        title: title.trim(),
        open_prompt_at: openPromptAt,
        start_at: startAt,
        duration_seconds: durationSeconds,
        coins_per_correct: 1,
        status: 'SCHEDULED',
        created_by: profile.id,
      })
      .select('id')
      .single();

    if (quizErr || !createdQuiz) {
      setSaving(false);
      setFeedback({
        type: 'error',
        text: `Không thể tạo đợt thi mới: ${
          quizErr ? extractSupabaseError('mini_quizzes', quizErr).message : 'Lỗi không xác định'
        }`,
      });
      return;
    }

    const quizId = (createdQuiz as { id: string }).id;

    // 2. Lưu đúng 5 câu hỏi vào bảng quiz_questions
    const questionRows = questions.map((q) => ({
      quiz_id: quizId,
      question_order: q.question_order,
      content: q.content.trim(),
      image_url: q.image_url.trim() || null,
      options_json: {
        A: q.options.A.trim(),
        B: q.options.B.trim(),
        C: q.options.C.trim(),
        D: q.options.D.trim(),
      },
      correct_option: q.correct_option,
    }));

    const { error: qErr } = await supabase.from('quiz_questions').insert(questionRows);

    if (qErr) {
      // Dọn dẹp bản ghi mini_quizzes nếu lưu câu hỏi thất bại
      await supabase.from('mini_quizzes').delete().eq('id', quizId);
      setSaving(false);
      setFeedback({
        type: 'error',
        text: `Không thể lưu 5 câu hỏi cho đợt thi: ${extractSupabaseError('quiz_questions', qErr).message}`,
      });
      return;
    }

    setSaving(false);
    setTitle('');
    setQuestions(createInitialQuestions());
    setFeedback({
      type: 'success',
      text: `Đã lưu & lên lịch thành công Mini-Quiz 21h ngày ${quizDate} (${durationSeconds} giây, 5 câu hỏi, thưởng +1 xu/câu đúng).`,
    });
    onCreated();
  };

  return (
    <div className="space-y-5">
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

      <form onSubmit={handleSaveAndSchedule} className="space-y-5">
        {/* Thông tin chung đợt thi */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Tạo đợt thi Mini-Quiz 21h mới (5 câu trắc nghiệm)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tự động mở phòng chờ lúc 20:55 · Bắt đầu lúc 21:00 · Thưởng cố định +1 xu/câu đúng
                (tối đa +5 xu, không phát Voucher).
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500">Trạng thái: Đã lên lịch</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-3">
              <label htmlFor="mq-date" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Ngày thi <span className="text-red-600">*</span>
              </label>
              <input
                id="mq-date"
                type="date"
                required
                value={quizDate}
                onChange={(e) => setQuizDate(e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 font-mono text-sm"
              />
            </div>

            <div className="md:col-span-6">
              <label htmlFor="mq-title" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Tiêu đề đợt thi <span className="text-red-600">*</span>
              </label>
              <input
                id="mq-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: Thử thách 60 giây Toán 12 — Đạo hàm & Cực trị"
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="md:col-span-3">
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Thời lượng làm bài
              </span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 h-11">
                {([60, 120] as const).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setDurationSeconds(sec)}
                    className={`rounded-md text-xs font-semibold font-mono transition-colors ${
                      durationSeconds === sec
                        ? 'bg-white text-sky-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {sec} giây
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Đúng 5 khung câu hỏi (Câu 1 đến Câu 5) */}
        <div className="space-y-4">
          {questions.map((q, idx) => (
            <section
              key={q.question_order}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <h4 className="text-sm font-bold text-slate-900">
                  Câu {q.question_order} / 5
                </h4>

                <div className="flex items-center gap-2">
                  <input
                    ref={(el) => {
                      fileRefs.current[idx] = el;
                    }}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleUploadQuestionImage(idx, e)}
                    className="sr-only"
                    id={`quiz-img-${q.question_order}`}
                  />
                  <label
                    htmlFor={`quiz-img-${q.question_order}`}
                    className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap ${
                      uploadingIndex === idx ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    {uploadingIndex === idx ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                    ) : (
                      <ImagePlus className="w-3.5 h-3.5 text-sky-600" />
                    )}
                    <span>
                      {uploadingIndex === idx ? 'Đang tải ảnh...' : 'Tải ảnh công thức (tùy chọn)'}
                    </span>
                  </label>

                  {q.image_url && (
                    <button
                      type="button"
                      onClick={() => updateQuestion(idx, { image_url: '' })}
                      aria-label={`Xóa ảnh câu ${q.question_order}`}
                      className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor={`q-content-${q.question_order}`}
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Nội dung câu hỏi <span className="text-red-600">*</span>
                </label>
                <textarea
                  id={`q-content-${q.question_order}`}
                  rows={2}
                  required
                  value={q.content}
                  onChange={(e) => updateQuestion(idx, { content: e.target.value })}
                  placeholder={`Nhập nội dung Câu ${q.question_order}...`}
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              {q.image_url && (
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 inline-block max-w-md">
                  <img
                    src={q.image_url}
                    alt={`Ảnh minh họa công thức Câu ${q.question_order}`}
                    referrerPolicy="no-referrer"
                    className="max-h-40 rounded-lg object-contain"
                  />
                </div>
              )}

              {/* 4 đáp án A, B, C, D + Radio chọn 1 đáp án đúng duy nhất */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {OPTION_KEYS.map((optKey) => {
                  const isCorrect = q.correct_option === optKey;
                  return (
                    <div
                      key={optKey}
                      className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-colors ${
                        isCorrect
                          ? 'border-emerald-500 bg-emerald-50/50'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                        <input
                          type="radio"
                          name={`correct-q-${q.question_order}`}
                          checked={isCorrect}
                          onChange={() => updateQuestion(idx, { correct_option: optKey })}
                          className="w-4 h-4 text-emerald-600"
                        />
                        <span
                          className={`font-mono text-xs font-bold ${
                            isCorrect ? 'text-emerald-800' : 'text-slate-700'
                          }`}
                        >
                          {optKey}
                        </span>
                      </label>

                      <input
                        type="text"
                        required
                        value={q.options[optKey]}
                        onChange={(e) => updateOption(idx, optKey, e.target.value)}
                        placeholder={`Nhập đáp án ${optKey}...`}
                        aria-label={`Câu ${q.question_order} đáp án ${optKey}`}
                        className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm"
                      />
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-slate-500">
                Đáp án đúng đang chọn:{' '}
                <strong className="font-mono text-emerald-700">Đáp án {q.correct_option}</strong>
              </p>
            </section>
          ))}
        </div>

        {/* Action Bar: [Xem trước] & [Lưu & Lên lịch] */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={() => {
              setPreviewAnswers({});
              setPreviewOpen(true);
            }}
            className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold whitespace-nowrap"
          >
            <Eye className="w-4 h-4 text-sky-600" />
            <span>Xem trước</span>
          </button>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 min-h-11 px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Lưu & Lên lịch</span>
          </button>
        </div>
      </form>

      {/* MODAL XEM TRƯỚC Y NHƯ MÀN HÌNH HỌC SINH */}
      {previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem trước màn hình thi của Học sinh"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs overflow-y-auto p-4 sm:p-6"
        >
          <div className="max-w-3xl mx-auto bg-slate-900 text-slate-100 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-sky-400 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5" />
                  <span>Chế độ Xem trước màn hình Học sinh (Không hiển thị đáp án đúng)</span>
                </p>
                <h3 className="mt-0.5 text-base font-bold text-white">
                  {title.trim() || `Mini-Quiz 21h ngày ${quizDate}`}
                </h3>
              </div>

              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 font-mono text-sm font-bold tabular-nums text-amber-300">
                  <Clock className="w-4 h-4" />
                  <span>
                    {String(Math.floor(durationSeconds / 60)).padStart(2, '0')}:
                    {String(durationSeconds % 60).padStart(2, '0')}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  aria-label="Đóng xem trước"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-slate-800 text-slate-300"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {questions.map((q) => (
                <div
                  key={q.question_order}
                  className="p-5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3"
                >
                  <p className="text-xs font-mono font-semibold text-sky-400">
                    Câu {q.question_order} / 5
                  </p>
                  <p className="text-sm sm:text-base font-semibold text-white leading-relaxed">
                    {q.content.trim() || '(Chưa nhập nội dung câu hỏi)'}
                  </p>
                  {q.image_url && (
                    <img
                      src={q.image_url}
                      alt={`Hình minh họa câu ${q.question_order}`}
                      referrerPolicy="no-referrer"
                      className="max-h-52 rounded-lg border border-slate-800 object-contain bg-white/95 p-2"
                    />
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    {OPTION_KEYS.map((optKey) => {
                      const chosen = previewAnswers[q.question_order] === optKey;
                      return (
                        <button
                          key={optKey}
                          type="button"
                          onClick={() =>
                            setPreviewAnswers((prev) => ({ ...prev, [q.question_order]: optKey }))
                          }
                          className={`min-h-11 px-3.5 py-2.5 rounded-xl border text-left text-sm transition-colors flex items-start gap-2.5 ${
                            chosen
                              ? 'border-sky-400 bg-sky-500/20 text-white font-semibold'
                              : 'border-slate-800 bg-slate-900 text-slate-200 hover:border-slate-700'
                          }`}
                        >
                          <span className="font-mono font-bold text-sky-300 shrink-0">
                            {optKey}.
                          </span>
                          <span>{q.options[optKey].trim() || `(Đáp án ${optKey})`}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3">
              <p className="text-xs text-slate-400 tabular-nums">
                Đã chọn {Object.keys(previewAnswers).length}/5 câu · +1 xu/câu đúng
              </p>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold"
              >
                Đóng xem trước
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
