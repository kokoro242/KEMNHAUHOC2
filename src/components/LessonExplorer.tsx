import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, RotateCcw, Search, Users, X } from 'lucide-react';
import { LessonThumbnail } from './LessonThumbnail';
import { formatVND, normalizeVietnamese } from '../lib/utils';
import type { Grade, LessonWithRelations, Subject } from '../types/database';

interface LessonExplorerProps {
  grades: Grade[];
  subjects: Subject[];
  lessons: LessonWithRelations[];
  loading: boolean;
  title?: string;
}

function getSubjectAccentTextClass(subjectCode?: string | null): string {
  switch ((subjectCode ?? '').toUpperCase()) {
    case 'MATH':
      return 'text-sky-700';
    case 'PHYSICS':
    case 'PHYS':
      return 'text-cyan-700';
    case 'CHEMISTRY':
    case 'CHEM':
      return 'text-emerald-700';
    case 'ENGLISH':
    case 'ENG':
      return 'text-amber-700';
    case 'LITERATURE':
    case 'LIT':
      return 'text-rose-700';
    case 'BIOLOGY':
    case 'BIO':
      return 'text-teal-700';
    case 'IT':
    case 'CS':
      return 'text-indigo-700';
    default:
      return 'text-sky-700';
  }
}

export function LessonExplorer({
  grades,
  subjects,
  lessons,
  loading,
  title = 'Tìm kiếm & Khám phá bài học theo Môn – Khối',
}: LessonExplorerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | 'ALL'>('ALL');
  const [selectedGradeId, setSelectedGradeId] = useState<number | 'ALL'>('ALL');

  const filteredLessons = useMemo(() => {
    const normalizedQuery = normalizeVietnamese(searchQuery);

    return lessons.filter((lesson) => {
      if (selectedSubjectId !== 'ALL' && lesson.subject_id !== selectedSubjectId) {
        return false;
      }
      if (selectedGradeId !== 'ALL' && lesson.grade_id !== selectedGradeId) {
        return false;
      }
      if (!normalizedQuery) return true;

      const haystack = normalizeVietnamese(
        [
          lesson.title,
          lesson.objectives ?? '',
          lesson.description ?? '',
          lesson.subject?.name ?? '',
          lesson.grade?.name ?? '',
        ].join(' ')
      );
      return haystack.includes(normalizedQuery);
    });
  }, [lessons, searchQuery, selectedSubjectId, selectedGradeId]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 || selectedSubjectId !== 'ALL' || selectedGradeId !== 'ALL';

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedSubjectId('ALL');
    setSelectedGradeId('ALL');
  };

  return (
    <section id="kham-pha-bai-hoc" aria-labelledby="explorer-heading" className="scroll-mt-24">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-700">Lộ trình chọn lớp 2 bước</p>
          <h2 id="explorer-heading" className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {title}
          </h2>
        </div>
        <p className="text-sm text-slate-600 tabular-nums">
          Đang hiển thị <strong className="font-semibold text-slate-900">{filteredLessons.length}</strong> bài học
        </p>
      </div>

      {/* Search & Subject Quick-Select Bar */}
      <div className="mt-6 bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs">
        <div className="flex flex-col lg:flex-row gap-4">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="lesson-search-input" className="sr-only">
              Tìm kiếm bài học tiếng Việt có dấu hoặc không dấu
            </label>
            <input
              id="lesson-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên bài học, chuyên đề (VD: ham so, dao dong, cau dieu kien...)"
              className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-medium text-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Đặt lại bộ lọc</span>
            </button>
          )}
        </div>

        {/* Subject Quick Filters */}
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-2.5">Chọn nhanh Môn học</p>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lọc theo môn học">
            <button
              type="button"
              onClick={() => setSelectedSubjectId('ALL')}
              aria-pressed={selectedSubjectId === 'ALL'}
              className={`min-h-10 px-3.5 py-2 rounded-xl text-sm font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-600 ${
                selectedSubjectId === 'ALL'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-sky-50 hover:text-sky-700'
              }`}
            >
              Tất cả môn
            </button>
            {subjects.map((subject) => {
              const active = selectedSubjectId === subject.id;
              return (
                <button
                  key={subject.id}
                  type="button"
                  onClick={() => setSelectedSubjectId(subject.id)}
                  aria-pressed={active}
                  className={`min-h-10 px-3.5 py-2 rounded-xl text-sm font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-600 ${
                    active
                      ? 'bg-gradient-to-r from-sky-600 to-sky-500 text-white shadow-xs shadow-sky-600/20'
                      : 'bg-slate-100 text-slate-700 hover:bg-sky-50 hover:text-sky-700'
                  }`}
                >
                  {subject.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 1: Select Grade (Default active grades 10, 11, 12 from DB) */}
        <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Bước 1. Chọn Khối lớp THPT</p>
            <p className="text-xs text-slate-500 mt-0.5">
              Hệ thống kích hoạt sẵn các khối đang mở từ bảng dữ liệu khối lớp.
            </p>
          </div>

          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl"
            role="group"
            aria-label="Chọn khối lớp"
          >
            <button
              type="button"
              onClick={() => setSelectedGradeId('ALL')}
              aria-pressed={selectedGradeId === 'ALL'}
              className={`min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectedGradeId === 'ALL'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tất cả khối
            </button>
            {grades.map((grade) => {
              const active = selectedGradeId === grade.id;
              return (
                <button
                  key={grade.id}
                  type="button"
                  onClick={() => setSelectedGradeId(grade.id)}
                  aria-pressed={active}
                  className={`min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-sky-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {grade.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Step 2: Lesson Cards Grid */}
      <div className="mt-8">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-slate-900">
            Bước 2. Chọn bài học và đăng ký kèm 1-1
          </h3>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="aspect-video bg-slate-100 animate-pulse" />
                <div className="p-5 space-y-3">
                  <div className="h-3.5 w-36 bg-slate-100 rounded animate-pulse" />
                  <div className="h-6 w-full bg-slate-100 rounded animate-pulse" />
                  <div className="h-4 w-5/6 bg-slate-100 rounded animate-pulse" />
                  <div className="h-10 w-full bg-slate-100 rounded-lg animate-pulse mt-4" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredLessons.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
            <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
            <h4 className="mt-3 text-base font-semibold text-slate-900">
              Chưa tìm thấy bài học phù hợp
            </h4>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Hãy thử đổi từ khóa (có dấu hoặc không dấu) hoặc chọn lại Môn học / Khối lớp khác.'
                : 'Danh mục bài học đang được cập nhật.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Xem tất cả bài học</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredLessons.map((lesson) => (
              <article
                key={lesson.id}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-md hover:shadow-sky-900/5 transition-all duration-200"
              >
                <Link
                  to={`/lessons/${lesson.slug}`}
                  className="block aspect-video bg-slate-100 overflow-hidden group"
                >
                  <LessonThumbnail
                    src={lesson.thumbnail_url}
                    subjectCode={lesson.subject?.code}
                    alt={lesson.title}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </Link>

                <div className="p-5 flex-1 flex flex-col justify-between">
                  <div>
                    {/* Zero-pill clean unboxed metadata */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span className={`font-bold ${getSubjectAccentTextClass(lesson.subject?.code)}`}>
                        {lesson.subject?.name ?? 'Môn học'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{lesson.grade?.name ?? 'THPT'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{lesson.duration_minutes} phút</span>
                    </div>

                    <Link to={`/lessons/${lesson.slug}`} className="block mt-2 group">
                      <h4 className="text-base font-bold text-slate-900 group-hover:text-sky-700 transition-colors line-clamp-2 leading-snug">
                        {lesson.title}
                      </h4>
                    </Link>

                    {lesson.objectives && (
                      <p className="mt-2 text-sm text-slate-600 line-clamp-2 leading-relaxed">
                        {lesson.objectives}
                      </p>
                    )}
                  </div>

                  <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-slate-600">
                        <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="tabular-nums">
                          {lesson.mentor_count > 0
                            ? `${lesson.mentor_count} Mentor sẵn sàng`
                            : 'Đang mở nhận Mentor'}
                        </span>
                      </span>
                      <span className="font-mono font-bold tabular-nums text-sky-700">
                        {formatVND(lesson.base_price)}
                      </span>
                    </div>

                    <Link
                      to={`/lessons/${lesson.slug}`}
                      className="w-full inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-sky-500 hover:from-sky-700 hover:to-sky-600 text-white text-sm font-semibold shadow-xs shadow-sky-600/20 transition-all whitespace-nowrap"
                    >
                      <span>Đăng ký học</span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
