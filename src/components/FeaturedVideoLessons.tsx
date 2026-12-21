import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Play } from 'lucide-react';
import { LessonThumbnail } from './LessonThumbnail';
import { getYouTubeEmbedUrl } from '../lib/utils';
import type { LessonWithRelations } from '../types/database';

interface FeaturedVideoLessonsProps {
  lessons: LessonWithRelations[];
  loading: boolean;
}

export function FeaturedVideoLessons({ lessons, loading }: FeaturedVideoLessonsProps) {
  const [playingId, setPlayingId] = useState<string | null>(null);

  // Ưu tiên 3–6 bài có is_featured = true hoặc có gắn link video YouTube mẫu
  const featuredList = lessons
    .filter((item) => item.is_featured || Boolean(getYouTubeEmbedUrl(item.sample_video_url)))
    .slice(0, 6);

  if (!loading && featuredList.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="featured-videos-heading" className="pt-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-700">Trải nghiệm thực tế trước khi đặt lịch</p>
          <h2 id="featured-videos-heading" className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Bài học điển hình có Video lớp học mẫu
          </h2>
        </div>
        <Link
          to="/lessons"
          className="inline-flex items-center gap-1 text-sm font-semibold text-sky-700 hover:text-sky-800 whitespace-nowrap shrink-0"
        >
          <span>Xem toàn bộ bài học</span>
          <ArrowUpRight className="w-4 h-4" />
        </Link>
      </div>

      {loading ? (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="aspect-video bg-slate-100 animate-pulse" />
              <div className="p-5 space-y-2.5">
                <div className="h-3.5 w-32 bg-slate-100 rounded animate-pulse" />
                <div className="h-5 w-full bg-slate-100 rounded animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {featuredList.map((lesson) => {
            const embedUrl = getYouTubeEmbedUrl(lesson.sample_video_url);
            const isPlaying = playingId === lesson.id && embedUrl !== null;

            return (
              <article
                key={lesson.id}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-md hover:shadow-sky-900/5 transition-all duration-200"
              >
                <div className="relative aspect-video bg-slate-900 overflow-hidden">
                  {isPlaying && embedUrl ? (
                    <iframe
                      src={`${embedUrl}&autoplay=1`}
                      title={`Video lớp học mẫu: ${lesson.title}`}
                      className="w-full h-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  ) : (
                    <>
                      <LessonThumbnail
                        src={lesson.thumbnail_url}
                        subjectCode={lesson.subject?.code}
                        alt={`Xem trước video: ${lesson.title}`}
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-950/20 to-transparent" />
                      {embedUrl ? (
                        <button
                          type="button"
                          onClick={() => setPlayingId(lesson.id)}
                          aria-label={`Phát video lớp học mẫu ${lesson.title}`}
                          className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white group focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-white"
                        >
                          <span className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-white/95 text-amber-600 shadow-lg transition-transform duration-200 group-hover:scale-110 group-hover:bg-amber-500 group-hover:text-white">
                            <Play className="w-6 h-6 fill-current ml-0.5" />
                          </span>
                          <span className="text-xs font-semibold tracking-wide drop-shadow">
                            Xem video mẫu YouTube
                          </span>
                        </button>
                      ) : (
                        <div className="absolute bottom-3 left-3 text-xs font-medium text-white/90">
                          Bài học tiêu biểu
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between">
                  <div>
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold text-sky-700">
                        {lesson.subject?.name ?? 'THPT'}
                      </span>
                      {' · '}
                      <span>{lesson.grade?.name ?? 'Khối 10–12'}</span>
                      {' · '}
                      <span className="tabular-nums">
                        {lesson.completed_count.toLocaleString('vi-VN')} lượt học
                      </span>
                    </p>
                    <h3 className="mt-2 text-base font-bold text-slate-900 leading-snug line-clamp-2">
                      {lesson.title}
                    </h3>
                    {lesson.description && (
                      <p className="mt-2 text-sm text-slate-600 line-clamp-2 leading-relaxed">
                        {lesson.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-xs text-slate-500">
                      {embedUrl ? 'Video lớp học mẫu' : 'Lớp kèm 1-1 trực tuyến'}
                    </span>
                    <Link
                      to={`/lessons/${lesson.slug}`}
                      className="text-sm font-semibold text-sky-700 hover:text-sky-800 inline-flex items-center gap-1"
                    >
                      <span>Chi tiết</span>
                      <ArrowUpRight className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
