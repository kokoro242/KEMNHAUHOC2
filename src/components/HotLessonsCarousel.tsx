import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, Flame } from 'lucide-react';
import { LessonThumbnail } from './LessonThumbnail';
import { useSiteSettings } from '../lib/siteSettings';
import { formatVND } from '../lib/utils';
import type { LessonWithRelations } from '../types/database';

interface HotLessonsCarouselProps {
  lessons: LessonWithRelations[];
  loading: boolean;
}

export function HotLessonsCarousel({ lessons, loading }: HotLessonsCarouselProps) {
  const { settings: siteSettings } = useSiteSettings();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const count = lessons.length;

  useEffect(() => {
    if (activeIndex >= count && count > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, count]);

  const goNext = useCallback(() => {
    if (count <= 1) return;
    setActiveIndex((prev) => (prev + 1) % count);
  }, [count]);

  const goPrev = useCallback(() => {
    if (count <= 1) return;
    setActiveIndex((prev) => (prev - 1 + count) % count);
  }, [count]);

  // Tự động trượt theo cấu hình Admin (tạm dừng khi di chuột/focus hoặc bật reduced-motion)
  useEffect(() => {
    if (count <= 1 || paused) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const intervalMs = Math.max(2, Math.min(30, siteSettings.hotSlideIntervalSec || 5)) * 1000;
    const timer = window.setInterval(goNext, intervalMs);
    return () => window.clearInterval(timer);
  }, [count, paused, goNext, siteSettings.hotSlideIntervalSec]);

  if (loading) {
    return (
      <section aria-label="Bài học nổi bật" className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-6 p-6 sm:p-10 space-y-4">
            <div className="h-4 w-48 bg-slate-100 rounded animate-pulse" />
            <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
            <div className="h-4 w-5/6 bg-slate-100 rounded animate-pulse" />
            <div className="h-11 w-44 bg-slate-100 rounded-lg animate-pulse mt-6" />
          </div>
          <div className="lg:col-span-6 min-h-64 lg:min-h-[380px] bg-slate-100 animate-pulse" />
        </div>
      </section>
    );
  }

  if (count === 0) {
    return (
      <section className="bg-gradient-to-br from-white via-sky-50/45 to-amber-50/35 border border-sky-200/80 rounded-2xl overflow-hidden shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-6 p-6 sm:p-10 lg:p-12 flex flex-col justify-center">
            <p className="text-xs font-bold text-amber-700">
              {siteSettings.heroBadge}
            </p>
            <h1 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 leading-tight">
              {siteSettings.heroTitle}
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-xl">
              {siteSettings.heroDescription}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <a
                href="#kham-pha-bai-hoc"
                className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-sky-500 hover:from-sky-700 hover:to-sky-600 text-white text-sm font-semibold shadow-sm shadow-sky-600/25 transition-all"
              >
                <span>Khám phá bài học</span>
                <ArrowRight className="w-4 h-4" />
              </a>
              <Link
                to="/register"
                className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-sky-50 hover:border-sky-300 text-slate-800 text-sm font-semibold transition-colors"
              >
                <span>Đăng ký tài khoản</span>
              </Link>
            </div>
          </div>
          <div className="lg:col-span-6 min-h-64 lg:min-h-[380px] bg-slate-100">
            <LessonThumbnail
              src={siteSettings.heroImageUrl.trim() || null}
              subjectCode="MATH"
              alt={siteSettings.heroTitle || 'Không gian học kèm 1-1 THPT KEMNHAUHOC'}
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>
    );
  }

  const current = lessons[activeIndex];

  return (
    <section
      aria-label="Slide Show Bài học Hot"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="bg-gradient-to-br from-white via-sky-50/45 to-amber-50/35 border border-sky-200/80 rounded-2xl overflow-hidden shadow-sm"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left Content Column */}
        <div className="lg:col-span-6 p-6 sm:p-10 lg:p-12 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
              <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                <Flame className="w-3.5 h-3.5 text-amber-600" />
                <span>{siteSettings.hotSlideLabel || 'Bài học Hot'}</span>
              </span>
              {current.subject && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-sky-700 font-semibold">{current.subject.name}</span>
                </>
              )}
              {current.grade && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{current.grade.name}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700">
                {current.completed_count.toLocaleString('vi-VN')} lượt đã học
              </span>
            </div>

            <Link
              to={`/lessons/${current.slug}`}
              className="group block mt-3 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600 rounded-md"
            >
              <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-slate-900 group-hover:text-sky-700 transition-colors leading-tight">
                {current.title}
              </h1>
            </Link>

            {current.objectives && (
              <p className="mt-4 text-sm sm:text-base text-slate-600 leading-relaxed line-clamp-3">
                {current.objectives}
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {formatVND(current.base_price)}
                <span className="font-sans font-normal text-slate-500"> / {current.duration_minutes} phút</span>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="tabular-nums">
                {current.mentor_count > 0
                  ? `${current.mentor_count} Mentor sẵn sàng`
                  : 'Đặt lịch 1-1 qua Zoom / Google Meet'}
              </span>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-4">
            <Link
              to={`/lessons/${current.slug}`}
              className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-sky-500 hover:from-sky-700 hover:to-sky-600 text-white text-sm font-semibold shadow-sm shadow-sky-600/25 transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              <span>Xem chi tiết & Đăng ký học</span>
              <ArrowRight className="w-4 h-4" />
            </Link>

            {count > 1 && (
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs tabular-nums text-slate-500 mr-1">
                  {activeIndex + 1}/{count}
                </span>
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Bài học Hot trước đó"
                  className="inline-flex items-center justify-center w-11 h-11 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors focus-visible:outline-2 focus-visible:outline-sky-600"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Bài học Hot tiếp theo"
                  className="inline-flex items-center justify-center w-11 h-11 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors focus-visible:outline-2 focus-visible:outline-sky-600"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Banner Media Column (Clickable to /lessons/:slug) */}
        <Link
          to={`/lessons/${current.slug}`}
          aria-label={`Đi tới bài học ${current.title}`}
          className="lg:col-span-6 relative block min-h-64 sm:min-h-80 lg:min-h-[410px] bg-slate-100 group overflow-hidden focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-sky-600"
        >
          <LessonThumbnail
            key={current.id}
            src={current.thumbnail_url}
            subjectCode={current.subject?.code}
            alt={current.title}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent" />
          <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between gap-4 text-white">
            <div className="min-w-0">
              <p className="text-xs font-medium text-sky-200">
                {current.subject?.name ?? 'THPT'} · {current.grade?.name ?? 'Khối 10–12'}
              </p>
              <p className="mt-0.5 text-sm font-semibold truncate">
                {current.completed_count.toLocaleString('vi-VN')} học sinh đã hoàn thành buổi học này
              </p>
            </div>
            {count > 1 && (
              <div className="flex items-center gap-1.5 shrink-0" role="tablist" aria-label="Chọn bài học Hot">
                {lessons.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeIndex}
                    aria-label={`Chuyển tới bài ${idx + 1}: ${item.title}`}
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveIndex(idx);
                    }}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === activeIndex ? 'w-7 bg-amber-400' : 'w-2 bg-white/50 hover:bg-white/80'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </Link>
      </div>
    </section>
  );
}
