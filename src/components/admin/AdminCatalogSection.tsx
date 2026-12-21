import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Flame,
  ImagePlus,
  Loader2,
  Plus,
  Save,
  Search,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import { formatVND, getYouTubeEmbedUrl, normalizeVietnamese } from '../../lib/utils';
import type { Grade, Lesson, Subject } from '../../types/database';

function slugifyVietnamese(input: string): string {
  return normalizeVietnamese(input)
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function AdminCatalogSection() {
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [grades, setGrades] = useState<Grade[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [lessons, setLessons] = useState<Lesson[]>([]);

  // Subject CRUD quick form
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectCode, setNewSubjectCode] = useState('');
  const [savingSubject, setSavingSubject] = useState(false);

  // Lesson filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterSubjectId, setFilterSubjectId] = useState<string>('ALL');
  const [filterGradeId, setFilterGradeId] = useState<string>('ALL');

  // Lesson editor state
  const [showLessonForm, setShowLessonForm] = useState(false);
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [subjectId, setSubjectId] = useState<string>('');
  const [gradeId, setGradeId] = useState<string>('');
  const [objectives, setObjectives] = useState('');
  const [description, setDescription] = useState('');
  const [basePrice, setBasePrice] = useState(40000);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [sampleVideoUrl, setSampleVideoUrl] = useState('');
  const [isHot, setIsHot] = useState(false);
  const [hotOrder, setHotOrder] = useState<string>('1');
  const [isFeatured, setIsFeatured] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [savingLesson, setSavingLesson] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const [gradesRes, subjectsRes, lessonsRes] = await Promise.all([
      supabase.from('grades').select('*').order('display_order', { ascending: true }),
      supabase.from('subjects').select('*').order('display_order', { ascending: true }),
      supabase.from('lessons').select('*').order('is_hot', { ascending: false }).order('hot_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }),
    ]);

    if (gradesRes.error) {
      setFeedback({ type: 'error', text: extractSupabaseError('grades', gradesRes.error).message });
    } else if (gradesRes.data) {
      setGrades(gradesRes.data as Grade[]);
    }

    if (subjectsRes.data) setSubjects(subjectsRes.data as Subject[]);
    if (lessonsRes.data) setLessons(lessonsRes.data as Lesson[]);

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const gradeMap = useMemo(() => new Map(grades.map((g) => [g.id, g])), [grades]);

  const filteredLessons = useMemo(() => {
    const q = normalizeVietnamese(searchQuery);
    return lessons.filter((lesson) => {
      if (filterSubjectId !== 'ALL' && String(lesson.subject_id) !== filterSubjectId) return false;
      if (filterGradeId !== 'ALL' && String(lesson.grade_id) !== filterGradeId) return false;
      if (!q) return true;
      return (
        normalizeVietnamese(lesson.title).includes(q) ||
        normalizeVietnamese(lesson.slug).includes(q)
      );
    });
  }, [lessons, searchQuery, filterSubjectId, filterGradeId]);

  const handleToggleGrade = async (grade: Grade) => {
    if (!supabase) return;
    setFeedback(null);
    const nextActive = !grade.is_active;
    const { error } = await supabase
      .from('grades')
      .update({ is_active: nextActive })
      .eq('id', grade.id);

    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('grades', error).message });
      return;
    }
    setGrades((prev) => prev.map((g) => (g.id === grade.id ? { ...g, is_active: nextActive } : g)));
    setFeedback({
      type: 'success',
      text: `Đã ${nextActive ? 'bật' : 'tắt'} ${grade.name}.`,
    });
  };

  const handleAddSubject = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !newSubjectName.trim() || !newSubjectCode.trim()) return;

    setSavingSubject(true);
    setFeedback(null);
    const slugVal = slugifyVietnamese(newSubjectName);

    const { error } = await supabase.from('subjects').insert({
      code: newSubjectCode.trim().toUpperCase(),
      name: newSubjectName.trim(),
      slug: slugVal,
      display_order: subjects.length + 1,
      is_active: true,
    });

    setSavingSubject(false);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('subjects', error).message });
      return;
    }

    setNewSubjectName('');
    setNewSubjectCode('');
    setFeedback({ type: 'success', text: 'Đã thêm môn học mới.' });
    void loadCatalog();
  };

  const handleToggleSubject = async (subj: Subject) => {
    if (!supabase) return;
    const nextActive = !subj.is_active;
    const { error } = await supabase
      .from('subjects')
      .update({ is_active: nextActive })
      .eq('id', subj.id);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('subjects', error).message });
      return;
    }
    setSubjects((prev) =>
      prev.map((s) => (s.id === subj.id ? { ...s, is_active: nextActive } : s))
    );
  };

  const openCreateLesson = () => {
    setEditingLessonId(null);
    setTitle('');
    setSlug('');
    setSubjectId(subjects[0] ? String(subjects[0].id) : '');
    const defaultGrade = grades.find((g) => g.is_active) ?? grades[0];
    setGradeId(defaultGrade ? String(defaultGrade.id) : '');
    setObjectives('');
    setDescription('');
    setBasePrice(40000);
    setDurationMinutes(60);
    setThumbnailUrl('');
    setSampleVideoUrl('');
    setIsHot(false);
    setHotOrder(String(lessons.filter((l) => l.is_hot).length + 1));
    setIsFeatured(false);
    setIsActive(true);
    setShowLessonForm(true);
  };

  const openEditLesson = (lesson: Lesson) => {
    setEditingLessonId(lesson.id);
    setTitle(lesson.title);
    setSlug(lesson.slug);
    setSubjectId(String(lesson.subject_id));
    setGradeId(String(lesson.grade_id));
    setObjectives(lesson.objectives ?? '');
    setDescription(lesson.description ?? '');
    setBasePrice(lesson.base_price);
    setDurationMinutes(lesson.duration_minutes);
    setThumbnailUrl(lesson.thumbnail_url ?? '');
    setSampleVideoUrl(lesson.sample_video_url ?? '');
    setIsHot(lesson.is_hot);
    setHotOrder(lesson.hot_order !== null ? String(lesson.hot_order) : '1');
    setIsFeatured(lesson.is_featured);
    setIsActive(lesson.is_active);
    setShowLessonForm(true);
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !supabase) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFeedback({ type: 'error', text: 'Chỉ hỗ trợ ảnh bìa PNG, JPG hoặc WebP.' });
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setFeedback({ type: 'error', text: 'Ảnh bìa không được vượt quá 3MB.' });
      return;
    }

    setUploadingCover(true);
    setFeedback(null);

    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const baseName = slugifyVietnamese(title || 'lesson-cover').slice(0, 40) || 'cover';
    const filePath = `${baseName}-${Date.now()}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('lesson-covers')
      .upload(filePath, file, { cacheControl: '3600', upsert: true });

    setUploadingCover(false);
    if (coverInputRef.current) coverInputRef.current.value = '';

    if (uploadError) {
      setFeedback({
        type: 'error',
        text: `Không thể tải ảnh bìa lên hệ thống: ${extractSupabaseError('storage.lesson-covers', uploadError).message}`,
      });
      return;
    }

    const { data } = supabase.storage.from('lesson-covers').getPublicUrl(filePath);
    setThumbnailUrl(data.publicUrl);
    setFeedback({ type: 'success', text: 'Đã tải ảnh bìa bài học thành công.' });
  };

  const handleSaveLesson = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    if (!title.trim() || !subjectId || !gradeId) {
      setFeedback({ type: 'error', text: 'Vui lòng nhập đầy đủ Tên bài học, Môn học và Khối lớp.' });
      return;
    }

    setSavingLesson(true);
    setFeedback(null);

    const finalSlug = (slug.trim() || slugifyVietnamese(title)).toLowerCase();
    const parsedHotOrder = isHot ? Math.max(1, Number(hotOrder) || 1) : null;

    const payload = {
      subject_id: Number(subjectId),
      grade_id: Number(gradeId),
      title: title.trim(),
      slug: finalSlug,
      objectives: objectives.trim() || null,
      description: description.trim() || null,
      thumbnail_url: thumbnailUrl.trim() || null,
      sample_video_url: sampleVideoUrl.trim() || null,
      duration_minutes: Math.max(30, Number(durationMinutes) || 60),
      base_price: Math.max(0, Number(basePrice) || 40000),
      is_hot: isHot,
      hot_order: parsedHotOrder,
      is_featured: isFeatured,
      is_active: isActive,
    };

    const { error } = editingLessonId
      ? await supabase.from('lessons').update(payload).eq('id', editingLessonId)
      : await supabase.from('lessons').insert(payload);

    setSavingLesson(false);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('lessons', error).message });
      return;
    }

    setShowLessonForm(false);
    setFeedback({
      type: 'success',
      text: editingLessonId ? 'Đã cập nhật bài học thành công.' : 'Đã tạo bài học mới thành công.',
    });
    void loadCatalog();
  };

  const handleQuickUpdateLesson = async (
    lessonId: string,
    patch: Partial<Pick<Lesson, 'is_hot' | 'hot_order' | 'is_featured' | 'is_active'>>
  ) => {
    if (!supabase) return;
    setFeedback(null);
    const { error } = await supabase.from('lessons').update(patch).eq('id', lessonId);
    if (error) {
      setFeedback({ type: 'error', text: extractSupabaseError('lessons', error).message });
      return;
    }
    setLessons((prev) => prev.map((l) => (l.id === lessonId ? { ...l, ...patch } : l)));
  };

  const handleDeleteLesson = async (lessonId: string) => {
    if (!supabase) return;
    setFeedback(null);
    const { error } = await supabase.from('lessons').delete().eq('id', lessonId);
    setConfirmDeleteId(null);
    if (error) {
      setFeedback({
        type: 'error',
        text: `Không thể xóa bài học (có thể đã phát sinh đơn đặt lịch): ${extractSupabaseError('lessons', error).message}`,
      });
      return;
    }
    setLessons((prev) => prev.filter((l) => l.id !== lessonId));
    setFeedback({ type: 'success', text: 'Đã xóa bài học.' });
  };

  const embedPreviewUrl = getYouTubeEmbedUrl(sampleVideoUrl);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Môn học, Khối (10–12) & Bài học</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Quản trị danh mục Khối lớp, Môn học, Slide Show Bài học Hot, ảnh bìa và video lớp mẫu.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateLesson}
          className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Thêm bài học mới</span>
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
          <span className="text-sm">Đang tải danh mục Môn – Khối – Bài học...</span>
        </div>
      ) : (
        <>
          {/* Hàng 1: Nút gạt bật/tắt Khối lớp & Quản lý Môn học */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Bật / Tắt Khối lớp hiển thị</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Khối 10–12 đang hoạt động mặc định; có thể bật mở rộng Khối 6–9 khi cần.
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {grades.map((grade) => (
                  <div key={grade.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{grade.name}</p>
                      <p className="text-xs text-slate-500">
                        {grade.is_active ? 'Đang hiển thị công khai' : 'Đang ẩn trên trang chủ'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={grade.is_active}
                      onClick={() => void handleToggleGrade(grade)}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                        grade.is_active ? 'bg-sky-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                          grade.is_active ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Danh mục Môn học ({subjects.length})</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Thêm môn học mới hoặc bật/tắt hiển thị môn học trong bộ lọc 2 bước.
                </p>
              </div>

              <form onSubmit={handleAddSubject} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={newSubjectCode}
                  onChange={(e) => setNewSubjectCode(e.target.value)}
                  placeholder="Mã (VD: TIN)"
                  className="sm:w-32 h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono uppercase"
                />
                <input
                  type="text"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="Tên môn học mới (VD: Tin học)"
                  className="flex-1 h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
                <button
                  type="submit"
                  disabled={savingSubject}
                  className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
                >
                  {savingSubject ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Thêm môn</span>
                </button>
              </form>

              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto pr-1">
                {subjects.map((subj) => (
                  <div key={subj.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {subj.name}{' '}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          · {subj.code}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleSubject(subj)}
                      className={`min-h-8 px-3 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                        subj.is_active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {subj.is_active ? 'Đang bật' : 'Đang tắt'}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Form Thêm / Sửa Bài học */}
          {showLessonForm && (
            <form
              onSubmit={handleSaveLesson}
              className="bg-white border border-sky-300 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">
                  {editingLessonId ? 'Chỉnh sửa bài học' : 'Tạo bài học mới'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowLessonForm(false)}
                  aria-label="Đóng biểu mẫu"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ls-title" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Tên bài học <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="ls-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      if (!editingLessonId) setSlug(slugifyVietnamese(e.target.value));
                    }}
                    placeholder="VD: Hàm số bậc 3 & Cực trị nâng cao"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="ls-slug" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Đường dẫn bài học
                  </label>
                  <input
                    id="ls-slug"
                    type="text"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="ham-so-bac-3-cuc-tri"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="ls-subj" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Môn học <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="ls-subj"
                    required
                    value={subjectId}
                    onChange={(e) => setSubjectId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ls-grade" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Khối lớp <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="ls-grade"
                    required
                    value={gradeId}
                    onChange={(e) => setGradeId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {grades.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} {!g.is_active ? '(Đang tắt)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ls-price" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Giá gốc (VND)
                  </label>
                  <input
                    id="ls-price"
                    type="number"
                    min={0}
                    step={1000}
                    value={basePrice}
                    onChange={(e) => setBasePrice(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="ls-dur" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Thời lượng (phút)
                  </label>
                  <input
                    id="ls-dur"
                    type="number"
                    min={30}
                    max={180}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ls-obj" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Mục tiêu sau 60 phút học
                  </label>
                  <textarea
                    id="ls-obj"
                    rows={2}
                    value={objectives}
                    onChange={(e) => setObjectives(e.target.value)}
                    placeholder="Học sinh nắm vững dạng bài, giải thành thạo bài tập tự luyện..."
                    className="w-full p-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="ls-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Mô tả chi tiết chuyên đề
                  </label>
                  <textarea
                    id="ls-desc"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Lộ trình 15 phút củng cố lý thuyết + 45 phút luyện bài tập thực chiến..."
                    className="w-full p-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              {/* Ảnh bìa (upload bucket lesson-covers) & Video YouTube mẫu */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div className="space-y-2">
                  <label htmlFor="ls-thumb" className="block text-xs font-semibold text-slate-700">
                    Ảnh bìa bài học
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="ls-thumb"
                      type="url"
                      value={thumbnailUrl}
                      onChange={(e) => setThumbnailUrl(e.target.value)}
                      placeholder="URL ảnh hoặc bấm tải ảnh lên..."
                      className="flex-1 h-10 px-3 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                    <input
                      ref={coverInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleCoverUpload(e)}
                      className="sr-only"
                      id="lesson-cover-file"
                    />
                    <label
                      htmlFor="lesson-cover-file"
                      className={`inline-flex items-center gap-1.5 min-h-10 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap ${
                        uploadingCover ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      {uploadingCover ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                      ) : (
                        <ImagePlus className="w-3.5 h-3.5 text-sky-600" />
                      )}
                      <span>Tải ảnh bìa</span>
                    </label>
                  </div>
                  {thumbnailUrl && (
                    <img
                      src={thumbnailUrl}
                      alt="Xem trước ảnh bìa bài học"
                      referrerPolicy="no-referrer"
                      className="w-full h-32 object-cover rounded-lg border border-slate-200"
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <label htmlFor="ls-video" className="block text-xs font-semibold text-slate-700">
                    Link YouTube lớp học mẫu (Không công khai)
                  </label>
                  <div className="flex items-center gap-2">
                    <Video className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      id="ls-video"
                      type="url"
                      value={sampleVideoUrl}
                      onChange={(e) => setSampleVideoUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=..."
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                  </div>
                  {embedPreviewUrl && (
                    <div className="aspect-video w-full rounded-lg overflow-hidden border border-slate-200 bg-slate-900">
                      <iframe
                        src={embedPreviewUrl}
                        title="Xem trước video lớp học mẫu"
                        className="w-full h-full"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Cờ Hot, hot_order, Featured, Active */}
              <div className="flex flex-wrap items-center gap-5 pt-2 border-t border-slate-100">
                <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isHot}
                    onChange={(e) => setIsHot(e.target.checked)}
                    className="w-4 h-4 rounded text-sky-600"
                  />
                  <span>Bài học Hot (Slide Show trang chủ)</span>
                </label>

                {isHot && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="ls-hot-order" className="text-xs font-semibold text-slate-700">
                      Thứ tự Slide:
                    </label>
                    <input
                      id="ls-hot-order"
                      type="number"
                      min={1}
                      max={99}
                      value={hotOrder}
                      onChange={(e) => setHotOrder(e.target.value)}
                      className="w-20 h-9 px-2.5 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                    />
                  </div>
                )}

                <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFeatured}
                    onChange={(e) => setIsFeatured(e.target.checked)}
                    className="w-4 h-4 rounded text-sky-600"
                  />
                  <span>Video nổi bật</span>
                </label>

                <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="w-4 h-4 rounded text-sky-600"
                  />
                  <span>Đang mở đăng ký</span>
                </label>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={savingLesson}
                  className="inline-flex items-center gap-2 min-h-10 px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold"
                >
                  {savingLesson ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{editingLessonId ? 'Lưu thay đổi' : 'Tạo bài học'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowLessonForm(false)}
                  className="min-h-10 px-4 py-2 rounded-lg border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
              </div>
            </form>
          )}

          {/* Bảng CRUD Bài học */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm bài học theo tên hoặc đường dẫn..."
                  className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Lọc theo môn"
                  value={filterSubjectId}
                  onChange={(e) => setFilterSubjectId(e.target.value)}
                  className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium"
                >
                  <option value="ALL">Tất cả môn</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Lọc theo khối"
                  value={filterGradeId}
                  onChange={(e) => setFilterGradeId(e.target.value)}
                  className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium"
                >
                  <option value="ALL">Tất cả khối</option>
                  {grades.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredLessons.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Chưa có bài học nào khớp điều kiện lọc.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                      <th className="py-3 px-4 font-semibold">Bài học & Môn–Khối</th>
                      <th className="py-3 px-4 font-semibold text-right">Giá gốc</th>
                      <th className="py-3 px-4 font-semibold">Bài học Hot</th>
                      <th className="py-3 px-4 font-semibold">Thứ tự Slide</th>
                      <th className="py-3 px-4 font-semibold">Hiển thị</th>
                      <th className="py-3 px-4 font-semibold text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLessons.map((lesson) => {
                      const subj = subjectMap.get(lesson.subject_id);
                      const grade = gradeMap.get(lesson.grade_id);
                      return (
                        <tr key={lesson.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 max-w-md">
                            <p className="font-semibold text-slate-900 leading-snug">
                              {lesson.title}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {subj?.name ?? 'Môn'} · {grade?.name ?? 'Khối'} ·{' '}
                              {lesson.sample_video_url ? 'Có video mẫu' : 'Chưa có video'}
                            </p>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-800">
                            {formatVND(lesson.base_price)}
                          </td>
                          <td className="py-3 px-4">
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuickUpdateLesson(lesson.id, {
                                  is_hot: !lesson.is_hot,
                                  hot_order: !lesson.is_hot ? lesson.hot_order ?? 1 : null,
                                })
                              }
                              className={`inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                                lesson.is_hot
                                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                                  : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              <Flame className="w-3.5 h-3.5" />
                              <span>{lesson.is_hot ? 'Đang Hot' : 'Tắt Hot'}</span>
                            </button>
                          </td>
                          <td className="py-3 px-4">
                            {lesson.is_hot ? (
                              <input
                                type="number"
                                min={1}
                                max={99}
                                defaultValue={lesson.hot_order ?? 1}
                                aria-label={`Thứ tự slide cho ${lesson.title}`}
                                onBlur={(e) =>
                                  void handleQuickUpdateLesson(lesson.id, {
                                    hot_order: Math.max(1, Number(e.target.value) || 1),
                                  })
                                }
                                className="w-16 h-8 px-2 rounded-lg border border-slate-300 font-mono text-xs tabular-nums"
                              />
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuickUpdateLesson(lesson.id, {
                                  is_active: !lesson.is_active,
                                })
                              }
                              className={`min-h-8 px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                                lesson.is_active
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-200 bg-slate-50 text-slate-600'
                              }`}
                            >
                              {lesson.is_active ? 'Đang mở' : 'Đang ẩn'}
                            </button>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {confirmDeleteId === lesson.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteLesson(lesson.id)}
                                  className="min-h-8 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                                >
                                  Xóa thật
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-8 px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditLesson(lesson)}
                                  aria-label="Chỉnh sửa bài học"
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(lesson.id)}
                                  aria-label="Xóa bài học"
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
