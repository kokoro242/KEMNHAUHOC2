import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Loader2,
  ShieldCheck,
  Users,
  Video,
} from 'lucide-react';
import { BookingStepper } from '../components/BookingStepper';
import { LessonThumbnail } from '../components/LessonThumbnail';
import { extractSupabaseError, isSupabaseConfigured, supabase } from '../lib/supabase';
import { formatVND, getYouTubeEmbedUrl } from '../lib/utils';
import type { LessonWithRelations } from '../types/database';

interface RawSingleLesson {
  id: string;
  subject_id: number;
  grade_id: number;
  title: string;
  slug: string;
  objectives: string | null;
  description: string | null;
  thumbnail_url: string | null;
  sample_video_url: string | null;
  duration_minutes: number;
  base_price: number;
  is_hot: boolean;
  hot_order: number | null;
  is_featured: boolean;
  completed_count: number;
  is_active: boolean;
  subject:
    | { id: number; code: string; name: string; slug: string; is_active?: boolean }
    | { id: number; code: string; name: string; slug: string; is_active?: boolean }[]
    | null;
  grade:
    | { id: number; grade_number: number; name: string; is_active?: boolean }
    | { id: number; grade_number: number; name: string; is_active?: boolean }[]
    | null;
}

export function LessonDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [lesson, setLesson] = useState<LessonWithRelations | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase || !slug) {
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const { data, error: lessonErr } = await supabase
          .from('lessons')
          .select(
            `
            id, subject_id, grade_id, title, slug, objectives, description,
            thumbnail_url, sample_video_url, duration_minutes, base_price,
            is_hot, hot_order, is_featured, completed_count, is_active,
            subject:subjects(id, code, name, slug, is_active),
            grade:grades(id, grade_number, name, is_active)
          `
          )
          .eq('slug', slug)
          .eq('is_active', true)
          .maybeSingle();

        if (lessonErr) throw lessonErr;
        if (!data) {
          if (active) setLesson(null);
          return;
        }

        const raw = data as RawSingleLesson;
        const subjectObj = Array.isArray(raw.subject) ? raw.subject[0] ?? null : raw.subject;
        const gradeObj = Array.isArray(raw.grade) ? raw.grade[0] ?? null : raw.grade;

        if (subjectObj?.is_active === false || gradeObj?.is_active === false) {
          if (active) setLesson(null);
          return;
        }

        const { data: mlRows } = await supabase
          .from('mentor_lessons')
          .select('mentor_id')
          .eq('lesson_id', raw.id)
          .eq('is_active', true);

        const uniqueMentorIds = Array.from(
          new Set(((mlRows as Array<{ mentor_id: string }> | null) ?? []).map((r) => r.mentor_id))
        );

        let approvedMentorCount = 0;
        if (uniqueMentorIds.length > 0) {
          const { count: approvedCount } = await supabase
            .from('mentor_profiles')
            .select('user_id', { count: 'exact', head: true })
            .eq('approval_status', 'APPROVED')
            .in('user_id', uniqueMentorIds);
          approvedMentorCount = approvedCount ?? 0;
        }

        if (active) {
          setLesson({
            ...raw,
            subject: subjectObj,
            grade: gradeObj,
            mentor_count: approvedMentorCount,
          });
        }
      } catch (err) {
        if (active) {
          const detail = extractSupabaseError('lessons', err);
          setError(
            `${detail.code ? `(${detail.code}) ` : ''}${detail.message}${detail.hint ? ` — ${detail.hint}` : ''}`
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [slug]);

  if (loading) {
    return (
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
        <p className="text-sm font-medium">Đang tải chi tiết bài học...</p>
      </main>
    );
  }

  if (error || !lesson) {
    return (
      <main className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <AlertCircle className="w-8 h-8 text-slate-400 mx-auto" />
          <h1 className="mt-3 text-xl font-bold text-slate-900">
            {error ? 'Lỗi tải dữ liệu bài học' : 'Không tìm thấy bài học'}
          </h1>
          <p className="mt-2 text-sm text-slate-600 font-mono break-words">
            {error ?? 'Bài học này không tồn tại hoặc đã tạm ẩn khỏi hệ thống.'}
          </p>
          <Link
            to="/lessons"
            className="mt-6 inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại danh sách bài học</span>
          </Link>
        </div>
      </main>
    );
  }

  const embedUrl = getYouTubeEmbedUrl(lesson.sample_video_url);

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-10">
      <Link
        to="/lessons"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Quay lại danh mục bài học</span>
      </Link>

      <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Cột trái: Thông tin bài học + Video lớp học mẫu */}
        <div className="lg:col-span-5 space-y-6">
          <article className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="aspect-video bg-slate-900">
              {embedUrl ? (
                <iframe
                  src={embedUrl}
                  title={`Video mẫu: ${lesson.title}`}
                  className="w-full h-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : (
                <LessonThumbnail
                  src={lesson.thumbnail_url}
                  subjectCode={lesson.subject?.code}
                  alt={lesson.title}
                />
              )}
            </div>

            <div className="p-6 space-y-5">
              <div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  <span className="font-semibold text-sky-700">
                    {lesson.subject?.name ?? 'THPT'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{lesson.grade?.name ?? 'Khối 10–12'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{lesson.duration_minutes} phút / buổi</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {lesson.completed_count.toLocaleString('vi-VN')} lượt đã học
                  </span>
                </div>

                <h1 className="mt-2.5 text-2xl font-extrabold tracking-tight text-slate-900 leading-snug">
                  {lesson.title}
                </h1>
              </div>

              {lesson.objectives && (
                <div className="pt-4 border-t border-slate-100">
                  <h2 className="text-xs font-bold text-slate-900">Mục tiêu kiến thức</h2>
                  <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">
                    {lesson.objectives}
                  </p>
                </div>
              )}

              {lesson.description && (
                <div className="pt-4 border-t border-slate-100">
                  <h2 className="text-xs font-bold text-slate-900">Nội dung buổi học 1-1</h2>
                  <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                    {lesson.description}
                  </p>
                </div>
              )}

              <ul className="pt-4 border-t border-slate-100 space-y-2.5 text-xs text-slate-600">
                <li className="flex items-start gap-2">
                  <Users className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-semibold text-slate-900 tabular-nums">
                      {lesson.mentor_count}
                    </strong>{' '}
                    Mentor đã đăng ký chuyên môn bài học này
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Video className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <span>Học 1-1 trực tuyến 60 phút qua Zoom hoặc Google Meet</span>
                </li>
                <li className="flex items-start gap-2">
                  <Clock className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <span>
                    Đơn giá lẻ <strong className="font-mono text-slate-900">{formatVND(lesson.base_price)}</strong> · Giữ slot & hạn Mentor phản hồi 24 giờ
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>Hoàn lượt gói / hoàn ví tiền tự động nếu Mentor từ chối</span>
                </li>
              </ul>
            </div>
          </article>
        </div>

        {/* Cột phải: Quy trình Đặt lịch 4 bước (Stepper) kết nối RPC & Realtime */}
        <div className="lg:col-span-7">
          <BookingStepper lesson={lesson} />
        </div>
      </div>
    </main>
  );
}
