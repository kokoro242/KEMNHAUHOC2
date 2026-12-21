import { AlertCircle, Megaphone, RefreshCw } from 'lucide-react';
import { FeaturedVideoLessons } from '../components/FeaturedVideoLessons';
import { HotLessonsCarousel } from '../components/HotLessonsCarousel';
import { LessonExplorer } from '../components/LessonExplorer';
import { TestimonialsSection } from '../components/TestimonialsSection';
import { useCatalogData } from '../hooks/useCatalogData';
import { useSiteSettings } from '../lib/siteSettings';
import { isSupabaseConfigured } from '../lib/supabase';

export function HomePage() {
  const { grades, subjects, lessons, testimonials, loading, error, errorDetails, refetch } =
    useCatalogData();
  const { settings: siteSettings } = useSiteSettings();

  const hotLessons = lessons
    .filter((lesson) => lesson.is_hot)
    .sort((a, b) => (a.hot_order ?? 999) - (b.hot_order ?? 999));

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-10 space-y-14 lg:space-y-16">
      {/* Configuration notice if VITE_SUPABASE_* env vars are not set yet */}
      {!isSupabaseConfigured && (
        <div
          role="alert"
          className="p-4 sm:p-5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 flex items-start gap-3"
        >
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <p className="font-semibold">Đang chờ cấu hình kết nối Supabase</p>
            <p className="mt-1 text-xs sm:text-sm text-amber-900">
              Hãy thêm biến môi trường <code className="font-mono font-semibold">VITE_SUPABASE_URL</code> và{' '}
              <code className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</code> để Trang chủ tải trực tiếp dữ liệu Bài học Hot, Khối 10–12, Môn học và Lời cảm ơn từ Supabase.
            </p>
          </div>
        </div>
      )}

      {/* Live Supabase fetch error with exact error.message, code, and hint */}
      {error && (
        <div
          role="alert"
          className="p-4 sm:p-5 rounded-xl border border-red-200 bg-red-50 text-red-900 flex flex-col gap-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm min-w-0">
                <p className="font-semibold">Không thể tải dữ liệu từ Supabase</p>
                {errorDetails.length > 0 ? (
                  <ul className="mt-2 space-y-1.5 text-xs text-red-800 font-mono break-words">
                    {errorDetails.map((item, idx) => (
                      <li key={`${item.source}-${idx}`}>
                        <span className="font-semibold">[{item.source}]</span>{' '}
                        {item.code ? `(${item.code}) ` : ''}
                        {item.message}
                        {item.details ? ` — Details: ${item.details}` : ''}
                        {item.hint ? ` — Hint: ${item.hint}` : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-red-800 font-mono break-words">{error}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refetch()}
              className="inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Thử lại</span>
            </button>
          </div>
        </div>
      )}

      {/* Optional Admin Announcement Banner */}
      {siteSettings.announcementEnabled && siteSettings.announcementText.trim() && (
        <div
          role="status"
          className="px-4 py-3 rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 via-white to-amber-50/70 text-sky-950 text-sm flex items-center gap-2.5 shadow-2xs"
        >
          <Megaphone className="w-4 h-4 text-amber-600 shrink-0" />
          <span className="font-semibold">{siteSettings.announcementText}</span>
        </div>
      )}

      {/* 1. Slide Show Bài học Hot (is_hot = true, hot_order ASC) */}
      <HotLessonsCarousel lessons={hotLessons} loading={loading} />

      {/* 2. Tìm kiếm tiếng Việt & Lọc 2 bước Môn – Khối (10–12) */}
      <LessonExplorer
        grades={grades}
        subjects={subjects}
        lessons={lessons}
        loading={loading}
      />

      {/* 3. Bài học điển hình có Video YouTube Unlisted */}
      <FeaturedVideoLessons lessons={lessons} loading={loading} />

      {/* 4. Lời cảm ơn Mentor (Testimonials 1–5 sao) */}
      <TestimonialsSection testimonials={testimonials} loading={loading} />
    </main>
  );
}
